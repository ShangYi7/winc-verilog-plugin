import { readFileSync } from "node:fs";
import { basename, dirname, extname } from "node:path";
import { completionProvider, KIND } from "./completion.mjs";
import { buildDoctorPageNodes, runDoctor } from "./doctor.mjs";
import { formatVerilogSource } from "./formatter.mjs";
import { runLinter } from "./linter.mjs";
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
      rejectPromise(new Error(`Winc 請求 ${method} 逾時。`));
    }, timeoutMs);
    pendingRequests.set(id, {
      resolve: (val) => { clearTimeout(timer); resolvePromise(val); },
      reject: (err) => { clearTimeout(timer); rejectPromise(err); },
    });
    send({ id, method, params });
  });
}

let pluginSettings = {};
let workspaceRoot = "";

function getCtagsPath() {
  return (typeof pluginSettings.ctagsPath === "string" && pluginSettings.ctagsPath.trim()) || "ctags";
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
const handleStimulus = stimulusPage(send);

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

const LINT_EXTENSIONS = new Set([".v", ".vh", ".vl", ".sv", ".svh", ".svp"]);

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
      notify("winc/notify", { message: result.error || "Linter 執行失敗。", kind: "error" });
    }
    return;
  }
  notify("winc/setDiagnostics", { files: result.files, replace: false });
  if (options.manual) {
    const count = result.files.reduce((acc, f) => acc + (f.items?.length || 0), 0);
    notify("winc/notify", {
      message: result.linter === "none"
        ? "Linter 目前設為停用（none），已清除診斷。"
        : `Linter（${result.linter}）檢查完成：共 ${count} 筆診斷。`,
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
      button("open-external", "外部檢視器"),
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
    } else if (id === "open-external") {
      try {
        const chosen = chooseWaveformViewer(state.path, pluginSettings, { forceMode: "external" });
        if (chosen.mode === "wcp") {
          state.message = chosen.reason;
          sendWcpLoad(state.path, { host: chosen.host, port: chosen.port }).then((res) => {
            state.message = res.ok ? `已透過 WCP（${res.host}:${res.port}）載入波形。` : (res.error || "WCP 載入失敗。");
            render(tab, state);
          });
        } else {
          const launched = launchExternalWaveformViewer(chosen.command, state.path);
          state.message = launched.ok ? `已使用外部檢視器 ${chosen.command} 開啟波形。` : (launched.error || "無法啟動外部檢視器。");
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

function renderDoctor(tab, activeFile = lastActiveFile) {
  const report = runDoctor({ workspaceRoot, activeFile, settings: pluginSettings });
  notify("winc/render", { page: DOCTOR_PAGE, tab, wide: true, nodes: buildDoctorPageNodes(report) });
  return report;
}

async function openWaveformByMode(contextPath, forceMode) {
  const waveformPath = findWaveform(contextPath);
  const decision = await resolveWaveformViewer(waveformPath, pluginSettings, { forceMode });
  if (decision.mode === "wcp") {
    const res = await sendWcpLoad(waveformPath, { host: decision.host, port: decision.port });
    if (!res.ok) {
      // auto 模式下若 WCP 傳送失敗且為本機 VCD，回落至內建檢視器
      if (!forceMode && String(pluginSettings.waveformViewer || "auto").toLowerCase() === "auto" && /\.vcd$/i.test(waveformPath)) {
        notify("winc/openFile", { path: waveformPath });
        notify("winc/notify", { message: `VaporView WCP 載入失敗，已自動回落至內建波形檢視器（${res.error}）。`, kind: "warning" });
        return;
      }
      throw new Error(res.error || "無法透過 WCP 載入波形。");
    }
    notify("winc/notify", { message: decision.reason, kind: "info" });
  } else if (decision.mode === "external") {
    const res = launchExternalWaveformViewer(decision.command, waveformPath);
    if (!res.ok) throw new Error(res.error || "無法啟動外部波形檢視器。");
    notify("winc/notify", { message: decision.reason, kind: "info" });
  } else {
    notify("winc/openFile", { path: waveformPath });
  }
}

function renderPeek(tab, data) {
  const nodes = [];
  if (!data || !data.matches?.length) {
    nodes.push({ type: "heading", text: "符號定義預覽（Peek）" }, text("目前沒有可預覽的符號定義。"));
  } else {
    nodes.push({ type: "heading", text: `定義預覽：${data.symbol}` });
    data.matches.slice(0, 8).forEach((m, idx) => {
      const ctx = readDefinitionContext(m.path, m.line, 4);
      nodes.push(row([
        text(`${basename(m.path)}:${m.line}  [${m.kind}]${m.scope ? ` (${m.scope})` : ""}`),
        button(`peek-jump-${idx}`, "跳轉至此定義"),
      ]));
      if (ctx.snippet) {
        nodes.push({ type: "code", language: "verilog", text: ctx.snippet });
      }
      nodes.push({ type: "separator" });
    });
  }
  notify("winc/render", { page: PEEK_PAGE, tab, wide: true, nodes });
}

async function handleCtagsAction(action, context) {
  const ctagsPath = getCtagsPath();
  const contextPath = context?.path || "";
  const root = workspaceRoot || (contextPath ? dirname(contextPath) : "");

  if (action === "ctags-symbols") {
    const editor = await requestHost("winc/getEditor").catch(() => null);
    const filePath = editor?.path || contextPath;
    if (!filePath) {
      notify("winc/notify", { message: "請先開啟本機 Verilog / SystemVerilog 檔案。", kind: "warning" });
      return;
    }
    const res = indexFileWithCtags(filePath, { ctagsPath, force: true });
    if (!res.ok) {
      notify("winc/notify", { message: res.error || "Universal Ctags 執行失敗。", kind: "error" });
      return;
    }
    if (!res.symbols.length) {
      notify("winc/notify", { message: "此檔案未找到 Ctags 符號。", kind: "info" });
      return;
    }
    const items = res.symbols.slice(0, 500).map((s) => ({
      label: s.name,
      detail: `${s.kind}${s.scope ? ` · ${s.scope}` : ""} · 第 ${s.line} 行`,
    }));
    const picked = await requestHost("winc/showPick", {
      title: `文件符號（${basename(filePath)}）`,
      placeholder: "輸入符號名稱篩選…",
      items,
    });
    if (typeof picked?.index === "number" && res.symbols[picked.index]) {
      const target = res.symbols[picked.index];
      notify("winc/openFile", { path: target.path, line: target.line, column: 1, view: "text" });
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
      notify("winc/notify", { message: "請先將游標移到要查詢的符號上。", kind: "warning" });
      return;
    }
    const res = findSymbolDefinitions(symbol, { currentFile: filePath, workspaceRoot: root, ctagsPath });
    if (!res.ok) {
      notify("winc/notify", { message: res.error || "Universal Ctags 查詢失敗。", kind: "error" });
      return;
    }
    if (!res.matches.length) {
      notify("winc/notify", { message: `找不到符號「${symbol}」的定義。`, kind: "info" });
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
          title: `跳轉到「${symbol}」定義`,
          items: res.matches.map((m) => ({
            label: `${m.name} (${m.kind})`,
            detail: `${basename(m.path)}:${m.line}${m.scope ? ` · ${m.scope}` : ""}`,
          })),
        });
        if (typeof picked?.index !== "number") return;
        target = res.matches[picked.index];
      }
      notify("winc/openFile", { path: target.path, line: target.line, column: 1, view: "text" });
      return;
    }

    // ctags-peek-definition
    lastPeekData = { symbol, matches: res.matches };
    if (peekTabs.size > 0) {
      for (const tabId of peekTabs.keys()) {
        peekTabs.set(tabId, lastPeekData);
        renderPeek(tabId, lastPeekData);
      }
    }
    const items = res.matches.map((m) => {
      const ctx = readDefinitionContext(m.path, m.line, 0);
      return {
        label: `${basename(m.path)}:${m.line} [${m.kind}]`,
        detail: ctx.declaration || formatHoverMarkdown(m).slice(0, 120),
      };
    });
    const picked = await requestHost("winc/showPick", {
      title: `預覽定義（Peek）：${symbol}（選取即可跳轉）`,
      items,
    });
    if (typeof picked?.index === "number" && res.matches[picked.index]) {
      const target = res.matches[picked.index];
      notify("winc/openFile", { path: target.path, line: target.line, column: 1, view: "text" });
    }
    return;
  }

  if (action === "ctags-instantiate-module") {
    const editor = await requestHost("winc/getEditor").catch(() => null);
    if (!editor || typeof editor.document !== "number") {
      notify("winc/notify", { message: "請先在文字編輯器開啟目標 Verilog / SystemVerilog 檔案。", kind: "warning" });
      return;
    }
    const scanRoot = root || (editor.path ? dirname(editor.path) : "");
    const ws = indexWorkspaceWithCtags(scanRoot, { ctagsPath });
    if (!ws.ok) {
      notify("winc/notify", { message: ws.error || "Universal Ctags 掃描模組失敗。", kind: "error" });
      return;
    }
    const modules = ws.symbols.filter((s) => String(s.kind).toLowerCase() === "module");
    if (!modules.length) {
      notify("winc/notify", { message: "工作區中找不到任何模組宣告。", kind: "info" });
      return;
    }
    const picked = await requestHost("winc/showPick", {
      title: "選擇要實例化的模組（Ctags）",
      placeholder: "輸入模組名稱篩選…",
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
    notify("winc/notify", { message: `已插入模組 ${chosen.name} 的具名實例。`, kind: "info" });
  }
}

function dispatch({ id, method, params = {}, result, error }) {
  if (!method && id !== undefined && pendingRequests.has(id)) {
    const waiter = pendingRequests.get(id);
    pendingRequests.delete(id);
    if (error) waiter.reject(new Error(error.message || "Winc 請求失敗"));
    else waiter.resolve(result);
    return true;
  }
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
      const doc = completion.getDocument(params.document);
      refreshPreprocessor(doc);
      if (method === "winc/documentOpened" && pluginSettings.lintOnOpen !== false && doc?.path) {
        runLinterForFile(doc.path, { revision: doc.revision, manual: false });
      }
    }
    return true;
  }
  if (method === "winc/documentSaved") {
    if (pluginSettings.lintOnSave !== false && typeof params.path === "string" && params.path) {
      runLinterForFile(params.path, { revision: params.revision, manual: false });
    }
    return true;
  }
  if (method === "winc/format") {
    if (id !== undefined) {
      const doc = completion.getDocument(params.document);
      if (!doc || typeof doc.text !== "string") {
        send({ id, result: { edits: [] } });
      } else {
        const res = formatVerilogSource(doc.text, pluginSettings, { filePath: doc.path });
        if (res.ok) {
          send({ id, result: { edits: res.edits } });
        } else {
          send({ id, error: { code: -32000, message: res.error || "格式化失敗。" } });
        }
      }
    }
    return true;
  }
  if (handleStimulus({ id, method, params })) return true;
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
      renderDoctor(params.tab);
    } else if (peekData && /^peek-jump-\d+$/.test(params.id ?? "")) {
      const idx = Number(params.id.slice(10));
      const target = peekData.matches?.[idx];
      if (target) notify("winc/openFile", { path: target.path, line: target.line, column: 1, view: "text" });
    } else {
      const state = tabs.get(params.tab);
      if (state) clicked(params.tab, state, params.id);
    }
  } else if (method === "winc/action" && params.action === "run-linter") {
    const targetPath = params.context?.path || "";
    if (!targetPath) {
      notify("winc/notify", { message: "請先開啟本機 Verilog / SystemVerilog 檔案。", kind: "warning" });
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
      notify("winc/notify", { message: "專案設定已就緒，請從檔案樹開啟 " + path });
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
  } else if (method === "winc/action" && params.action === "run-doctor") {
    const activeFile = params.context?.path || lastActiveFile;
    const report = runDoctor({ workspaceRoot, activeFile, settings: pluginSettings });
    for (const tabId of doctorTabs) {
      notify("winc/render", { page: DOCTOR_PAGE, tab: tabId, wide: true, nodes: buildDoctorPageNodes(report) });
    }
    const okCount = report.tools.filter((t) => t.status === "ok").length;
    const warnText = report.findings.length ? `；提醒：${report.findings[0]}` : "；目前設定工具皆正常。";
    notify("winc/notify", {
      message: `Doctor 只讀診斷完成：可用工具 ${okCount}/${report.tools.length}，WSL：${report.wsl.available ? "可用" : "未啟用"}${warnText}`,
      kind: report.findings.length ? "warning" : "info",
    });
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
