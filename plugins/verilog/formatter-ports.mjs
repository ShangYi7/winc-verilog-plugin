// 註解、字串、跳脫識別字與巨集定義都視為單一語元，避免把其中的括號或 module 當成標頭。
const TOKEN = /`define\b(?:[^\r\n]*\\(?:\r\n|\r|\n))*[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*(?:"|$)|\\[^\s]+|[A-Za-z_$][\w$]*|\s+|[^\s]/g;
const LINE_BREAK = /\r\n|\r|\n/;
const BRACKETS = new Map([["(", ")"], ["[", "]"], ["{", "}"]]);
const DIRECTIONS = new Set(["input", "output", "inout", "ref"]);
const PORT_DECLARATIONS = new Set(["module", "macromodule", "interface", "program"]);
const IDENTIFIER = /^(?:[A-Za-z_$][\w$]*|\\[^\s]+)$/;
const COMMENT = /\/\/|\/\*|\*\//;

function tokensWithLines(text) {
  let line = 1;
  const tokens = [];
  for (const match of text.matchAll(TOKEN)) {
    const value = match[0];
    if (!/^\s/.test(value)) tokens.push({ value, start: match.index, end: match.index + value.length, line });
    line += value.match(/\r\n|\r|\n/g)?.length ?? 0;
  }
  return tokens;
}

/** 找到成對的標頭括號，只把最外層逗號當成連接埠分隔。 */
function delimited(tokens, start, commas = []) {
  const pending = [BRACKETS.get(tokens[start]?.value)];
  for (let index = start + 1; index < tokens.length; index++) {
    const { value } = tokens[index];
    if (value === pending.at(-1)) {
      pending.pop();
      if (!pending.length) return index;
    } else if (BRACKETS.has(value)) {
      pending.push(BRACKETS.get(value));
    } else if (value === "," && pending.length === 1) {
      commas.push(index);
    } else if (value === ";" || [")", "]", "}"].includes(value)) {
      break;
    }
  }
  return -1;
}

function headers(text) {
  const tokens = tokensWithLines(text);
  const result = [];
  for (let start = 0; start < tokens.length; start++) {
    if (!PORT_DECLARATIONS.has(tokens[start].value)) continue;
    let name = start + 1;
    if (["automatic", "static"].includes(tokens[name]?.value)) name++;
    if (!IDENTIFIER.test(tokens[name]?.value ?? "")) continue;
    let open = name + 1;
    if (tokens[open]?.value === "#") {
      if (tokens[open + 1]?.value !== "(") continue;
      const params = delimited(tokens, open + 1);
      if (params === -1) continue;
      open = params + 1;
    }
    if (tokens[open]?.value !== "(") continue;
    const commas = [];
    const close = delimited(tokens, open, commas);
    if (close === -1 || tokens[close + 1]?.value !== ";") continue;
    result.push({
      tokens: tokens.slice(start, close + 1),
      boundaries: [open, ...commas, close].map((index) => index - start),
    });
    start = close;
  }
  return result;
}

/** 只復原原稿同列、且沿用前一個方向宣告的名稱。新方向或不明語法會結束分組。 */
function originalGroups(header, ranges) {
  const { tokens, boundaries } = header;
  const groups = [];
  let declared = false;
  let group;
  for (let clause = 1; clause < boundaries.length; clause++) {
    const before = boundaries[clause - 1];
    const end = boundaries[clause];
    let first = before + 1;
    while (first < end && /^(?:\/\/|\/\*)/.test(tokens[first].value)) first++;
    const head = tokens[first];
    if (DIRECTIONS.has(head.value)) {
      declared = true;
      group = undefined;
      continue;
    }
    // 沒有方向的裸名稱（可附陣列維度）才能確定是前一宣告的延續。
    let tail = first + 1;
    while (tokens[tail]?.value === "[" && tail < end) {
      const bracket = delimited(tokens, tail);
      if (bracket === -1) break;
      tail = bracket + 1;
    }
    if (!IDENTIFIER.test(head.value) || tail !== end) {
      declared = false;
      group = undefined;
      continue;
    }
    const sameLine = declared && before > boundaries[0] && first === before + 1 &&
      tokens[before - 1].line === head.line && tokens[before].line === head.line && tokens[end - 1].line === head.line;
    if (!sameLine || (ranges && !ranges.some(([from, to]) => head.line >= from && head.line <= to))) {
      group = undefined;
      continue;
    }
    if (group?.line !== head.line) {
      group = { line: head.line, gaps: [] };
      groups.push(group);
    }
    group.gaps.push(before);
  }
  return groups;
}

function lineStart(text, offset) {
  return Math.max(text.lastIndexOf("\n", offset), text.lastIndexOf("\r", offset)) + 1;
}

function lineEnd(text, offset) {
  const end = text.slice(offset).search(LINE_BREAK);
  return end === -1 ? text.length : offset + end;
}

/** 比對排版前後的標頭語元，再只把同組名稱之間的換行換成空格。 */
export function preserveGroupedPorts(source, formatted, { ranges, columnLimit, tabSize }) {
  if (source === formatted || !/\b(?:module|macromodule|interface|program)\b/.test(source)) return formatted;
  const originals = headers(source);
  const groups = originals.map((header) => originalGroups(header, ranges));
  if (!groups.some((list) => list.length)) return formatted;
  const outputs = headers(formatted);
  if (originals.length !== outputs.length) return formatted;

  const sourceLines = source.split(LINE_BREAK);
  let result = formatted;
  for (let index = outputs.length - 1; index >= 0; index--) {
    const { tokens } = outputs[index];
    const original = originals[index].tokens;
    if (!groups[index].length || original.length !== tokens.length ||
        original.some(({ value }, token) => value !== tokens[token].value || value.startsWith("`"))) continue;
    for (const { line, gaps } of groups[index].reverse()) {
      if (COMMENT.test(sourceLines[line - 1])) continue;
      const start = lineStart(result, tokens[gaps[0]].start);
      const end = lineEnd(result, tokens[gaps.at(-1) + 1].end);
      if (COMMENT.test(result.slice(start, end))) continue;
      let joined = "";
      let position = start;
      for (const gap of gaps) {
        const { end: afterComma } = tokens[gap];
        const { start: beforeName } = tokens[gap + 1];
        const whitespace = result.slice(afterComma, beforeName);
        joined += result.slice(position, afterComma) + (LINE_BREAK.test(whitespace) ? " " : whitespace);
        position = beforeName;
      }
      joined += result.slice(position, end);
      if (joined.replaceAll("\t", " ".repeat(tabSize)).length <= columnLimit) {
        result = result.slice(0, start) + joined + result.slice(end);
      }
    }
  }
  return result;
}
