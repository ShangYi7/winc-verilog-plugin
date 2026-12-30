import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { collectDiagnostics } from "./diagnostics.mjs";
import { parseVcd, readVcd } from "./waveform-data.mjs";
import { saveView } from "./waveform-settings.mjs";
import { copyRange, listModules, pasteRange, validateMonitoring, applyStimulus, createStimulus, exportTestbench, importInputTracks, IDENTIFIER, integer, loadStimulus, MAX_TIME, parseParameterOverrides, saveStimulus, TRACKS } from "./stimulus-model.mjs";
import { adjustRange, drawFrame, timelineLayout, valueAt, zoom } from "./waveform-view.mjs";

const execute = promisify(execFile);
const PAGE = "stimulus";
const MODES = ["clock", "count", "random", "value", "invert"];
const labels = ["時脈", "計數", "亂數", "自訂值", "反相"];
const button = (id, text) => ({ type: "button", id, text });
function expectedBits(input) {
  const value = input.trim().toLowerCase();
  if (/^0x[0-9a-f]{1,16}$/.test(value)) return BigInt(value).toString(2);
  return value.startsWith("0b") ? value.slice(2) : value;
}
const parameterText = (model) => Object.entries(model.parameters ?? {}).map(([name, value]) => name + "=" + value).join(", ");
const text = (value) => ({ type: "text", text: value });
const row = (children) => ({ type: "box", direction: "row", children });

/**
 * 處理刺激分頁的狀態和 Winc 事件。模擬結果仍交給原本的 VCD 分頁。
 * @param {function(object): void} send Winc 訊息傳送函式
 * @returns {function(object): boolean} 若訊息由刺激分頁處理，回傳 true
 */
export function stimulusPage(send) {
  const tabs = new Map();
  const running = new Set();
  const notify = (method, params) => send({ method, params });
  const response = (id, result) => send({ id, result });

  function load(state) {
    try {
      const { contents, model } = loadStimulus(state.path);
      state.baseline = contents;
      state.model = model;
      state.fields = {
        module: model.module, duration: String(model.duration), grid: String(model.grid),
        parameters: parameterText(model), repeats: "2", jump: "0", checkName: "", checkTime: "0", checkValue: "",
        name: "", bits: "1", start: "0", stop: String(model.duration),
        period: "20", duty: "50", offset: "0", initial: "0", increment: "1",
        interval: String(model.grid), value: "0x0",
      };
      state.view = { trace: { end: model.duration }, start: 0, stop: model.duration };
      state.clipboard = null;
      state.results = [];
      state.diagnostics = [];
      state.picker = null;
      state.selected = 0;
      state.mode = 0;
      state.panel = null;
      state.cursor = null;
      state.anchor = null;
      state.undo = [];
      state.redo = [];
      state.snap = true;
      state.notice = "";
    } catch (error) {
      state.model = null;
      state.notice = error.message;
    }
  }

  function render(tab, state) {
    const nodes = [{ type: "heading", text: state.model ? `${state.model.module}   /   模擬刺激` : "模擬刺激" }];
    if (!state.model) {
      nodes.push(text(state.notice), button("reload", "重新讀取"));
      notify("winc/render", { page: PAGE, tab, wide: true, nodes });
      return;
    }
    const field = (id, label) => row([
      text(label),
      { type: "input", id, value: state.fields[id], placeholder: label },
    ]);
    const { model } = state;
    const hasTracks = model.signals.length > 0;
    const panel = (id, label) => button(id, state.panel === id ? "收合" : label);
    nodes.push(row([
      button("save", "儲存"), button("undo", "復原"), button("redo", "重做"),
      panel("settings", "時間設定"), button("export", "產生 testbench"),
      button("simulate", running.has(state.path) ? "模擬中…" : "執行模擬"),
      panel("checks", "輸出驗證"),
    ]));
    if (state.panel === "checks") {
      nodes.push(row([field("checkName", "輸出訊號"), field("checkTime", "時間 (ns)"), field("checkValue", "預期值（如 1010 或 0xA）")]));
      nodes.push(button("add-check", "加入預期值"));
      for (const [index, check] of (model.checks ?? []).entries()) {
        nodes.push(row([text(check.name + " @ " + check.time + " ns = " + check.value.toUpperCase()), button("remove-check:" + index, "移除")]));
      }
    }
    if (state.panel === "ports" && state.picker) {
      const picker = state.picker;
      nodes.push({ type: "select", id: "module-choice", kind: "dropdown", options: picker.modules, value: picker.modules.indexOf(picker.module) });
      nodes.push(row([button("pick-prev", "上一頁"), text((picker.offset + 1) + " / " + Math.max(1, picker.ports.length)), button("pick-next", "下一頁")]));
      for (const port of picker.ports.slice(picker.offset, picker.offset + 8)) {
        nodes.push(button("port:" + port.name, (picker.chosen.has(port.name) ? "☑ " : "☐ ") + port.name + (port.direction === "input" ? "（輸入）" : "（監看）")));
      }
      nodes.push(button("apply-ports", "套用選取訊號"));
    }
    if (state.panel === "settings") {
      nodes.push(row([field("module", "待測模組"), field("duration", "結束時間 (ns)"), field("grid", "格線間距 (ns)")]));
      nodes.push(field("parameters", "參數覆寫（例如 WIDTH=8）"));
      nodes.push(button("timing", "套用設定"));
    }
    if (hasTracks) {
      nodes.push(row([
        panel("new", "＋ 新增訊號"), panel("manage", "管理軌道"), button("ports", "挑選模組訊號"),
        button("snap", state.snap ? `吸附 · ${model.grid} ns` : "吸附已關閉"),
      ]));
      if (state.panel === "manage") nodes.push(row([
        { type: "select", id: "track", kind: "dropdown", value: state.selected,
          options: model.signals.map(signal => `${signal.name} [${signal.bits}]`) },
        button("up", "上移"), button("down", "下移"), button("remove", "移除軌道"),
      ]));
    }
    if (!hasTracks) nodes.push(text("加入第一個輸入訊號，例如 clk、reset 或 data。"), button("ports", "挑選模組訊號"));
    if (!hasTracks || state.panel === "new") {
      nodes.push(button("import", "從模組匯入輸入埠"));
      nodes.push(row([field("name", "訊號名稱"), field("bits", "位元寬度"), button("add", "加入軌道")]));
    }
    if (hasTracks) {
      nodes.push(row([button("zoom-in", "放大"), button("zoom-out", "縮小"), button("left", "往左"), button("right", "往右"), button("fit", "全覽"), panel("jump", "跳到時間")]));
      if (state.panel === "jump") nodes.push(row([field("jump", "時間 (ns)"), button("go", "跳轉")]));
      nodes.push({
        type: "canvas", version: 1, id: "stimulus-timeline", label: "在時間軸拖曳選擇區間",
        height: Math.min(264, 36 + Math.max(108, model.signals.length * 58)), formats: ["rgbaBase64"],
      });
      const active = model.signals[state.selected];
      const span = Number(state.fields.stop) - Number(state.fields.start);
      const range = Number.isInteger(span) && span > 0 && Number(state.fields.start) >= 0 && Number(state.fields.stop) <= model.duration
        ? `${state.fields.start} – ${state.fields.stop} ns   │   Δ ${span} ns` : "請確認起點與終點";
      nodes.push(text(`${active.name}   ·   ${active.bits} bit   │   ${range}`));
      nodes.push(row([button("0", "填 0"), button("1", "填 1"), button("x", "填 X"), button("z", "填 Z"),
        button("all", "全段"), panel("range", "指定區間"), panel("clipboard", "複製與貼上")]));
      if (state.panel === "clipboard") nodes.push(row([button("copy", "複製選取"), button("paste", "貼到起點"), field("repeats", "次數"), button("repeat", "重複貼上")]));
      if (state.panel === "range") nodes.push(row([field("start", "起點 (ns)"), field("stop", "終點 (ns)")]));
      nodes.push(row([
        { type: "select", id: "mode", kind: "dropdown", options: labels, value: state.mode },
        button("apply", "套用至區間"),
      ]));
      const mode = MODES[state.mode];
      if (mode === "clock") nodes.push(row([field("period", "週期 ns"), field("duty", "高電位 %"), field("offset", "延遲 ns")]));
      else if (mode === "count") nodes.push(row([field("initial", "起始值"), field("increment", "步進"), field("interval", "間距 ns")]));
      else if (mode === "random") nodes.push(row([field("initial", "亂數種子"), field("interval", "間距 ns")]));
      else if (mode === "value") nodes.push(field("value", "填入數值"));
    }
    if (state.notice) nodes.push(text(state.notice));
    for (const item of state.diagnostics) {
      nodes.push(text(basename(item.path) + " · 第 " + item.line + " 行　" + item.message.slice(0, 320)));
    }
    for (const result of (state.results ?? []).filter(item => !item.pass)) nodes.push(text("未通過 · " + result.message));
    notify("winc/render", { page: PAGE, tab, wide: true, nodes });
  }

  function redraw(tab, state) {
    if (state.model?.signals.length) notify("winc/redrawCanvas", { page: PAGE, tab, id: "stimulus-timeline" });
  }

  function dirty(tab, value = true) {
    notify("winc/setDirty", { page: PAGE, tab, dirty: value });
  }

  function syncFields(tab, state, before) {
    for (const [id, value] of Object.entries(state.fields ?? {})) {
      if (before[id] !== value) notify("winc/setInput", { page: PAGE, tab, id, value });
    }
  }

  function change(tab, state, model) {
    state.undo.push({ model: state.model, selected: state.selected });
    if (state.undo.length > 30) state.undo.shift();
    state.redo.length = 0;
    state.results = [];
    state.model = model;
    fitDuration(state);
    dirty(tab);
  }

  function save(tab, state) {
    if (!state.model) throw new Error("刺激檔尚未載入。");
    state.baseline = saveStimulus(state.path, state.model, state.baseline);
    dirty(tab, false);
    state.notice = "已儲存刺激檔。";
  }

  function fitDuration(state) {
    const view = state.view;
    view.trace.end = state.model.duration;
    adjustRange(view, view.start, view.stop - view.start);
  }

  function pickModule(state, name) {
    const modules = listModules(state.path, state.model);
    const module = name ?? (modules.includes(state.model.module) ? state.model.module : modules[0]);
    if (!module || !modules.includes(module)) throw new Error("來源檔沒有可選的模組。");
    const model = module === state.model.module ? state.model : { ...state.model, module, parameters: {}, signals: [] };
    const ports = [];
    importInputTracks(state.path, model, true, null, ports);
    const chosen = new Set([...model.signals.map(signal => signal.name), ...(module === state.model.module ? model.watches ?? [] : [])]);
    state.picker = { modules, module, ports, chosen, offset: 0 };
    state.panel = "ports";
  }

  function publishDiagnostics() {
    const files = new Map();
    for (const state of tabs.values()) {
      for (const item of state.diagnostics ?? []) {
        if (!files.has(item.path)) files.set(item.path, []);
        const start = { line: item.line, column: item.column };
        files.get(item.path).push({
          start, end: { ...start, column: start.column + 1 },
          severity: /^warning:/i.test(item.message) ? "warning" : "error",
          message: item.message.slice(0, 1000),
        });
      }
    }
    // NOTE: 由 Winc 的問題面板跳轉，以避開 0.4.0 的插件開啟文字分頁當機。
    notify("winc/setDiagnostics", { replace: true, files: [...files].map(([path, items]) => ({ path, items })) });
  }

  async function simulate(tab, state) {
    if (running.has(state.path)) return;
    running.add(state.path);
    state.diagnostics = [];
    state.results = [];
    publishDiagnostics();
    state.notice = "正在編譯並執行模擬。";
    render(tab, state);
    try {
      const model = state.model;
      const name = "winc-wave-" + randomUUID() + ".vcd";
      const source = exportTestbench(state.path, model, name);
      const runner = fileURLToPath(new URL("./run-testbench.mjs", import.meta.url));
      const { stdout, stderr } = await execute(process.execPath, [runner, source, "--stimulus"], { windowsHide: true, timeout: 65000, maxBuffer: 2 * 1024 * 1024 });
      state.diagnostics = collectDiagnostics([stderr, stdout].filter(Boolean).join("\n"), dirname(source));
      const path = join(dirname(source), name);
      const trace = parseVcd(readVcd(path));
      const scale = /^(1|10|100)(s|ms|us|ns|ps|fs)$/.exec(trace.timescale);
      const ticksPerNs = scale ? ({ s: 1e-9, ms: 1e-6, us: 1e-3, ns: 1, ps: 1e3, fs: 1e6 })[scale[2]] / Number(scale[1]) : 0;
      const signalFor = (name) => trace.signals.find(signal =>
        signal.name.replace(/\[[^\]]*\]$/, "") === "winc_stimulus_tb.dut." + name);
      const results = (model.checks ?? []).map(({ name, time, value }) => {
        const signal = signalFor(name);
        const tick = time * ticksPerNs;
        const actual = signal && ticksPerNs && Number.isSafeInteger(tick) && tick <= trace.end && signal.entries.length
          ? valueAt(signal, tick).toLowerCase() : "無資料";
        const expected = signal && value.length <= signal.bits ? value.padStart(signal.bits, value[0] === "x" || value[0] === "z" ? value[0] : "0") : value;
        return { pass: actual === expected, tick, message: name + " @ " + time + " ns，預期 " + expected + "，讀到 " + actual };
      });
      const failed = results.find(result => !result.pass);
      const watched = [...new Set([...(model.watches ?? []), ...(model.checks ?? []).map(check => check.name)])]
        .map(signalFor).filter(Boolean);
      if (watched.length || failed) {
        const visible = [...new Set([...watched, ...trace.signals])].slice(0, 8);
        saveView({ path, trace, selected: new Set(visible.map(signal => trace.signals.indexOf(signal))),
          start: 0, stop: trace.end, cursor: failed?.tick ?? null, cursorB: null, radix: "bin", grid: true, snap: true });
      }
      if (tabs.get(tab) !== state) return;
      if (state.model !== model) {
        state.notice = "模擬已完成，結果對應執行時的刺激設定。";
        notify("winc/openFile", { path });
        return;
      }
      state.notice = results.length ? "模擬完成，" + results.filter(result => result.pass).length + "/" + results.length + " 項通過。" : "模擬完成。";
      state.results = results;
      notify("winc/openFile", { path });
    } catch (error) {
      const output = [error.stderr, error.stdout].filter(Boolean).join("\n");
      state.diagnostics = collectDiagnostics(output, dirname(state.path));
      state.notice = state.diagnostics.length ? "模擬失敗。可從 Winc「問題」面板跳到原始碼。" : String(output.trim() || error.message).slice(0, 1800);
    } finally {
      running.delete(state.path);
      publishDiagnostics();
      if (tabs.get(tab) === state) render(tab, state);
    }
  }

  function click(tab, state, id) {
    const before = { ...state.fields };
    state.notice = "";
    try {
      const { model, fields, selected } = state;
      if (id === "reload") load(state);
      else if (id === "simulate") { void simulate(tab, state); return; }
      else if (id === "ports") pickModule(state);
      else if (id === "pick-prev" || id === "pick-next") {
        const { picker } = state;
        picker.offset = Math.max(0, Math.min(Math.floor(Math.max(0, picker.ports.length - 1) / 8) * 8, picker.offset + (id === "pick-next" ? 8 : -8)));
      } else if (id.startsWith("port:")) {
        const name = id.slice(5);
        if (state.picker?.ports.some(port => port.name === name)) {
          if (state.picker.chosen.has(name)) state.picker.chosen.delete(name);
          else state.picker.chosen.add(name);
        }
      } else if (id === "apply-ports") {
        const { picker } = state;
        const same = picker.module === model.module;
        if (!same && model.signals.length) throw new Error("請先移除原模組的軌道，再切換模組。");
        const updated = same ? model : { ...model, module: picker.module, parameters: {}, checks: [] };
        const watches = picker.ports.filter(port => port.direction !== "input" && picker.chosen.has(port.name)).map(port => port.name);
        const signals = importInputTracks(state.path, updated, false, picker.chosen);
        validateMonitoring({ ...updated, watches });
        change(tab, state, { ...updated, signals, watches });
        fields.module = updated.module;
        fields.parameters = parameterText(updated);
        state.panel = null;
      } else if (id === "add-check" || id.startsWith("remove-check:")) {
        const checks = [...(model.checks ?? [])];
        if (id === "add-check") checks.push({ name: fields.checkName.trim(), time: integer(fields.checkTime, "驗證時間", 0, model.duration), value: expectedBits(fields.checkValue) });
        else checks.splice(integer(id.slice(13), "驗證項目", 0, checks.length - 1), 1);
        validateMonitoring({ ...model, checks });
        change(tab, state, { ...model, checks });
      } else if (["zoom-in", "zoom-out", "left", "right", "fit", "go"].includes(id)) {
        const view = state.view;
        const span = view.stop - view.start;
        if (id === "zoom-in" || id === "zoom-out") zoom(view, id === "zoom-in" ? 0.5 : 2, (view.start + view.stop) / 2);
        else if (id === "fit") adjustRange(view, 0, model.duration);
        else if (id === "go") adjustRange(view, integer(fields.jump, "跳轉時間", 0, model.duration) - span / 2, span);
        else adjustRange(view, view.start + (id === "left" ? -1 : 1) * Math.max(1, Math.round(span / 2)), span);
      } else if (["copy", "paste", "repeat"].includes(id)) {
        const start = integer(fields.start, "起點", 0, model.duration);
        if (id === "copy") {
          state.clipboard = copyRange(model.signals[selected], start, integer(fields.stop, "終點", 0, model.duration));
          state.notice = "已複製 " + state.clipboard.duration + " ns。";
        } else {
          const repeats = id === "repeat" ? integer(fields.repeats, "次數", 1, 1000) : 1;
          change(tab, state, { ...model, signals: pasteRange(model, selected, start, state.clipboard, repeats) });
        }
      }
      else if (["new", "settings", "manage", "range", "checks", "clipboard", "jump"].includes(id)) state.panel = state.panel === id ? null : id;
      else if (id === "save") save(tab, state);
      else if (id === "export") {
        if (running.has(state.path)) throw new Error("請等模擬完成後再匯出。");
        const path = exportTestbench(state.path, model);
        notify("winc/openFile", { path });
        state.notice = "已產生 testbench。可從指令面板執行「Verilog：執行目前的 testbench」。";
      } else if (id === "undo" || id === "redo") {
        const from = id === "undo" ? state.undo : state.redo;
        const to = id === "undo" ? state.redo : state.undo;
        const previous = from.pop();
        if (previous) {
          to.push({ model, selected });
          state.results = [];
          state.model = previous.model;
          fitDuration(state);
          state.selected = previous.selected;
          Object.assign(fields, {
            module: previous.model.module, duration: String(previous.model.duration), grid: String(previous.model.grid),
            parameters: parameterText(previous.model), start: "0", stop: String(previous.model.duration),
          });
          dirty(tab);
        } else state.notice = id === "undo" ? "沒有可復原的操作。" : "沒有可重做的操作。";
      } else if (id === "timing") {
        const name = fields.module.trim();
        if (!IDENTIFIER.test(name)) throw new Error("請輸入有效的待測模組名稱。");
        const duration = integer(fields.duration, "結束時間", 1, MAX_TIME);
        const grid = integer(fields.grid, "格線間距", 1, duration);
        const signals = model.signals.map((signal) => ({ ...signal, entries: signal.entries.filter(({ time }) => time < duration) }));
        const parameters = parseParameterOverrides(fields.parameters);
        const updated = { ...model, module: name, duration, grid, signals, parameters };
        if (Object.keys(parameters).length || (name === model.module && Object.keys(model.parameters ?? {}).length)) {
          importInputTracks(state.path, updated, true);
        }
        validateMonitoring(updated);
        change(tab, state, updated);
        fields.parameters = parameterText(updated);
        fields.start = "0";
        fields.stop = String(duration);
        state.cursor = null;
        state.panel = null;
      } else if (id === "import") {
        const signals = importInputTracks(state.path, model);
        const added = signals.length - model.signals.length;
        if (added) {
          change(tab, state, { ...model, signals });
          state.selected = model.signals.length;
          state.panel = null;
        }
        state.notice = added ? "已匯入 " + added + " 條輸入訊號。" : "沒有可新增的輸入訊號。";
      } else if (id === "add") {
        const name = fields.name.trim();
        if (!IDENTIFIER.test(name)) throw new Error("請輸入有效的訊號名稱。");
        if (model.signals.some((signal) => signal.name === name)) throw new Error("已存在同名訊號。");
        if (model.signals.length === TRACKS) throw new Error(`最多可新增 ${TRACKS} 條軌道。`);
        const bits = integer(fields.bits, "位寬", 1, 64);
        change(tab, state, { ...model, signals: [...model.signals, { name, bits, entries: [{ time: 0, value: "0".repeat(bits) }] }] });
        state.selected = model.signals.length;
        fields.name = "";
        state.panel = null;
      } else if (id === "remove") {
        change(tab, state, { ...model, signals: model.signals.filter((_, index) => index !== selected) });
        state.selected = Math.max(0, Math.min(selected, state.model.signals.length - 1));
      } else if (id === "up" || id === "down") {
        const target = selected + (id === "up" ? -1 : 1);
        if (target < 0 || target >= model.signals.length) return;
        const signals = [...model.signals];
        [signals[target], signals[selected]] = [signals[selected], signals[target]];
        change(tab, state, { ...model, signals });
        state.selected = target;
      } else if (id === "snap") state.snap = !state.snap;
      else if (id === "all") {
        fields.start = "0";
        fields.stop = String(model.duration);
      } else if (id === "apply" || ["0", "1", "x", "z"].includes(id)) {
        const start = integer(fields.start, "起點", 0, model.duration);
        const stop = integer(fields.stop, "終點", 0, model.duration);
        const mode = id === "apply" ? MODES[state.mode] : id;
        const signals = applyStimulus(model, selected, start, stop, mode, fields);
        change(tab, state, { ...model, signals });
      } else return;
    } catch (error) {
      state.notice = error.message;
    }
    render(tab, state);
    syncFields(tab, state, before);
    redraw(tab, state);
  }

  function canvas(id, params, state) {
    const { width, height, scale, tab } = params;
    if (!validFrame(width, height, scale)) {
      send({ id, error: { code: -32602, message: "畫布尺寸超過預覽範圍。" } });
      return;
    }
    let selected = false;
    const before = { ...state.fields };
    const { duration, grid, signals } = state.model;
    for (const event of params.events ?? []) {
      if (!Number.isFinite(event.x)) continue;
      const { left, top, span } = timelineLayout(width, height);
      const time = Math.round(state.view.start + (state.view.stop - state.view.start) * Math.max(0, Math.min(1, (event.x * scale - left) / span)));
      const position = state.snap ? Math.min(duration, Math.round(time / grid) * grid) : time;
      if (event.type === "down" && event.button === "left") {
        if (!Number.isFinite(event.y) || event.y * scale < top) continue;
        state.selected = Math.max(0, Math.min(signals.length - 1, Math.floor((event.y * scale - top) * signals.length / (height - top))));
        selected = true;
        // NOTE: 點選名稱只切換軌道，保留原本選取的時間區間。
        if (event.x * scale < left) continue;
        state.anchor = position;
        state.cursor = position;

      } else if (event.type === "move" && state.anchor !== null) {
        state.cursor = position;
      } else if (event.type === "up" && state.anchor !== null) {
        const start = Math.min(position, state.anchor);
        const stop = Math.max(position, state.anchor);
        state.fields.start = String(start === stop && start === duration ? Math.max(0, start - grid) : start);
        state.fields.stop = String(start === stop ? Math.min(duration, stop + grid) : stop);
        state.cursor = position;
        state.anchor = null;
        selected = true;
      }
    }
    const first = Number(state.fields.start);
    const last = Number(state.fields.stop);
    const pixels = drawFrame({
      trace: { signals }, selected: new Set(signals.map((_, index) => index)),
      start: state.view.start, stop: state.view.stop, cursor: state.anchor ?? first, cursorB: state.anchor === null ? last : state.cursor,
      grid: true, gridStep: grid, activeTrack: state.selected,
    }, width, height);
    response(id, { width, height, data: pixels.toString("base64") });
    if (selected) {
      render(tab, state);
      syncFields(tab, state, before);
    }
  }

  return ({ method, id, params = {} }) => {
    const tab = params.tab;
    if (method === "winc/action" && params.action === "edit-stimulus") {
      try {
        notify("winc/openFile", { path: createStimulus(params.context?.path) });
      } catch (error) {
        notify("winc/notify", { message: error.message, kind: "error" });
      }
      return true;
    }
    if (method === "winc/pageOpened" && params.page === PAGE) {
      const state = { path: params.path };
      tabs.set(tab, state);
      load(state);
      render(tab, state);
      return true;
    }
    const state = tabs.get(tab);
    if (!state) return false;
    if (method === "winc/pageClosed") {
      tabs.delete(tab);
      publishDiagnostics();
    }
    else if (method === "winc/click") click(tab, state, params.id);
    else if (method === "winc/input" && state.fields && Object.hasOwn(state.fields, params.id) && typeof params.value === "string") {
      state.fields[params.id] = params.value.slice(0, 128);
      if (["start", "stop"].includes(params.id)) {
        render(tab, state);
        redraw(tab, state);
      }
    } else if (method === "winc/change" && Number.isInteger(params.value)) {
      if (params.id === "module-choice" && state.picker?.modules[params.value]) {
        try { pickModule(state, state.picker.modules[params.value]); } catch (error) { state.notice = error.message; }
      } else if (params.id === "mode" && MODES[params.value]) state.mode = params.value;
      else if (params.id === "track" && state.model?.signals[params.value]) state.selected = params.value;
      else return true;
      render(tab, state);
      redraw(tab, state);
    } else if (method === "winc/canvasFrame" && params.id === "stimulus-timeline" && state.model?.signals.length) {
      canvas(id, params, state);
    } else if (method === "winc/save" || method === "winc/revert") {
      try {
        if (method === "winc/save") save(tab, state);
        else {
          load(state);
          if (!state.model) throw new Error(state.notice);
          dirty(tab, false);
        }
        response(id, {});
        render(tab, state);
        redraw(tab, state);
      } catch (error) {
        send({ id, error: { code: -32000, message: error.message } });
      }
    } else return false;
    return true;
  };
}

export function validFrame(width, height, scale) {
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
    && width * height <= (760 << 10) / 4 && Number.isFinite(scale) && scale > 0;
}

export function timeAt(x, width, scale, start, stop) {
  const inset = Math.min(24, width / 8);
  const ratio = Math.max(0, Math.min(1, (x * scale - inset) / Math.max(1, width - inset * 2 - 1)));
  return Math.round(start + ratio * (stop - start));
}
