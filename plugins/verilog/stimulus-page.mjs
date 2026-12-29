import { applyStimulus, createStimulus, exportTestbench, importInputTracks, IDENTIFIER, integer, loadStimulus, MAX_TIME, saveStimulus, TRACKS } from "./stimulus-model.mjs";
import { drawFrame, timelineLayout } from "./waveform-view.mjs";

const PAGE = "stimulus";
const MODES = ["clock", "count", "random", "value", "invert"];
const labels = ["時脈", "計數", "亂數", "自訂值", "反相"];
const button = (id, text) => ({ type: "button", id, text });
const text = (value) => ({ type: "text", text: value });
const row = (children) => ({ type: "box", direction: "row", children });

/**
 * 處理刺激分頁的狀態和 Winc 事件。模擬結果仍交給原本的 VCD 分頁。
 * @param {function(object): void} send Winc 訊息傳送函式
 * @returns {function(object): boolean} 若訊息由刺激分頁處理，回傳 true
 */
export function stimulusPage(send) {
  const tabs = new Map();
  const notify = (method, params) => send({ method, params });
  const response = (id, result) => send({ id, result });

  function load(state) {
    try {
      const { contents, model } = loadStimulus(state.path);
      state.baseline = contents;
      state.model = model;
      state.fields = {
        module: model.module, duration: String(model.duration), grid: String(model.grid),
        name: "", bits: "1", start: "0", stop: String(model.duration),
        period: "20", duty: "50", offset: "0", initial: "0", increment: "1",
        interval: String(model.grid), value: "0x0",
      };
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
    ]));
    if (state.panel === "settings") {
      nodes.push(row([field("module", "待測模組"), field("duration", "結束時間 (ns)"), field("grid", "格線間距 (ns)")]));
      nodes.push(button("timing", "套用設定"));
    }
    if (hasTracks) {
      nodes.push(row([
        panel("new", "＋ 新增訊號"), panel("manage", "管理軌道"),
        button("snap", state.snap ? `吸附 · ${model.grid} ns` : "吸附已關閉"),
      ]));
      if (state.panel === "manage") nodes.push(row([
        { type: "select", id: "track", kind: "dropdown", value: state.selected,
          options: model.signals.map(signal => `${signal.name} [${signal.bits}]`) },
        button("up", "上移"), button("down", "下移"), button("remove", "移除軌道"),
      ]));
    }
    if (!hasTracks) nodes.push(text("加入第一個輸入訊號，例如 clk、reset 或 data。"));
    if (!hasTracks || state.panel === "new") {
      nodes.push(button("import", "從模組匯入輸入埠"));
      nodes.push(row([field("name", "訊號名稱"), field("bits", "位元寬度"), button("add", "加入軌道")]));
    }
    if (hasTracks) {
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
        button("all", "全段"), panel("range", "指定區間")]));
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
    state.model = model;
    dirty(tab);
  }

  function save(tab, state) {
    if (!state.model) throw new Error("刺激檔尚未載入。");
    state.baseline = saveStimulus(state.path, state.model, state.baseline);
    dirty(tab, false);
    state.notice = "已儲存刺激檔。";
  }

  function click(tab, state, id) {
    const before = { ...state.fields };
    state.notice = "";
    try {
      const { model, fields, selected } = state;
      if (id === "reload") load(state);
      else if (["new", "settings", "manage", "range"].includes(id)) state.panel = state.panel === id ? null : id;
      else if (id === "save") save(tab, state);
      else if (id === "export") {
        const path = exportTestbench(state.path, model);
        notify("winc/openFile", { path });
        state.notice = "已產生 testbench。可從指令面板執行「Verilog：執行目前的 testbench」。";
      } else if (id === "undo" || id === "redo") {
        const from = id === "undo" ? state.undo : state.redo;
        const to = id === "undo" ? state.redo : state.undo;
        const previous = from.pop();
        if (previous) {
          to.push({ model, selected });
          state.model = previous.model;
          state.selected = previous.selected;
          Object.assign(fields, {
            module: previous.model.module, duration: String(previous.model.duration), grid: String(previous.model.grid),
            start: "0", stop: String(previous.model.duration),
          });
          dirty(tab);
        } else state.notice = id === "undo" ? "沒有可復原的操作。" : "沒有可重做的操作。";
      } else if (id === "timing") {
        const name = fields.module.trim();
        if (!IDENTIFIER.test(name)) throw new Error("請輸入有效的待測模組名稱。");
        const duration = integer(fields.duration, "結束時間", 1, MAX_TIME);
        const grid = integer(fields.grid, "格線間距", 1, duration);
        const signals = model.signals.map((signal) => ({ ...signal, entries: signal.entries.filter(({ time }) => time < duration) }));
        change(tab, state, { ...model, module: name, duration, grid, signals });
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
      const time = Math.round(duration * Math.max(0, Math.min(1, (event.x * scale - left) / span)));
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
      start: 0, stop: duration, cursor: state.anchor ?? first, cursorB: state.anchor === null ? last : state.cursor,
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
    if (method === "winc/pageClosed") tabs.delete(tab);
    else if (method === "winc/click") click(tab, state, params.id);
    else if (method === "winc/input" && state.fields && Object.hasOwn(state.fields, params.id) && typeof params.value === "string") {
      state.fields[params.id] = params.value.slice(0, 128);
      if (["start", "stop"].includes(params.id)) {
        render(tab, state);
        redraw(tab, state);
      }
    } else if (method === "winc/change" && Number.isInteger(params.value)) {
      if (params.id === "mode" && MODES[params.value]) state.mode = params.value;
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
