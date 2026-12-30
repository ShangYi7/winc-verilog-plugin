import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { resolve } from "node:path";

// NOTE: 從副檔名後辨識行號，保留 Windows 磁碟代號及路徑空白。
const locationPattern = /^(?:(FATAL|ERROR|WARNING):\s*)?(.+?\.(?:v|sv|vh|svh)):(\d+)(?::(\d+))?:\s*(.+)$/i;
const diagnosticPrefix = /^(?:syntax error\b|(?:error|warning|sorry|fatal|assert):)/i;
const normalTermination = /^\$(?:finish|stop)(?:\s*\(\s*\d+\s*\))?\s+called\s+at\b/i;
const lineSplitPattern = /^(?:(?:FATAL|ERROR|WARNING):\s*)?.+?\.(?:v|sv|vh|svh):\d+(?::\d+)?:\s*/i;

const CODE_PAGES = {
  874: "windows-874",
  932: "shift_jis",
  936: "gbk",
  949: "euc-kr",
  950: "big5",
  1250: "windows-1250",
  1251: "windows-1251",
  1252: "windows-1252",
  1253: "windows-1253",
  1254: "windows-1254",
  1255: "windows-1255",
  1256: "windows-1256",
  1257: "windows-1257",
  1258: "windows-1258",
  65001: "utf-8",
};

const utf8Fatal = new TextDecoder("utf-8", { fatal: true });
const utf8Loose = new TextDecoder("utf-8");
let cachedEncoding;

function systemEncoding() {
  if (cachedEncoding !== undefined) return cachedEncoding;
  if (process.platform !== "win32") return (cachedEncoding = "utf-8");
  const result = spawnSync("reg", ["query", "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage", "/v", "ACP"], {
    encoding: "utf8",
    timeout: 3000,
    windowsHide: true,
  });
  const codePage = Number(/\bACP\s+REG_SZ\s+(\d+)\b/i.exec(result.stdout ?? "")?.[1]);
  return (cachedEncoding = CODE_PAGES[codePage] ?? "utf-8");
}

function decodeBytes(bytes, fallbackDecoder) {
  try {
    return utf8Fatal.decode(bytes);
  } catch {
    return (fallbackDecoder ?? utf8Loose).decode(bytes);
  }
}

/**
 * 解碼 Icarus 工具輸出。Windows 非 UTF-8 環境下，路徑常為系統 ANSI 編碼（如 CP950），
 * 而原始碼字串常數（如 $warning 中文訊息）仍為 UTF-8，因此逐行並在路徑與訊息邊界分段解碼。
 * @param {Buffer | Uint8Array | string | null | undefined} raw 工具的原始輸出
 * @param {string} [encoding] 可覆寫的系統編碼名稱（測試用）
 * @returns {string} 解碼後的 UTF-8 字串
 */
export function decodeToolOutput(raw, encoding = systemEncoding()) {
  if (!raw) return "";
  if (typeof raw === "string") return raw;
  const bytes = raw instanceof Uint8Array ? raw : Buffer.from(raw);
  if (!bytes.length) return "";
  if (!encoding || encoding === "utf-8") return utf8Loose.decode(bytes);
  let fallbackDecoder;
  try {
    fallbackDecoder = new TextDecoder(encoding);
  } catch {
    return utf8Loose.decode(bytes);
  }

  const parts = [];
  let start = 0;
  for (let index = 0; index <= bytes.length; index++) {
    if (index < bytes.length && bytes[index] !== 0x0a) continue;
    const end = index < bytes.length ? index + 1 : bytes.length;
    const lineBytes = bytes.subarray(start, end);
    start = end;
    if (!lineBytes.length) continue;
    try {
      parts.push(utf8Fatal.decode(lineBytes));
      continue;
    } catch {
      // 含有非 UTF-8 位元組（如 CP950 路徑），嘗試分離路徑段與訊息段。
    }
    const latin1 = Buffer.from(lineBytes.buffer, lineBytes.byteOffset, lineBytes.byteLength).toString("latin1");
    const split = lineSplitPattern.exec(latin1);
    if (split) {
      const cut = split[0].length;
      parts.push(fallbackDecoder.decode(lineBytes.subarray(0, cut)) + decodeBytes(lineBytes.subarray(cut), fallbackDecoder));
    } else {
      parts.push(fallbackDecoder.decode(lineBytes));
    }
  }
  return parts.join("");
}

function location(text, directory, { runtime = false, requirePrefix = false } = {}) {
  const match = locationPattern.exec(text);
  if (!match) return null;
  const [, prefix, file, row, column, rawMessage] = match;
  const message = rawMessage.trim();
  // 排除 Icarus 警告／錯誤延續行（例如 `file.sv:9:        : Pruning ...`）
  if (!message || message.startsWith(":")) return null;
  // 排除 vvp 正常結束與暫停訊息（`$finish` / `$stop`）
  if (!prefix && normalTermination.test(message)) return null;
  const hasDiagnosticPrefix = Boolean(prefix) || diagnosticPrefix.test(message);
  if ((runtime || requirePrefix) && !hasDiagnosticPrefix) return null;

  const line = Number(row);
  if (!Number.isSafeInteger(line) || line < 1) return null;
  const path = resolve(directory, file);
  if (/[\u0000-\u001f]/.test(path) || !statSync(path, { throwIfNoEntry: false })?.isFile()) return null;

  let formatted = message;
  if (prefix) {
    const severity = prefix.toLowerCase();
    if (!new RegExp(`^${severity}:`, "i").test(formatted)) formatted = `${severity}: ${formatted}`;
  } else if (!diagnosticPrefix.test(formatted)) {
    formatted = `error: ${formatted}`;
  }
  return { path, line, column: Number(column) || 1, message: formatted };
}

/** 將 Icarus 路徑依該階段的工作目錄轉成絕對路徑，並統一診斷嚴重度格式，供 Winc 問題面板與刺激分頁共用。 */
export function normalizeDiagnostics(output, directory, { runtime = false } = {}) {
  return output.replace(/[^\r\n]+/g, text => {
    const item = location(text, directory, { runtime });
    if (!item) return text;
    return `${item.path}:${item.line}: ${item.message}`;
  });
}

/** 限制畫面上的診斷數量，並保留原始工具輸出供無法定位的訊息使用。 */
export function collectDiagnostics(output, directory) {
  const items = new Map();
  for (const text of output.split(/\r?\n/)) {
    const item = location(text, directory, { requirePrefix: true });
    if (!item) continue;
    items.set(JSON.stringify(item), item);
    if (items.size === 12) break;
  }
  return [...items.values()];
}
