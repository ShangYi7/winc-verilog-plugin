import { t } from "./i18n.mjs";
import { PRECOMPILED_DUT } from "./project-settings.mjs";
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
    throw new Error(t("stim_model.integer", { label, min, max }));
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
  if (!entry.isFile() || entry.size > MAX_BYTES) throw new Error(t("stim_model.file_invalid"));
  const fd = openSync(path, "r");
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > MAX_BYTES) throw new Error(t("stim_model.file_large"));
    const bytes = Buffer.alloc(info.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const size = readSync(fd, bytes, count, bytes.length - count, null);
      if (!size) break;
      count += size;
    }
    if (count > info.size) throw new Error(t("stim_model.file_changed"));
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
  if (readText(path) !== previous) throw new Error(t("stim_model.file_conflict"));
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
  if (tokens.length > 128) throw new Error(t("stim_model.expr_long"));
  let cursor = 0;
  const checked = (value) => {
    if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647) {
      throw new Error(t("stim_model.expr_int"));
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
    throw new Error(t("stim_model.expr_supported"));
  }
  const precedence = new Map([["+", 1], ["-", 1], ["*", 2], ["/", 2], ["%", 2]]);
  function calculate(minimum) {
    let left = atom();
    while ((precedence.get(tokens[cursor]) ?? -1) >= minimum) {
      const operator = tokens[cursor++];
      const right = calculate(precedence.get(operator) + 1);
      if ((operator === "/" || operator === "%") && right === 0) throw new Error(t("stim_model.expr_zero"));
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
  if (cursor !== tokens.length) throw new Error(t("stim_model.expr_invalid"));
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

/** 將設定欄的名稱與有號十進位整數轉成可儲存的參數表。 */
export function parseParameterOverrides(text) {
  const parameters = Object.create(null);
  if (!text.trim()) return parameters;
  for (const item of text.split(",")) {
    const match = /^\s*([A-Za-z_][\w$]*)\s*=\s*(-?\d+)\s*$/.exec(item);
    if (!match || !IDENTIFIER.test(match[1]) || Object.hasOwn(parameters, match[1])) {
      throw new Error(t("stim_model.params_example"));
    }
    parameters[match[1]] = integer(match[2], match[1], -2147483648, 2147483647);
  }
  return validateOverrides(parameters);
}

function validateOverrides(parameters) {
  if (parameters === undefined) return {};
  if (!parameters || typeof parameters !== "object" || Array.isArray(parameters)) throw new Error(t("stim_model.params_format"));
  const entries = Object.entries(parameters);
  if (entries.length > 16 || entries.some(([name, value]) =>
    !IDENTIFIER.test(name) || !Number.isInteger(value) || value < -2147483648 || value > 2147483647)) {
    throw new Error(t("stim_model.params_limit"));
  }
  return parameters;
}

function parameterResolver(body, overrides) {
  const declarations = new Map();
  const values = new Map();
  const pending = new Set();
  let supportedType = false;
  let overridable = false;
  const overrideNames = new Set();
  for (const item of body.split(",")) {
    const match = /^\s*(?:(?:parameter|localparam)\s+)?(.*?)\b([A-Za-z_][\w$]*)\s*=\s*(.+)$/s.exec(item);
    if (!match) continue;
    if (/^\s*(?:parameter|localparam)\b/.test(item) || match[1].trim()) {
      supportedType = /^(?:int|integer)?$/.test(match[1].trim());
    }
    if (/^\s*parameter\b/.test(item)) overridable = true;
    if (/^\s*localparam\b/.test(item)) overridable = false;
    if (supportedType) {
      declarations.set(match[2], match[3]);
      if (overridable) overrideNames.add(match[2]);
    }
  }
  function resolve(name) {
    if (values.has(name)) return values.get(name);
    if (pending.has(name) || pending.size >= 32) throw new Error(t("stim_model.params_cycle"));
    if (!declarations.has(name)) throw new Error(t("stim_model.param_missing", { name }));
    pending.add(name);
    const value = widthConstant(declarations.get(name), resolve);
    pending.delete(name);
    values.set(name, value);
    return value;
  }
  for (const [name, value] of Object.entries(validateOverrides(overrides))) {
    if (!overrideNames.has(name)) throw new Error(t("stim_model.override_denied", { name }));
    values.set(name, value);
  }
  return resolve;
}

/**
 * 讀取同層來源檔的 ANSI 輸入埠，保留已編輯的軌道和波形。
 * @param {string} path 刺激檔路徑
 * @param {object} model 已驗證的刺激資料
 * @returns {object[]} 加入輸入埠後的軌道
 */
export function listModules(path, model) {
  return [...new Set([...moduleSource(path, model).matchAll(/\bmodule\s+([A-Za-z_][\w$]*)/g)].map((match) => match[1]).filter(name => IDENTIFIER.test(name)))];
}

function moduleSource(path, model) {
  const source = readText(join(dirname(path), model.source));
  if (source === null) throw new Error(t("stim_model.dut_missing"));
  return source
    .replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\])*"/g, " ");
}

/** 解析所選模組的 ANSI 埠，供匯入與輸出監看共用。 */
export function importInputTracks(path, model, validateOnly = false, selection = null, catalog = null) {
  const source = moduleSource(path, model);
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
  const resolve = parameterResolver(parameters, model.parameters);
  if (header === undefined) throw new Error(t("stim_model.ports_missing"));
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
      if (direction !== "input" && !catalog) continue;
      const input = /^(?:(?:wire|reg|logic|bit|signed|unsigned)\s+)*(?:\[\s*([^:\[\]]+)\s*:\s*([^:\[\]]+)\s*\]\s*)?(\w[\w$]*)$/.exec(declaration[2]);
      if (!input) throw new Error(t("stim_model.input_invalid"));
      if (catalog) {
        if (IDENTIFIER.test(input[3])) catalog.push({ name: input[3], direction });
        continue;
      }
      let high;
      let low;
      try {
        high = widthConstant(input[1] ?? "0", resolve);
        low = widthConstant(input[2] ?? "0", resolve);
      } catch (error) {
        throw new Error(t("stim_model.import_width", { name: input[3], detail: error.message }));
      }
      bits = Math.abs(high - low) + 1;
      if (!Number.isSafeInteger(high) || !Number.isSafeInteger(low) || bits > 64) throw new Error(t("stim_model.input_width"));
      name = input[3];
    }
    if (!direction) throw new Error(t("stim_model.input_direction"));
    if (catalog) {
      if (IDENTIFIER.test(name)) catalog.push({ name, direction });
      continue;
    }
    if (direction !== "input" || (selection && !selection.has(name))) continue;
    if (!IDENTIFIER.test(name)) throw new Error(t("stim_model.input_name"));
    if (names.has(name)) {
      const existing = model.signals.find((signal) => signal.name === name);
      if ((validateOnly || Object.keys(model.parameters ?? {}).length) && existing && existing.bits !== bits) {
        throw new Error(t("stim_model.changed_width", { name, bits }));
      }
      continue;
    }
    if (validateOnly) continue;
    if (signals.length >= TRACKS) throw new Error(t("stim_model.inputs_limit"));
    names.add(name);
    signals.push({ name, bits, entries: [{ time: 0, value: "0".repeat(bits) }] });
  }
  return signals;
}

export function createStimulus(source) {
  if (typeof source !== "string" || !isAbsolute(source) || !isSource(basename(source))) {
    throw new Error(t("stim_model.select_hdl"));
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
    throw new Error(t("stim_model.select_stim"));
  }
  const contents = readText(path);
  if (contents === null) throw new Error(t("stim_model.missing_stim"));
  const model = JSON.parse(contents);
  if (model?.format !== FORMAT || model.version !== 1 || !isSource(model.source)
      || typeof model.module !== "string" || (model.module && !IDENTIFIER.test(model.module))
      || !Array.isArray(model.signals) || model.signals.length > TRACKS) {
    throw new Error(t("stim_model.invalid_stim"));
  }
  validateOverrides(model.parameters);
  validateMonitoring(model);
  const duration = integer(model.duration, t("stim_model.duration"), 1, MAX_TIME);
  integer(model.grid, t("stim_model.grid"), 1, duration);
  let count = 0;
  const names = new Set();
  for (const signal of model.signals) {
    if (typeof signal?.name !== "string" || !IDENTIFIER.test(signal.name) || names.has(signal.name)
        || !Array.isArray(signal.entries) || signal.entries[0]?.time !== 0
        || ((count += signal.entries.length) > EVENTS)) throw new Error(t("stim_model.signals_invalid"));
    names.add(signal.name);
    integer(signal.bits, t("stim_model.signal_width"), 1, 64);
    let previous = -1;
    for (const entry of signal.entries) {
      if (!Number.isSafeInteger(entry?.time) || entry.time <= previous || entry.time >= duration
          || typeof entry.value !== "string" || entry.value.length !== signal.bits || !/^[01xz]+$/.test(entry.value)) {
        throw new Error(t("stim_model.edges_invalid"));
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
  if (raw.length > 80) throw new Error(t("stim_model.value_long"));
  let value;
  if (raw === "x" || raw === "z") return raw.repeat(bits);
  if (/^0b[01xz]+$/.test(raw)) value = raw.slice(2);
  else if (/^0x[0-9a-f]+$/.test(raw) || /^\d+$/.test(raw)) value = BigInt(raw).toString(2);
  else throw new Error(t("stim_model.value_invalid"));
  if (value.length > bits) throw new Error(t("stim_model.max_value_width", { bits }));
  return value.padStart(bits, /^[xz]/.test(value) ? value[0] : "0");
}

/** 複製區間的初值及轉換點，包含起點並排除終點。 */
export function copyRange(signal, start, stop) {
  if (start >= stop) throw new Error(t("stim_model.copy_range"));
  return { bits: signal.bits, duration: stop - start, entries: [
    { time: 0, value: at(signal.entries, start) },
    ...signal.entries.filter(entry => entry.time > start && entry.time < stop)
      .map(entry => ({ time: entry.time - start, value: entry.value })),
  ] };
}

export function pasteRange(model, index, start, pattern, repeats) {
  const signal = model.signals[index];
  if (!pattern || pattern.bits !== signal.bits) throw new Error(t("stim_model.copy_same_width"));
  const stop = start + pattern.duration * repeats;
  if (stop > model.duration || pattern.entries.length * repeats > EVENTS) throw new Error(t("stim_model.paste_range"));
  const entries = signal.entries.filter(entry => entry.time < start || entry.time > stop);
  for (let repeat = 0; repeat < repeats; repeat++) {
    for (const entry of pattern.entries) entries.push({ time: start + repeat * pattern.duration + entry.time, value: entry.value });
  }
  if (stop < model.duration) entries.push({ time: stop, value: at(signal.entries, stop) });
  entries.sort((a,b) => a.time - b.time);
  const signals = model.signals.map((item, position) => position === index ? { ...item, entries } : item);
  if (signals.reduce((total, item) => total + item.entries.length, 0) > EVENTS) throw new Error(t("stim_model.events_limit"));
  return signals;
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
  if (start >= stop || start < 0 || stop > model.duration) throw new Error(t("stim_model.range"));
  const signal = model.signals[index];
  if (!signal) throw new Error(t("stim_model.select_signal"));
  const changes = [];
  const add = (time, value) => {
    if (time >= stop) return;
    if (changes.length >= EVENTS) throw new Error(t("stim_model.events_range"));
    changes.push({ time, value });
  };
  const bits = signal.bits;
  const binary = (value) => BigInt.asUintN(bits, value).toString(2).padStart(bits, "0");
  if (mode === "clock") {
    if (bits !== 1) throw new Error(t("stim_model.clock_width"));
    const period = integer(fields.period, t("stim_model.period"), 2, MAX_TIME);
    const duty = integer(fields.duty, t("stim_model.high"), 1, 99);
    const high = Math.round(period * duty / 100);
    if (high < 1 || high >= period) throw new Error(t("stim_model.pulse"));
    const offset = integer(fields.offset, t("stim_model.delay"), 0, period - 1);
    if (offset) add(start, "0");
    for (let time = start + offset; time < stop; time += period) {
      add(time, "1");
      add(time + high, "0");
    }
  } else if (mode === "count" || mode === "random") {
    const interval = integer(fields.interval, t("stim_model.interval"), 1, MAX_TIME);
    let value = BigInt(integer(fields.initial, mode === "count" ? t("stim_model.initial") : t("stim_model.seed"), 0, 0xffffffff));
    const increment = mode === "count" ? BigInt(integer(fields.increment, t("stim_model.increment"), -0x7fffffff, 0x7fffffff)) : 0n;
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
  if (signals.reduce((total, item) => total + item.entries.length, 0) > EVENTS) throw new Error(t("stim_model.events_limit"));
  return signals;
}

/**
 * 產生可交給現有 Icarus 指令執行的測試模組。
 * @param {string} path 刺激檔路徑
 * @param {object} model 驗證後的刺激
 * @returns {string} testbench 檔案路徑
 */
export function validateMonitoring(model) {
  const { watches = [], checks = [] } = model;
  if (!Array.isArray(watches) || watches.length > 32 || watches.some(name => !IDENTIFIER.test(name))
      || !Array.isArray(checks) || checks.length > 32 || checks.some(check =>
        !check || !IDENTIFIER.test(check.name) || !Number.isInteger(check.time) || check.time < 0
        || check.time > model.duration || typeof check.value !== "string" || !/^[01xz]{1,64}$/.test(check.value))) {
    throw new Error(t("stim_model.check_invalid"));
  }
}

export function exportTestbench(path, model, outputName = model.source + ".winc-tb.vcd", temporarySource) {
  if (!IDENTIFIER.test(model.module) || model.module === "winc_stimulus_tb") throw new Error(t("stim_model.dut_invalid"));
  if (!model.signals.length) throw new Error(t("stim_model.input_required"));
  const output = temporarySource ?? join(dirname(path), `${model.source}.winc-tb.sv`);
  const previous = temporarySource ? null : readText(output);
  if (previous !== null && !previous.startsWith(TB_HEADER)) throw new Error(t("stim_model.tb_conflict"));
  const lines = [TB_HEADER, "`timescale 1ns/1ns", "`ifndef " + PRECOMPILED_DUT, "`include " + JSON.stringify(model.source), "`endif", "", "module winc_stimulus_tb;"];
  for (const [index, signal] of model.signals.entries()) {
    lines.push(`  reg ${signal.bits > 1 ? `[${signal.bits - 1}:0] ` : ""}drive_${index};`);
  }
  const overrides = Object.entries(validateOverrides(model.parameters));
  if (overrides.length) importInputTracks(path, model, true);
  const assignments = overrides.map(([name, value]) => "." + name + "(" + value + ")");
  const parameterList = assignments.length ? "#(" + assignments.join(", ") + ") " : "";
  lines.push("  \\" + model.module + " " + parameterList + "dut (");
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
  lines.push("  initial begin", `    $dumpfile(${JSON.stringify(outputName)});`, "    $dumpvars(0, winc_stimulus_tb);",
    `    #${model.duration} $finish;`, "  end", "endmodule", "");
  replaceText(output, lines.join("\n"), previous);
  return output;
}
