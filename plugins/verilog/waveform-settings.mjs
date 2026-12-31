import { t } from "./i18n.mjs";
import { randomUUID } from "node:crypto";
import { closeSync, fstatSync, lstatSync, openSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { adjustRange, MAX_VISIBLE, visibleSignals } from "./waveform-view.mjs";

const FORMAT = "shangyi7.verilog.waveform-view";
const MAX_BYTES = 128 * 1024;
export const RADICES = ["bin", "hex", "unsigned", "signed"];

function settingsPath(source) {
  return `${source}.winc-view.json`;
}

/**
 * 讀取插件儲存的檢視設定，限制檔案大小並拒絕不相關的檔案。
 * @param {string} source 本機 VCD 路徑
 * @returns {object|null} 儲存的設定，尚未儲存時為 null
 */
export function readView(source) {
  const path = settingsPath(source);
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry) return null;
  if (!entry.isFile() || entry.size > MAX_BYTES) throw new Error(t("view.invalid"));
  const fd = openSync(path, "r");
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error(t("view.invalid"));
    const buffer = Buffer.alloc(stat.size + 1);
    let count = 0;
    while (count < buffer.length) {
      const bytes = readSync(fd, buffer, count, buffer.length - count, null);
      if (!bytes) break;
      count += bytes;
    }
    if (count > stat.size) throw new Error(t("view.changed"));
    const view = JSON.parse(buffer.toString("utf8", 0, count));
    if (view?.format !== FORMAT || view.version !== 1) throw new Error(t("view.format"));
    return view;
  } finally {
    closeSync(fd);
  }
}

/**
 * 擷取能重新套用的選擇。用訊號名稱保存順序，讓重新編譯後的 VCD 識別碼變動時仍能對上。
 * @param {object} state 波形分頁狀態
 * @returns {object} 檢視設定
 */
export function captureView(state) {
  return {
    format: FORMAT, version: 1,
    signals: visibleSignals(state).map((signal) => signal.name),
    start: state.start, stop: state.stop, cursor: state.cursor, cursorB: state.cursorB,
    radix: state.radix, grid: state.grid, snap: state.snap,
  };
}

export function applyView(state, view) {
  const names = new Map(state.trace.signals.map((signal, index) => [signal.name, index]));
  const defaults = state.trace.signals.slice(0, 4).map((signal) => signal.name);
  const chosen = Array.isArray(view?.signals) ? view.signals : defaults;
  state.selected = new Set(chosen.filter((name) => names.has(name)).map((name) => names.get(name)).slice(0, MAX_VISIBLE));
  const start = Number.isSafeInteger(view?.start) ? view.start : 0;
  const stop = Number.isSafeInteger(view?.stop) && view.stop > start ? view.stop : Math.max(1, state.trace.end);
  adjustRange(state, start, stop - start);
  const marker = (value) => Number.isSafeInteger(value) ? Math.min(state.trace.end, Math.max(0, value)) : null;
  state.cursor = marker(view?.cursor);
  state.cursorB = marker(view?.cursorB);
  state.radix = RADICES.includes(view?.radix) ? view.radix : "bin";
  state.grid = view?.grid !== false;
  state.snap = view?.snap === true;
}

/**
 * 儲存目前 VCD 的檢視設定。只在使用者按下儲存後寫入，且不覆寫現有的無關檔案。
 * @param {object} state 波形分頁狀態
 */
export function saveView(state) {
  const destination = settingsPath(state.path);
  const view = JSON.stringify(captureView(state), null, 2) + "\n";
  try {
    writeFileSync(destination, view, { flag: "wx" });
    return destination;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  if (!readView(state.path)) throw new Error(t("view.moved"));
  const temporary = `${destination}.${randomUUID()}.tmp`;
  writeFileSync(temporary, view, { flag: "wx" });
  try {
    renameSync(temporary, destination);
  } finally {
    rmSync(temporary, { force: true });
  }
  return destination;
}
