import { spawn, spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { createConnection } from "node:net";
import { extname } from "node:path";

export const BUILTIN_VCD_MAX_BYTES = 16 * 1024 * 1024;
export const DEFAULT_WCP_PORT = 54322;

/**
 * 檢查外部程式是否可於本機執行。
 * @param {string} command 執行檔名稱或路徑
 * @returns {boolean} 是否可用
 */
export function isProgramAvailable(command) {
  if (!command || typeof command !== "string") return false;
  const cmd = command.trim();
  if (!cmd) return false;
  const checker = process.platform === "win32" ? "where" : "which";
  const res = spawnSync(checker, [cmd], {
    encoding: "utf8",
    timeout: 4000,
    windowsHide: true,
    shell: false,
  });
  return !res.error && res.status === 0;
}

/**
 * 依設定與波形檔案特性決定要使用 Winc 內建檢視器或外部檢視器（surfer / gtkwave / 自訂）。
 * @param {string} waveformPath 波形檔案絕對路徑
 * @param {object} [settings] 插件設定
 * @param {{ forceMode?: "auto" | "builtin" | "external", probe?: (cmd: string) => boolean, stat?: (p: string) => { size: number } | null }} [options]
 * @returns {{ mode: "builtin" | "external", command?: string, reason: string }}
 */
export function chooseWaveformViewer(waveformPath, settings = {}, options = {}) {
  const probe = options.probe || isProgramAvailable;
  const statFn = options.stat || ((p) => statSync(p, { throwIfNoEntry: false }));
  const ext = extname(waveformPath || "").toLowerCase();
  const customPath = typeof settings.externalWaveformViewerPath === "string"
    ? settings.externalWaveformViewerPath.trim()
    : "";
  const settingMode = String(settings.waveformViewer || "auto").toLowerCase();
  const requested = options.forceMode || settingMode;

  const resolveExternal = (preferred) => {
    const candidates = [];
    if (preferred === "custom" && customPath) candidates.push(customPath);
    else if (preferred === "surfer") candidates.push(customPath || "surfer");
    else if (preferred === "gtkwave") candidates.push(customPath || "gtkwave");
    else {
      if (customPath) candidates.push(customPath);
      candidates.push("surfer", "gtkwave");
    }
    for (const cmd of candidates) {
      if (probe(cmd)) return cmd;
    }
    return null;
  };

  if (requested === "builtin") {
    if (ext === ".fst") {
      throw new Error("Winc 內建波形檢視器僅支援 VCD，請改用外部波形檢視器（如 Surfer 或 GTKWave）開啟 FST。");
    }
    return { mode: "builtin", reason: "已指定使用 Winc 內建波形檢視器。" };
  }

  if (requested === "vaporview" || requested === "wcp") {
    const port = Number(settings.wcpPort) || DEFAULT_WCP_PORT;
    return {
      mode: "wcp",
      host: "127.0.0.1",
      port,
      reason: `透過 WCP v0 loopback（127.0.0.1:${port}）載入波形至 VaporView。`,
    };
  }

  if (requested === "external" || requested === "surfer" || requested === "gtkwave" || requested === "custom") {
    if (requested === "external" && settingMode === "vaporview") {
      const port = Number(settings.wcpPort) || DEFAULT_WCP_PORT;
      return {
        mode: "wcp",
        host: "127.0.0.1",
        port,
        reason: `透過 WCP v0 loopback（127.0.0.1:${port}）載入波形至 VaporView。`,
      };
    }
    const cmd = resolveExternal(requested === "external" ? settingMode : requested);
    if (!cmd) {
      throw new Error("找不到可用的外部波形檢視器（請安裝 Surfer 或 GTKWave、啟動 VaporView WCP，或在設定指定 externalWaveformViewerPath）。");
    }
    return { mode: "external", command: cmd, reason: `使用外部波形檢視器 ${cmd}。` };
  }

  // auto 模式：本機 <= 16 MiB 的 VCD 優先使用內建互動檢視器；FST 或超大 VCD 自動轉外部檢視器
  const info = statFn(waveformPath);
  const tooLarge = info && typeof info.size === "number" && info.size > BUILTIN_VCD_MAX_BYTES;
  if (ext === ".vcd" && !tooLarge) {
    return { mode: "builtin", reason: "自動選擇：本機 VCD 符合內建檢視器範圍。" };
  }
  const externalCmd = resolveExternal("auto");
  if (externalCmd) {
    return {
      mode: "external",
      command: externalCmd,
      reason: ext === ".fst"
        ? `自動選擇：FST 波形交由外部檢視器 ${externalCmd} 開啟。`
        : `自動選擇：VCD 超過 16 MiB，交由外部檢視器 ${externalCmd} 開啟。`,
    };
  }
  if (ext === ".fst") {
    throw new Error("FST 格式需要外部檢視器（Surfer 或 GTKWave），目前系統未偵測到可用工具。");
  }
  throw new Error("此 VCD 檔案超過內建檢視器 16 MiB 上限，且系統未安裝 Surfer 或 GTKWave 外部檢視器。");
}

/**
 * 探測本機 loopback WCP v0 端點（例如 VaporView）是否正在監聽並回應標準 greeting。
 * @param {{ host?: string, port?: number, timeoutMs?: number }} [options] 連線選項
 * @returns {Promise<boolean>} 是否可用
 */
export function probeWcpEndpoint(options = {}) {
  const host = options.host || "127.0.0.1";
  const port = Number(options.port) || DEFAULT_WCP_PORT;
  const timeoutMs = Number(options.timeoutMs) || 600;
  return new Promise((resolvePromise) => {
    let settled = false;
    let buf = Buffer.alloc(0);
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolvePromise(ok);
    };
    const socket = createConnection({ host, port });
    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.on("connect", () => {
      socket.write(`${JSON.stringify({ type: "greeting", version: "0", commands: [] })}\0`, "utf8");
    });
    socket.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const nul = buf.indexOf(0);
      if (nul !== -1) {
        try {
          const msg = JSON.parse(buf.subarray(0, nul).toString("utf8"));
          finish(msg?.type === "greeting");
        } catch {
          finish(false);
        }
      }
    });
    socket.on("error", () => finish(false));
  });
}

/**
 * 非同步波形檢視器選擇：在 auto 模式下優先探測已設定且可用的 VaporView WCP v0 端點，
 * 若未啟動或不可用則自動回落至 Winc 內建 VCD 檢視器（小檔）或外部檢視器（FST／超大檔）。
 * @param {string} waveformPath 波形檔案絕對路徑
 * @param {object} [settings] 插件設定
 * @param {{ forceMode?: "auto" | "builtin" | "external", probe?: (cmd: string) => boolean, probeWcp?: (opts: object) => Promise<boolean>, stat?: (p: string) => { size: number } | null }} [options]
 * @returns {Promise<{ mode: "builtin" | "external" | "wcp", command?: string, host?: string, port?: number, reason: string }>}
 */
export async function resolveWaveformViewer(waveformPath, settings = {}, options = {}) {
  const settingMode = String(settings.waveformViewer || "auto").toLowerCase();
  const requested = options.forceMode || settingMode;
  if (requested === "auto") {
    const port = Number(settings.wcpPort) || DEFAULT_WCP_PORT;
    const wcpCheck = options.probeWcp || probeWcpEndpoint;
    const wcpReady = await wcpCheck({ host: "127.0.0.1", port, timeoutMs: 500 });
    if (wcpReady) {
      return {
        mode: "wcp",
        host: "127.0.0.1",
        port,
        reason: `自動選擇：偵測到可用的 VaporView WCP 端點（127.0.0.1:${port}），優先使用 VaporView 開啟。`,
      };
    }
  }
  return chooseWaveformViewer(waveformPath, settings, options);
}

/**
 * 以非阻塞方式啟動外部波形檢視器開啟指定波形檔。
 * @param {string} command 外部檢視器執行檔
 * @param {string} waveformPath 波形檔案路徑
 * @param {Function} [spawner] 供測試注入的 spawn 函式
 * @returns {{ ok: boolean, command: string, args: string[], error?: string }}
 */
export function launchExternalWaveformViewer(command, waveformPath, spawner = spawn) {
  try {
    const child = spawner(command, [waveformPath], {
      detached: true,
      stdio: "ignore",
      shell: false,
      windowsHide: false,
    });
    if (typeof child?.unref === "function") child.unref();
    return { ok: true, command, args: [waveformPath] };
  } catch (err) {
    return { ok: false, command, args: [waveformPath], error: `無法啟動 ${command}：${err.message}` };
  }
}

/**
 * 依官方 WCP v0 規格連線至本機 loopback（127.0.0.1:<port>），以 NUL 結尾 JSON 完成 greeting 並發送 load。
 * @param {string} waveformPath 波形檔案絕對路徑
 * @param {{ host?: string, port?: number, timeoutMs?: number }} [options] 連線選項
 * @returns {Promise<{ ok: boolean, host: string, port: number, loaded?: boolean, error?: string }>}
 */
export function sendWcpLoad(waveformPath, options = {}) {
  const host = options.host || "127.0.0.1";
  const port = Number(options.port) || DEFAULT_WCP_PORT;
  const timeoutMs = Number(options.timeoutMs) || 4000;

  return new Promise((resolvePromise) => {
    let settled = false;
    let greetingReceived = false;
    let loadSent = false;
    let buf = Buffer.alloc(0);

    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolvePromise(res);
    };

    const socket = createConnection({ host, port });
    const timer = setTimeout(() => {
      finish({ ok: false, host, port, error: `連線 WCP 端點 ${host}:${port} 逾時。` });
    }, timeoutMs);

    const writeMsg = (obj) => {
      socket.write(`${JSON.stringify(obj)}\0`, "utf8");
    };

    socket.on("connect", () => {
      writeMsg({ type: "greeting", version: "0", commands: ["waveforms_loaded"] });
    });

    socket.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      let nulIdx;
      while ((nulIdx = buf.indexOf(0)) !== -1) {
        const raw = buf.subarray(0, nulIdx).toString("utf8").trim();
        buf = buf.subarray(nulIdx + 1);
        if (!raw) continue;
        let msg;
        try {
          msg = JSON.parse(raw);
        } catch {
          continue;
        }
        if (msg.type === "error") {
          finish({ ok: false, host, port, error: `WCP 伺服器回報錯誤：${msg.message || JSON.stringify(msg)}` });
          return;
        }
        if (msg.type === "greeting" && !greetingReceived) {
          greetingReceived = true;
          if (!loadSent) {
            loadSent = true;
            writeMsg({ type: "command", command: "load", source: waveformPath });
          }
        } else if (msg.type === "event" && msg.event === "waveforms_loaded") {
          finish({ ok: true, host, port, loaded: true });
          return;
        } else if (msg.type === "response" && msg.command === "ack" && loadSent) {
          // VaporView 在 load 確認後會非同步送 waveforms_loaded；若僅收到 ack 也持續等到事件或逾時前結束
          setTimeout(() => finish({ ok: true, host, port, loaded: true }), 150);
        }
      }
    });

    socket.on("error", (err) => {
      finish({
        ok: false,
        host,
        port,
        error: `無法連線 VaporView WCP 端點 ${host}:${port}（${err.code || err.message}）。請確認已啟用 vaporview.wcp.enabled 並設定相同 port。`,
      });
    });
  });
}
