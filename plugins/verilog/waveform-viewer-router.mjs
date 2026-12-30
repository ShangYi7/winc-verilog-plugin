import { t } from "./i18n.mjs";
import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { createConnection } from "node:net";
import { extname } from "node:path";
import { detectTool } from "./auto-detect.mjs";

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
  return detectTool(cmd, { explicitPath: cmd }).found;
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
      if (options.probe && probe(cmd)) return cmd;
      if (!options.probe) {
        const found = detectTool(cmd, { explicitPath: cmd === customPath ? cmd : "" });
        if (found.found && !/\.(cmd|bat)$/i.test(found.command)) return found.command;
      }
    }
    return null;
  };

  if (requested === "builtin") {
    if (ext === ".fst") {
      throw new Error(t("viewer.fst_builtin"));
    }
    return { mode: "builtin", reason: t("viewer.builtin") };
  }

  if (requested === "vaporview" || requested === "wcp") {
    const port = Number(settings.wcpPort) || DEFAULT_WCP_PORT;
    return {
      mode: "wcp",
      host: "127.0.0.1",
      port,
      reason: t("viewer.wcp", { port }),
    };
  }

  if (requested === "external" || requested === "surfer" || requested === "gtkwave" || requested === "custom") {
    if (requested === "external" && settingMode === "vaporview") {
      const port = Number(settings.wcpPort) || DEFAULT_WCP_PORT;
      return {
        mode: "wcp",
        host: "127.0.0.1",
        port,
        reason: t("viewer.wcp", { port }),
      };
    }
    const cmd = resolveExternal(requested === "external" ? settingMode : requested);
    if (!cmd) {
      throw new Error(t("viewer.unavailable"));
    }
    return { mode: "external", command: cmd, reason: t("viewer.external", { command: cmd }) };
  }

  // auto 模式：本機 <= 16 MiB 的 VCD 優先使用內建互動檢視器；FST 或超大 VCD 自動轉外部檢視器
  const info = statFn(waveformPath);
  const tooLarge = info && typeof info.size === "number" && info.size > BUILTIN_VCD_MAX_BYTES;
  if (ext === ".vcd" && !tooLarge) {
    return { mode: "builtin", reason: t("viewer.auto_builtin") };
  }
  const externalCmd = resolveExternal("auto");
  if (externalCmd) {
    return {
      mode: "external",
      command: externalCmd,
      reason: ext === ".fst"
        ? t("viewer.external_fst", { command: externalCmd })
        : t("viewer.external_large", { command: externalCmd }),
    };
  }
  if (ext === ".fst") {
    throw new Error(t("viewer.fst_missing"));
  }
  throw new Error(t("viewer.large_missing"));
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
        reason: t("viewer.wcp_auto", { port }),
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
    return { ok: false, command, args: [waveformPath], error: t("viewer.launch_error", { command, detail: err.message }) };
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
      finish({ ok: false, host, port, error: t("viewer.wcp_timeout", { host, port }) });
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
          finish({ ok: false, host, port, error: t("viewer.wcp_error", { detail: msg.message || JSON.stringify(msg) }) });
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
        error: t("viewer.wcp_connect", { host, port, detail: err.code || err.message }),
      });
    });
  });
}
