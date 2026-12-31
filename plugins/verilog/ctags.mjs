import { t } from "./i18n.mjs";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";

const HDL_EXTENSIONS = new Set([".v", ".vh", ".vl", ".sv", ".svh", ".svp", ".vams", ".va"]);
const SKIP_DIRS = new Set([".git", "node_modules", ".svn", ".hg", "xsim.dir", "obj_dir", "work", "graft"]);
const MAX_SCAN_FILES = 300;
const MAX_SCAN_DEPTH = 6;

const fileCache = new Map();

// LSP SymbolKind 對應
export const SYMBOL_KIND = {
  FILE: 1,
  MODULE: 2,
  NAMESPACE: 3,
  PACKAGE: 4,
  CLASS: 5,
  METHOD: 6,
  PROPERTY: 7,
  FIELD: 8,
  ENUM: 10,
  INTERFACE: 11,
  FUNCTION: 12,
  VARIABLE: 13,
  CONSTANT: 14,
  ENUM_MEMBER: 22,
  STRUCT: 23,
  EVENT: 24,
  TYPE_PARAMETER: 26,
};

/**
 * 將 Universal Ctags 的 Verilog/SystemVerilog kind 字串映射到 LSP SymbolKind。
 * @param {string} kind Ctags kind 名稱
 * @returns {number} LSP SymbolKind 數值
 */
export function mapCtagsKindToSymbolKind(kind) {
  const k = String(kind || "").toLowerCase();
  if (k === "module" || k === "program") return SYMBOL_KIND.MODULE;
  if (k === "package") return SYMBOL_KIND.PACKAGE;
  if (k === "interface") return SYMBOL_KIND.INTERFACE;
  if (k === "class") return SYMBOL_KIND.CLASS;
  if (k === "function") return SYMBOL_KIND.FUNCTION;
  if (k === "task") return SYMBOL_KIND.METHOD;
  if (k === "port" || k === "member" || k === "modport") return SYMBOL_KIND.FIELD;
  if (k === "constant" || k === "parameter" || k === "define" || k === "localparam") return SYMBOL_KIND.CONSTANT;
  if (k === "enum") return SYMBOL_KIND.ENUM;
  if (k === "enumerator") return SYMBOL_KIND.ENUM_MEMBER;
  if (k === "struct") return SYMBOL_KIND.STRUCT;
  if (k === "typedef") return SYMBOL_KIND.TYPE_PARAMETER;
  if (k === "event") return SYMBOL_KIND.EVENT;
  return SYMBOL_KIND.VARIABLE;
}

/**
 * 檢查指定路徑的 ctags 是否為可用的 Universal Ctags。
 * @param {string} [ctagsPath="ctags"] ctags 執行檔路徑
 * @returns {{ available: boolean, universal: boolean, version: string, error?: string }}
 */
export function checkCtags(ctagsPath = "ctags") {
  const exe = (ctagsPath || "ctags").trim();
  const res = spawnSync(exe, ["--version"], {
    encoding: "utf8",
    timeout: 5000,
    windowsHide: true,
    shell: false,
  });
  if (res.error) {
    return { available: false, universal: false, version: "", error: res.error.message };
  }
  const out = `${res.stdout || ""}\n${res.stderr || ""}`.trim();
  const firstLine = out.split(/\r?\n/)[0] || "";
  const universal = /Universal Ctags/i.test(out);
  return {
    available: res.status === 0,
    universal,
    version: firstLine,
    error: res.status === 0 ? undefined : (firstLine || `exit ${res.status}`),
  };
}

/**
 * 解析 Universal Ctags JSON 輸出行（每行一筆 JSON 物件）。
 * @param {string} stdout ctags --output-format=json 的輸出
 * @returns {Array<{ name: string, path: string, line: number, kind: string, scope: string, scopeKind: string, language: string }>}
 */
export function parseCtagsJsonOutput(stdout) {
  const symbols = [];
  for (const rawLine of String(stdout || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.startsWith("{")) continue;
    try {
      const obj = JSON.parse(line);
      if (obj._type && obj._type !== "tag") continue;
      if (!obj.name || !obj.path) continue;
      const lineNum = Number(obj.line) || 1;
      symbols.push({
        name: String(obj.name),
        path: resolve(String(obj.path)),
        line: lineNum,
        kind: String(obj.kind || "variable"),
        scope: obj.scope ? String(obj.scope) : "",
        scopeKind: obj.scopeKind ? String(obj.scopeKind) : "",
        language: obj.language ? String(obj.language) : "SystemVerilog",
      });
    } catch {
      // 略過非 JSON 資訊行
    }
  }
  return symbols;
}

/**
 * 對單一或多個 HDL 檔案執行 Universal Ctags 索引。
 * @param {string[]} filePaths 絕對路徑陣列
 * @param {{ ctagsPath?: string }} [options] 選項
 * @returns {{ ok: boolean, symbols: Array<object>, error?: string }}
 */
export function runCtagsOnFiles(filePaths, options = {}) {
  const valid = filePaths.filter((p) => typeof p === "string" && p.length > 0);
  if (!valid.length) return { ok: true, symbols: [] };
  const exe = (options.ctagsPath || "ctags").trim();
  const args = [
    "--output-format=json",
    "--fields=+nKSz",
    "--excmd=number",
    "--sort=no",
    "--langmap=SystemVerilog:+.sv.svh.svp,Verilog:+.v.vh.vl.vams.va",
    "-o",
    "-",
    ...valid,
  ];
  const res = spawnSync(exe, args, {
    encoding: "utf8",
    timeout: 15000,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    shell: false,
  });
  if (res.error) {
    return { ok: false, symbols: [], error: t("ctags.exec", { command: exe, detail: res.error.message }) };
  }
  if (res.status !== 0 && !res.stdout) {
    return { ok: false, symbols: [], error: (res.stderr || t("ctags.exit", { status: res.status })).trim() };
  }
  return { ok: true, symbols: parseCtagsJsonOutput(res.stdout) };
}

/**
 * 對單一檔案取得 Ctags 符號（依檔案 mtime 快取）。
 * @param {string} filePath 絕對檔案路徑
 * @param {{ ctagsPath?: string, force?: boolean }} [options] 選項
 * @returns {{ ok: boolean, symbols: Array<object>, error?: string }}
 */
export function indexFileWithCtags(filePath, options = {}) {
  if (!filePath) return { ok: false, symbols: [], error: t("ctags.no_path") };
  const abs = resolve(filePath);
  const st = statSync(abs, { throwIfNoEntry: false });
  if (!st?.isFile()) return { ok: false, symbols: [], error: t("ctags.not_found", { path: abs }) };
  const cacheKey = `${options.ctagsPath || "ctags"}::${abs}`;
  const cached = fileCache.get(cacheKey);
  if (!options.force && cached && cached.mtimeMs === st.mtimeMs) {
    return { ok: true, symbols: cached.symbols };
  }
  const result = runCtagsOnFiles([abs], options);
  if (result.ok) {
    fileCache.set(cacheKey, { mtimeMs: st.mtimeMs, symbols: result.symbols });
  }
  return result;
}

/**
 * 遞迴列出工作區內的 HDL 檔案（最多 300 檔、深度 6 層）。
 * @param {string} rootDir 工作區根目錄
 * @returns {string[]} 檔案路徑清單
 */
export function collectHdlFiles(rootDir) {
  if (!rootDir) return [];
  const results = [];
  const walk = (dir, depth) => {
    if (depth > MAX_SCAN_DEPTH || results.length >= MAX_SCAN_FILES) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= MAX_SCAN_FILES) break;
      if (entry.name.startsWith(".") && entry.name !== ".") continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(full, depth + 1);
      } else if (entry.isFile() && HDL_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        results.push(full);
      }
    }
  };
  walk(resolve(rootDir), 0);
  return results;
}

/**
 * 索引工作區全部 HDL 檔案（分批交給 Universal Ctags 並回傳符號清單）。
 * @param {string} rootDir 工作區根目錄
 * @param {{ ctagsPath?: string }} [options] 選項
 * @returns {{ ok: boolean, symbols: Array<object>, files: string[], error?: string }}
 */
export function indexWorkspaceWithCtags(rootDir, options = {}) {
  const files = collectHdlFiles(rootDir);
  if (!files.length) return { ok: true, symbols: [], files: [] };
  const symbols = [];
  const batchSize = 50;
  for (let i = 0; i < files.length; i += batchSize) {
    const res = runCtagsOnFiles(files.slice(i, i + batchSize), options);
    if (!res.ok) return { ok: false, symbols, files, error: res.error };
    symbols.push(...res.symbols);
  }
  return { ok: true, symbols, files };
}

/**
 * 從指定文字的游標位置（1-based line, column）取出游標所在識別字。
 * @param {string} text 文件全文
 * @param {number} line 1-based 行號
 * @param {number} column 1-based 字元欄位
 * @returns {string} 識別字（找不到時回傳空字串）
 */
export function wordAtPosition(text, line, column) {
  const lines = String(text || "").split(/\r?\n/);
  const row = lines[line - 1] ?? "";
  const chars = [...row];
  let idx = Math.max(0, Math.min(chars.length, column - 1));
  const isWord = (c) => c !== undefined && /[A-Za-z0-9_$]/.test(c);
  if (!isWord(chars[idx]) && idx > 0 && isWord(chars[idx - 1])) idx -= 1;
  if (!isWord(chars[idx])) return "";
  let start = idx;
  while (start > 0 && isWord(chars[start - 1])) start -= 1;
  let end = idx + 1;
  while (end < chars.length && isWord(chars[end])) end += 1;
  return chars.slice(start, end).join("");
}

/**
 * 查找指定符號的定義（目前檔案、同層資料夾、工作區其他檔案依序優先）。
 * @param {string} symbolName 符號名稱
 * @param {{ currentFile?: string, workspaceRoot?: string, ctagsPath?: string }} context 查找情境
 * @returns {{ ok: boolean, matches: Array<object>, error?: string }}
 */
export function findSymbolDefinitions(symbolName, context = {}) {
  if (!symbolName) return { ok: true, matches: [] };
  const matches = [];
  const seen = new Set();
  const add = (sym) => {
    const key = `${sym.path}:${sym.line}:${sym.name}:${sym.kind}`;
    if (seen.has(key)) return;
    seen.add(key);
    matches.push(sym);
  };

  if (context.currentFile) {
    const cur = indexFileWithCtags(context.currentFile, { ctagsPath: context.ctagsPath });
    if (!cur.ok) return { ok: false, matches: [], error: cur.error };
    for (const sym of cur.symbols) {
      if (sym.name === symbolName) add(sym);
    }
  }
  if (context.workspaceRoot) {
    const ws = indexWorkspaceWithCtags(context.workspaceRoot, { ctagsPath: context.ctagsPath });
    if (!ws.ok && !matches.length) return { ok: false, matches: [], error: ws.error };
    for (const sym of ws.symbols) {
      if (sym.name === symbolName) add(sym);
    }
  }
  if (context.currentFile) {
    const fileKey = (path) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
    const current = fileKey(context.currentFile);
    const directory = dirname(current);
    const rank = (path) => {
      const key = fileKey(path);
      return key === current ? 0 : dirname(key) === directory ? 1 : 2;
    };
    matches.sort((left, right) => rank(left.path) - rank(right.path));
  }
  return { ok: true, matches };
}

/**
 * 讀取定義位置附近的程式碼片段（供 Hover 與 Peek 使用）。
 * @param {string} filePath 檔案路徑
 * @param {number} line 1-based 行號
 * @param {number} [radius=3] 上下行數
 * @returns {{ declaration: string, snippet: string, startLine: number, endLine: number }}
 */
export function readDefinitionContext(filePath, line, radius = 3) {
  try {
    const text = readFileSync(filePath, "utf8");
    const lines = text.split(/\r?\n/);
    const idx = Math.max(0, Math.min(lines.length - 1, line - 1));
    const startIdx = Math.max(0, idx - radius);
    const endIdx = Math.min(lines.length - 1, idx + radius);
    const declaration = (lines[idx] || "").trim();
    const snippet = lines
      .slice(startIdx, endIdx + 1)
      .map((l, offset) => {
        const ln = startIdx + offset + 1;
        const marker = ln === line ? ">" : " ";
        return `${marker} ${String(ln).padStart(4, " ")} | ${l}`;
      })
      .join("\n");
    return { declaration, snippet, startLine: startIdx + 1, endLine: endIdx + 1 };
  } catch {
    return { declaration: "", snippet: "", startLine: line, endLine: line };
  }
}

/**
 * 格式化符號的 Hover Markdown 說明文字。
 * @param {object} sym Ctags 符號物件
 * @returns {string} Markdown 內容
 */
export function formatHoverMarkdown(sym) {
  const ctx = readDefinitionContext(sym.path, sym.line, 1);
  const scopeText = sym.scope ? t("ctags.scope", { kind: sym.scopeKind ?? "", name: sym.scope }) : "";
  const lines = [
    `**${sym.name}** \`${sym.kind}\`${scopeText}`,
    t("ctags.location", { location: `${basename(sym.path)}:${sym.line}` }),
  ];
  if (ctx.declaration) {
    lines.push("", "```systemverilog", ctx.declaration, "```");
  }
  return lines.join("\n");
}

function stripVerilogComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\r\n]/g, " "))
    .replace(/\/\/[^\r\n]*/g, "");
}

/**
 * 解析指定模組的參數與埠口清單，供「選模組並插入實例」產生具名實例化模板。
 * 同時支援 ANSI（module foo #(...) (input ...);）與非 ANSI（module foo(a, b); input a; ...）寫法。
 * @param {string} source 檔案原始碼
 * @param {string} moduleName 模組名稱
 * @returns {{ name: string, params: Array<{ name: string, defaultValue: string }>, ports: Array<{ name: string, direction: string }> } | null}
 */
export function parseModuleInterface(source, moduleName) {
  const clean = stripVerilogComments(source);
  const escaped = moduleName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const modRe = new RegExp(`\\bmodule\\s+(?:automatic\\s+|static\\s+)?${escaped}\\b`, "m");
  const match = modRe.exec(clean);
  if (!match) return null;

  let pos = match.index + match[0].length;
  const skipWs = () => {
    while (pos < clean.length && /\s/.test(clean[pos])) pos++;
  };
  const readBalanced = () => {
    if (clean[pos] !== "(") return null;
    const start = pos + 1;
    let depth = 0;
    while (pos < clean.length) {
      if (clean[pos] === "(") depth++;
      else if (clean[pos] === ")") {
        depth--;
        if (depth === 0) {
          const inner = clean.slice(start, pos);
          pos++;
          return inner;
        }
      }
      pos++;
    }
    return null;
  };

  const params = [];
  const ports = [];

  skipWs();
  if (clean[pos] === "#") {
    pos++;
    skipWs();
    const paramBlock = readBalanced();
    if (paramBlock) {
      for (const seg of paramBlock.split(",")) {
        const eq = seg.indexOf("=");
        const lhs = (eq >= 0 ? seg.slice(0, eq) : seg).trim();
        const rhs = eq >= 0 ? seg.slice(eq + 1).trim() : "";
        const nameMatch = /([A-Za-z_][A-Za-z0-9_$]*)\s*$/.exec(lhs);
        if (nameMatch) {
          params.push({ name: nameMatch[1], defaultValue: rhs || nameMatch[1] });
        }
      }
    }
  }

  skipWs();
  const portBlock = readBalanced();
  const endModMatch = /\bendmodule\b/.exec(clean.slice(pos));
  const body = endModMatch ? clean.slice(pos, pos + endModMatch.index) : clean.slice(pos);

  if (portBlock) {
    const hasAnsiDir = /\b(?:input|output|inout|ref)\b/.test(portBlock);
    if (hasAnsiDir) {
      let currentDir = "input";
      for (const rawSeg of portBlock.split(",")) {
        const seg = rawSeg.replace(/=[\s\S]*$/, "").trim();
        if (!seg) continue;
        const dirMatch = /\b(input|output|inout|ref)\b/.exec(seg);
        if (dirMatch) currentDir = dirMatch[1];
        const withoutDims = seg.replace(/\[[^\]]*\]/g, " ").trim();
        const nameMatch = /([A-Za-z_][A-Za-z0-9_$]*)\s*$/.exec(withoutDims);
        if (nameMatch) ports.push({ name: nameMatch[1], direction: currentDir });
      }
    } else {
      // 非 ANSI 埠清單：從模組本體掃描方向宣告，保持埠口順序
      const dirMap = new Map();
      const bodyPortRe = /\b(input|output|inout)\b([^;]*);/g;
      let bm;
      while ((bm = bodyPortRe.exec(body)) !== null) {
        const dir = bm[1];
        const decl = bm[2].replace(/\b(?:wire|reg|logic|signed|unsigned)\b/g, " ").replace(/\[[^\]]*\]/g, " ");
        for (const item of decl.split(",")) {
          const nm = /([A-Za-z_][A-Za-z0-9_$]*)\s*$/.exec(item.trim());
          if (nm) dirMap.set(nm[1], dir);
        }
      }
      for (const rawSeg of portBlock.split(",")) {
        const nm = /([A-Za-z_][A-Za-z0-9_$]*)/.exec(rawSeg.trim());
        if (nm) ports.push({ name: nm[1], direction: dirMap.get(nm[1]) || "port" });
      }
    }
  }

  return { name: moduleName, params, ports };
}

/**
 * 依據解析後的模組介面產生具名實例化 snippet（含 tabstop，支援 winc/applyEdit snippet: true）。
 * @param {{ name: string, params: Array<{ name: string, defaultValue: string }>, ports: Array<{ name: string, direction: string }> }} iface 模組介面
 * @param {{ indent?: string }} [options] 縮排選項
 * @returns {string} Snippet 字串
 */
export function generateInstantiationSnippet(iface, options = {}) {
  const indent = options.indent ?? "  ";
  let tabstop = 1;
  const lines = [];
  const instName = `\${${tabstop++}:u_${iface.name}}`;

  if (iface.params.length) {
    lines.push(`${iface.name} #(`);
    const maxP = Math.max(...iface.params.map((p) => p.name.length));
    iface.params.forEach((p, idx) => {
      const comma = idx < iface.params.length - 1 ? "," : "";
      const pad = " ".repeat(maxP - p.name.length);
      lines.push(`${indent}.${p.name}${pad} (\${${tabstop++}:${p.defaultValue}})${comma}`);
    });
    lines.push(`) ${instName} (`);
  } else {
    lines.push(`${iface.name} ${instName} (`);
  }

  if (iface.ports.length) {
    const maxPort = Math.max(...iface.ports.map((p) => p.name.length));
    iface.ports.forEach((p, idx) => {
      const comma = idx < iface.ports.length - 1 ? "," : "";
      const pad = " ".repeat(maxPort - p.name.length);
      lines.push(`${indent}.${p.name}${pad} (\${${tabstop++}:${p.name}})${comma}`);
    });
  }
  lines.push(");$0");
  return lines.join("\n");
}
