import { t } from "./i18n.mjs";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
const modeKeys = ["stim.clock", "stim.count", "stim.random", "stim.custom_value", "stim.invert"];
const button = (id, text) => ({ type: "button", id, text });
function expectedBits(input) {
  const value = input.trim().toLowerCase();
  if (/^0x[0-9a-f]{1,16}$/.test(value)) return BigInt(value).toString(2);
  return value.startsWith("0b") ? value.slice(2) : value;
}
const parameterText = (model) => Object.entries(model.parameters ?? {}).map(([name, value]) => name + "=" + value).join(", ");
const text = (value) => ({ type: "text", text: value });
const row = (children) => ({ type: "box", direction: "row", children });

const stat = (file) => lstatSync(file, { bigint: true, throwIfNoEntry: false });
const folderStamp = (info) => info?.isDirectory() ? [info.dev, info.ino, info.birthtimeNs].join(":") : null;
const fileStamp = (info) => info?.isFile() ? [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":") : null;

function removeGeneratedFiles(directory, owner, files) {
  if (!owner || folderStamp(stat(directory)) !== owner) return;
  for (const [file, identity] of files) {
    // 只刪除執行時記錄的原檔；若檔案已經被替換、編輯或另存，就保留它。
    if (identity && fileStamp(stat(file)) === identity) unlinkSync(file);
  }
  try { rmdirSync(directory); }
  catch (error) { if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) throw error; }
}

function processEnded(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1 || pid === process.pid) return false;
  try { process.kill(pid, 0); }
  catch (error) { return error.code === "ESRCH"; }
  return false;
}

function simulationFolder(path) {
  const directory = mkdtempSync(join(dirname(path), ".winc-stimulus-"));
  const owner = folderStamp(stat(directory));
  const files = new Map();
  const sourceKey = createHash("sha256").update(process.platform === "win32" ? path.toLowerCase() : path).digest("hex");
  const receipts = join(tmpdir(), "winc-verilog-stimulus", sourceKey);
  const receipt = join(receipts, basename(directory) + ".json");
  let receiptStamp;
  return {
    directory,
    remember(file) {
      const identity = fileStamp(stat(file));
      if (identity) files.set(file, identity);
    },
    retain(waveFiles) {
      // Winc 可直接終止主程序。下次成功模擬可以用系統暫存區留下的檔案身分安全清理。
      mkdirSync(receipts, { recursive: true, mode: 0o700 });
      const waves = Object.fromEntries(waveFiles.filter((file) => files.has(file))
        .map((file) => [basename(file), files.get(file)]));
      writeFileSync(receipt, JSON.stringify({ pid: process.pid, owner, waves }), { flag: "wx", mode: 0o600 });
      receiptStamp = fileStamp(stat(receipt));
      for (const entry of readdirSync(receipts)) {
        if (!/^\.winc-stimulus-[a-zA-Z0-9]{6}\.json$/.test(entry) || entry === basename(receipt)) continue;
        const prior = join(receipts, entry);
        try {
          const info = stat(prior);
          if (!info?.isFile() || info.size > 4096n) continue;
          const saved = JSON.parse(readFileSync(prior, "utf8"));
          if (!processEnded(saved.pid)) continue;
          const previous = join(dirname(path), entry.slice(0, -".json".length));
          const known = ["wave.vcd", "wave.vcd.winc-view.json"];
          removeGeneratedFiles(previous, saved.owner, known.map((name) => [join(previous, name), saved.waves?.[name]]));
          if (fileStamp(stat(prior)) === fileStamp(info)) unlinkSync(prior);
        } catch (error) {
          process.stderr.write(error.message + "\n");
        }
      }
    },
    clean(keep = []) {
      const removable = [...files].filter(([file]) => !keep.includes(file));
      removeGeneratedFiles(directory, owner, removable);
      for (const [file] of removable) files.delete(file);
      if (!keep.length && receiptStamp && fileStamp(stat(receipt)) === receiptStamp) {
        unlinkSync(receipt);
        try { rmdirSync(receipts); }
        catch (error) { if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) throw error; }
      }
    },
  };
}

/**
 * 處理刺激分頁的狀態和 Winc 事件。模擬結果仍交給原本的 VCD 分頁。
 * @param {function(object): void} send Winc 訊息傳送函式
 */
export function stimulusPage(send) {
  const tabs = new Map();
  const running = new Set();
  const lastWaves = new Map();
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
      updateDiagnostics(state, []);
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
    const nodes = [{ type: "heading", text: state.model ? `${state.model.module}   /   ${t("stim.heading")}` : t("stim.heading") }];
    if (!state.model) {
      nodes.push(text(state.notice), button("reload", t("stim.reload")));
      notify("winc/render", { page: PAGE, tab, wide: true, nodes });
      return;
    }
    const field = (id, label) => row([
      text(label),
      { type: "input", id, value: state.fields[id], placeholder: label },
    ]);
    const { model } = state;
    const hasTracks = model.signals.length > 0;
    const panel = (id, label) => button(id, state.panel === id ? t("stim.collapse") : label);
    nodes.push(row([
      button("save", t("stim.save")), button("undo", t("stim.undo")), button("redo", t("stim.redo")),
      panel("settings", t("stim.timing")), button("export", t("stim.export")),
      button("simulate", running.has(state.path) ? t("stim.running") : t("stim.simulate")),
      panel("checks", t("stim.checks")),
    ]));
    if (state.panel === "checks") {
      nodes.push(row([field("checkName", t("stim.output")), field("checkTime", t("stim.time_ns")), field("checkValue", t("stim.expected_value"))]));
      nodes.push(button("add-check", t("stim.add_check")));
      for (const [index, check] of (model.checks ?? []).entries()) {
        nodes.push(row([text(check.name + " @ " + check.time + " ns = " + check.value.toUpperCase()), button("remove-check:" + index, t("stim.remove"))]));
      }
    }
    if (state.panel === "ports" && state.picker) {
      const picker = state.picker;
      nodes.push({ type: "select", id: "module-choice", kind: "dropdown", options: picker.modules, value: picker.modules.indexOf(picker.module) });
      nodes.push(row([button("pick-prev", t("stim.prev")), text((picker.offset + 1) + " / " + Math.max(1, picker.ports.length)), button("pick-next", t("stim.next"))]));
      for (const port of picker.ports.slice(picker.offset, picker.offset + 8)) {
        nodes.push(button("port:" + port.name, (picker.chosen.has(port.name) ? "☑ " : "☐ ") + port.name + (port.direction === "input" ? t("stim.input") : t("stim.watch"))));
      }
      nodes.push(button("apply-ports", t("stim.apply_ports")));
    }
    if (state.panel === "settings") {
      nodes.push(row([field("module", t("stim.dut")), field("duration", t("stim.duration_ns")), field("grid", t("stim.grid_ns"))]));
      nodes.push(field("parameters", t("stim.parameters")));
      nodes.push(button("timing", t("stim.apply_settings")));
    }
    if (hasTracks) {
      nodes.push(row([
        panel("new", t("stim.new_signal")), panel("manage", t("stim.manage")), button("ports", t("stim.pick_ports")),
        button("snap", state.snap ? t("stim.snap", { grid: model.grid }) : t("stim.snap_off")),
      ]));
      if (state.panel === "manage") nodes.push(row([
        { type: "select", id: "track", kind: "dropdown", value: state.selected,
          options: model.signals.map(signal => `${signal.name} [${signal.bits}]`) },
        button("up", t("stim.move_up")), button("down", t("stim.move_down")), button("remove", t("stim.remove_track")),
      ]));
    }
    if (!hasTracks) nodes.push(text(t("stim.add_first")), button("ports", t("stim.pick_ports")));
    if (!hasTracks || state.panel === "new") {
      nodes.push(button("import", t("stim.import_ports")));
      nodes.push(row([field("name", t("stim.signal")), field("bits", t("stim.bits")), button("add", t("stim.add_track"))]));
    }
    if (hasTracks) {
      nodes.push(row([button("zoom-in", t("stim.zoom_in")), button("zoom-out", t("stim.zoom_out")), button("left", t("stim.left")), button("right", t("stim.right")), button("fit", t("stim.fit")), panel("jump", t("stim.jump_time"))]));
      if (state.panel === "jump") nodes.push(row([field("jump", t("stim.time_ns")), button("go", t("stim.go"))]));
      nodes.push({
        type: "canvas", version: 1, id: "stimulus-timeline", label: t("stim.canvas"),
        height: Math.min(264, 36 + Math.max(108, model.signals.length * 58)), formats: ["rgbaBase64"],
      });
      const active = model.signals[state.selected];
      const span = Number(state.fields.stop) - Number(state.fields.start);
      const range = Number.isInteger(span) && span > 0 && Number(state.fields.start) >= 0 && Number(state.fields.stop) <= model.duration
        ? `${state.fields.start} – ${state.fields.stop} ns   │   Δ ${span} ns` : t("stim.range_invalid");
      nodes.push(text(`${active.name}   ·   ${active.bits} bit   │   ${range}`));
      nodes.push(row([button("0", t("stim.fill_zero")), button("1", t("stim.fill_one")), button("x", t("stim.fill_x")), button("z", t("stim.fill_z")),
        button("all", t("stim.whole")), panel("range", t("stim.select_range")), panel("clipboard", t("stim.clipboard"))]));
      if (state.panel === "clipboard") nodes.push(row([button("copy", t("stim.copy")), button("paste", t("stim.paste")), field("repeats", t("stim.repeats")), button("repeat", t("stim.repeat"))]));
      if (state.panel === "range") nodes.push(row([field("start", t("stim.start_ns")), field("stop", t("stim.end_ns"))]));
      nodes.push(row([
        { type: "select", id: "mode", kind: "dropdown", options: modeKeys.map((key) => t(key)), value: state.mode },
        button("apply", t("stim.apply_range")),
      ]));
      const mode = MODES[state.mode];
      if (mode === "clock") nodes.push(row([field("period", t("stim.period")), field("duty", t("stim.duty")), field("offset", t("stim.offset"))]));
      else if (mode === "count") nodes.push(row([field("initial", t("stim.initial")), field("increment", t("stim.step")), field("interval", t("stim.spacing"))]));
      else if (mode === "random") nodes.push(row([field("initial", t("stim.seed")), field("interval", t("stim.spacing"))]));
      else if (mode === "value") nodes.push(field("value", t("stim.enter_value")));
    }
    if (state.notice) nodes.push(text(state.notice));
    for (const item of state.diagnostics) {
      nodes.push(text(`${basename(item.path)} · ${t("msg.line_num", { line: item.line })}  ${item.message.slice(0, 320)}`));
    }
    for (const result of (state.results ?? []).filter(item => !item.pass)) nodes.push(text(t("stim.check_failed", { detail: result.message })));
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
    if (!state.model) throw new Error(t("stim.unloaded"));
    state.baseline = saveStimulus(state.path, state.model, state.baseline);
    dirty(tab, false);
    state.notice = t("stim.saved");
  }

  function fitDuration(state) {
    const view = state.view;
    view.trace.end = state.model.duration;
    adjustRange(view, view.start, view.stop - view.start);
  }

  function pickModule(state, name) {
    const modules = listModules(state.path, state.model);
    const module = name ?? (modules.includes(state.model.module) ? state.model.module : modules[0]);
    if (!module || !modules.includes(module)) throw new Error(t("stim.no_module"));
    const model = module === state.model.module ? state.model : { ...state.model, module, parameters: {}, signals: [] };
    const ports = [];
    importInputTracks(state.path, model, true, null, ports);
    const chosen = new Set([...model.signals.map(signal => signal.name), ...(module === state.model.module ? model.watches ?? [] : [])]);
    state.picker = { modules, module, ports, chosen, offset: 0 };
    state.panel = "ports";
  }

  function updateDiagnostics(state, diagnostics) {
    const paths = new Set([...state.diagnostics, ...diagnostics].map((item) => item.path));
    state.diagnostics = diagnostics;
    if (!paths.size) return;
    const files = new Map([...paths].map((path) => [path, []]));
    for (const tab of tabs.values()) {
      for (const item of tab.diagnostics) {
        if (!files.has(item.path)) continue;
        const start = { line: item.line, column: item.column };
        files.get(item.path).push({
          start, end: { ...start, column: start.column + 1 },
          severity: /^warning:/i.test(item.message) ? "warning" : "error",
          message: item.message.slice(0, 1000),
        });
      }
    }
    // NOTE: 由 Winc 的問題面板跳轉，以避開 0.4.0 的插件開啟文字分頁當機。
    notify("winc/setDiagnostics", { replace: false, files: [...files].map(([path, items]) => ({ path, items })) });
  }

  async function simulate(tab, state) {
    if (running.has(state.path)) return;
    running.add(state.path);
    state.results = [];
    state.notice = t("stim.compiling");
    render(tab, state);
    let scratch, path, temporarySource, viewPath;
    let diagnostics = [];
    let keepWave = false;
    try {
      const model = state.model;
      const dut = join(dirname(state.path), model.source);
      scratch = simulationFolder(state.path);
      path = join(scratch.directory, "wave.vcd");
      temporarySource = join(scratch.directory, "testbench.sv");
      // VVP 保留原工作目錄供待測模組讀取相對路徑，產物則寫入各次執行專用的目錄。
      const source = exportTestbench(state.path, model, basename(scratch.directory) + "/wave.vcd", temporarySource);
      scratch.remember(source);
      const runner = fileURLToPath(new URL("./run-testbench.mjs", import.meta.url));
      const { stdout, stderr } = await execute(process.execPath, [runner, source, "--stimulus", "", dut], { windowsHide: true, timeout: 65000, maxBuffer: 2 * 1024 * 1024 });
      diagnostics = collectDiagnostics([stderr, stdout].filter(Boolean).join("\n"), dirname(state.path))
        .filter((item) => item.path !== temporarySource);
      scratch.remember(path);
      if (tabs.get(tab) !== state) return;
      const trace = parseVcd(readVcd(path));
      const scale = /^(1|10|100)(s|ms|us|ns|ps|fs)$/.exec(trace.timescale);
      const ticksPerNs = scale ? ({ s: 1e-9, ms: 1e-6, us: 1e-3, ns: 1, ps: 1e3, fs: 1e6 })[scale[2]] / Number(scale[1]) : 0;
      const signalFor = (name) => trace.signals.find(signal =>
        signal.name.replace(/\[[^\]]*\]$/, "") === "winc_stimulus_tb.dut." + name);
      const results = (model.checks ?? []).map(({ name, time, value }) => {
        const signal = signalFor(name);
        const tick = time * ticksPerNs;
        const actual = signal && ticksPerNs && Number.isSafeInteger(tick) && tick <= trace.end && signal.entries.length
          ? valueAt(signal, tick).toLowerCase() : t("stim.no_data");
        const expected = signal && value.length <= signal.bits ? value.padStart(signal.bits, value[0] === "x" || value[0] === "z" ? value[0] : "0") : value;
        return { pass: actual === expected, tick, message: t("stim.check_result", { name, time, expected, actual }) };
      });
      const failed = results.find(result => !result.pass);
      const watched = [...new Set([...(model.watches ?? []), ...(model.checks ?? []).map(check => check.name)])]
        .map(signalFor).filter(Boolean);
      if (watched.length || failed) {
        const visible = [...new Set([...watched, ...trace.signals])].slice(0, 8);
        viewPath = saveView({ path, trace, selected: new Set(visible.map(signal => trace.signals.indexOf(signal))),
          start: 0, stop: trace.end, cursor: failed?.tick ?? null, cursorB: null, radix: "bin", grid: true, snap: true });
        scratch.remember(viewPath);
      }
      lastWaves.get(state.path)?.clean();
      try { scratch.retain([path, viewPath]); }
      catch (error) { process.stderr.write(error.message + "\n"); }
      lastWaves.set(state.path, scratch);
      keepWave = true;
      if (state.model !== model) {
        state.notice = t("stim.old_results");
        notify("winc/openFile", { path });
        return;
      }
      state.notice = results.length ? t("stim.check_summary", { passed: results.filter(result => result.pass).length, total: results.length }) : t("stim.complete");
      state.results = results;
      notify("winc/openFile", { path });
    } catch (error) {
      const output = [error.stderr, error.stdout].filter(Boolean).join("\n");
      diagnostics = collectDiagnostics(output, dirname(state.path)).filter((item) => item.path !== temporarySource);
      state.notice = diagnostics.length ? t("stim.failed") : String(output.trim() || error.message).slice(0, 1800);
    } finally {
      running.delete(state.path);
      if (scratch) {
        try {
          if (path && !keepWave) scratch.remember(path);
          scratch.clean(keepWave ? [path, viewPath] : []);
        } catch (error) {
          state.notice = error.message;
        }
      }
      if (tabs.get(tab) === state) {
        updateDiagnostics(state, diagnostics);
        render(tab, state);
      }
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
        if (!same && model.signals.length) throw new Error(t("stim.remove_before_switch"));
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
        if (id === "add-check") checks.push({ name: fields.checkName.trim(), time: integer(fields.checkTime, t("stim.check_time"), 0, model.duration), value: expectedBits(fields.checkValue) });
        else checks.splice(integer(id.slice(13), t("stim.check_item"), 0, checks.length - 1), 1);
        validateMonitoring({ ...model, checks });
        change(tab, state, { ...model, checks });
      } else if (["zoom-in", "zoom-out", "left", "right", "fit", "go"].includes(id)) {
        const view = state.view;
        const span = view.stop - view.start;
        if (id === "zoom-in" || id === "zoom-out") zoom(view, id === "zoom-in" ? 0.5 : 2, (view.start + view.stop) / 2);
        else if (id === "fit") adjustRange(view, 0, model.duration);
        else if (id === "go") adjustRange(view, integer(fields.jump, t("stim.seek_time"), 0, model.duration) - span / 2, span);
        else adjustRange(view, view.start + (id === "left" ? -1 : 1) * Math.max(1, Math.round(span / 2)), span);
      } else if (["copy", "paste", "repeat"].includes(id)) {
        const start = integer(fields.start, t("stim.start"), 0, model.duration);
        if (id === "copy") {
          state.clipboard = copyRange(model.signals[selected], start, integer(fields.stop, t("stim.end"), 0, model.duration));
          state.notice = t("stim.copied", { duration: state.clipboard.duration });
        } else {
          const repeats = id === "repeat" ? integer(fields.repeats, t("stim.repeats"), 1, 1000) : 1;
          change(tab, state, { ...model, signals: pasteRange(model, selected, start, state.clipboard, repeats) });
        }
      }
      else if (["new", "settings", "manage", "range", "checks", "clipboard", "jump"].includes(id)) state.panel = state.panel === id ? null : id;
      else if (id === "save") save(tab, state);
      else if (id === "export") {
        if (running.has(state.path)) throw new Error(t("stim.wait_to_export"));
        const path = exportTestbench(state.path, model);
        notify("winc/openFile", { path });
        state.notice = t("stim.exported");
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
        } else state.notice = id === "undo" ? t("stim.no_undo") : t("stim.no_redo");
      } else if (id === "timing") {
        const name = fields.module.trim();
        if (!IDENTIFIER.test(name)) throw new Error(t("stim.invalid_dut"));
        const duration = integer(fields.duration, t("stim.duration"), 1, MAX_TIME);
        const grid = integer(fields.grid, t("stim.grid"), 1, duration);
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
        state.notice = added ? t("stim.imported", { count: added }) : t("stim.no_new_inputs");
      } else if (id === "add") {
        const name = fields.name.trim();
        if (!IDENTIFIER.test(name)) throw new Error(t("stim.invalid_name"));
        if (model.signals.some((signal) => signal.name === name)) throw new Error(t("stim.already_exists"));
        if (model.signals.length === TRACKS) throw new Error(t("stim.track_limit", { limit: TRACKS }));
        const bits = integer(fields.bits, t("stim.width"), 1, 64);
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
        const start = integer(fields.start, t("stim.start"), 0, model.duration);
        const stop = integer(fields.stop, t("stim.end"), 0, model.duration);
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
      send({ id, error: { code: -32602, message: t("msg.canvas_too_large") } });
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

  function handle({ method, id, params = {} }) {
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
      const state = { path: params.path, diagnostics: [] };
      tabs.set(tab, state);
      load(state);
      render(tab, state);
      return true;
    }
    const state = tabs.get(tab);
    if (!state) return false;
    if (method === "winc/pageClosed") {
      tabs.delete(tab);
      updateDiagnostics(state, []);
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
  }

  function dispose() {
    for (const folder of lastWaves.values()) {
      try { folder.clean(); }
      catch (error) { process.stderr.write(error.message + "\n"); }
    }
    lastWaves.clear();
  }

  return { handle, dispose };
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
