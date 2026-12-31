// NOTE: 內建零依賴基礎 Verilog / SystemVerilog 格式化器。
// 設計原則：絕不改變程式碼語意；完整保留註解、字串、前處理器巨集；不認識的語法結構原封不動；保證冪等。

const OPEN_BLOCK_WORDS = new Set([
  "module", "macromodule", "begin", "case", "casex", "casez",
  "function", "task", "generate", "interface", "package", "class",
  "specify", "primitive", "table", "clocking", "program", "property",
  "sequence", "covergroup", "checker", "config", "fork",
]);

const CLOSE_BLOCK_WORDS = new Set([
  "end", "endmodule", "endcase", "endfunction", "endtask", "endgenerate",
  "endinterface", "endpackage", "endclass", "endspecify", "endprimitive",
  "endtable", "endclocking", "endprogram", "endproperty", "endsequence",
  "endgroup", "endchecker", "endconfig", "join", "join_any", "join_none",
]);

// 多字元運算子先比對，並把字串、註解、跳脫識別字及有進位的數字視為完整語元。
const SPACING_TOKEN = /(?<space>[ \t]+)|(?<comment>\/\/.*|\/\*.*?\*\/)|(?<string>"(?:\\.|[^"\\])*")|(?<escaped>\\[^\s]+)|(?<number>(?:[0-9][0-9_]*[ \t]*)?'[sS]?[bBoOdDhH][ \t]*[0-9a-fA-FxXzZ?_]+|'[01xXzZ]|[0-9][0-9_]*(?:\.[0-9][0-9_]*)?(?:[eE][+-]?[0-9][0-9_]*)?(?:[munpf]?s)?(?![\w$]))|(?<word>[A-Za-z_$][\w$]*)|(?<symbol><<<=|>>>=|===|!==|==\?|!=\?|<<<|>>>|<<=|>>=|\|->|\|=>|#-#|#=#|&&&|\+\+|--|\*\*|<<|>>|<=|>=|==|!=|&&|\|\||~&|~\||~\^|\^~|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|::|##|\+:|-:|->>|->|=>|\*>|\.\*|[=+*/%&|^~!<>?:,;().\[\]{}@#-])/y;
const INFIX = new Set("= <= >= == != === !== ==? !=? < > + - * / % & | ^ ^~ ~^ && || << >> <<< >>> ** += -= *= /= %= &= |= ^= <<= >>= <<<= >>>=".split(" "));
const GROUP_KEYWORDS = new Set("if else for foreach while repeat wait case casex casez randcase always always_comb always_ff always_latch return assign assert assume cover expect".split(" "));

/** 只接受可完整辨識的單行，並保留每個語元的位置供空白處理。 */
function spacingTokens(line) {
  const tokens = [];
  for (let offset = 0; offset < line.length;) {
    SPACING_TOKEN.lastIndex = offset;
    const match = SPACING_TOKEN.exec(line);
    if (!match || (line.startsWith("/*", offset) && !match.groups.comment)) return null;
    const kind = Object.keys(match.groups).find((name) => match.groups[name] !== undefined);
    if (kind !== "space") tokens.push({ kind, text: match[0], start: offset, end: SPACING_TOKEN.lastIndex });
    offset = SPACING_TOKEN.lastIndex;
  }
  return tokens;
}

/** 只改已知語元之間的空白，重新掃描後若有任何語元差異就保留原行。 */
function cleanSpacing(line) {
  const tokens = spacingTokens(line);
  if (!tokens) return null;
  if (tokens.length === 0) return "";
  const binary = tokens.map(({ text }, index) => {
    const prev = tokens[index - 1];
    const next = tokens[index + 1];
    if (!prev || !next || !INFIX.has(text)) return false;
    const leftValue = ["number", "word", "string", "escaped"].includes(prev.kind) || [")", "]", "}", "++", "--"].includes(prev.text);
    return leftValue && !GROUP_KEYWORDS.has(prev.text) && next.kind !== "comment";
  });
  let output = line.slice(0, tokens[0].end);
  for (let i = 1; i < tokens.length; i++) {
    const prev = tokens[i - 1];
    const token = tokens[i];
    const gap = line.slice(prev.end, token.start);
    const protectedGap = [prev.kind, token.kind].some((kind) => kind === "escaped" || kind === "comment");
    const spaced = binary[i - 1] || binary[i]
      || (prev.text === "," && ![")", "]", "}", ","].includes(token.text))
      || (GROUP_KEYWORDS.has(prev.text) && ["(", "@", "#"].includes(token.text));
    output += (spaced && !protectedGap ? " " : gap) + token.text;
  }
  const last = tokens.at(-1);
  if (last.kind === "escaped") output += line.slice(last.end);
  const checked = spacingTokens(output);
  return checked?.length === tokens.length && checked.every((token, i) => token.kind === tokens[i].kind && token.text === tokens[i].text)
    ? output : line;
}

/**
 * 將單行拆分出「程式碼語元」並維護跨行區塊註解狀態，絕不修改字串與註解內容。
 * @param {string} line 單行文字
 * @param {string} mode 進入此行前的語法狀態
 * @returns {{ codeOnly: string, mode: string }}
 */
function lexLine(line, mode) {
  let codeOnly = "";
  let i = 0;

  while (i < line.length) {
    const ch = line[i];
    const next = line[i + 1] ?? "";

    if (mode === "block_comment") {
      if (ch === "*" && next === "/") {
        mode = "code";
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }

    if (mode === "string") {
      if (ch === "\\" && i + 1 < line.length) {
        i += 2;
      } else if (ch === "\"") {
        mode = "code";
        i += 1;
      } else {
        i += 1;
      }
      continue;
    }

    // code 模式
    if (ch === "/" && next === "/") {
      break;
    }
    if (ch === "/" && next === "*") {
      mode = "block_comment";
      codeOnly += " ";
      i += 2;
      continue;
    }
    if (ch === "\"") {
      mode = "string";
      codeOnly += " ";
      i += 1;
      continue;
    }
    if (ch === "\\") {
      // 跳過跳脫識別字，裡面的括號和註解記號都只是名稱的一部分。
      codeOnly += "_";
      i += /^\\[^\s]*/.exec(line.slice(i))[0].length;
      continue;
    }
    codeOnly += ch;
    i += 1;
  }

  return { codeOnly, mode };
}

/** 只修剪行尾。跨行字串、巨集續行與加密區中的空白可能屬於原始資料。 */
export function trimVerilogLineEnds(source, ranges) {
  const lines = source.split(/(\r\n|\n|\r)/);
  let mode = "code";
  let continuation = false;
  let protectedRegion = false;
  let macroDepth = 0;
  for (let index = 0; index < lines.length; index += 2) {
    const line = lines[index];
    const lexed = lexLine(line, mode);
    const wasContinuation = continuation;
    continuation = /\\[ \t\u3000]*$/.test(line);
    mode = lexed.mode;
    const macro = /`[A-Za-z_][\w$]*[ \t]*\(/.exec(lexed.codeOnly);
    const inMacro = macroDepth > 0;
    if (inMacro || macro) {
      const code = inMacro ? lexed.codeOnly : lexed.codeOnly.slice(macro.index);
      macroDepth = Math.max(0, macroDepth + (code.match(/\(/g)?.length ?? 0) - (code.match(/\)/g)?.length ?? 0));
    }
    const protect = /^\s*`pragma\s+protect\b(.*)/.exec(lexed.codeOnly);
    if (protect) {
      protectedRegion = !/\bend_protected\b/.test(protect[1]);
      continue;
    }
    const lineNumber = index / 2 + 1;
    if (protectedRegion || wasContinuation || continuation || inMacro || macroDepth || mode === "string" ||
        /^\s*`define\b/.test(lexed.codeOnly) ||
        (!lines[index + 1] && /\\[^\s]+[ \t\u3000]+$/.test(line)) ||
        (ranges && !ranges.some(([start, end]) => lineNumber >= start && lineNumber <= end))) continue;
    lines[index] = line.replace(/[ \t\u3000]+$/, "");
  }
  return lines.join("");
}

const ASSIGNMENT_TARGET = "[A-Za-z_][\\w$]*";
const SIMPLE_ASSIGNMENT = new RegExp(
  `^(${ASSIGNMENT_TARGET}|\\{[ \t]*${ASSIGNMENT_TARGET}(?:[ \t]*,[ \t]*${ASSIGNMENT_TARGET})*[ \t]*\\})[ \t]*(<=|=(?!=))[ \t]*(.+;)$`,
);

const DECLARATION = /^(input|output|inout|ref|wire|tri|reg|logic|bit|byte|shortint|int|longint|integer|time|parameter|localparam)\b[ \t]+((?:(?:wire|tri|reg|logic|bit|byte|shortint|int|longint|integer|time|signed|unsigned)[ \t]+)*)((?:\[[^\[\]\r\n]+\][ \t]*)*)([A-Za-z_][\w$]*)([ \t]*(?:=[ \t]*[^;]+;|(?:,[ \t]*[A-Za-z_][\w$]*)*[ \t]*[,;]?))$/;
const NAMED_PORT = /^(\.[A-Za-z_][\w$]*)[ \t]*(\(.*\)[ \t]*,?)$/;
const ROW_BRACKETS = new Map([["(", ")"], ["[", "]"], ["{", "}"]]);

/** 用已辨識的語元確認括號成對，避免把跨行運算式或多項連接誤認成一列。 */
function delimiterDepth(tokens) {
  const stack = [];
  for (const { text } of tokens) {
    if (ROW_BRACKETS.has(text)) stack.push(ROW_BRACKETS.get(text));
    else if ([")", "]", "}"].includes(text) && stack.pop() !== text) return -1;
  }
  return stack.length;
}

function alignmentRow(line, tokens, inParens) {
  if (!tokens.length || tokens.some(({ kind }) => ["comment", "string", "escaped"].includes(kind)) || delimiterDepth(tokens) !== 0) return null;
  const assignment = !inParens && /^(?:(assign)[ \t]+)?(.+)$/.exec(line);
  const statement = assignment && SIMPLE_ASSIGNMENT.exec(assignment[2]);
  if (statement && tokens.filter(({ text }) => text === ";").length === 1 && !/^=|^\s*;/.test(statement[3])) {
    const prefix = assignment[1] ? "assign " : "";
    return { type: assignment[1] ? "continuous" : "assignment", head: prefix + statement[1], tail: `${statement[2]} ${statement[3]}` };
  }
  const decl = DECLARATION.exec(line);
  if (decl && (inParens ? /[,\w$]$/.test(line) : line.endsWith(";"))) {
    const head = [decl[1], decl[2]?.trim().replace(/[ \t]+/g, " ")].filter(Boolean).join(" ");
    const dimensions = decl[3].trim();
    const initializer = /^[ \t]*=[ \t]*(\S.*;)$/.exec(decl[5]);
    if (initializer) return { type: "initialized", head, dimensions, name: decl[4], tail: "= " + initializer[1] };
    return { type: "declaration", head, dimensions, tail: decl[4] + decl[5] };
  }
  const port = inParens && NAMED_PORT.exec(line);
  if (port && tokens.filter(({ text }) => text === ".").length === 1) {
    return { type: "port", head: port[1], tail: port[2] };
  }
  return null;
}

/** 對相同縮排的連續簡單列表重新算欄寬，既有空白不作為欄位寬度。 */
export function alignVerilogRows(source, { ranges, columnLimit = 100, tabSize = 4 } = {}) {
  const lines = source.split(/(\r\n|\n|\r)/);
  let mode = "code";
  let protectedRegion = false;
  let macroContinuation = false;
  let macroDepth = 0;
  let parens = 0;
  let group = [];
  const flush = () => {
    if (!group.length) return;
    const type = group[0].row.type;
    const headWidth = group.reduce((width, { row }) => Math.max(width, row.head.length), 0);
    const dimensionWidth = group.reduce((width, { row }) => Math.max(width, row.dimensions?.length ?? 0), 0);
    const nameWidth = group.reduce((width, { row }) => Math.max(width, row.name?.length ?? 0), 0);
    const aligned = group.map(({ indent, row }) => {
      const dimensions = dimensionWidth ? " " + row.dimensions.padEnd(dimensionWidth) : "";
      const gap = type === "port" ? "" : " ";
      const name = nameWidth ? row.name.padEnd(nameWidth) + " " : "";
      return indent + row.head.padEnd(headWidth) + dimensions + gap + name + row.tail;
    });
    if (aligned.every((line, index) => {
      if (line.replaceAll("\t", " ".repeat(tabSize)).length > columnLimit) return false;
      const tokens = spacingTokens(line);
      return tokens?.length === group[index].tokens.length &&
        tokens.every((token, i) => token.text === group[index].tokens[i].text && token.kind === group[index].tokens[i].kind);
    })) {
      group.forEach(({ index }, i) => { lines[index] = aligned[i]; });
    }
    group = [];
  };

  for (let index = 0; index < lines.length; index += 2) {
    const line = lines[index];
    const indent = /^[ \t]*/.exec(line)[0];
    const body = line.slice(indent.length).trimEnd();
    const lexed = lexLine(line, mode);
    const protect = /^\s*`pragma\s+protect\b(.*)/.exec(lexed.codeOnly);
    if (protect) protectedRegion = !/\bend_protected\b/.test(protect[1]);
    const nextContinuation = /\\[ \t\u3000]*$/.test(line);
    const macro = /`[A-Za-z_][\w$]*[ \t]*\(/.exec(lexed.codeOnly);
    const inMacro = macroDepth > 0;
    if (inMacro || macro) {
      // 巨集可能把引數轉成字串，所以排除從呼叫開始到括號閉合的各行。
      const code = inMacro ? lexed.codeOnly : lexed.codeOnly.slice(macro.index);
      macroDepth = Math.max(0, macroDepth + (code.match(/\(/g)?.length ?? 0) - (code.match(/\)/g)?.length ?? 0));
    }
    const allowed = !ranges || ranges.some(([start, end]) => index / 2 + 1 >= start && index / 2 + 1 <= end);
    const safe = allowed && !protectedRegion && !macroContinuation && !nextContinuation && !inMacro && !macroDepth &&
      mode === "code" && lexed.mode === "code" && !lexed.codeOnly.includes("`");
    const tokens = safe && spacingTokens(body);
    const row = tokens && alignmentRow(body, tokens, parens > 0);
    if (!row || group[0]?.indent !== indent || group[0]?.row.type !== row.type) flush();
    if (row) group.push({ index, indent, row, tokens });
    if (!protectedRegion && !macroContinuation && !inMacro && !lexed.codeOnly.includes("`")) {
      parens = Math.max(0, parens + (lexed.codeOnly.match(/\(/g)?.length ?? 0) - (lexed.codeOnly.match(/\)/g)?.length ?? 0));
    }
    mode = lexed.mode;
    macroContinuation = nextContinuation;
  }
  flush();
  return lines.join("");
}

/** 僅辨識括號完整的條件和單一賦值，避免把巢狀 if 或區塊誤當成表格列。 */
function assignmentBranch(line) {
  const tokens = spacingTokens(line);
  if (!tokens?.length || tokens.some(({ kind }) => ["comment", "string", "escaped"].includes(kind))) return null;
  if (!/^[\t\x20-\x7e]+$/.test(line) || tokens.filter(({ text }) => text === ";").length !== 1 || tokens.at(-1).text !== ";") return null;
  const first = tokens[0];
  const conditional = first.text === "if" || tokens[1]?.text === "if";
  const keywordEnd = first.text === "else" && conditional ? 1 : 0;
  const keyword = keywordEnd === 1 ? "else if" : first.text;
  let condition = "";
  let statementStart = tokens[keywordEnd].end;
  if (conditional) {
    const open = keywordEnd + 1;
    if (tokens[open]?.text !== "(") return null;
    let depth = 0;
    for (let index = open; index < tokens.length; index++) {
      if (tokens[index].text === "(") depth++;
      if (tokens[index].text === ")") depth--;
      if (depth === 0) {
        statementStart = tokens[index].end;
        condition = line.slice(tokens[open].start, statementStart);
        break;
      }
    }
    if (!condition || condition.includes("\t")) return null;
  }
  const statement = SIMPLE_ASSIGNMENT.exec(line.slice(statementStart).trim());
  if (!statement || !statement[3].slice(0, -1).trim() || /^=/.test(statement[3])) return null;
  return { keyword, condition, target: statement[1], operator: statement[2], value: statement[3] };
}

/** 只對齊同一層、連續且全部在格式化範圍內的單行 if / else if / else。 */
export function alignVerilogConditionalAssignments(source, { ranges, columnLimit = 100, tabSize = 4 } = {}) {
  const lines = source.split(/(\r\n|\n|\r)/);
  let mode = "code";
  let continuation = false;
  let protectedRegion = false;
  const candidates = [];
  for (let index = 0; index < lines.length; index += 2) {
    const line = lines[index];
    const lexed = lexLine(line, mode);
    const protect = /^\s*`pragma\s+protect\b(.*)/.exec(lexed.codeOnly);
    if (protect) protectedRegion = !/\bend_protected\b/.test(protect[1]);
    const nextContinuation = /\\[ \t\u3000]*$/.test(line);
    const candidate = !protectedRegion && !continuation && !nextContinuation && mode === "code" &&
      /^([ \t]*)(if|else)(?![\w$])/.exec(line);
    candidates.push(candidate ? { indent: candidate[1], head: candidate[2] } : null);
    mode = lexed.mode;
    continuation = nextContinuation;
  }
  for (let index = 0; index < candidates.length; index++) {
    const start = candidates[index];
    if (start?.head !== "if") continue;
    let end = index + 1;
    while (candidates[end]?.head === "else" && candidates[end].indent === start.indent) end++;
    if (end === index + 1) continue;
    const first = index;
    index = end - 1;
    if (end - first > 256) continue;
    if (ranges && !Array.from({ length: end - first }, (_, offset) => first + offset + 1)
      .every((line) => ranges.some(([from, to]) => line >= from && line <= to))) continue;
    const branches = [];
    for (let row = first; row < end; row++) branches.push(assignmentBranch(lines[row * 2]));
    if (branches.some((branch, row) => !branch || (branch.keyword === "else" && row !== branches.length - 1))) continue;
    const keywordWidth = Math.max(...branches.filter((branch) => branch.condition).map((branch) => branch.keyword.length));
    const prefixes = branches.map(({ keyword, condition }) => condition ? `${keyword.padEnd(keywordWidth)} ${condition}` : keyword);
    const targetColumn = Math.max(...prefixes.map((prefix) => prefix.length)) + 1;
    const operatorColumn = targetColumn + Math.max(...branches.map((branch) => branch.target.length)) + 1;
    const aligned = branches.map(({ target, operator, value }, row) =>
      `${start.indent}${(prefixes[row].padEnd(targetColumn) + target).padEnd(operatorColumn)}${operator} ${value}`);
    if (aligned.some((line) => line.replaceAll("\t", " ".repeat(tabSize)).length > columnLimit)) continue;
    for (let row = first; row < end; row++) lines[row * 2] = aligned[row - first];
  }
  return lines.join("");
}

/**
 * 計算一行程式碼對縮排的「行前減少量」與「行後變化量」。
 * @param {string} codeOnly 去除註解與字串後的程式碼
 * @returns {{ preDedent: number, postDelta: number }}
 */
function computeIndentDelta(codeOnly) {
  const trimmed = codeOnly.trim();
  if (!trimmed) return { preDedent: 0, postDelta: 0 };

  const words = trimmed.match(/[A-Za-z_][A-Za-z0-9_$]*/g) || [];
  let preDedent = 0;

  // 行首關閉關鍵字（如 end, endmodule, endcase, join）先退一層
  if (words.length > 0 && CLOSE_BLOCK_WORDS.has(words[0])) {
    preDedent += 1;
  } else if (/^[)\]}]/.test(trimmed)) {
    preDedent += 1;
  }

  // 計算整行淨開啟／關閉區塊關鍵字數
  let opens = 0;
  let closes = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    // `extern function` / `import "DPI-C" function` / `typedef class` 不開啟新區塊
    if ((w === "function" || w === "task") && i > 0 && (words[i - 1] === "extern" || words[i - 1] === "import" || words[i - 1] === "pure")) {
      continue;
    }
    if (w === "class" && i > 0 && words[i - 1] === "typedef") {
      continue;
    }
    // `module` 只有在不是單行 `extern module` 時才開啟
    if (w === "module" && i > 0 && words[i - 1] === "extern") {
      continue;
    }
    if (OPEN_BLOCK_WORDS.has(w)) opens += 1;
    else if (CLOSE_BLOCK_WORDS.has(w)) closes += 1;
  }

  // 計算整行未閉合的圓括號／大括號（例如多行模組埠口宣告 `module foo (` 或 `typedef enum {`）
  let parenNet = 0;
  for (const ch of trimmed) {
    if (ch === "(" || ch === "{") parenNet += 1;
    else if (ch === ")" || ch === "}") parenNet -= 1;
  }

  const netBlocks = opens - closes;
  const netParens = parenNet > 0 ? 1 : parenNet < 0 ? -1 : 0;

  // 行前已先扣除 preDedent，因此行後只需要再補上 (net - (-preDedent)) = net + preDedent
  const totalNet = netBlocks + netParens;
  // 若同行同時 `endmodule` 與無括號變化，totalNet = -1, preDedent = 1 → postDelta = 0
  // 若同行 `end else begin`，opens=1, closes=1 → netBlocks=0, preDedent=1 → postDelta=+1
  const postDelta = totalNet + preDedent;
  return { preDedent, postDelta };
}

/**
 * 執行內建基礎 Verilog / SystemVerilog 格式化（免外部工具、保留註解/字串/巨集、保證冪等）。
 * @param {string} source 原始程式碼
 * @param {{ indentSize?: number, useTabs?: boolean, ranges?: number[][] }} [options] 選項
 * @returns {string} 格式化後的程式碼
 */
export function formatVerilogBuiltin(source, options = {}) {
  if (typeof source !== "string" || source.length === 0) return source || "";
  const indentSize = Math.max(1, Math.min(8, Number(options.indentSize) || 2));
  const indentUnit = options.useTabs ? "\t" : " ".repeat(indentSize);
  const lines = source.split(/(\r\n|\n|\r)/);
  let level = 0;
  let mode = "code";
  let continuation = false;
  let opaqueBlock = "";
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i];
    const protectedLine = continuation || mode !== "code";
    const lexed = lexLine(line, mode);
    mode = lexed.mode;
    continuation = /\\[ \t]*$/.test(line);
    const directive = /^[ \t]*`(?:define|undef|undefineall|ifdef|ifndef|elsif|else|endif|include|timescale|default_nettype|resetall|celldefine|endcelldefine|line|pragma|begin_keywords|end_keywords)\b/.test(lexed.codeOnly);
    if (!protectedLine && /^[ \t]*`pragma[ \t]+protect\b/.test(lexed.codeOnly)) return source;
    if (directive || protectedLine) continue;
    // 巨集可能把跨行引數轉成字串，保留原始空白。
    if (lexed.codeOnly.includes("`")) return source;
    const block = /\b(table|specify)\b/.exec(lexed.codeOnly)?.[0];
    if (opaqueBlock || block) {
      opaqueBlock ||= block;
      if (new RegExp(`\\bend${opaqueBlock}\\b`).test(lexed.codeOnly)) opaqueBlock = "";
      continue;
    }
    const original = line.replace(/^[ \t]*/, "");
    const content = mode !== "code" || continuation ? original : cleanSpacing(original);
    if (content === null || /\(\*(?!\))|(?<!\()\*\)/.test(lexed.codeOnly)) continue;
    const lineNumber = i / 2 + 1;
    const selected = !options.ranges || options.ranges.some(([first, last]) => lineNumber >= first && lineNumber <= last);
    if (content === "") {
      if (selected) lines[i] = "";
      continue;
    }
    const { preDedent, postDelta } = computeIndentDelta(lexed.codeOnly);
    const lineLevel = Math.max(0, level - preDedent);
    if (selected) lines[i] = indentUnit.repeat(Math.min(lineLevel, 64)) + content;
    level = Math.max(0, lineLevel + postDelta);
  }
  return lines.join("");
}
