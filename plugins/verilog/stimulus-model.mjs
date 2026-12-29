import { randomUUID } from "node:crypto";
import { closeSync, fstatSync, lstatSync, openSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, parse } from "node:path";

const FORMAT = "shangyi7.verilog.stimulus";
const TB_HEADER = "// 由 Winc verilog 刺激編輯器產生。";
const MAX_BYTES = 4 * 1024 * 1024;
export const TRACKS = 8;
export const EVENTS = 8_000;
export const MAX_TIME = 1_000_000_000;
export const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_$]{0,79}$/;
export const STIMULUS_SUFFIX = ".winc-stimulus.json";

export function integer(value, label, min, max) {
  const number = Number(value);
  if (!/^-?\d+$/.test(String(value).trim()) || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new Error(`${label}須為 ${min} 到 ${max} 之間的整數。`);
  }
  return number;
}

function isSource(name) {
  return typeof name === "string" && name === basename(name) && !/["\\\x00-\x1f]/.test(name)
    && [".v", ".sv"].includes(extname(name).toLowerCase());
}

function readText(path) {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry) return null;
  if (!entry.isFile() || entry.size > MAX_BYTES) throw new Error("檔案不是可讀取的刺激檔，或超過 4 MiB。");
  const fd = openSync(path, "r");
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > MAX_BYTES) throw new Error("檔案超過刺激編輯器的讀取範圍。");
    const bytes = Buffer.alloc(info.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const size = readSync(fd, bytes, count, bytes.length - count, null);
      if (!size) break;
      count += size;
    }
    if (count > info.size) throw new Error("檔案正在變更，請重試。");
    return bytes.toString("utf8", 0, count);
  } finally {
    closeSync(fd);
  }
}

/**
 * 用獨佔建立或原子替換保存內容。若其他視窗已經改檔，要求先重新讀取。
 * @param {string} path 目標
 * @param {string} next 要寫入的內容
 * @param {string|null} previous 讀取時的檔案內容
 */
function replaceText(path, next, previous) {
  if (previous === null) {
    writeFileSync(path, next, { flag: "wx" });
    return;
  }
  if (readText(path) !== previous) throw new Error("檔案已被其他視窗變更，請重新開啟後再試。");
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temporary, next, { flag: "wx" });
  try {
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}



// NOTE: 僅計算支援的整數常數運算，避免把來源檔當作程式執行。
function widthConstant(expression, resolve) {
  const tokens = expression.match(/[A-Za-z_][\w$]*|[0-9][0-9_]*|[^\s]/g) ?? [];
  if (tokens.length > 128) throw new Error("位寬運算式太長。");
  let cursor = 0;
  const checked = (value) => {
    if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647) {
      throw new Error("位寬運算超出有號 32 位元整數範圍。");
    }
    return value;
  };
  function atom() {
    const token = tokens[cursor++];
    if (token === "(") {
      const value = calculate(0);
      if (tokens[cursor++] === ")") return value;
    } else if (token === "+" || token === "-") {
      return checked((token === "-" ? -1 : 1) * atom());
    } else if (/^[0-9][0-9_]*$/.test(token ?? "")) {
      return checked(Number(token.replaceAll("_", "")));
    } else if (token && IDENTIFIER.test(token)) {
      return resolve(token);
    }
    throw new Error("位寬只支援十進位整數、參數、括號及加減乘除與餘數。");
  }
  const precedence = new Map([["+", 1], ["-", 1], ["*", 2], ["/", 2], ["%", 2]]);
  function calculate(minimum) {
    let left = atom();
    while ((precedence.get(tokens[cursor]) ?? -1) >= minimum) {
      const operator = tokens[cursor++];
      const right = calculate(precedence.get(operator) + 1);
      if ((operator === "/" || operator === "%") && right === 0) throw new Error("位寬運算不能除以零。");
      switch (operator) {
        case "+": left = checked(left + right); break;
        case "-": left = checked(left - right); break;
        case "*": left = checked(left * right); break;
        case "/": left = checked(Math.trunc(left / right)); break;
        case "%": left = checked(left % right); break;
      }
    }
    return left;
  }
  const value = calculate(0);
  if (cursor !== tokens.length) throw new Error("位寬包含不支援的運算。");
  return value;
}

function readGroup(source, start) {
  if (source[start] !== "(") return null;
  let depth = 1;
  for (let end = start + 1; end < source.length; end++) {
    if (source[end] === "(") depth++;
    if (source[end] === ")" && --depth === 0) return { body: source.slice(start + 1, end), end: end + 1 };
  }
  return null;
}

function parameterResolver(body) {
  const declarations = new Map();
  const values = new Map();
  const pending = new Set();
  let supportedType = false;
  for (const item of body.split(",")) {
    const match = /^\s*(?:(?:parameter|localparam)\s+)?(.*?)\b([A-Za-z_][\w$]*)\s*=\s*(.+)$/s.exec(item);
    if (!match) continue;
    if (/^\s*(?:parameter|localparam)\b/.test(item) || match[1].trim()) {
      supportedType = /^(?:int|integer)?$/.test(match[1].trim());
    }
    if (supportedType) declarations.set(match[2], match[3]);
  }
  function resolve(name) {
    if (values.has(name)) return values.get(name);
    if (pending.has(name) || pending.size >= 32) throw new Error("參數相依循環或層數過多。");
    if (!declarations.has(name)) throw new Error("找不到支援的整數參數 " + name + "。");
    pending.add(name);
    const value = widthConstant(declarations.get(name), resolve);
    pending.delete(name);
    values.set(name, value);
    return value;
  }
  return resolve;
}

/**
 * 讀取同層來源檔的 ANSI 輸入埠，保留已編輯的軌道和波形。
 * @param {string} path 刺激檔路徑
 * @param {object} model 已驗證的刺激資料
 * @returns {object[]} 加入輸入埠後的軌道
 */
export function importInputTracks(path, model) {
  const source = readText(join(dirname(path), model.source))
    .replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\])*"/g, " ");
  const module = [...source.matchAll(/\bmodule\s+([a-zA-Z_$][\w$]*)\s*/g)].find((match) => match[1] === model.module);
  let tail = module ? source.slice(module.index + module[0].length) : "";
  let parameters = "";
  if (tail.startsWith("#")) {
    tail = tail.slice(1).trimStart();
    const group = readGroup(tail, 0);
    parameters = group?.body ?? "";
    tail = group ? tail.slice(group.end).trimStart() : "";
  }
  const ports = readGroup(tail, 0);
  const header = ports && tail.slice(ports.end).trimStart().startsWith(";") ? ports.body : undefined;
  const resolve = parameterResolver(parameters);
  if (header === undefined) throw new Error("找不到待測模組的 ANSI 埠宣告，請確認模組名稱或手動新增訊號。");
  const signals = [...model.signals];
  const names = new Set(signals.map((signal) => signal.name));
  let direction = "";
  let bits = 1;
  for (const item of header.split(",")) {
    const port = item.trim();
    if (!port) continue;
    const declaration = /^(input|output|inout)\b\s*(.*)$/.exec(port);
    let name = port;
    if (declaration) {
      direction = declaration[1];
      if (direction !== "input") continue;
      const input = /^(?:(?:wire|reg|logic|bit|signed|unsigned)\s+)*(?:\[\s*([^:\[\]]+)\s*:\s*([^:\[\]]+)\s*\]\s*)?(\w[\w$]*)$/.exec(declaration[2]);
      if (!input) throw new Error("無法辨識輸入埠宣告，請手動新增。");
      let high;
      let low;
      try {
        high = widthConstant(input[1] ?? "0", resolve);
        low = widthConstant(input[2] ?? "0", resolve);
      } catch (error) {
        throw new Error(input[3] + " 的位寬無法匯入。 " + error.message);
      }
      bits = Math.abs(high - low) + 1;
      if (!Number.isSafeInteger(high) || !Number.isSafeInteger(low) || bits > 64) throw new Error("匯入的輸入埠位寬須介於 1 到 64 位元。");
      name = input[3];
    }
    if (!direction) throw new Error("此模組未在括號內宣告埠方向，請手動新增訊號。");
    if (direction !== "input") continue;
    if (!IDENTIFIER.test(name)) throw new Error("輸入埠名稱無法匯入，請手動新增。");
    if (names.has(name)) continue;
    if (signals.length >= TRACKS) throw new Error("匯入後會超過 8 條軌道，請手動挑選要新增的訊號。");
    names.add(name);
    signals.push({ name, bits, entries: [{ time: 0, value: "0".repeat(bits) }] });
  }
  return signals;
}

export function createStimulus(source) {
  if (typeof source !== "string" || !isAbsolute(source) || !isSource(basename(source))) {
    throw new Error("請先選擇本機的 Verilog 模組檔案。");
  }
  const path = source + STIMULUS_SUFFIX;
  const name = parse(source).name;
  const model = { format: FORMAT, version: 1, source: basename(source), module: IDENTIFIER.test(name) ? name : "", duration: 100, grid: 10, signals: [] };
  try {
    replaceText(path, JSON.stringify(model, null, 2) + "\n", null);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  return path;
}

export function loadStimulus(path) {
  if (typeof path !== "string" || !isAbsolute(path) || !path.toLowerCase().endsWith(STIMULUS_SUFFIX)) {
    throw new Error("請選擇本機的刺激檔。");
  }
  const contents = readText(path);
  if (contents === null) throw new Error("找不到刺激檔。");
  const model = JSON.parse(contents);
  if (model?.format !== FORMAT || model.version !== 1 || !isSource(model.source)
      || typeof model.module !== "string" || (model.module && !IDENTIFIER.test(model.module))
      || !Array.isArray(model.signals) || model.signals.length > TRACKS) {
    throw new Error("這個檔案不是有效的 Verilog 刺激檔。");
  }
  const duration = integer(model.duration, "結束時間", 1, MAX_TIME);
  integer(model.grid, "格線間距", 1, duration);
  let count = 0;
  const names = new Set();
  for (const signal of model.signals) {
    if (typeof signal?.name !== "string" || !IDENTIFIER.test(signal.name) || names.has(signal.name)
        || !Array.isArray(signal.entries) || signal.entries[0]?.time !== 0
        || ((count += signal.entries.length) > EVENTS)) throw new Error("刺激檔的訊號資料無效。");
    names.add(signal.name);
    integer(signal.bits, "訊號位寬", 1, 64);
    let previous = -1;
    for (const entry of signal.entries) {
      if (!Number.isSafeInteger(entry?.time) || entry.time <= previous || entry.time >= duration
          || typeof entry.value !== "string" || entry.value.length !== signal.bits || !/^[01xz]+$/.test(entry.value)) {
        throw new Error("刺激檔的訊號變化無效。");
      }
      previous = entry.time;
    }
  }
  return { contents, model };
}

export function saveStimulus(path, model, previous) {
  const contents = JSON.stringify(model, null, 2) + "\n";
  replaceText(path, contents, previous);
  return contents;
}

/**
 * 解析二進位、十六進位或十進位值，直到符合軌道位寬。
 * @param {string} input 使用者輸入
 * @param {number} bits 訊號位寬
 * @returns {string} 固定寬度的 0、1、X、Z 字串
 */
export function logicValue(input, bits) {
  const raw = String(input).trim().toLowerCase();
  if (raw.length > 80) throw new Error("數值過長。");
  let value;
  if (raw === "x" || raw === "z") return raw.repeat(bits);
  if (/^0b[01xz]+$/.test(raw)) value = raw.slice(2);
  else if (/^0x[0-9a-f]+$/.test(raw) || /^\d+$/.test(raw)) value = BigInt(raw).toString(2);
  else throw new Error("請輸入 0、1、X、Z 或數值，例如 0b1010、0xA、10。");
  if (value.length > bits) throw new Error(`數值超過 ${bits} 位元。`);
  return value.padStart(bits, /^[xz]/.test(value) ? value[0] : "0");
}

function at(entries, time) {
  return entries.findLast((entry) => entry.time <= time).value;
}

/**
 * 只覆寫指定區間，並在結束時間恢復原本的訊號值。
 * @param {object} model 刺激文件
 * @param {number} index 要編輯的軌道
 * @param {number} start 區間起點
 * @param {number} stop 區間終點
 * @param {string} mode 編輯模式
 * @param {object} fields 畫面上的設定
 * @returns {object[]} 修改後的軌道
 */
export function applyStimulus(model, index, start, stop, mode, fields) {
  if (start >= stop || start < 0 || stop > model.duration) throw new Error("請選擇有長度的時間區間。");
  const signal = model.signals[index];
  if (!signal) throw new Error("請先選擇一條訊號。");
  const changes = [];
  const add = (time, value) => {
    if (time >= stop) return;
    if (changes.length >= EVENTS) throw new Error("這個區間會產生太多變化，請縮短區間或加大間距。");
    changes.push({ time, value });
  };
  const bits = signal.bits;
  const binary = (value) => BigInt.asUintN(bits, value).toString(2).padStart(bits, "0");
  if (mode === "clock") {
    if (bits !== 1) throw new Error("時脈只能套用到 1 位元訊號。");
    const period = integer(fields.period, "時脈週期", 2, MAX_TIME);
    const duty = integer(fields.duty, "高電位比例", 1, 99);
    const high = Math.round(period * duty / 100);
    if (high < 1 || high >= period) throw new Error("此週期和比例無法產生有效的整數 ns 脈波。");
    const offset = integer(fields.offset, "延遲", 0, period - 1);
    if (offset) add(start, "0");
    for (let time = start + offset; time < stop; time += period) {
      add(time, "1");
      add(time + high, "0");
    }
  } else if (mode === "count" || mode === "random") {
    const interval = integer(fields.interval, "變化間距", 1, MAX_TIME);
    let value = BigInt(integer(fields.initial, mode === "count" ? "起始值" : "亂數種子", 0, 0xffffffff));
    const increment = mode === "count" ? BigInt(integer(fields.increment, "遞增量", -0x7fffffff, 0x7fffffff)) : 0n;
    for (let time = start; time < stop; time += interval) {
      if (mode === "random") value = BigInt.asUintN(64, value * 6364136223846793005n + 1442695040888963407n);
      add(time, binary(mode === "random" ? (value >> BigInt(64 - bits)) : value));
      value += increment;
    }
  } else if (mode === "invert") {
    const invert = (value) => value.replace(/[01]/g, (bit) => bit === "0" ? "1" : "0");
    add(start, invert(at(signal.entries, start)));
    for (const entry of signal.entries) {
      if (entry.time > start && entry.time < stop) add(entry.time, invert(entry.value));
    }
  } else {
    add(start, mode === "value" ? logicValue(fields.value, bits) : mode.repeat(bits));
  }
  const entries = signal.entries.filter(({ time }) => time < start);
  entries.push(...changes);
  if (stop < model.duration) entries.push({ time: stop, value: at(signal.entries, stop) });
  entries.push(...signal.entries.filter(({ time }) => time > stop));
  const signals = model.signals.map((track, atIndex) => atIndex === index
    ? { ...track, entries: entries.filter((entry, i) => i === 0 || entries[i - 1].value !== entry.value) }
    : track);
  if (signals.reduce((total, item) => total + item.entries.length, 0) > EVENTS) throw new Error("刺激檔的變化數超過上限。");
  return signals;
}

/**
 * 產生可交給現有 Icarus 指令執行的測試模組。
 * @param {string} path 刺激檔路徑
 * @param {object} model 驗證後的刺激
 * @returns {string} testbench 檔案路徑
 */
export function exportTestbench(path, model) {
  if (!IDENTIFIER.test(model.module) || model.module === "winc_stimulus_tb") throw new Error("請填入有效的待測模組名稱。");
  if (!model.signals.length) throw new Error("請先新增至少一條輸入訊號。");
  const output = join(dirname(path), `${model.source}.winc-tb.sv`);
  const previous = readText(output);
  if (previous !== null && !previous.startsWith(TB_HEADER)) throw new Error("已有同名 testbench，請先移動該檔案。");
  const lines = [TB_HEADER, "`timescale 1ns/1ns", "`include " + JSON.stringify(model.source), "", "module winc_stimulus_tb;"];
  for (const [index, signal] of model.signals.entries()) {
    lines.push(`  reg ${signal.bits > 1 ? `[${signal.bits - 1}:0] ` : ""}drive_${index};`);
  }
  lines.push(`  \\${model.module} dut (`);
  lines.push(model.signals.map((signal, index) => `    .\\${signal.name} (drive_${index})`).join(",\n"));
  lines.push("  );");
  for (const [index, signal] of model.signals.entries()) {
    let previousTime = 0;
    lines.push("  initial begin");
    for (const { time, value } of signal.entries) {
      lines.push(`    ${time > previousTime ? `#${time - previousTime} ` : ""}drive_${index} = ${signal.bits}'b${value};`);
      previousTime = time;
    }
    lines.push("  end");
  }
  lines.push("  initial begin", `    $dumpfile(${JSON.stringify(model.source + ".winc-tb.vcd")});`, "    $dumpvars(0, winc_stimulus_tb);",
    `    #${model.duration} $finish;`, "  end", "endmodule", "");
  replaceText(output, lines.join("\n"), previous);
  return output;
}
