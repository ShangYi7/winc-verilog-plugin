import { completionProvider } from "./completion.mjs";
import { buildInactiveHighlightPayloads, loadProjectMacros, parseConfiguredMacros } from "./preprocessor.mjs";
import { openProjectSettings } from "./project-settings.mjs";
import { findWaveform, parseVcd, readVcd } from "./waveform-data.mjs";
import { applyView, captureView, RADICES, readView, saveView } from "./waveform-settings.mjs";
import { stimulusPage, timeAt, validFrame } from "./stimulus-page.mjs";
import { adjustRange, drawFrame, MAX_VISIBLE, nearestEdge, ticksLabel, valueAt, visibleSignals, zoom } from "./waveform-view.mjs";

const PAGE = "waveform";
const tabs = new Map();

function send(message) {
  const payload = JSON.stringify({ jsonrpc: "2.0", ...message });
  process.stdout.write(`Content-Length: ${Buffer.byteLength(payload)}\r\n\r\n${payload}`);
}

const notify = (method, params) => send({ method, params });
const completion = completionProvider(send);
const handleCompletion = completion.handle;
const handleStimulus = stimulusPage(send);
let pluginSettings = {};
let workspaceRoot = "";

/**
 * 針對指定文件計算並推送前處理器非作用區域淡化（winc/setColors 與 winc/setDecorations）。
 * @param {{ document: number, revision: number, path?: string, text: string }} doc 文件狀態
 */
function refreshPreprocessor(doc) {
  if (!doc || typeof doc.document !== "number" || typeof doc.text !== "string") return;
  const enabled = pluginSettings.preprocessorHighlight !== false;
  const macros = new Set([
    ...parseConfiguredMacros(pluginSettings.defines),
    ...loadProjectMacros(doc.path),
  ]);
  const { colors, decorations } = buildInactiveHighlightPayloads(doc, macros, { enabled });
  notify("winc/setColors", colors);
  notify("winc/setDecorations", decorations);
}

function refreshAllPreprocessors() {
  for (const doc of completion.getAllDocuments()) {
    refreshPreprocessor(doc);
  }
}
const button = (id, text) => ({ type: "button", id, text });
const row = (children) => ({ type: "box", direction: "row", children });
const text = (value) => ({ type: "text", text: value });

/**
 * 從磁碟重新讀取這個分頁的 VCD。重載保留仍然存在的訊號與時間區間。
 * @param {object} state 分頁狀態
 */
function loadTrace(state) {
  try {
    if (state.trace) state.previousView = captureView(state);
    const trace = parseVcd(readVcd(findWaveform(state.path)));
    let view = state.previousView;
    state.message = "";
    if (!view) {
      try {
        view = readView(state.path);
      } catch (error) {
        state.message = `無法讀取檢視設定：${error.message}`;
      }
    }
    state.trace = trace;
    applyView(state, view);
  } catch (error) {
    state.trace = null;
    state.selected = new Set();
    state.message = error.message;
  }
}

/**
 * 使用 Winc 原生按鈕及表格呈現圖外的操作。畫布只負責畫線和接收時間軸輸入。
 * @param {number} tab Winc 分頁編號
 * @param {object} state 分頁狀態
 */
function render(tab, state) {
  const nodes = [];
  if (!state.trace) {
    nodes.push({ type: "heading", text: "無法預覽波形" }, text(state.message), button("reload", "重新讀取"));
  } else {
    const signals = visibleSignals(state);
    nodes.push(row([
      button("zoom-in", "放大"), button("zoom-out", "縮小"), button("fit", "全覽"),
      button("pan-left", "往前"), button("pan-right", "往後"), button("reload", "重新讀取"),
      button("chooser", state.choose ? "收起訊號" : "選擇訊號"),
    ]));
    nodes.push(row([
      button("marker", `游標 ${state.marker}`),
      button("clear-markers", "清除游標"),
      {
        type: "select", id: "radix", kind: "dropdown",
        options: ["二進位", "十六進位", "無號十進位", "有號十進位"],
        value: RADICES.indexOf(state.radix),
      },
      button("snap", state.snap ? "吸附開" : "吸附關"),
      button("grid", state.grid ? "格線開" : "格線關"),
      button("save-view", "儲存檢視"),
    ]));
    const range = `${ticksLabel(state.trace, state.start)} – ${ticksLabel(state.trace, Math.min(state.stop, state.trace.end))}`;
    const position = (cursor) => cursor === null ? "—" : ticksLabel(state.trace, cursor);
    const delta = state.cursor === null || state.cursorB === null
      ? "—" : ticksLabel(state.trace, Math.abs(state.cursorB - state.cursor));
    const marker = `A ${position(state.cursor)}    B ${position(state.cursorB)}    Δ ${delta}`;
    nodes.push(text(`${range}    │    ${marker}`));
    if (signals.length) {
      nodes.push({
        type: "canvas", version: 1, id: "timing", label: "Verilog 波形時間軸",
        height: Math.max(128, signals.length * 32), formats: ["rgbaBase64"],
      });
      nodes.push({
        type: "table", head: [["軌道", "訊號", "A 數值", "B 數值"]],
        body: signals.map((signal, index) => [
          String(index + 1), signal.name,
          state.cursor === null ? "—" : valueAt(signal, state.cursor, state.radix),
          state.cursorB === null ? "—" : valueAt(signal, state.cursorB, state.radix),
        ]),
      });
    } else {
      nodes.push({ type: "text", text: "選擇至少一條訊號來顯示波形。", muted: true });
    }
    if (state.message) nodes.push(text(state.message));
    if (state.choose) {
      nodes.push(text(`顯示 ${signals.length} / ${state.trace.signals.length} 條訊號${state.trace.omitted ? `，另有 ${state.trace.omitted} 條超過讀取上限` : ""}`));
      nodes.push({ type: "input", id: "filter", placeholder: "搜尋訊號或階層名稱", value: state.filter });
      const order = [...state.selected];
      const query = state.filter.toLowerCase().trim();
      let found = false;
      for (const [index, signal] of state.trace.signals.entries()) {
        if (!signal.name.toLowerCase().includes(query)) continue;
        found = true;
        const at = order.indexOf(index);
        const controls = [button(`signal-${index}`, `${at >= 0 ? `✓ ${at + 1}` : "＋"} ${signal.name.length > 65 ? "…" + signal.name.slice(-64) : signal.name}`)];
        if (at > 0) controls.push(button(`up-${index}`, "上移"));
        if (at >= 0 && at < order.length - 1) controls.push(button(`down-${index}`, "下移"));
        nodes.push(row(controls));
      }
      if (!found) nodes.push(text("沒有符合搜尋的訊號。"));
    }
  }
  notify("winc/render", { page: PAGE, tab, wide: true, nodes });
}

function redraw(tab) {
  notify("winc/redrawCanvas", { page: PAGE, tab, id: "timing" });
}

function clicked(tab, state, id) {
  state.message = "";
  if (id === "reload") {
    loadTrace(state);
  } else if (state.trace) {
    const span = state.stop - state.start;
    if (id === "zoom-in") zoom(state, 0.5);
    else if (id === "zoom-out") zoom(state, 2);
    else if (id === "fit") adjustRange(state, 0, state.trace.end);
    else if (id === "pan-left") adjustRange(state, state.start - span / 2, span);
    else if (id === "pan-right") adjustRange(state, state.start + span / 2, span);
    else if (id === "chooser") state.choose = !state.choose;
    else if (id === "marker") state.marker = state.marker === "A" ? "B" : "A";
    else if (id === "clear-markers") {
      state.cursor = null;
      state.cursorB = null;
      state.marker = "A";
    } else if (id === "snap") state.snap = !state.snap;
    else if (id === "grid") state.grid = !state.grid;
    else if (id === "save-view") {
      try {
        saveView(state);
        state.message = "已儲存這份 VCD 的檢視設定。";
      } catch (error) {
        state.message = `無法儲存檢視：${error.message}`;
      }
    } else if (/^(up|down)-\d+$/.test(id ?? "")) {
      const [direction, index] = id.split("-");
      const order = [...state.selected];
      const at = order.indexOf(Number(index));
      const target = at + (direction === "up" ? -1 : 1);
      if (at < 0 || target < 0 || target >= order.length) return;
      [order[target], order[at]] = [order[at], order[target]];
      state.selected = new Set(order);
    } else if (/^signal-\d+$/.test(id ?? "")) {
      const index = Number(id.slice(7));
      if (index >= state.trace.signals.length) return;
      if (state.selected.has(index)) state.selected.delete(index);
      else if (state.selected.size < MAX_VISIBLE) state.selected.add(index);
      else state.message = `一次可顯示 ${MAX_VISIBLE} 條訊號，請先取消一條。`;
    } else return;
  }
  render(tab, state);
  if (state.trace && state.selected.size) redraw(tab);
}

function frame(id, params) {
  const state = tabs.get(params.tab);
  if (!state?.trace || params.id !== "timing") {
    send({ id, result: { unchanged: true } });
    return;
  }
  const { width, height, scale } = params;
  if (!validFrame(width, height, scale)) {
    send({ id, error: { code: -32602, message: "畫布尺寸超過預覽範圍。" } });
    return;
  }
  let changed = false;
  for (const event of params.events ?? []) {
    if (!Number.isFinite(event.x)) continue;
    const inset = Math.min(24, width / 8);
    // Winc 以邏輯像素回報滑鼠，畫布可能依 DPI 與訊息容量縮放。
    const time = Math.min(state.trace.end, timeAt(event.x, width, scale, state.start, state.stop));
    if (event.type === "down" && event.button === "left") {
      const rows = visibleSignals(state);
      const rowIndex = Math.max(0, Math.min(rows.length - 1, Math.floor(event.y * scale * rows.length / height)));
      const tolerance = (state.stop - state.start) * 8 / Math.max(1, width - inset * 2);
      const selectedTime = state.snap && rows[rowIndex] ? nearestEdge(rows[rowIndex], time, tolerance) : time;
      if (state.marker === "B") state.cursorB = selectedTime;
      else state.cursor = selectedTime;
      changed = true;
    } else if (event.type === "wheel" && event.dy) {
      zoom(state, event.dy > 0 ? 0.8 : 1.25, time);
      changed = true;
    }
  }
  const data = drawFrame(state, width, height).toString("base64");
  send({ id, result: { width, height, data } });
  if (changed) render(params.tab, state);
}

function dispatch({ id, method, params = {} }) {
  if (method === "winc/initialize") {
    if (params.settings && typeof params.settings === "object") pluginSettings = { ...params.settings };
    if (typeof params.workspace?.path === "string") workspaceRoot = params.workspace.path;
    return true;
  }
  if (method === "winc/settingsChanged") {
    if (params.settings && typeof params.settings === "object") pluginSettings = { ...params.settings };
    else if (params && typeof params === "object") pluginSettings = { ...pluginSettings, ...params };
    refreshAllPreprocessors();
    return true;
  }
  if (method === "winc/workspaceChanged") {
    workspaceRoot = typeof params.path === "string" ? params.path : "";
    refreshAllPreprocessors();
    return true;
  }
  if (handleCompletion({ id, method, params })) {
    if (method === "winc/documentOpened" || method === "winc/documentChanged") {
      refreshPreprocessor(completion.getDocument(params.document));
    }
    return true;
  }
  if (handleStimulus({ id, method, params })) return true;
  if (method === "winc/pageOpened" && params.page === PAGE) {
    const state = { path: params.path, trace: null, message: "", selected: new Set(), start: 0, stop: 1, cursor: null, cursorB: null, marker: "A", choose: false, filter: "" };
    tabs.set(params.tab, state);
    loadTrace(state);
    render(params.tab, state);
  } else if (method === "winc/pageClosed") {
    tabs.delete(params.tab);
  } else if (method === "winc/click") {
    const state = tabs.get(params.tab);
    if (state) clicked(params.tab, state, params.id);
  } else if (method === "winc/input" && params.id === "filter" && typeof params.value === "string") {
    const state = tabs.get(params.tab);
    if (state?.trace) {
      state.filter = params.value.slice(0, 128);
      render(params.tab, state);
    }
  } else if (method === "winc/change" && params.id === "radix" && Number.isInteger(params.value) && RADICES[params.value]) {
    const state = tabs.get(params.tab);
    if (state?.trace) {
      state.radix = RADICES[params.value];
      render(params.tab, state);
    }
  } else if (method === "winc/action" && params.action === "project-settings") {
    try {
      const path = openProjectSettings(params.context?.path ?? "");
      // NOTE: Winc 0.4.0 從此右鍵動作開新分頁會觸發分頁列越界。
      notify("winc/notify", { message: "專案設定已就緒，請從檔案樹開啟 " + path });
    } catch (error) {
      notify("winc/notify", { message: error.message, kind: "error" });
    }
  } else if (method === "winc/action" && params.action === "open-waveform") {
    try {
      const path = findWaveform(params.context?.path);
      notify("winc/openFile", { path });
    } catch (error) {
      notify("winc/notify", { message: error.message, kind: "error" });
    }
  } else if (method === "winc/canvasFrame") {
    frame(id, params);
  } else if (method === "winc/exit") {
    return false;
  } else if (method && id !== undefined) {
    send({ id, error: { code: -32601, message: "不支援的請求。" } });
  }
  return true;
}

/**
 * Winc 使用 Content-Length 分隔 RPC 訊息。保留未讀完的資料，處理拆包及合併送達。
 */
async function receive() {
  let buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin) {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length) {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1 && buffer.length < 8192) break;
      const header = buffer.subarray(0, headerEnd).toString("ascii");
      const length = Number(/^Content-Length:\s*(\d+)\s*$/im.exec(header)?.[1]);
      // NOTE: Winc 文件同步上限為 16 MiB，保留餘裕供 JSON 封裝開銷。
      if (headerEnd < 0 || !Number.isSafeInteger(length) || length < 1 || length > 20 * 1024 * 1024) {
        throw new Error("Winc 傳來的訊息格式無效。");
      }
      const start = headerEnd + 4;
      if (buffer.length < start + length) break;
      const message = JSON.parse(buffer.subarray(start, start + length).toString("utf8"));
      buffer = buffer.subarray(start + length);
      if (!dispatch(message)) return;
    }
  }
}

receive().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
