import { t } from "./i18n.mjs";
import { detectProjectFacts } from "./auto-detect.mjs";
import { closeSync, fstatSync, openSync, opendirSync, readSync, statSync } from "node:fs";
import { extname, isAbsolute, join, parse } from "node:path";

const MAX_BYTES = 16 * 1024 * 1024;
const MAX_SIGNALS = 48;
const MAX_CHANGES = 80_000;

/**
 * 限制實際讀取量，避免模擬仍在寫入時讀進無上限的資料。
 * @param {string} path VCD 檔案路徑
 * @returns {string} VCD 內容
 */
export function readVcd(path) {
  const fd = openSync(path, "r");
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > MAX_BYTES) {
      throw new Error(t("vcd.limit"));
    }
    const buffer = Buffer.alloc(info.size + 1);
    let count = 0;
    while (count < buffer.length) {
      const bytes = readSync(fd, buffer, count, buffer.length - count, null);
      if (!bytes) break;
      count += bytes;
    }
    if (count > info.size) throw new Error(t("vcd.writing"));
    return buffer.toString("utf8", 0, count);
  } finally {
    closeSync(fd);
  }
}

/**
 * 解析數位訊號、階層與時間。VCD 用識別碼共用別名的變化紀錄。
 * @param {string} text VCD 文字
 * @returns {{signals: object[], end: number, timescale: string, omitted: number}} 波形資料
 */
export function parseVcd(text) {
  const tokens = text.matchAll(/\S+/g);
  const next = () => tokens.next().value?.[0];
  const signals = [];
  const byId = new Map();
  const scopes = [];
  let timescale = "";
  let omitted = 0;
  let time = 0;
  let changes = 0;
  let inDefinitions = true;
  let token;

  while ((token = next()) !== undefined) {
    if (token.startsWith("$")) {
      if (["$dumpvars", "$dumpall", "$dumpon", "$dumpoff", "$end"].includes(token)) continue;
      const fields = [];
      let field;
      while ((field = next()) !== undefined && field !== "$end") {
        if (fields.length < 8) fields.push(field);
      }
      if (field === undefined) throw new Error(t("vcd.declaration"));
      if (!inDefinitions) continue;
      switch (token) {
        case "$scope":
          if (scopes.length >= 64) throw new Error(t("vcd.depth"));
          if (fields[1]) scopes.push(fields[1].slice(0, 120));
          break;
        case "$upscope":
          scopes.pop();
          break;
        case "$timescale":
          timescale = fields.join("");
          break;
        case "$var": {
          const [kind, width, id, name, range] = fields;
          if (!id || !name || !/^\d+$/.test(width ?? "") || ["real", "realtime", "string"].includes(kind)) break;
          const bits = Number(width);
          if (!Number.isSafeInteger(bits) || bits < 1) break;
          if (signals.length >= MAX_SIGNALS) {
            omitted++;
            break;
          }
          const entries = byId.get(id) ?? [];
          byId.set(id, entries);
          signals.push({ name: [...scopes, name.slice(0, 120)].join(".") + (range?.slice(0, 40) ?? ""), bits, entries });
          break;
        }
        case "$enddefinitions":
          inDefinitions = false;
          break;
      }
      continue;
    }
    if (inDefinitions) continue;
    if (/^#\d+$/.test(token)) {
      const value = Number(token.slice(1));
      if (!Number.isSafeInteger(value) || value < time) throw new Error(t("vcd.timestamp"));
      time = value;
      continue;
    }
    const type = token[0].toLowerCase();
    const vector = type === "b";
    if (type === "r" || type === "s") {
      next();
      continue;
    }
    if (!vector && !"01xz".includes(type)) continue;
    const entries = byId.get(vector ? next() : token.slice(1));
    if (!entries) continue;
    const value = (vector ? token.slice(1) : type).toLowerCase();
    if (!/^[01xz]+$/.test(value)) throw new Error(t("vcd.value"));
    const previous = entries.at(-1);
    if (previous?.time === time) {
      previous.value = value;
    } else if (previous?.value !== value) {
      if (++changes > MAX_CHANGES) throw new Error(t("vcd.density"));
      entries.push({ time, value });
    }
  }
  if (inDefinitions || !signals.length) throw new Error(t("vcd.signals"));
  return { signals, end: time, timescale, omitted };
}

/**
 * 找出要預覽的 VCD。無法判斷時由使用者指定。
 * @param {string | undefined} filePath Winc 傳入的檔案絕對路徑
 * @returns {string} VCD 檔案路徑
 */
export function findWaveform(filePath, options = {}) {
  if (!filePath || !isAbsolute(filePath)) {
    throw new Error(t("vcd.select_saved"));
  }

  const extension = extname(filePath).toLowerCase();
  if (extension === ".fst" && !options.allowFst) {
    throw new Error(t("vcd.fst"));
  }
  if (extension === ".vcd" || extension === ".fst") {
    if (!statSync(filePath, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(t("vcd.not_found"));
    }
    return filePath;
  }
  if (extension !== ".v" && extension !== ".sv") {
    throw new Error(t("vcd.select_hdl"));
  }

  const { dir, name } = parse(filePath);
  const directory = opendirSync(dir);
  let first;
  let matching;
  let multiple = false;
  try {
    for (let entry = directory.readSync(); entry; entry = directory.readSync()) {
      const waveform = parse(entry.name);
      const ext = waveform.ext.toLowerCase();
      if (!entry.isFile() || (ext !== ".vcd" && !(options.allowFst && ext === ".fst"))) continue;

      if (first) multiple = true;
      first ??= entry.name;
      if (waveform.name === name) {
        if (matching) {
          throw new Error(t("vcd.ambiguous_name"));
        }
        matching = entry.name;
      }
    }
  } finally {
    directory.closeSync();
  }

  if (matching) return join(dir, matching);
  const detected = detectProjectFacts(options.workspaceRoot || dir, filePath).waveforms.filter((path) =>
    (options.allowFst || extname(path).toLowerCase() === ".vcd") && statSync(path, { throwIfNoEntry: false })?.isFile());
  if (detected.length === 1) return detected[0];
  if (!first) {
    if (detected.length > 1) throw new Error(t("vcd.ambiguous"));
    throw new Error(t("vcd.none"));
  }
  if (multiple) {
    throw new Error(t("vcd.ambiguous"));
  }
  return join(dir, first);
}
