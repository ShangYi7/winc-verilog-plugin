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
      throw new Error("這個預覽支援最大 16 MiB 的 VCD 檔。");
    }
    const buffer = Buffer.alloc(info.size + 1);
    let count = 0;
    while (count < buffer.length) {
      const bytes = readSync(fd, buffer, count, buffer.length - count, null);
      if (!bytes) break;
      count += bytes;
    }
    if (count > info.size) throw new Error("VCD 仍在寫入，請等模擬結束後再開啟。");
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
      if (field === undefined) throw new Error("VCD 有未結束的宣告。");
      if (!inDefinitions) continue;
      switch (token) {
        case "$scope":
          if (scopes.length >= 64) throw new Error("VCD 訊號階層超過預覽範圍。");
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
      if (!Number.isSafeInteger(value) || value < time) throw new Error("VCD 時間戳無效或超過可預覽範圍。");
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
    if (!/^[01xz]+$/.test(value)) throw new Error("VCD 包含無效的數位訊號值。");
    const previous = entries.at(-1);
    if (previous?.time === time) {
      previous.value = value;
    } else if (previous?.value !== value) {
      if (++changes > MAX_CHANGES) throw new Error("波形變化太密集，請縮短輸出區間後再預覽。");
      entries.push({ time, value });
    }
  }
  if (inDefinitions || !signals.length) throw new Error("找不到可預覽的 VCD 數位訊號。");
  return { signals, end: time, timescale, omitted };
}

/**
 * 找出要預覽的 VCD。無法判斷時由使用者指定。
 * @param {string | undefined} filePath Winc 傳入的檔案絕對路徑
 * @returns {string} VCD 檔案路徑
 */
export function findWaveform(filePath) {
  if (!filePath || !isAbsolute(filePath)) {
    throw new Error("請選擇已儲存的 Verilog 原始碼或波形檔。");
  }

  const extension = extname(filePath).toLowerCase();
  if (extension === ".fst") {
    throw new Error("內建預覽支援 VCD。請將 testbench 的輸出改成 VCD，再執行模擬。");
  }
  if (extension === ".vcd") {
    if (!statSync(filePath, { throwIfNoEntry: false })?.isFile()) {
      throw new Error("找不到選取的波形檔。");
    }
    return filePath;
  }
  if (extension !== ".v" && extension !== ".sv") {
    throw new Error("請選擇 Verilog 原始碼或 .vcd 波形檔。");
  }

  const { dir, name } = parse(filePath);
  const directory = opendirSync(dir);
  let first;
  let matching;
  let multiple = false;
  try {
    for (let entry = directory.readSync(); entry; entry = directory.readSync()) {
      const waveform = parse(entry.name);
      if (!entry.isFile() || waveform.ext.toLowerCase() !== ".vcd") continue;

      if (first) multiple = true;
      first ??= entry.name;
      if (waveform.name === name) {
        if (matching) {
          throw new Error("有多個同名波形檔。請在檔案樹對要看的 VCD 選擇「Verilog：開啟波形」。");
        }
        matching = entry.name;
      }
    }
  } finally {
    directory.closeSync();
  }

  if (matching) return join(dir, matching);
  if (!first) {
    throw new Error("這個資料夾裡沒有 .vcd。請先執行會輸出 VCD 的 testbench。");
  }
  if (multiple) {
    throw new Error("這個資料夾裡有多個波形檔。請在檔案樹對要看的檔案選擇「Verilog：開啟波形」。");
  }
  return join(dir, first);
}
