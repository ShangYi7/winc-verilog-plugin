import { readFileSync } from "node:fs";
import { basename, dirname, extname, relative, resolve } from "node:path";
import { completionProvider, KIND } from "./completion.mjs";
import { buildDoctorPageNodes, runDoctor } from "./doctor.mjs";
import { formatVerilogSource } from "./formatter.mjs";
import { gitChangedLineRanges, selectedLines } from "./formatter-scope.mjs";
import { runLinter } from "./linter.mjs";
import { createLiveLint } from "./live-lint.mjs";
import { clearAutoDetectCache, detectTool } from "./auto-detect.mjs";
import { getLocale, setLocale, t } from "./i18n.mjs";
import {
  findSymbolDefinitions,
  formatHoverMarkdown,
  generateInstantiationSnippet,
  indexFileWithCtags,
  indexWorkspaceWithCtags,
  parseModuleInterface,
  readDefinitionContext,
  wordAtPosition,
} from "./ctags.mjs";
import { buildInactiveHighlightPayloads, loadProjectMacros, parseConfiguredMacros } from "./preprocessor.mjs";
import { openProjectSettings } from "./project-settings.mjs";
import { findWaveform, parseVcd, readVcd } from "./waveform-data.mjs";
import { applyView, captureView, RADICES, readView, saveView } from "./waveform-settings.mjs";
import { chooseWaveformViewer, launchExternalWaveformViewer, resolveWaveformViewer, sendWcpLoad } from "./waveform-viewer-router.mjs";
import { stimulusPage, timeAt, validFrame } from "./stimulus-page.mjs";
import { adjustRange, drawFrame, MAX_VISIBLE, nearestEdge, ticksLabel, valueAt, visibleSignals, zoom } from "./waveform-view.mjs";

const PAGE = "waveform";
const PEEK_PAGE = "peek";
const DOCTOR_PAGE = "doctor";
const tabs = new Map();
const peekTabs = new Map();
const doctorTabs = new Set();
const pendingRequests = new Map();
let nextRequestId = 100000;
let lastPeekData = null;
let lastActiveFile = "";
let lastFormatter;
let lastFormatterSource;

function send(message) {
  const payload = JSON.stringify({ jsonrpc: "2.0", ...message });
  process.stdout.write(`Content-Length: ${Buffer.byteLength(payload)}\r\n\r\n${payload}`);
}

const notify = (method, params) => send({ method, params });

/**
 * 主動送出 JSON-RPC 請求至 Winc 宿主並等待回應（用於 winc/getEditor、winc/showPick、winc/applyEdit）。
 * @param {string} method RPC 方法名稱
 * @param {object} [params] 請求參數
 * @param {number} [timeoutMs=15000] 逾時毫秒
 * @returns {Promise<any>}
 */
function requestHost(method, params = {}, timeoutMs = 15000) {
  const id = nextRequestId++;
  return new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      pendingRequests.delete(id);
      rejectPromise(new Error(t("msg.rpc_timeout", { method })));
    }, timeoutMs);
    pendingRequests.set(id, {
      resolve: (val) => { clearTimeout(timer); resolvePromise(val); },
      reject: (err) => { clearTimeout(timer); rejectPromise(err); },
    });
    send({ id, method, params });
  });
}

let pluginSettings = {};
let reportedLocale;
let workspaceRoot = "";

function getCtagsPath() {
  return detectTool("ctags", { explicitPath: pluginSettings.ctagsPath }).command;
}

function mapCtagsKindToCompletionKind(kind) {
  const k = String(kind || "").toLowerCase();
  if (k === "module" || k === "program") return KIND.MODULE;
  if (k === "interface") return KIND.INTERFACE;
  if (k === "function") return KIND.FUNCTION;
  if (k === "task") return KIND.METHOD;
  if (k === "constant" || k === "parameter" || k === "define") return KIND.CONSTANT;
  if (k === "port" || k === "member") return KIND.FIELD;
  if (k === "enum") return KIND.ENUM;
  if (k === "struct") return KIND.STRUCT;
  if (k === "typedef") return KIND.TYPE_PARAMETER;
  return KIND.VARIABLE;
}

let wsCtagsCache = { root: "", time: 0, symbols: [] };
function getExternalCtagsSymbols(doc, dialect) {
  if (pluginSettings.ctagsCompletion !== true) return [];
  const root = workspaceRoot || (doc?.path ? dirname(doc.path) : "");
  if (!root) return [];
  const now = Date.now();
  if (wsCtagsCache.root !== root || now - wsCtagsCache.time > 10000) {
    const res = indexWorkspaceWithCtags(root, { ctagsPath: getCtagsPath() });
    wsCtagsCache = { root, time: now, symbols: res.ok ? res.symbols : [] };
  }
  return wsCtagsCache.symbols
    .filter((s) => !doc?.path || s.path !== doc.path)
    .filter((s) => dialect === "systemverilog" || !["interface", "typedef", "enum", "struct", "class", "package"].includes(String(s.kind).toLowerCase()))
    .slice(0, 120)
    .map((s) => ({
      name: s.name,
      kind: mapCtagsKindToCompletionKind(s.kind),
      detail: `${s.kind} (${basename(s.path)}:${s.line} · Ctags)`,
    }));
}

const completion = completionProvider(send, { getExternalSymbols: getExternalCtagsSymbols });
const handleCompletion = completion.handle;
const stimulus = stimulusPage(send);
process.once("exit", stimulus.dispose);
const liveLint = createLiveLint({ getDocument: completion.getDocument, notify });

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

const LINT_EXTENSIONS = new Set([".v", ".vh", ".vl", ".sv", ".svh", ".svp", ".verilog"]);

/**
 * 針對指定檔案執行目前設定的 Linter，並透過 winc/setDiagnostics 推送結果。
 * @param {string} filePath 檔案絕對路徑
 * @param {{ revision?: number, manual?: boolean }} [options] 選項
 */
function runLinterForFile(filePath, options = {}) {
  if (!filePath || !LINT_EXTENSIONS.has(extname(filePath).toLowerCase())) return;
  const result = runLinter(filePath, pluginSettings, {
    workspaceRoot,
    revision: options.revision,
  });
  if (!result.ok) {
    if (options.manual) {
      notify("winc/notify", { message: result.error || t("msg.lint_failed", { error: result.linter }), kind: "error" });
    }
    return;
  }
  notify("winc/setDiagnostics", { files: result.files, replace: false });
  if (options.manual) {
    const count = result.files.reduce((acc, f) => acc + (f.items?.length || 0), 0);
    notify("winc/notify", {
      message: result.linter === "none"
        ? t("msg.lint_disabled")
        : t("msg.lint_done", { linter: result.linter, count }),
      kind: count > 0 ? "warning" : "info",
    });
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
        state.message = t("wave.read_view_err", { error: error.message });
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
    nodes.push({ type: "heading", text: t("wave.cant_preview") }, text(state.message), button("reload", t("wave.reload")));
  } else {
    const signals = visibleSignals(state);
    nodes.push(row([
      button("zoom-in", t("wave.zoom_in")), button("zoom-out", t("wave.zoom_out")), button("fit", t("wave.fit")),
      button("pan-left", t("wave.pan_left")), button("pan-right", t("wave.pan_right")), button("reload", t("wave.reload")),
      button("chooser", state.choose ? t("wave.choose_close") : t("wave.choose_open")),
    ]));
    nodes.push(row([
      button("marker", t("wave.cursor", { marker: state.marker })),
      button("clear-markers", t("wave.clear_cursors")),
      {
        type: "select", id: "radix", kind: "dropdown",
        options: [t("wave.radix.bin"), t("wave.radix.hex"), t("wave.radix.uint"), t("wave.radix.sint")],
        value: RADICES.indexOf(state.radix),
      },
      button("snap", state.snap ? t("wave.snap_on") : t("wave.snap_off")),
      button("grid", state.grid ? t("wave.grid_on") : t("wave.grid_off")),
      button("save-view", t("wave.save_view")),
      button("open-external", t("wave.external")),
    ]));
    const range = `${ticksLabel(state.trace, state.start)} – ${ticksLabel(state.trace, Math.min(state.stop, state.trace.end))}`;
    const position = (cursor) => cursor === null ? "—" : ticksLabel(state.trace, cursor);
    const delta = state.cursor === null || state.cursorB === null
      ? "—" : ticksLabel(state.trace, Math.abs(state.cursorB - state.cursor));
    const marker = `A ${position(state.cursor)}    B ${position(state.cursorB)}    Δ ${delta}`;
    nodes.push(text(`${range}    │    ${marker}`));
    if (signals.length) {
      nodes.push({
        type: "canvas", version: 1, id: "timing", label: t("wave.canvas_label"),
        height: Math.max(128, signals.length * 32), formats: ["rgbaBase64"],
      });
      nodes.push({
        type: "table", head: [[t("wave.col.track"), t("wave.col.signal"), t("wave.col.val_a"), t("wave.col.val_b")]],
        body: signals.map((signal, index) => [
          String(index + 1), signal.name,
          state.cursor === null ? "—" : valueAt(signal, state.cursor, state.radix),
          state.cursorB === null ? "—" : valueAt(signal, state.cursorB, state.radix),
        ]),
      });
    } else {
      nodes.push({ type: "text", text: t("wave.pick_one"), muted: true });
    }
    if (state.message) nodes.push(text(state.message));
    if (state.choose) {
      nodes.push(text(t("wave.showing", { shown: signals.length, total: state.trace.signals.length, omitted: state.trace.omitted ? t("wave.omitted", { count: state.trace.omitted }) : "" })));
      nodes.push({ type: "input", id: "filter", placeholder: t("wave.filter_ph"), value: state.filter });
      const order = [...state.selected];
      const query = state.filter.toLowerCase().trim();
      let found = false;
      for (const [index, signal] of state.trace.signals.entries()) {
        if (!signal.name.toLowerCase().includes(query)) continue;
        found = true;
        const at = order.indexOf(index);
        const controls = [button(`signal-${index}`, `${at >= 0 ? `✓ ${at + 1}` : "＋"} ${signal.name.length > 65 ? "…" + signal.name.slice(-64) : signal.name}`)];
        if (at > 0) controls.push(button(`up-${index}`, t("wave.move_up")));
        if (at >= 0 && at < order.length - 1) controls.push(button(`down-${index}`, t("wave.move_down")));
        nodes.push(row(controls));
      }
      if (!found) nodes.push(text(t("wave.no_match")));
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
        state.message = t("wave.saved_ok");
      } catch (error) {
        state.message = t("wave.save_view_err", { error: error.message });
      }
    } else if (id === "open-external") {
      try {
        const chosen = chooseWaveformViewer(state.path, pluginSettings, { forceMode: "external" });
        if (chosen.mode === "wcp") {
          state.message = chosen.reason;
          sendWcpLoad(state.path, { host: chosen.host, port: chosen.port }).then((res) => {
            state.message = res.ok ? t("wave.wcp_ok", { host: res.host, port: res.port }) : (res.error || t("msg.wcp_failed"));
            render(tab, state);
          });
        } else {
          const launched = launchExternalWaveformViewer(chosen.command, state.path);
          state.message = launched.ok ? t("wave.ext_ok", { cmd: chosen.command }) : (launched.error || t("msg.ext_viewer_failed"));
        }
      } catch (error) {
        state.message = error.message;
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
      else state.message = t("wave.max_signals", { max: MAX_VISIBLE });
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
    send({ id, error: { code: -32602, message: t("msg.canvas_too_large") } });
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

function renderDoctor(tab, activeFile = lastActiveFile) {
  const report = runDoctor({ workspaceRoot, activeFile, settings: pluginSettings, lastFormatter, lastFormatterSource });
  notify("winc/render", { page: DOCTOR_PAGE, tab, wide: true, nodes: buildDoctorPageNodes(report) });
  return report;
}

async function openWaveformByMode(contextPath, forceMode) {
  const waveformPath = findWaveform(contextPath, { workspaceRoot, allowFst: forceMode !== "builtin" });
  const decision = await resolveWaveformViewer(waveformPath, pluginSettings, { forceMode });
  if (decision.mode === "wcp") {
    const res = await sendWcpLoad(waveformPath, { host: decision.host, port: decision.port });
    if (!res.ok) {
      // auto 模式下若 WCP 傳送失敗且為本機 VCD，回落至內建檢視器
      if (!forceMode && String(pluginSettings.waveformViewer || "auto").toLowerCase() === "auto" && /\.vcd$/i.test(waveformPath)) {
        notify("winc/openFile", { path: waveformPath });
        notify("winc/notify", { message: t("msg.wcp_fallback", { error: res.error }), kind: "warning" });
        return;
      }
      throw new Error(res.error || t("msg.wcp_failed"));
    }
    notify("winc/notify", { message: decision.reason, kind: "info" });
  } else if (decision.mode === "external") {
    const res = launchExternalWaveformViewer(decision.command, waveformPath);
    if (!res.ok) throw new Error(res.error || t("msg.ext_viewer_failed"));
    notify("winc/notify", { message: decision.reason, kind: "info" });
  } else {
    notify("winc/openFile", { path: waveformPath });
  }
}

function renderPeek(tab, data) {
  const nodes = [];
  if (!data || !data.matches?.length) {
    nodes.push({ type: "heading", text: t("wave.peek_title") }, text(t("wave.peek_empty")));
  } else {
    nodes.push({ type: "heading", text: t("wave.peek_heading", { symbol: data.symbol }) });
    data.matches.slice(0, 8).forEach((m, idx) => {
      const ctx = readDefinitionContext(m.path, m.line, 4);
      nodes.push(row([
        text(`${data.root ? relative(data.root, m.path) : m.path}:${m.line}  [${m.kind}]${m.scope ? ` (${m.scope})` : ""}`),
        button(`peek-jump-${idx}`, t("wave.peek_jump")),
      ]));
      if (ctx.snippet) {
        nodes.push({ type: "code", language: "verilog", text: ctx.snippet });
      }
      nodes.push({ type: "separator" });
    });
  }
  notify("winc/render", { page: PEEK_PAGE, tab, wide: true, nodes });
}

/** Winc 0.4.0 的外掛開檔通知新增原始碼分頁時可能讓分頁列崩潰。同檔只定位，不開新分頁。 */
async function navigateCtagsDefinition(target, root) {
  const active = await requestHost("winc/getEditor").catch(() => null);
  const pathKey = (path) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
  if (active?.path && pathKey(active.path) === pathKey(target.path)) {
    notify("winc/openFile", { path: active.path, line: target.line, column: 1, view: "text" });
    return;
  }
  const path = root ? relative(root, target.path) : target.path;
  notify("winc/notify", { message: t("msg.ctags_open_location", { location: `${path}:${target.line}:1` }), kind: "info" });
}

async function handleCtagsAction(action, context) {
  const ctagsPath = getCtagsPath();
  const contextPath = context?.path || "";
  const root = workspaceRoot || (contextPath ? dirname(contextPath) : "");

  if (action === "ctags-symbols") {
    const editor = await requestHost("winc/getEditor").catch(() => null);
    const filePath = editor?.path || contextPath;
    if (!filePath) {
      notify("winc/notify", { message: t("msg.open_local_hdl"), kind: "warning" });
      return;
    }
    const res = indexFileWithCtags(filePath, { ctagsPath, force: true });
    if (!res.ok) {
      notify("winc/notify", { message: res.error || t("msg.ctags_failed"), kind: "error" });
      return;
    }
    if (!res.symbols.length) {
      notify("winc/notify", { message: t("msg.no_ctags_symbols"), kind: "info" });
      return;
    }
    const items = res.symbols.slice(0, 500).map((s) => ({
      label: s.name,
      detail: `${s.kind}${s.scope ? ` · ${s.scope}` : ""} · ${t("msg.line_num", { line: s.line })}`,
    }));
    const picked = await requestHost("winc/showPick", {
      title: t("msg.pick_symbol_title", { file: basename(filePath) }),
      placeholder: t("msg.pick_symbol_placeholder"),
      items,
    });
    if (typeof picked?.index === "number" && res.symbols[picked.index]) {
      const target = res.symbols[picked.index];
      await navigateCtagsDefinition(target, root);
    }
    return;
  }

  if (action === "ctags-hover" || action === "ctags-goto-definition" || action === "ctags-peek-definition") {
    const editor = await requestHost("winc/getEditor").catch(() => null);
    const filePath = editor?.path || contextPath;
    const doc = typeof editor?.document === "number" ? completion.getDocument(editor.document) : null;
    const sel = editor?.selections?.[0]?.active || editor?.selections?.[0]?.start || { line: 1, column: 1 };
    const textContent = doc?.text ?? (filePath ? readFileSync(filePath, "utf8") : "");
    const symbol = wordAtPosition(textContent, sel.line, sel.column);
    if (!symbol) {
      notify("winc/notify", { message: t("msg.move_cursor_symbol"), kind: "warning" });
      return;
    }
    const res = findSymbolDefinitions(symbol, { currentFile: filePath, workspaceRoot: root, ctagsPath });
    if (!res.ok) {
      notify("winc/notify", { message: res.error || t("msg.ctags_query_failed"), kind: "error" });
      return;
    }
    if (!res.matches.length) {
      notify("winc/notify", { message: t("msg.symbol_not_found", { symbol }), kind: "info" });
      return;
    }

    if (action === "ctags-hover") {
      const first = res.matches[0];
      const ctx = readDefinitionContext(first.path, first.line, 0);
      const summary = `${first.name} [${first.kind}] @ ${basename(first.path)}:${first.line}${ctx.declaration ? ` — ${ctx.declaration}` : ""}`;
      notify("winc/notify", { message: summary, kind: "info" });
      return;
    }

    if (action === "ctags-goto-definition") {
      let target = res.matches[0];
      if (res.matches.length > 1) {
        const picked = await requestHost("winc/showPick", {
          title: t("msg.pick_def_title", { symbol }),
          items: res.matches.map((m) => ({
            label: `${m.name} (${m.kind})`,
            detail: `${relative(root, m.path)}:${m.line}${m.scope ? ` · ${m.scope}` : ""}`,
          })),
        });
        if (typeof picked?.index !== "number") return;
        target = res.matches[picked.index];
      }
      if (target) await navigateCtagsDefinition(target, root);
      return;
    }

    // ctags-peek-definition
    lastPeekData = { symbol, matches: res.matches, root };
    if (peekTabs.size > 0) {
      for (const tabId of peekTabs.keys()) {
        peekTabs.set(tabId, lastPeekData);
        renderPeek(tabId, lastPeekData);
      }
    }
    const items = res.matches.map((m) => {
      const ctx = readDefinitionContext(m.path, m.line, 0);
      return {
        label: `${relative(root, m.path)}:${m.line} [${m.kind}]`,
        detail: ctx.declaration || formatHoverMarkdown(m).slice(0, 120),
      };
    });
    const picked = await requestHost("winc/showPick", {
      title: t("msg.pick_peek_title", { symbol }),
      items,
    });
    if (typeof picked?.index === "number" && res.matches[picked.index]) {
      const target = res.matches[picked.index];
      await navigateCtagsDefinition(target, root);
    }
    return;
  }

  if (action === "ctags-instantiate-module") {
    const editor = await requestHost("winc/getEditor").catch(() => null);
    if (!editor || typeof editor.document !== "number") {
      notify("winc/notify", { message: t("msg.open_editor_hdl"), kind: "warning" });
      return;
    }
    const scanRoot = root || (editor.path ? dirname(editor.path) : "");
    const ws = indexWorkspaceWithCtags(scanRoot, { ctagsPath });
    if (!ws.ok) {
      notify("winc/notify", { message: ws.error || t("msg.ctags_scan_failed"), kind: "error" });
      return;
    }
    const modules = ws.symbols.filter((s) => String(s.kind).toLowerCase() === "module");
    if (!modules.length) {
      notify("winc/notify", { message: t("msg.no_modules_ws"), kind: "info" });
      return;
    }
    const picked = await requestHost("winc/showPick", {
      title: t("msg.pick_module_title"),
      placeholder: t("msg.pick_module_placeholder"),
      items: modules.map((m) => ({
        label: m.name,
        detail: `${basename(m.path)}:${m.line}`,
      })),
    });
    if (typeof picked?.index !== "number" || !modules[picked.index]) return;
    const chosen = modules[picked.index];
    const source = readFileSync(chosen.path, "utf8");
    const iface = parseModuleInterface(source, chosen.name) || { name: chosen.name, params: [], ports: [] };
    const snippetText = generateInstantiationSnippet(iface);
    const pos = editor.selections?.[0]?.active || editor.selections?.[0]?.start || { line: 1, column: 1 };
    await requestHost("winc/applyEdit", {
      document: editor.document,
      revision: editor.revision,
      edits: [{ start: pos, end: pos, text: snippetText, snippet: true }],
    });
    notify("winc/notify", { message: t("msg.instantiated", { name: chosen.name }), kind: "info" });
  }
}

/** 以 Git HEAD 為基準，只將改動的行送給格式化器。Winc 套用時再檢查文件版本。 */
async function formatChangedLines(path) {
  const editor = await requestHost("winc/getEditor");
  const doc = completion.getDocument(editor?.document);
  if (!doc?.path || (path && doc.path !== path)) throw new Error(t("tool.format_git"));
  const ranges = gitChangedLineRanges(doc.path, doc.text);
  if (ranges.length === 0) {
    notify("winc/notify", { message: t("tool.format_no_changes"), kind: "info" });
    return;
  }
  const result = formatVerilogSource(doc.text, pluginSettings, { filePath: doc.path, workspaceRoot, ranges });
  if (!result.ok) throw new Error(result.error);
  lastFormatter = result.formatter;
  lastFormatterSource = result.source;
  if (result.edits.length) await requestHost("winc/applyEdit", { document: doc.document, revision: doc.revision, edits: result.edits });
}

function dispatch({ id, method, params = {}, result, error }) {
  if (!method && id !== undefined && pendingRequests.has(id)) {
    const waiter = pendingRequests.get(id);
    pendingRequests.delete(id);
    if (error) waiter.reject(new Error(error.message || t("msg.rpc_failed")));
    else waiter.resolve(result);
    return true;
  }
  if (method === "winc/initialize") {
    reportedLocale = params.locale;
    setLocale(reportedLocale);
    if (params.settings && typeof params.settings === "object") pluginSettings = { ...params.settings };
    if (typeof params.workspace?.path === "string") workspaceRoot = params.workspace.path;
    return true;
  }
  if (method === "winc/settingsChanged") {
    reportedLocale = params.locale ?? reportedLocale;
    setLocale(reportedLocale);
    wsCtagsCache = { root: "", time: 0, symbols: [] };
    if (params.settings && typeof params.settings === "object") pluginSettings = { ...params.settings };
    else if (params && typeof params === "object") pluginSettings = { ...pluginSettings, ...params };
    liveLint.reconfigure();
    refreshAllPreprocessors();
    return true;
  }
  if (method === "winc/workspaceChanged") {
    workspaceRoot = typeof params.path === "string" ? params.path : "";
    liveLint.reconfigure();
    refreshAllPreprocessors();
    return true;
  }
  if (handleCompletion({ id, method, params })) {
    if (method === "winc/documentOpened" || method === "winc/documentChanged") {
      const doc = completion.getDocument(params.document);
      refreshPreprocessor(doc);
      if (method === "winc/documentOpened" && pluginSettings.lintOnOpen === true && doc?.path) {
        runLinterForFile(doc.path, { revision: doc.revision, manual: false });
      }
      if (method === "winc/documentChanged" && doc?.path && LINT_EXTENSIONS.has(extname(doc.path).toLowerCase())) {
        const edit = params.changes?.at(-1);
        const editLine = edit?.start?.line && edit.start.line + (String(edit.text ?? "").match(/\n/g)?.length ?? 0);
        liveLint.changed(doc, pluginSettings, workspaceRoot, getLocale(), editLine);
      }
    }
    if (method === "winc/documentClosed") liveLint.closed(params.document);
    return true;
  }
  if (method === "winc/documentSaved") {
    if (pluginSettings.lintOnSave === true && typeof params.path === "string" && params.path) {
      const doc = completion.getAllDocuments().find((entry) => entry.path === params.path);
      if (doc && (params.revision === undefined || doc.revision === params.revision)) liveLint.cancel(doc.document);
      runLinterForFile(params.path, { revision: params.revision, manual: false });
    }
    return true;
  }
  if (method === "winc/format") {
    if (id !== undefined) {
      const doc = completion.getDocument(params.document);
      if (!doc || typeof doc.text !== "string" || (params.revision !== undefined && doc.revision !== params.revision)) {
        send({ id, result: { edits: [] } });
      } else {
        const res = formatVerilogSource(doc.text, pluginSettings, { filePath: doc.path, workspaceRoot, ranges: selectedLines(params.range), editor: params.options });
        if (res.ok) {
          lastFormatter = res.formatter;
          lastFormatterSource = res.source;
          if (res.fallbackFrom) notify("winc/notify", { message: t("tool.format_fallback", { formatter: res.fallbackFrom }), kind: "warning" });
          send({ id, result: { edits: res.edits } });
        } else {
          send({ id, error: { code: -32000, message: res.error || t("msg.format_failed") } });
        }
      }
    }
    return true;
  }
  if (stimulus.handle({ id, method, params })) return true;
  if (method === "winc/activeEditorChanged") {
    if (typeof params.path === "string" && params.path) lastActiveFile = params.path;
    return true;
  }
  if (method === "winc/pageOpened" && params.page === PAGE) {
    const state = { path: params.path, trace: null, message: "", selected: new Set(), start: 0, stop: 1, cursor: null, cursorB: null, marker: "A", choose: false, filter: "" };
    tabs.set(params.tab, state);
    loadTrace(state);
    render(params.tab, state);
  } else if (method === "winc/pageOpened" && params.page === PEEK_PAGE) {
    peekTabs.set(params.tab, lastPeekData);
    renderPeek(params.tab, lastPeekData);
  } else if (method === "winc/pageOpened" && params.page === DOCTOR_PAGE) {
    doctorTabs.add(params.tab);
    renderDoctor(params.tab);
  } else if (method === "winc/pageClosed") {
    tabs.delete(params.tab);
    peekTabs.delete(params.tab);
    doctorTabs.delete(params.tab);
  } else if (method === "winc/click") {
    const peekData = peekTabs.get(params.tab);
    if (doctorTabs.has(params.tab) && params.id === "doctor-refresh") {
      clearAutoDetectCache();
      renderDoctor(params.tab);
    } else if (peekData && /^peek-jump-\d+$/.test(params.id ?? "")) {
      const idx = Number(params.id.slice(10));
      const target = peekData.matches?.[idx];
      if (target) void navigateCtagsDefinition(target, peekData.root);
    } else {
      const state = tabs.get(params.tab);
      if (state) clicked(params.tab, state, params.id);
    }
  } else if (method === "winc/action" && params.action === "run-linter") {
    const targetPath = params.context?.path || "";
    if (!targetPath) {
      notify("winc/notify", { message: t("msg.open_local_hdl"), kind: "warning" });
    } else {
      const openDoc = completion.getAllDocuments().find((d) => d.path === targetPath);
      runLinterForFile(targetPath, { revision: openDoc?.revision, manual: true });
    }
  } else if (method === "winc/action" && typeof params.action === "string" && params.action.startsWith("ctags-")) {
    handleCtagsAction(params.action, params.context).catch((err) => {
      notify("winc/notify", { message: err.message, kind: "error" });
    });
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
      notify("winc/notify", { message: t("msg.project_ready", { path }) });
    } catch (error) {
      notify("winc/notify", { message: error.message, kind: "error" });
    }
  } else if (method === "winc/action" && params.action === "open-waveform") {
    openWaveformByMode(params.context?.path, undefined).catch((error) => {
      notify("winc/notify", { message: error.message, kind: "error" });
    });
  } else if (method === "winc/action" && params.action === "open-waveform-builtin") {
    openWaveformByMode(params.context?.path, "builtin").catch((error) => {
      notify("winc/notify", { message: error.message, kind: "error" });
    });
  } else if (method === "winc/action" && params.action === "open-waveform-external") {
    openWaveformByMode(params.context?.path, "external").catch((error) => {
      notify("winc/notify", { message: error.message, kind: "error" });
    });
  } else if (method === "winc/action" && params.action === "format-changed-lines") {
    formatChangedLines(params.context?.path).catch((error) => notify("winc/notify", { message: error.message, kind: "error" }));
  } else if (method === "winc/action" && params.action === "run-doctor") {
    const activeFile = params.context?.path || lastActiveFile;
    const report = runDoctor({ workspaceRoot, activeFile, settings: pluginSettings, lastFormatter, lastFormatterSource });
    for (const tabId of doctorTabs) {
      notify("winc/render", { page: DOCTOR_PAGE, tab: tabId, wide: true, nodes: buildDoctorPageNodes(report) });
    }
    const okCount = report.tools.filter((t) => t.status === "ok").length;
    const warnText = report.findings.length ? t("msg.doctor_warn_prefix", { first: report.findings[0] }) : t("msg.doctor_all_ok");
    notify("winc/notify", {
      message: t("msg.doctor_summary", { ok: okCount, total: report.tools.length, wsl: t(report.wsl.available ? "msg.wsl_on" : "msg.wsl_off"), warn: warnText }),
      kind: report.findings.length ? "warning" : "info",
    });
  } else if (method === "winc/canvasFrame") {
    frame(id, params);
  } else if (method === "winc/exit") {
    return false;
  } else if (method && id !== undefined) {
    send({ id, error: { code: -32601, message: t("msg.rpc_unsupported") } });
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
        throw new Error(t("msg.rpc_invalid"));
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
