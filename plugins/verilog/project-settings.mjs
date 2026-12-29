import { closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";

export const PROJECT_FILE = "winc-verilog.json";
const MAX_BYTES = 64 * 1024;
const identifier = /^[A-Za-z_][A-Za-z0-9_$]{0,79}$/;
export const PRECOMPILED_DUT = "WINC_VERILOG_PRECOMPILED_DUT";

function isWithin(root, destination) {
  const path = relative(root, destination);
  return !isAbsolute(path) && !/^\.\.(?:[/\\]|$)/.test(path);
}

function readSettings(path) {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry) return null;
  if (!entry.isFile() || entry.size > MAX_BYTES) throw new Error("專案設定須為 64 KiB 以內的本機檔案。");
  const fd = openSync(path, "r");
  try {
    if (!fstatSync(fd).isFile()) throw new Error("無法讀取專案設定。");
    const bytes = Buffer.alloc(MAX_BYTES + 1);
    let count = 0;
    while (count < bytes.length) {
      const length = readSync(fd, bytes, count, bytes.length - count, null);
      if (!length) break;
      count += length;
    }
    if (count > MAX_BYTES) throw new Error("專案設定超過 64 KiB。");
    return bytes.toString("utf8", 0, count);
  } finally {
    closeSync(fd);
  }
}

/** 從作用中檔案向上尋找最近的設定，並將相對路徑固定在設定所在資料夾。 */
export function loadProject(sourcePath, openOnly = false) {
  if (!isAbsolute(sourcePath)) throw new Error("請先開啟本機 Verilog 檔案。");
  for (let directory = dirname(sourcePath); ; directory = dirname(directory)) {
    const path = join(directory, PROJECT_FILE);
    if (openOnly && lstatSync(path, { throwIfNoEntry: false })?.isFile()) return { path };
    const text = readSettings(path);
    if (text !== null) {
      try {
        return parseProject(text, realpathSync(directory), path);
      } catch (error) {
        throw new Error(path + " 的設定無效。 " + error.message);
      }
    }
    if (dirname(directory) === directory) return null;
  }
}

function parseProject(text, root, path) {
  const data = JSON.parse(text.replace(/^\uFEFF/, ""));
  if (!data || data.version !== 1 || !Array.isArray(data.sources) || !data.sources.length
      || (data.top !== undefined && (typeof data.top !== "string" || !identifier.test(data.top)))) {
    throw new Error("version 須為 1，sources 須列出來源檔，top 須為模組名稱。");
  }
  const paths = (items, field, directory) => {
    if (!Array.isArray(items) || items.length > 256) throw new Error(field + " 須為最多 256 項的陣列。");
    return [...new Set(items.map(item => {
      if (typeof item !== "string" || !item.trim() || isAbsolute(item) || /[:\0\r\n]/.test(item)) throw new Error(field + " 只接受專案內的相對路徑。");
      const candidate = resolve(root, item);
      if (!isWithin(root, candidate)) throw new Error(field + " 的路徑超出專案。");
      const target = realpathSync(candidate);
      const stat = statSync(target);
      if (!isWithin(root, target) || (directory ? !stat.isDirectory() : !stat.isFile() || !/\.(v|sv)$/i.test(extname(target)))) {
        throw new Error(field + " 包含不支援的路徑。");
      }
      return target;
    }))];
  };
  const defines = data.defines === undefined ? {} : data.defines;
  if (!defines || typeof defines !== "object" || Array.isArray(defines)) throw new Error("defines 須為名稱與值的物件。");
  const definitions = Object.entries(defines);
  if (definitions.length > 64 || definitions.some(([name, value]) => !identifier.test(name) || name === PRECOMPILED_DUT
      || !(value === null || Number.isSafeInteger(value) || (typeof value === "string" && /^[\x20-\x7e]{1,128}$/.test(value))))) {
    throw new Error("defines 最多 64 項，值須為整數、單行文字或 null。");
  }
  return { path, top: data.top, sources: paths(data.sources, "sources", false),
    options: [...paths(data.includeDirs === undefined ? [] : data.includeDirs, "includeDirs", true).flatMap(dir => ["-I", dir]),
      ...definitions.flatMap(([name, value]) => ["-D", value === null ? name : name + "=" + value])] };
}

/** 建立起始設定檔，若上層已有設定則直接開啟它。 */
export function openProjectSettings(sourcePath) {
  const existing = loadProject(sourcePath, true);
  if (existing) return existing.path;
  if (!/\.(v|sv)$/i.test(extname(sourcePath))) throw new Error("請從 Verilog 或 SystemVerilog 檔案開啟專案設定。");
  const path = join(dirname(sourcePath), PROJECT_FILE);
  const options = { version: 1, sources: [basename(sourcePath)], includeDirs: [], defines: {} };
  try {
    writeFileSync(path, JSON.stringify(options, null, 2) + "\n", { flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  return path;
}
