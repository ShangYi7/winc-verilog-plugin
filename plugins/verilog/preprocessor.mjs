import { t } from "./i18n.mjs";
import { loadProject } from "./project-settings.mjs";

const DIRECTIVE_RE = /^([ \t]*)`(ifdef|ifndef|elsif|else|endif|define|undef)\b(.*)$/;
const IDENT_RE = /^\s*([A-Za-z_][A-Za-z0-9_$]*)/;

/**
 * 解析設定字串中的巨集定義清單（支援逗號、分號或換行分隔，例如 "SIM=1, DEBUG"）。
 * @param {string | Record<string, unknown> | null | undefined} raw 設定值
 * @returns {Set<string>} 已定義的巨集名稱集合
 */
export function parseConfiguredMacros(raw) {
  const macros = new Set();
  if (!raw) return macros;
  if (typeof raw === "object" && !Array.isArray(raw)) {
    for (const [key, val] of Object.entries(raw)) {
      if (val !== false && /^[A-Za-z_][A-Za-z0-9_$]*$/.test(key)) macros.add(key);
    }
    return macros;
  }
  if (typeof raw !== "string") return macros;
  for (const token of raw.split(/[\s,;]+/)) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    const name = (eq >= 0 ? trimmed.slice(0, eq) : trimmed).trim();
    if (/^[A-Za-z_][A-Za-z0-9_$]*$/.test(name)) macros.add(name);
  }
  return macros;
}

/**
 * 從 winc-verilog.json 讀取專案層級的 defines 巨集（檔案不存在或無效時回傳空集合）。
 * @param {string | null | undefined} filePath 文件本機路徑
 * @returns {Set<string>} 專案巨集集合
 */
export function loadProjectMacros(filePath) {
  const macros = new Set();
  if (!filePath) return macros;
  try {
    const project = loadProject(filePath);
    if (!project?.options) return macros;
    for (let i = 0; i < project.options.length - 1; i++) {
      if (project.options[i] !== "-D") continue;
      const spec = project.options[i + 1] ?? "";
      const name = spec.split("=")[0]?.trim();
      if (name && /^[A-Za-z_][A-Za-z0-9_$]*$/.test(name)) macros.add(name);
    }
  } catch {
    // 專案設定缺失或解析失敗時不影響前處理器淡化
  }
  return macros;
}

/**
 * 移除該行中的註解與字串（保留跨行區塊註解狀態），供安全判斷行首前處理器指令。
 * @param {string} line 原始行文字
 * @param {boolean} inBlockComment 進入本行前是否在區塊註解內
 * @returns {{ code: string, inBlockComment: boolean }} 去除註解後的片段與新狀態
 */
function stripCommentsForDirective(line, inBlockComment) {
  let out = "";
  let i = 0;
  let inString = false;
  while (i < line.length) {
    const ch = line[i];
    const next = line[i + 1] ?? "";
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }
    if (inString) {
      if (ch === "\\") {
        i += 2;
      } else if (ch === "\"") {
        inString = false;
        i += 1;
      } else {
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "/") break;
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (ch === "\"") {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return { code: out, inBlockComment };
}

/**
 * 計算 Verilog / SystemVerilog / Verilog-AMS 文件中所有非作用條件編譯區間。
 * 支援 `ifdef / `ifndef / `elsif / `else / `endif 任意深度巢狀，以及作用區內的 `define / `undef。
 * @param {string} text 文件全文
 * @param {Iterable<string>} [initialMacros] 外部設定與專案巨集名稱
 * @returns {{ inactiveLines: number[], inactiveBlocks: Array<{ startLine: number, endLine: number, reason: string }>, activeMacros: Set<string> }}
 */
export function computeInactiveRegions(text, initialMacros = []) {
  const activeMacros = new Set(initialMacros);
  const lines = text.split(/\r?\n/);
  // stack 元素：{ parentActive, branchActive, branchTaken, reason }
  const stack = [];
  const inactiveLines = [];
  const inactiveBlocks = [];
  let currentBlock = null;
  let inBlockComment = false;

  const isCurrentlyActive = () => stack.every((frame) => frame.parentActive && frame.branchActive);

  const closeBlock = () => {
    if (currentBlock) {
      inactiveBlocks.push(currentBlock);
      currentBlock = null;
    }
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNum = idx + 1;
    const rawLine = lines[idx];
    const startedInBlock = inBlockComment;
    const stripped = stripCommentsForDirective(rawLine, inBlockComment);
    inBlockComment = stripped.inBlockComment;

    const match = !startedInBlock ? DIRECTIVE_RE.exec(stripped.code) : null;
    if (match) {
      const directive = match[2];
      const rest = match[3] ?? "";

      if (directive === "ifdef" || directive === "ifndef") {
        const name = IDENT_RE.exec(rest)?.[1] ?? "";
        const parentActive = isCurrentlyActive();
        const cond = directive === "ifdef" ? activeMacros.has(name) : !activeMacros.has(name);
        const branchActive = parentActive && cond;
        const reason = !parentActive
          ? t("preproc.parent_inactive")
          : directive === "ifdef"
            ? t("preproc.undef", { name: name || "?" })
            : t("preproc.defined", { name: name || "?" });
        stack.push({ parentActive, branchActive, branchTaken: branchActive, reason });
        if (!branchActive && parentActive) {
          closeBlock();
          currentBlock = { startLine: lineNum, endLine: lineNum, reason };
        }
        continue;
      }

      if (directive === "elsif" && stack.length > 0) {
        const top = stack[stack.length - 1];
        const name = IDENT_RE.exec(rest)?.[1] ?? "";
        const cond = activeMacros.has(name);
        top.branchActive = top.parentActive && !top.branchTaken && cond;
        if (top.branchActive) {
          top.branchTaken = true;
          closeBlock();
        } else if (top.parentActive) {
          top.reason = top.branchTaken ? t("preproc.prev_taken") : t("preproc.undef", { name: name || "?" });
          closeBlock();
          currentBlock = { startLine: lineNum, endLine: lineNum, reason: top.reason };
        }
        continue;
      }

      if (directive === "else" && stack.length > 0) {
        const top = stack[stack.length - 1];
        top.branchActive = top.parentActive && !top.branchTaken;
        if (top.branchActive) {
          top.branchTaken = true;
          closeBlock();
        } else if (top.parentActive) {
          top.reason = t("preproc.prev_taken");
          closeBlock();
          currentBlock = { startLine: lineNum, endLine: lineNum, reason: top.reason };
        }
        continue;
      }

      if (directive === "endif" && stack.length > 0) {
        stack.pop();
        if (isCurrentlyActive()) closeBlock();
        continue;
      }

      if (isCurrentlyActive()) {
        const name = IDENT_RE.exec(rest)?.[1];
        if (directive === "define" && name) activeMacros.add(name);
        else if (directive === "undef" && name) activeMacros.delete(name);
      } else {
        inactiveLines.push(lineNum);
        if (currentBlock) currentBlock.endLine = lineNum;
      }
      continue;
    }

    if (!isCurrentlyActive()) {
      inactiveLines.push(lineNum);
      if (currentBlock) {
        currentBlock.endLine = lineNum;
      } else {
        const reason = stack[stack.length - 1]?.reason ?? t("preproc.default_reason");
        currentBlock = { startLine: lineNum, endLine: lineNum, reason };
      }
    }
  }

  closeBlock();
  return { inactiveLines, inactiveBlocks, activeMacros };
}

/**
 * 將非作用區域轉為 Winc 原生 `winc/setColors`（語意色 `comment` 淡化）與 `winc/setDecorations` 載荷。
 * @param {{ document: number, revision: number, text: string }} doc 文件物件
 * @param {Iterable<string>} macros 外部巨集
 * @param {{ enabled?: boolean, showAnnotations?: boolean }} [options] 選項
 * @returns {{ colors: object, decorations: object, inactiveLines: number[], inactiveBlocks: Array<object> }}
 */
export function buildInactiveHighlightPayloads(doc, macros, options = {}) {
  const enabled = options.enabled !== false;
  const showAnnotations = options.showAnnotations !== false;
  if (!enabled) {
    return {
      colors: { document: doc.document, revision: doc.revision, kinds: ["comment"], data: [] },
      decorations: { document: doc.document, revision: doc.revision, items: [] },
      inactiveLines: [],
      inactiveBlocks: [],
    };
  }

  const lines = doc.text.split(/\r?\n/);
  const { inactiveLines, inactiveBlocks } = computeInactiveRegions(doc.text, macros);
  const data = [];
  for (const lineNum of inactiveLines) {
    const lineText = lines[lineNum - 1] ?? "";
    const charLen = [...lineText].length;
    if (charLen > 0) {
      // winc/setColors data 格式：[line, column, length, kindIndex]（皆為 1-based 字元座標）
      data.push(lineNum, 1, charLen, 0);
    }
  }

  const items = showAnnotations
    ? inactiveBlocks.slice(0, 200).map((blk) => ({
      line: blk.startLine,
      text: t("preproc.inactive", { reason: blk.reason }),
      tone: "info",
      tooltip: t("preproc.tooltip", { reason: blk.reason }),
    }))
    : [];

  return {
    colors: { document: doc.document, revision: doc.revision, kinds: ["comment"], data },
    decorations: { document: doc.document, revision: doc.revision, items },
    inactiveLines,
    inactiveBlocks,
  };
}
