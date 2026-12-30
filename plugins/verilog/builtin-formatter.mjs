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
 * @param {{ indentSize?: number }} [options] 選項
 * @returns {string} 格式化後的程式碼
 */
export function formatVerilogBuiltin(source, options = {}) {
  if (typeof source !== "string" || source.length === 0) return source || "";
  const indentSize = Math.max(1, Math.min(8, Number(options.indentSize) || 2));
  const indentUnit = " ".repeat(indentSize);
  const lines = source.split(/(\r\n|\n|\r)/);
  let level = 0;
  let mode = "code";
  let continuation = false;
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i];
    const protectedLine = continuation || mode !== "code";
    const lexed = lexLine(line, mode);
    mode = lexed.mode;
    continuation = /\\[ \t]*$/.test(line);
    const directive = /^[ \t]*`(?:define|undef|undefineall|ifdef|ifndef|elsif|else|endif|include|timescale|default_nettype|resetall|celldefine|endcelldefine|line|pragma|begin_keywords|end_keywords)\b/.test(lexed.codeOnly);
    if (directive || protectedLine) continue;
    // 巨集可能把跨行引數轉成字串，保留原始空白。一般程式只調整行首空白，避免改變語元。
    if (lexed.codeOnly.includes("`")) return source;
    const content = line.replace(/^[ \t]*/, "");
    if (!content) continue;
    const { preDedent, postDelta } = computeIndentDelta(lexed.codeOnly);
    const lineLevel = Math.max(0, level - preDedent);
    lines[i] = indentUnit.repeat(Math.min(lineLevel, 64)) + content;
    level = Math.max(0, lineLevel + postDelta);
  }
  return lines.join("");
}
