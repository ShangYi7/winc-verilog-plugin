import { spawn, spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { extname } from "node:path";

export const BUILTIN_VCD_MAX_BYTES = 16 * 1024 * 1024;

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

  if (requested === "external" || requested === "surfer" || requested === "gtkwave" || requested === "custom") {
    const cmd = resolveExternal(requested === "external" ? settingMode : requested);
    if (!cmd) {
      throw new Error("找不到可用的外部波形檢視器（請安裝 Surfer 或 GTKWave，或在設定指定 externalWaveformViewerPath）。");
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
