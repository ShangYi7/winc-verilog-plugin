import { basename, extname } from "node:path";
import { t } from "./i18n.mjs";
import verilogSnippets from "./snippets/verilog.json" with { type: "json" };
import amsSnippets from "./snippets/verilog-ams.json" with { type: "json" };

// NOTE: LSP CompletionItemKind 數值定義，供 Winc 補全清單顯示對應圖示。
export const KIND = {
  METHOD: 2,
  FUNCTION: 3,
  FIELD: 5,
  VARIABLE: 6,
  INTERFACE: 8,
  MODULE: 9,
  ENUM: 13,
  KEYWORD: 14,
  SNIPPET: 15,
  ENUM_MEMBER: 20,
  CONSTANT: 21,
  STRUCT: 22,
  TYPE_PARAMETER: 25,
};

const MAX_ITEMS = 200;

/**
 * 依文件路徑、URI 或檔名副檔名判斷語法方言（.v/.vh/.vl 為 verilog，.sv/.svh/.svp 為 systemverilog，.vams/.va 為 verilog-ams）。
 * 即使 Winc 將 .v 與 .sv 皆標記為 language="verilog"，仍依副檔名嚴格區分。
 * @param {{ path?: string, uri?: string, name?: string } | string | null | undefined} doc 文件資訊或路徑字串
 * @returns {"verilog" | "systemverilog" | "verilog-ams"} 語法方言
 */
export function detectDialect(doc) {
  const raw = typeof doc === "string"
    ? doc
    : (doc?.path || doc?.uri || doc?.name || "");
  const cleaned = String(raw).replace(/[?#].*$/, "");
  const ext = extname(cleaned).toLowerCase();
  if (ext === ".vams" || ext === ".va") return "verilog-ams";
  if (ext === ".sv" || ext === ".svh" || ext === ".svp") return "systemverilog";
  return "verilog";
}

// IEEE 1364-2005 完整 102 個保留字（按字母排序，供測試與補全共用）
export const IEEE_1364_2005_KEYWORDS = [
  "always", "and", "assign", "automatic", "begin", "buf", "bufif0", "bufif1",
  "case", "casex", "casez", "cell", "cmos", "config", "deassign", "default",
  "defparam", "design", "disable", "edge", "else", "end", "endcase", "endconfig",
  "endfunction", "endgenerate", "endmodule", "endprimitive", "endspecify",
  "endtable", "endtask", "event", "for", "force", "forever", "fork", "function",
  "generate", "genvar", "highz0", "highz1", "if", "ifnone", "incdir", "include",
  "initial", "inout", "input", "instance", "integer", "join", "large", "liblist",
  "library", "localparam", "macromodule", "medium", "module", "nand", "negedge",
  "nmos", "nor", "noshowcancelled", "not", "notif0", "notif1", "or", "output",
  "parameter", "pmos", "posedge", "primitive", "pull0", "pull1", "pulldown",
  "pullup", "pulsestyle_ondetect", "pulsestyle_onevent", "rcmos", "real",
  "realtime", "reg", "release", "repeat", "rnmos", "rpmos", "rtran", "rtranif0",
  "rtranif1", "scalared", "showcancelled", "signed", "small", "specify",
  "specparam", "strong0", "strong1", "supply0", "supply1", "table", "task",
  "time", "tran", "tranif0", "tranif1", "tri", "tri0", "tri1", "triand", "trior",
  "trireg", "unsigned", "use", "uwire", "vectored", "wait", "wand", "weak0",
  "weak1", "while", "wire", "wor", "xnor", "xor",
];

// IEEE 1800-2017 SystemVerilog 專屬新增保留字（僅於 .sv / .svh / .svp 顯示）
export const IEEE_1800_2017_SV_ONLY_KEYWORDS = [
  "accept_on", "alias", "always_comb", "always_ff", "always_latch", "assert",
  "assume", "before", "bind", "bins", "binsof", "bit", "break", "byte",
  "chandle", "checker", "class", "clocking", "const", "constraint", "context",
  "continue", "cover", "covergroup", "coverpoint", "cross", "dist", "do",
  "endchecker", "endclass", "endclocking", "endgroup", "endinterface",
  "endpackage", "endprogram", "endproperty", "endsequence", "enum",
  "eventually", "expect", "export", "extends", "extern", "final", "first_match",
  "foreach", "forkjoin", "global", "iff", "ignore_bins", "illegal_bins",
  "implements", "implies", "import", "inside", "int", "interconnect",
  "interface", "intersect", "join_any", "join_none", "let", "local", "logic",
  "longint", "matches", "modport", "nettype", "new", "nexttime", "null",
  "package", "packed", "priority", "program", "property", "protected", "pure",
  "rand", "randc", "randcase", "randsequence", "ref", "reject_on", "restrict",
  "return", "s_always", "s_eventually", "s_nexttime", "s_until", "s_until_with",
  "sequence", "shortint", "shortreal", "soft", "solve", "static", "string",
  "strong", "struct", "super", "sync_accept_on", "sync_reject_on", "tagged",
  "this", "throughout", "timeprecision", "timeunit", "type", "typedef", "union",
  "unique", "unique0", "until", "until_with", "untyped", "var", "virtual",
  "void", "wait_order", "weak", "wildcard", "with", "within",
];

// Verilog-AMS 專屬保留字（僅於 .vams / .va 顯示）
export const VERILOG_AMS_ONLY_KEYWORDS = [
  "abstol", "access", "aliasparam", "analog", "branch", "connect",
  "connectmodule", "connectrules", "continuous", "ddt_nature", "discipline",
  "discrete", "domain", "driver_update", "electrical", "endconnectmodule",
  "endconnectrules", "enddiscipline", "endnature", "endparamset", "exclude",
  "flow", "from", "ground", "idt_nature", "inf", "kinematic", "magnetic",
  "merged", "nature", "net_resolution", "paramset", "potential", "rotational",
  "split", "thermal", "units", "wreal",
];

// Tier 0：最高頻核心 RTL 關鍵字（在所有前綴下皆優先於冷門保留字與跨檔符號，例如 mod→module、ass→assign）
export const CORE_RTL_KEYWORDS = new Set([
  "module", "endmodule", "input", "output", "inout", "wire", "reg", "logic",
  "assign", "always", "always_ff", "always_comb", "always_latch", "initial",
  "begin", "end", "if", "else", "case", "casez", "default", "endcase",
  "for", "generate", "endgenerate", "genvar", "parameter", "localparam",
  "function", "endfunction", "task", "endtask", "posedge", "negedge",
  "typedef", "enum", "struct", "interface", "endinterface", "package",
  "endpackage", "import", "signed", "unsigned", "integer", "int", "bit",
  "byte", "return", "break", "continue", "class", "endclass",
]);

// Tier 1：次常用標準關鍵字（高於門級/開關級冷門字如 macromodule、bufif0、rcmos）
const COMMON_KEYWORDS = new Set([
  "assert", "assume", "automatic", "casex", "clocking", "const", "constraint",
  "cover", "covergroup", "disable", "do", "edge", "endclocking", "endgroup",
  "endprogram", "endproperty", "endsequence", "event", "export", "extends",
  "extern", "final", "foreach", "forever", "fork", "iff", "implements",
  "inside", "join", "join_any", "join_none", "local", "longint", "modport",
  "new", "null", "packed", "priority", "program", "property", "protected",
  "pure", "rand", "randc", "real", "realtime", "ref", "repeat", "sequence",
  "shortint", "shortreal", "static", "string", "super", "supply0", "supply1",
  "this", "time", "timeprecision", "timeunit", "tri", "type", "union",
  "unique", "unique0", "uwire", "var", "virtual", "void", "wait", "while",
]);

const I18N_KEYWORD_KEYS = new Set([
  "module", "endmodule", "input", "output", "inout", "wire", "reg", "logic",
  "assign", "always", "always_ff", "always_comb", "always_latch", "initial",
  "begin", "end", "if", "else", "case", "casez", "default", "endcase", "for",
  "parameter", "localparam", "generate", "endgenerate", "genvar", "function",
  "endfunction", "task", "endtask", "posedge", "negedge", "typedef", "enum",
  "struct", "interface", "endinterface", "package", "endpackage", "import",
  "signed", "unsigned", "integer", "int", "bit", "byte", "assert", "class",
  "endclass", "return", "break", "continue", "modport",
]);

function keywordDetail(word, fallbackKey) {
  if (I18N_KEYWORD_KEYS.has(word)) return t(`kw.${word}`);
  return t(fallbackKey);
}

/**
 * 將含 LSP/TextMate tabstop（如 `${1:name}`、`$0`、`\$`）的模板展開為可直接閱讀與編譯的純程式碼。
 * @param {string} body 模板原始內容
 * @returns {string} 乾淨程式碼
 */
export function expandSnippetPreview(body) {
  return String(body || "")
    .replace(/\$\{\d+:([^}]*)\}/g, "$1")
    .replace(/\$\{\d+\}/g, "")
    .replace(/\$\d+/g, "")
    .replace(/\\\$/g, "$");
}

function formatSnippetDocumentation(body, dialect) {
  const lang = dialect === "systemverilog" ? "systemverilog" : "verilog";
  const preview = expandSnippetPreview(body).trimEnd();
  return `**${t("tpl.preview_header")}**\n\n\`\`\`${lang}\n${preview}\n\`\`\``;
}

/** 將靜態片段送進同一個語法檢查入口，讓宿主在註解或字串裡也收不到片段。 */
function fragmentTemplates(snippets) {
  return Object.values(snippets).map(({ prefix, body }, index) => ({
    id: prefix,
    trigger: prefix,
    order: String(20 + index),
    detailKey: "tpl.fragment",
    body: Array.isArray(body) ? body.join("\n") : body,
  }));
}

const VERILOG_FRAGMENTS = fragmentTemplates(verilogSnippets);
const AMS_FRAGMENTS = fragmentTemplates(amsSnippets);

// Verilog (.v / .vh) 階梯式模板：由簡到進階（1. 基礎模組 → 2. 組合 always → 3. 時序 always → 4. 計數器 → 5. FSM → 6. Testbench → 7. 參數化模組）
export const VERILOG_TEMPLATES = [
  {
    id: "v_01_mod_basic",
    order: "01",
    trigger: "mod_basic",
    detailKey: "tpl.mod_basic",
    standalone: true,
    body: [
      "module ${1:my_module} (",
      "  input  wire ${2:din},",
      "  output wire ${3:dout}",
      ");",
      "  assign ${3:dout} = ${2:din};$0",
      "endmodule",
    ].join("\n"),
  },
  {
    id: "v_02_always_comb",
    order: "02",
    trigger: "always_comb_tpl",
    detailKey: "tpl.always_comb_v",
    standalone: false,
    body: [
      "always @(*) begin",
      "  ${1:y} = ${2:a};$0",
      "end",
    ].join("\n"),
  },
  {
    id: "v_03_always_seq",
    order: "03",
    trigger: "always_seq_tpl",
    detailKey: "tpl.always_seq_v",
    standalone: false,
    body: [
      "always @(posedge ${1:clk} or negedge ${2:rst_n}) begin",
      "  if (!${2:rst_n}) begin",
      "    ${3:q} <= 1'b0;",
      "  end else begin",
      "    ${3:q} <= ${4:d};$0",
      "  end",
      "end",
    ].join("\n"),
  },
  {
    id: "v_04_counter",
    order: "04",
    trigger: "counter_tpl",
    detailKey: "tpl.counter",
    standalone: true,
    body: [
      "module ${1:counter} (",
      "  input  wire       ${2:clk},",
      "  input  wire       ${3:rst_n},",
      "  input  wire       ${4:en},",
      "  output reg  [${5:7}:0] ${6:cnt}",
      ");",
      "  always @(posedge ${2:clk} or negedge ${3:rst_n}) begin",
      "    if (!${3:rst_n}) begin",
      "      ${6:cnt} <= 0;",
      "    end else if (${4:en}) begin",
      "      ${6:cnt} <= ${6:cnt} + 1'b1;",
      "    end",
      "  end$0",
      "endmodule",
    ].join("\n"),
  },
  {
    id: "v_05_fsm",
    order: "05",
    trigger: "fsm_tpl",
    detailKey: "tpl.fsm",
    standalone: true,
    body: [
      "module ${1:fsm_ctrl} (",
      "  input  wire ${2:clk},",
      "  input  wire ${3:rst_n},",
      "  input  wire ${4:start},",
      "  output reg  ${5:done}",
      ");",
      "  localparam [1:0] S_IDLE = 2'd0;",
      "  localparam [1:0] S_RUN  = 2'd1;",
      "  localparam [1:0] S_DONE = 2'd2;",
      "",
      "  reg [1:0] state;",
      "  reg [1:0] next_state;",
      "",
      "  always @(posedge ${2:clk} or negedge ${3:rst_n}) begin",
      "    if (!${3:rst_n}) state <= S_IDLE;",
      "    else state <= next_state;",
      "  end",
      "",
      "  always @(*) begin",
      "    next_state = state;",
      "    ${5:done} = 1'b0;",
      "    case (state)",
      "      S_IDLE: if (${4:start}) next_state = S_RUN;",
      "      S_RUN:  next_state = S_DONE;",
      "      S_DONE: begin",
      "        ${5:done} = 1'b1;",
      "        next_state = S_IDLE;",
      "      end",
      "      default: next_state = S_IDLE;",
      "    endcase",
      "  end$0",
      "endmodule",
    ].join("\n"),
  },
  {
    id: "v_06_tb",
    order: "06",
    trigger: "tb_tpl",
    detailKey: "tpl.tb",
    standalone: true,
    body: [
      "`timescale 1ns / 1ps",
      "",
      "module ${1:tb_top};",
      "  reg clk = 1'b0;",
      "  reg rst_n = 1'b0;",
      "",
      "  always #5 clk = ~clk;",
      "",
      "  initial begin",
      "    \\$dumpfile(\"${1:tb_top}.vcd\");",
      "    \\$dumpvars(0, ${1:tb_top});",
      "    #20 rst_n = 1'b1;",
      "    $0",
      "    #100 \\$finish;",
      "  end",
      "endmodule",
    ].join("\n"),
  },
  {
    id: "v_07_mod_param",
    order: "07",
    trigger: "mod_param",
    detailKey: "tpl.mod_param",
    standalone: true,
    body: [
      "module ${1:param_reg} #(",
      "  parameter ${2:WIDTH} = ${3:8}",
      ") (",
      "  input  wire                  ${4:clk},",
      "  input  wire                  ${5:rst_n},",
      "  input  wire [${2:WIDTH}-1:0] ${6:din},",
      "  output reg  [${2:WIDTH}-1:0] ${7:dout}",
      ");",
      "  always @(posedge ${4:clk} or negedge ${5:rst_n}) begin",
      "    if (!${5:rst_n}) ${7:dout} <= {${2:WIDTH}{1'b0}};",
      "    else ${7:dout} <= ${6:din};",
      "  end$0",
      "endmodule",
    ].join("\n"),
  },
];

// SystemVerilog (.sv / .svh) 階梯式模板：1→7 基礎至參數化模組 + 8→11 SystemVerilog 進階型別與結構
export const SV_TEMPLATES = [
  {
    id: "sv_01_mod_basic",
    order: "01",
    trigger: "mod_basic",
    detailKey: "tpl.mod_basic",
    standalone: true,
    body: [
      "module ${1:my_module} (",
      "  input  logic ${2:din},",
      "  output logic ${3:dout}",
      ");",
      "  assign ${3:dout} = ${2:din};$0",
      "endmodule",
    ].join("\n"),
  },
  {
    id: "sv_02_always_comb",
    order: "02",
    trigger: "always_comb_tpl",
    detailKey: "tpl.always_comb_sv",
    standalone: false,
    body: [
      "always_comb begin",
      "  ${1:y} = ${2:a};$0",
      "end",
    ].join("\n"),
  },
  {
    id: "sv_03_always_ff",
    order: "03",
    trigger: "always_ff_tpl",
    detailKey: "tpl.always_seq_sv",
    standalone: false,
    body: [
      "always_ff @(posedge ${1:clk} or negedge ${2:rst_n}) begin",
      "  if (!${2:rst_n}) begin",
      "    ${3:q} <= '0;",
      "  end else begin",
      "    ${3:q} <= ${4:d};$0",
      "  end",
      "end",
    ].join("\n"),
  },
  {
    id: "sv_04_counter",
    order: "04",
    trigger: "counter_tpl",
    detailKey: "tpl.counter",
    standalone: true,
    body: [
      "module ${1:counter} (",
      "  input  logic       ${2:clk},",
      "  input  logic       ${3:rst_n},",
      "  input  logic       ${4:en},",
      "  output logic [${5:7}:0] ${6:cnt}",
      ");",
      "  always_ff @(posedge ${2:clk} or negedge ${3:rst_n}) begin",
      "    if (!${3:rst_n}) begin",
      "      ${6:cnt} <= '0;",
      "    end else if (${4:en}) begin",
      "      ${6:cnt} <= ${6:cnt} + 1'b1;",
      "    end",
      "  end$0",
      "endmodule",
    ].join("\n"),
  },
  {
    id: "sv_05_fsm",
    order: "05",
    trigger: "fsm_tpl",
    detailKey: "tpl.fsm",
    standalone: true,
    body: [
      "module ${1:fsm_ctrl} (",
      "  input  logic ${2:clk},",
      "  input  logic ${3:rst_n},",
      "  input  logic ${4:start},",
      "  output logic ${5:done}",
      ");",
      "  typedef enum logic [1:0] {",
      "    S_IDLE,",
      "    S_RUN,",
      "    S_DONE",
      "  } state_t;",
      "",
      "  state_t state, next_state;",
      "",
      "  always_ff @(posedge ${2:clk} or negedge ${3:rst_n}) begin",
      "    if (!${3:rst_n}) state <= S_IDLE;",
      "    else state <= next_state;",
      "  end",
      "",
      "  always_comb begin",
      "    next_state = state;",
      "    ${5:done} = 1'b0;",
      "    case (state)",
      "      S_IDLE: if (${4:start}) next_state = S_RUN;",
      "      S_RUN:  next_state = S_DONE;",
      "      S_DONE: begin",
      "        ${5:done} = 1'b1;",
      "        next_state = S_IDLE;",
      "      end",
      "      default: next_state = S_IDLE;",
      "    endcase",
      "  end$0",
      "endmodule",
    ].join("\n"),
  },
  {
    id: "sv_06_tb",
    order: "06",
    trigger: "tb_tpl",
    detailKey: "tpl.tb",
    standalone: true,
    body: [
      "`timescale 1ns / 1ps",
      "",
      "module ${1:tb_top};",
      "  logic clk = 1'b0;",
      "  logic rst_n = 1'b0;",
      "",
      "  always #5 clk = ~clk;",
      "",
      "  initial begin",
      "    \\$dumpfile(\"${1:tb_top}.vcd\");",
      "    \\$dumpvars(0, ${1:tb_top});",
      "    #20 rst_n = 1'b1;",
      "    $0",
      "    #100 \\$finish;",
      "  end",
      "endmodule",
    ].join("\n"),
  },
  {
    id: "sv_07_mod_param",
    order: "07",
    trigger: "mod_param",
    detailKey: "tpl.mod_param",
    standalone: true,
    body: [
      "module ${1:param_reg} #(",
      "  parameter int ${2:WIDTH} = ${3:8}",
      ") (",
      "  input  logic                  ${4:clk},",
      "  input  logic                  ${5:rst_n},",
      "  input  logic [${2:WIDTH}-1:0] ${6:din},",
      "  output logic [${2:WIDTH}-1:0] ${7:dout}",
      ");",
      "  always_ff @(posedge ${4:clk} or negedge ${5:rst_n}) begin",
      "    if (!${5:rst_n}) ${7:dout} <= '0;",
      "    else ${7:dout} <= ${6:din};",
      "  end$0",
      "endmodule",
    ].join("\n"),
  },
  {
    id: "sv_08_enum",
    order: "08",
    trigger: "enum_tpl",
    detailKey: "tpl.enum_sv",
    standalone: false,
    body: [
      "typedef enum logic [${1:1}:0] {",
      "  ${2:IDLE},",
      "  ${3:RUN}",
      "} ${4:state_t};$0",
    ].join("\n"),
  },
  {
    id: "sv_09_struct",
    order: "09",
    trigger: "struct_tpl",
    detailKey: "tpl.struct_sv",
    standalone: false,
    body: [
      "typedef struct packed {",
      "  logic ${1:valid};",
      "  logic [${2:7}:0] ${3:data};",
      "} ${4:pkt_t};$0",
    ].join("\n"),
  },
  {
    id: "sv_10_interface",
    order: "10",
    trigger: "interface_tpl",
    detailKey: "tpl.interface_sv",
    standalone: true,
    body: [
      "interface ${1:bus_if} (input logic ${2:clk});",
      "  logic ${3:valid};",
      "  logic ${4:ready};$0",
      "endinterface",
    ].join("\n"),
  },
  {
    id: "sv_11_package",
    order: "11",
    trigger: "package_tpl",
    detailKey: "tpl.package_sv",
    standalone: true,
    body: [
      "package ${1:my_pkg};",
      "  localparam int ${2:DATA_W} = ${3:8};$0",
      "endpackage",
    ].join("\n"),
  },
];

const DIRECTIVES = [
  ["`timescale", "`timescale ${1:1ns} / ${2:1ps}", true, "`timescale"],
  ["`define", "`define ${1:NAME} ${2:VALUE}", true, "`define"],
  ["`undef", "`undef ${1:NAME}", true, "`undef"],
  ["`include", "`include \"${1:file.vh}\"", true, "`include"],
  ["`ifdef", "`ifdef ${1:MACRO}\n  $0\n`endif", true, "`ifdef"],
  ["`ifndef", "`ifndef ${1:MACRO}\n`define ${1:MACRO}\n$0\n`endif", true, "`ifndef"],
  ["`elsif", "`elsif ${1:MACRO}", true, "`elsif"],
  ["`else", "`else", false, "`else"],
  ["`endif", "`endif", false, "`endif"],
  ["`default_nettype", "`default_nettype ${1:none}", true, "`default_nettype"],
  ["`resetall", "`resetall", false, "`resetall"],
  ["`celldefine", "`celldefine", false, "`celldefine"],
  ["`endcelldefine", "`endcelldefine", false, "`endcelldefine"],
  ["`begin_keywords", "`begin_keywords \"${1:1800-2012}\"", true, "`begin_keywords"],
  ["`end_keywords", "`end_keywords", false, "`end_keywords"],
  ["`pragma", "`pragma ${1:name}", true, "`pragma"],
  ["`line", "`line ${1:1} \"${2:file.v}\" ${3:0}", true, "`line"],
];

// Verilog 與 SystemVerilog 共用系統任務/函式
const VERILOG_SYSTEM_TASKS = [
  ["$display", "$display(\"${1:%0t}: ${2:msg}\", ${3:$time});", true, "comp.system_task"],
  ["$write", "$write(\"${1:msg}\");", true, "comp.system_task"],
  ["$strobe", "$strobe(\"${1:%0t}: ${2:msg}\", ${3:$time});", true, "comp.system_task"],
  ["$monitor", "$monitor(\"${1:%0t}: ${2:sig}=%0h\", $time, ${2:sig});", true, "comp.system_task"],
  ["$finish", "$finish;", false, "comp.system_task"],
  ["$stop", "$stop;", false, "comp.system_task"],
  ["$time", "$time", false, "comp.system_function"],
  ["$realtime", "$realtime", false, "comp.system_function"],
  ["$stime", "$stime", false, "comp.system_function"],
  ["$dumpfile", "$dumpfile(\"${1:tb.vcd}\");", true, "comp.system_task"],
  ["$dumpvars", "$dumpvars(${1:0}, ${2:tb});", true, "comp.system_task"],
  ["$dumpall", "$dumpall;", false, "comp.system_task"],
  ["$dumpoff", "$dumpoff;", false, "comp.system_task"],
  ["$dumpon", "$dumpon;", false, "comp.system_task"],
  ["$readmemh", "$readmemh(\"${1:mem.hex}\", ${2:mem});", true, "comp.system_task"],
  ["$readmemb", "$readmemb(\"${1:mem.bin}\", ${2:mem});", true, "comp.system_task"],
  ["$clog2", "$clog2(${1:VALUE})", true, "System function $clog2"],
  ["$signed", "$signed(${1:expr})", true, "comp.system_function"],
  ["$unsigned", "$unsigned(${1:expr})", true, "comp.system_function"],
  ["$random", "$random", false, "comp.system_function"],
  ["$fopen", "$fopen(\"${1:file.txt}\", \"${2:w}\")", true, "comp.system_function"],
  ["$fclose", "$fclose(${1:fd});", true, "comp.system_task"],
  ["$fdisplay", "$fdisplay(${1:fd}, \"${2:msg}\");", true, "comp.system_task"],
  ["$fwrite", "$fwrite(${1:fd}, \"${2:msg}\");", true, "comp.system_task"],
  ["$fscanf", "$fscanf(${1:fd}, \"${2:%h}\", ${3:val})", true, "comp.system_function"],
  ["$feof", "$feof(${1:fd})", true, "comp.system_function"],
];

// SystemVerilog 專屬系統任務/函式（僅於 .sv / .svh 顯示）
const SV_ONLY_SYSTEM_TASKS = [
  ["$bits", "$bits(${1:expr})", true, "comp.system_sv"],
  ["$size", "$size(${1:arr})", true, "comp.system_sv"],
  ["$left", "$left(${1:arr})", true, "comp.system_sv"],
  ["$right", "$right(${1:arr})", true, "comp.system_sv"],
  ["$high", "$high(${1:arr})", true, "comp.system_sv"],
  ["$low", "$low(${1:arr})", true, "comp.system_sv"],
  ["$urandom", "$urandom", false, "comp.system_sv"],
  ["$urandom_range", "$urandom_range(${1:max}, ${2:min})", true, "comp.system_sv"],
  ["$sformatf", "$sformatf(\"${1:%0d}\", ${2:val})", true, "comp.system_sv"],
  ["$info", "$info(\"${1:message}\");", true, "comp.system_sv"],
  ["$warning", "$warning(\"${1:message}\");", true, "comp.system_sv"],
  ["$error", "$error(\"${1:message}\");", true, "comp.system_sv"],
  ["$fatal", "$fatal(${1:1}, \"${2:message}\");", true, "comp.system_sv"],
  ["$cast", "$cast(${1:dest}, ${2:src})", true, "comp.system_sv"],
  ["$typename", "$typename(${1:expr})", true, "comp.system_sv"],
  ["$onehot", "$onehot(${1:expr})", true, "comp.system_sv"],
  ["$onehot0", "$onehot0(${1:expr})", true, "SystemVerilog $onehot0"],
  ["$countones", "$countones(${1:expr})", true, "comp.system_sv"],
  ["$isunknown", "$isunknown(${1:expr})", true, "comp.system_sv"],
  ["$rose", "$rose(${1:sig})", true, "comp.system_sv"],
  ["$fell", "$fell(${1:sig})", true, "comp.system_sv"],
  ["$stable", "$stable(${1:sig})", true, "comp.system_sv"],
  ["$past", "$past(${1:sig})", true, "comp.system_sv"],
];

const VERILOG_KEYWORD_SET = new Set(IEEE_1364_2005_KEYWORDS);
const SV_KEYWORD_SET = new Set([...VERILOG_KEYWORD_SET, ...IEEE_1800_2017_SV_ONLY_KEYWORDS]);

function keywordSetFor(dialect) {
  return dialect === "systemverilog" ? SV_KEYWORD_SET : VERILOG_KEYWORD_SET;
}

/**
 * 將 Unicode 字元欄位（1-based）換算為 JavaScript UTF-16 字串索引。
 * @param {string} line 單行文字
 * @param {number} column 1-based Unicode 字元欄位
 * @returns {number} UTF-16 索引
 */
export function codePointColumnToOffset(line, column) {
  if (column <= 1) return 0;
  let cp = 1;
  let index = 0;
  while (index < line.length && cp < column) {
    const code = line.charCodeAt(index);
    index += (code >= 0xd800 && code <= 0xdbff && index + 1 < line.length) ? 2 : 1;
    cp++;
  }
  return index;
}

/**
 * 將 JavaScript UTF-16 字串索引換算為 1-based Unicode 字元欄位。
 * @param {string} line 單行文字
 * @param {number} offset UTF-16 索引
 * @returns {number} 1-based Unicode 字元欄位
 */
export function offsetToCodePointColumn(line, offset) {
  let cp = 1;
  let index = 0;
  const limit = Math.min(offset, line.length);
  while (index < limit) {
    const code = line.charCodeAt(index);
    index += (code >= 0xd800 && code <= 0xdbff && index + 1 < line.length) ? 2 : 1;
    cp++;
  }
  return cp;
}

/**
 * 將 Winc 傳來的 1-based (line, column) 座標轉成全文 UTF-16 偏移量。
 * @param {string} text 文件全文
 * @param {{ line: number, column: number }} position 1-based 座標
 * @returns {number} UTF-16 偏移量
 */
function positionToOffset(text, position) {
  const targetLine = Math.max(1, Number(position?.line) || 1);
  const targetCol = Math.max(1, Number(position?.column) || 1);
  let line = 1;
  let start = 0;
  while (line < targetLine && start < text.length) {
    const nl = text.indexOf("\n", start);
    if (nl === -1) return text.length;
    start = nl + 1;
    line++;
  }
  const nl = text.indexOf("\n", start);
  const end = nl === -1 ? text.length : (nl > start && text[nl - 1] === "\r" ? nl - 1 : nl);
  const lineText = text.slice(start, end);
  return start + codePointColumnToOffset(lineText, targetCol);
}

/**
 * 依序套用 Winc winc/documentChanged 傳來的增量變更。
 * @param {string} text 原始全文
 * @param {Array<{ start: { line: number, column: number }, end: { line: number, column: number }, text: string }>} changes 變更清單
 * @returns {string} 套用後的全文
 */
export function applyDocumentChanges(text, changes) {
  let current = text;
  for (const change of changes ?? []) {
    if (!change?.start || !change?.end || typeof change.text !== "string") continue;
    const startOffset = positionToOffset(current, change.start);
    const endOffset = positionToOffset(current, change.end);
    const low = Math.min(startOffset, endOffset);
    const high = Math.max(startOffset, endOffset);
    current = current.slice(0, low) + change.text + current.slice(high);
  }
  return current;
}

/**
 * 判斷游標偏移量是否落在註解或字串常數內，避免寫註解時誤觸發補全。
 * @param {string} text 文件全文
 * @param {number} offset 游標 UTF-16 偏移量
 * @returns {boolean} 若在註解或字串內回傳 true
 */
export function isInsideCommentOrString(text, offset) {
  const limit = Math.min(offset, text.length);
  let state = "code";
  for (let i = 0; i < limit; i++) {
    const ch = text[i];
    const next = i + 1 < limit ? text[i + 1] : "";
    if (state === "code") {
      if (ch === "/" && next === "/") {
        state = "line_comment";
        i++;
      } else if (ch === "/" && next === "*") {
        state = "block_comment";
        i++;
      } else if (ch === "\"") {
        state = "string";
      } else if (ch === "\\") {
        // 跳脫識別字可包含斜線和引號，直到空白才結束。
        while (i + 1 < limit && !/\s/.test(text[i + 1])) i++;
      }
    } else if (state === "line_comment") {
      if (ch === "\n") state = "code";
    } else if (state === "block_comment") {
      if (ch === "*" && next === "/") {
        state = "code";
        i++;
      }
    } else if (state === "string") {
      if (ch === "\\") {
        i += next === "\r" && text[i + 2] === "\n" ? 2 : 1;
      } else if (ch === "\"" || ch === "\n") {
        state = "code";
      }
    }
  }
  return state !== "code";
}

/**
 * 移除註解與字串內容（保留換行），避免符號掃描誤抓註解中的文字。
 * @param {string} text 原始碼全文
 * @returns {string} 去除註解與字串的文字
 */
function stripCommentsAndStrings(text) {
  let out = "";
  let state = "code";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = i + 1 < text.length ? text[i + 1] : "";
    if (state === "code") {
      if (ch === "/" && next === "/") {
        state = "line_comment";
        out += "  ";
        i++;
      } else if (ch === "/" && next === "*") {
        state = "block_comment";
        out += "  ";
        i++;
      } else if (ch === "\"") {
        state = "string";
        out += " ";
      } else {
        out += ch;
      }
    } else if (state === "line_comment") {
      if (ch === "\n") {
        state = "code";
        out += "\n";
      } else {
        out += " ";
      }
    } else if (state === "block_comment") {
      if (ch === "*" && next === "/") {
        state = "code";
        out += "  ";
        i++;
      } else {
        out += ch === "\n" ? "\n" : " ";
      }
    } else if (state === "string") {
      if (ch === "\\") {
        out += "  ";
        i++;
      } else if (ch === "\"") {
        state = "code";
        out += " ";
      } else {
        out += ch === "\n" ? "\n" : " ";
      }
    }
  }
  return out;
}

/** 只在括號、索引與串接式之外切分宣告，保留初始值裡的逗號。 */
function declarators(text) {
  const result = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    else if (ch === "," && depth === 0) {
      result.push(text.slice(start, i));
      start = i + 1;
    }
    if (depth < 0) return [];
  }
  if (depth === 0) result.push(text.slice(start));
  return result;
}

/** 找出初始值與維度之前的識別字。維度本身可能含運算式。 */
function declarationName(text) {
  let head = "";
  let depth = 0;
  for (const ch of text) {
    if (ch === "[" && depth++ === 0) head += " ";
    else if (ch === "]") depth--;
    else if (depth === 0) {
      if (ch === "=") break;
      head += ch;
    }
  }
  return /\b([A-Za-z_][A-Za-z0-9_$]*)$/.exec(head.trim())?.[1];
}

/**
 * 解析單一模組標頭的 ANSI 埠口清單，供實例化 `.port` 補全使用。
 * @param {string} portSection 模組括號內的埠口宣告文字
 * @param {"verilog" | "systemverilog"} dialect 語法方言
 * @returns {Array<{ name: string, detail: string }>} 埠口清單
 */
function parseModulePorts(portSection, dialect) {
  const reserved = keywordSetFor(dialect);
  const typePattern = dialect === "systemverilog"
    ? /\b(logic|wire|reg|bit|byte|int|integer|shortint|longint|signed|unsigned)\b/
    : /\b(wire|reg|integer|signed|unsigned)\b/;
  const dirPattern = dialect === "systemverilog"
    ? /\b(input|output|inout|ref)\b/
    : /\b(input|output|inout)\b/;

  const ports = [];
  const seen = new Set();
  const entries = declarators(portSection);
  let currentDirection = "";
  let currentType = "";
  for (const rawEntry of entries) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    const dirMatch = dirPattern.exec(entry);
    if (dirMatch) currentDirection = dirMatch[1];
    const typeMatch = typePattern.exec(entry);
    if (typeMatch) currentType = typeMatch[1];
    const dimMatch = /(\[[^\]]+\](?:\s*\[[^\]]+\])*)/.exec(entry);
    const name = declarationName(entry);
    if (!name) continue;
    if (reserved.has(name) || seen.has(name)) continue;
    seen.add(name);
    const parts = [currentDirection, currentType, dimMatch ? dimMatch[1].replace(/\s+/g, "") : ""].filter(Boolean);
    ports.push({ name, detail: parts.join(" ") || "port" });
  }
  return ports;
}

/**
 * 從 Verilog / SystemVerilog 原始碼擷取符號索引（模組、埠口、訊號、參數、型別、函式、任務、巨集、套件）。
 * 在 Verilog (.v / .vh) 模式下只排除 Verilog 保留字，不誤濾使用者自訂的 logic / interface / int 等同名識別符。
 * @param {string} text 文件全文
 * @param {"verilog" | "systemverilog"} [dialect="systemverilog"] 語法方言
 * @returns {{ symbols: Map<string, { name: string, kind: number, detail: string }>, macros: Map<string, { name: string, detail: string }>, modules: Map<string, Array<{ name: string, detail: string }>>, packages: Map<string, Array<{ name: string, kind: number, detail: string }>> }}
 */
export function extractSymbols(text, dialect = "systemverilog") {
  const reserved = keywordSetFor(dialect);
  const symbols = new Map();
  const macros = new Map();
  const modules = new Map();
  const packages = new Map();

  const addSymbol = (name, kind, detail) => {
    if (!name || reserved.has(name) || !/^[A-Za-z_][A-Za-z0-9_$]*$/.test(name)) return;
    if (!symbols.has(name)) symbols.set(name, { name, kind, detail });
  };

  // 1. 巨集定義 `define NAME ...
  for (const match of text.matchAll(/^[ \t]*`define[ \t]+([A-Za-z_][A-Za-z0-9_$]*)(\([^)\r\n]*\))?/gm)) {
    const [, name, params = ""] = match;
    macros.set(name, { name, detail: t("comp.macro_detail", { name, params }) });
  }

  const code = stripCommentsAndStrings(text);

  // 2. module / interface 宣告與埠口
  const moduleHeaderPattern = dialect === "systemverilog"
    ? /\b(module|interface)\s+(?:(?:automatic|static)\s+)?([A-Za-z_][A-Za-z0-9_$]*)\s*(?:#\s*\(([\s\S]*?)\)\s*)?(?:\(([\s\S]*?)\))?\s*;/g
    : /\b(module)\s+(?:automatic\s+)?([A-Za-z_][A-Za-z0-9_$]*)\s*(?:#\s*\(([\s\S]*?)\)\s*)?(?:\(([\s\S]*?)\))?\s*;/g;

  for (const match of code.matchAll(moduleHeaderPattern)) {
    const [, kindWord, name, paramList, portList] = match;
    addSymbol(name, kindWord === "interface" ? KIND.INTERFACE : KIND.MODULE, kindWord);
    if (paramList) {
      for (const part of declarators(paramList)) addSymbol(declarationName(part), KIND.CONSTANT, "parameter");
    }
    if (portList) {
      const ports = parseModulePorts(portList, dialect);
      modules.set(name, ports);
      for (const port of ports) {
        addSymbol(port.name, KIND.VARIABLE, port.detail);
      }
    } else {
      modules.set(name, []);
    }
  }

  // 3. SystemVerilog 專屬：package 區塊、typedef 與 enum 成員
  if (dialect === "systemverilog") {
    const pkgPattern = /\bpackage\s+([A-Za-z_][A-Za-z0-9_$]*)\s*;([\s\S]*?)\bendpackage\b/g;
    for (const match of code.matchAll(pkgPattern)) {
      const [, pkgName, body] = match;
      addSymbol(pkgName, KIND.MODULE, "package");
      const members = [];
      const seen = new Set();
      const pushMember = (name, kind, detail) => {
        if (!name || reserved.has(name) || seen.has(name)) return;
        seen.add(name);
        members.push({ name, kind, detail });
      };
      for (const m of body.matchAll(/\b(parameter|localparam)\b[^;]*?\b([A-Za-z_][A-Za-z0-9_$]*)\s*=/g)) {
        pushMember(m[2], KIND.CONSTANT, `${pkgName}::${m[1]}`);
      }
      for (const m of body.matchAll(/\btypedef\b[\s\S]*?\b([A-Za-z_][A-Za-z0-9_$]*)\s*;/g)) {
        pushMember(m[1], KIND.TYPE_PARAMETER, `${pkgName}::typedef`);
      }
      for (const m of body.matchAll(/\b(function|task)\s+(?:(?:automatic|static)\s+)?(?:[^;(\r\n]*?\s+)?([A-Za-z_][A-Za-z0-9_$]*)\s*[;(]/g)) {
        pushMember(m[2], m[1] === "function" ? KIND.FUNCTION : KIND.METHOD, `${pkgName}::${m[1]}`);
      }
      packages.set(pkgName, members);
    }

    for (const match of code.matchAll(/\btypedef\s+(enum|struct|union)?[\s\S]*?([A-Za-z_][A-Za-z0-9_$]*)\s*(?:\[[^\]]*\]\s*)*;/g)) {
      const [, composite, typeName] = match;
      const kind = composite === "enum" ? KIND.ENUM : composite === "struct" ? KIND.STRUCT : KIND.TYPE_PARAMETER;
      addSymbol(typeName, kind, composite ? `typedef ${composite}` : "typedef");
    }

    for (const match of code.matchAll(/\benum\b[^{;]*\{([\s\S]*?)\}/g)) {
      for (const item of match[1].split(",")) {
        const nameMatch = /^\s*([A-Za-z_][A-Za-z0-9_$]*)/.exec(item);
        if (nameMatch) addSymbol(nameMatch[1], KIND.ENUM_MEMBER, "enum member");
      }
    }
  }

  // 4. parameter / localparam（含逗號分隔多筆宣告）
  for (const match of code.matchAll(/\b(parameter|localparam)\b([^;]+);/g)) {
    const [, pKind, body] = match;
    for (const part of declarators(body)) addSymbol(declarationName(part), KIND.CONSTANT, pKind);
  }

  // 5. function / task 與其形式參數
  for (const match of code.matchAll(/\b(function|task)\s+(?:(?:automatic|static)\s+)?(?:[^;(\r\n]*?\s+)?([A-Za-z_][A-Za-z0-9_$]*)\s*(?:\(([^)]*)\))?\s*;/g)) {
    addSymbol(match[2], match[1] === "function" ? KIND.FUNCTION : KIND.METHOD, match[1]);
    if (match[3]) {
      for (const arg of parseModulePorts(match[3], dialect)) {
        addSymbol(arg.name, KIND.VARIABLE, `${match[2]} (${arg.detail})`);
      }
    }
  }

  // 5b. for 迴圈區域變數
  const forVarPattern = dialect === "systemverilog"
    ? /\bfor\s*\(\s*(?:int|integer|byte|shortint|longint|logic|bit|genvar)\s+(?:signed|unsigned\s+)?(?:\[[^\]]*\]\s*)?([A-Za-z_][A-Za-z0-9_$]*)\s*=/g
    : /\bfor\s*\(\s*(?:integer|genvar)\s+([A-Za-z_][A-Za-z0-9_$]*)\s*=/g;
  for (const match of code.matchAll(forVarPattern)) {
    addSymbol(match[1], KIND.VARIABLE, t("comp.loop_var"));
  }

  // 6. 訊號與變數宣告（依方言只辨識合法型別關鍵字，確保 .v 中 `wire logic;` 會擷取 `logic` 為變數名）
  const declPattern = dialect === "systemverilog"
    ? /\b(input|output|inout|wire|reg|logic|bit|byte|shortint|int|longint|integer|real|time|genvar|string)\b\s+([^;]+);/g
    : /\b(input|output|inout|wire|reg|integer|real|time|genvar)\b\s+([^;]+);/g;

  for (const match of code.matchAll(declPattern)) {
    const [, declKind, rest] = match;
    for (const part of declarators(rest)) addSymbol(declarationName(part), KIND.VARIABLE, declKind);
  }

  return { symbols, macros, modules, packages };
}

/**
 * 檢查游標前是否處於模組實例化的具名埠口連線（例如 `my_mod u0 (.cl`）。
 * @param {string} textBeforeCursor 游標之前的全文
 * @param {"verilog" | "systemverilog"} dialect 語法方言
 * @returns {string | null} 若偵測到正在實例化的模組名稱則回傳名稱，否則 null
 */
function detectInstantiatedModule(textBeforeCursor, dialect) {
  const reserved = keywordSetFor(dialect);
  const code = stripCommentsAndStrings(textBeforeCursor);
  let depth = 0;
  let openIndex = -1;
  for (let i = code.length - 1; i >= 0; i--) {
    const ch = code[i];
    if (ch === ")") depth++;
    else if (ch === "(") {
      if (depth === 0) {
        openIndex = i;
        break;
      }
      depth--;
    }
  }
  if (openIndex < 0) return null;
  const header = code.slice(Math.max(0, openIndex - 400), openIndex).trimEnd();
  const withoutParams = header.replace(/#\s*\([\s\S]*?\)\s*$/, "").trimEnd();
  const match = /\b([A-Za-z_][A-Za-z0-9_$]*)\s+([A-Za-z_][A-Za-z0-9_$]*)$/.exec(withoutParams);
  if (!match) return null;
  const candidateModule = match[1];
  if (reserved.has(candidateModule)) return null;
  return candidateModule;
}

/**
 * 嚴格前綴比對（用於保留字，避免 `mod` 鬆散子序列配出冷門字 `macromodule`）。
 * @param {string} label 候選標籤
 * @param {string} prefix 目前輸入前綴
 * @returns {number | null} 0=精確前綴、1=不分大小寫前綴、null=不匹配
 */
function matchPrefixScore(label, prefix) {
  if (!prefix || label === prefix) return 0;
  if (label.toLowerCase() === prefix.toLowerCase()) return 1;
  if (label.toLowerCase().startsWith(prefix.toLowerCase())) return 2;
  return null;
}

/**
 * 比對一般符號與模板標籤（支援前綴與首字元相同的子序列）。
 * @param {string} label 候選標籤
 * @param {string} prefix 目前輸入前綴
 * @returns {number | null} 匹配分數
 */
function matchScore(label, prefix) {
  const strict = matchPrefixScore(label, prefix);
  if (strict !== null) return strict;
  const lowLabel = label.toLowerCase();
  const lowPrefix = prefix.toLowerCase();
  if (lowPrefix.length < 2) return null;
  let p = 0;
  for (let i = 0; i < lowLabel.length && p < lowPrefix.length; i++) {
    if (lowLabel[i] === lowPrefix[p]) p++;
  }
  if (p === lowPrefix.length) return 3;
  if (lowPrefix.length < 3) return null;
  for (const width of [lowPrefix.length - 1, lowPrefix.length, lowPrefix.length + 1]) {
    const head = lowLabel.slice(0, width);
    if (head.length === width && oneTypingError(lowPrefix, head)) return 4;
  }
  return null;
}

/** 小幅誤打可補正單一增刪、替換或相鄰字母交換。 */
function oneTypingError(left, right) {
  let i = 0;
  while (i < left.length && i < right.length && left[i] === right[i]) i++;
  if (left.length !== right.length) {
    const [longer, shorter] = left.length > right.length ? [left, right] : [right, left];
    return longer.slice(i + 1) === shorter.slice(i);
  }
  return left.slice(i + 1) === right.slice(i + 1)
    || (left[i] === right[i + 1] && left[i + 1] === right[i] && left.slice(i + 2) === right.slice(i + 2));
}

/** 片段只放在行首的指令位置，多行運算式的續行也視為運算式。 */
function atTemplateBoundary(document, startOfLine, beforeWord) {
  if (beforeWord.trim()) return false;
  const preceding = stripCommentsAndStrings(document.slice(0, startOfLine)).trimEnd();
  return !preceding || /(?:;|\b(?:begin|end|else|endcase|endmodule|endfunction|endtask|endgenerate|endpackage|endinterface)|`endif)$/.test(preceding);
}

/** 判斷游標是否緊接數字語元，避免把數字的一部分當成識別字。 */
const NUMBER_PREFIX = /(?<![A-Za-z0-9_$\\])(?:(?:[0-9][0-9_]*[ \t]*)?'(?:[sS]?(?:[bBoOdDhH][ \t]*[0-9a-fA-FxXzZ?_]*)?|[01xXzZ])?|(?:[0-9][0-9_]*(?:\.[0-9_]*)?|\.[0-9][0-9_]*)(?:[eE][+-]?[0-9_]*)?(?:[munpf]s?|s)?)$/;

/**
 * 建立 Verilog / SystemVerilog 補全狀態機，處理 Winc 文件追蹤與 `winc/completion` 請求。
 * @param {function(object): void} send Winc JSON-RPC 傳送函式
 * @returns {{ handle: function(object): boolean, complete: function(object): { items: object[], isIncomplete: boolean }, getDocument: function(number): object | undefined, getAllDocuments: function(): object[] }}
 */
export function completionProvider(send, options = {}) {
  const getExternalSymbols = typeof options.getExternalSymbols === "function"
    ? options.getExternalSymbols
    : null;
  const docs = new Map();

  function getIndex(doc) {
    if (!doc.index) doc.index = extractSymbols(doc.text, doc.dialect);
    return doc.index;
  }

  function complete(params) {
    const doc = docs.get(params?.document);
    if (!doc) return { items: [], isIncomplete: false };

    const dialect = doc.dialect;
    const isSv = dialect === "systemverilog";
    const lineNum = Number(params?.position?.line);
    const colNum = Number(params?.position?.column);
    if (!Number.isSafeInteger(lineNum) || lineNum < 1 || !Number.isSafeInteger(colNum) || colNum < 1) {
      return { items: [], isIncomplete: false };
    }

    const lines = doc.text.split(/\r?\n/);
    const lineText = lines[lineNum - 1] ?? "";
    const cursorOffsetInLine = codePointColumnToOffset(lineText, colNum);
    const beforeInLine = lineText.slice(0, cursorOffsetInLine);
    const absoluteOffset = positionToOffset(doc.text, { line: lineNum, column: colNum });

    if (NUMBER_PREFIX.test(beforeInLine) || isInsideCommentOrString(doc.text, absoluteOffset)) {
      return { items: [], isIncomplete: false, keep: [] };
    }

    const trigger = params?.trigger ?? "invoked";
    const character = typeof params?.character === "string" ? params.character : "";
    const makeRange = (startOffsetInLine) => ({
      start: { line: lineNum, column: offsetToCodePointColumn(lineText, startOffsetInLine) },
      end: { line: lineNum, column: colNum },
    });

    const candidates = [];
    const seenKeys = new Set();
    const pushItem = (priority, score, item, dedupeKey = item.label) => {
      if (seenKeys.has(dedupeKey)) return;
      seenKeys.add(dedupeKey);
      candidates.push({
        priority,
        score,
        item: {
          ...item,
          sortText: item.sortText ?? `${score}${priority}_${item.label.toLowerCase()}`,
        },
      });
    };

    const currentIndex = getIndex(doc);

    // 情境 1：編譯器指令與巨集（` 開頭）
    const directiveMatch = /`([A-Za-z_][A-Za-z0-9_$]*)?$/.exec(beforeInLine);
    if (directiveMatch) {
      const fullPrefix = directiveMatch[0];
      const range = makeRange(directiveMatch.index);
      for (const [label, insertText, snippet, detail] of DIRECTIVES) {
        const score = matchPrefixScore(label, fullPrefix);
        if (score === null) continue;
        pushItem("0", score, {
          label,
          kind: KIND.KEYWORD,
          detail,
          insertText,
          snippet,
          range,
          filterText: label,
          documentation: snippet ? formatSnippetDocumentation(insertText, dialect) : undefined,
        });
      }
      const sources = [[doc, "1"], ...[...docs.values()].filter((d) => d.document !== doc.document).map((d) => [d, "2"])];
      for (const [sourceDoc, prio] of sources) {
        const idx = getIndex(sourceDoc);
        const fileTag = sourceDoc.document === doc.document ? "" : ` (${basename(sourceDoc.path || sourceDoc.name || "")})`;
        for (const macro of idx.macros.values()) {
          const label = "`" + macro.name;
          const score = matchScore(label, fullPrefix);
          if (score === null) continue;
          pushItem(prio, score, {
            label,
            kind: KIND.CONSTANT,
            detail: macro.detail + fileTag,
            insertText: label,
            snippet: false,
            range,
            filterText: label,
          });
        }
      }
      return finalize(candidates);
    }

    // 情境 2：系統任務與系統函式（$ 開頭）
    const sysMatch = /\$([A-Za-z_][A-Za-z0-9_$]*)?$/.exec(beforeInLine);
    if (sysMatch) {
      const fullPrefix = sysMatch[0];
      const range = makeRange(sysMatch.index);
      const tasks = isSv ? [...VERILOG_SYSTEM_TASKS, ...SV_ONLY_SYSTEM_TASKS] : VERILOG_SYSTEM_TASKS;
      for (const [label, body, snippet, detailKey] of tasks) {
        const detail = t(detailKey, { name: label });
        const insertText = snippet ? body.replace(/\$(?=[A-Za-z_])/g, "\\$") : body;
        const score = matchPrefixScore(label, fullPrefix);
        if (score === null) continue;
        pushItem("0", score, {
          label,
          kind: KIND.FUNCTION,
          detail,
          insertText,
          snippet,
          range,
          filterText: label,
          documentation: snippet ? formatSnippetDocumentation(insertText, dialect) : undefined,
        });
      }
      return finalize(candidates);
    }

    // 情境 3：套件作用域存取（pkg::member，僅於 SystemVerilog 啟用）
    const scopeMatch = /([A-Za-z_][A-Za-z0-9_$]*)::([A-Za-z_][A-Za-z0-9_$]*)?$/.exec(beforeInLine);
    if (scopeMatch && isSv) {
      const pkgName = scopeMatch[1];
      const memberPrefix = scopeMatch[2] ?? "";
      const range = makeRange(beforeInLine.length - memberPrefix.length);
      for (const sourceDoc of [doc, ...[...docs.values()].filter((d) => d.document !== doc.document)]) {
        const members = getIndex(sourceDoc).packages.get(pkgName);
        if (!members) continue;
        for (const member of members) {
          const score = matchScore(member.name, memberPrefix);
          if (score === null) continue;
          pushItem("0", score, {
            label: member.name,
            kind: member.kind,
            detail: member.detail,
            insertText: member.name,
            snippet: false,
            range,
            filterText: member.name,
          });
        }
      }
      return finalize(candidates);
    }

    // 情境 4：具名埠口連線（.port）或成員存取
    const dotMatch = /\.([A-Za-z_][A-Za-z0-9_$]*)?$/.exec(beforeInLine);
    if (dotMatch) {
      const portPrefix = dotMatch[1] ?? "";
      const range = makeRange(beforeInLine.length - portPrefix.length);
      const instantiated = detectInstantiatedModule(doc.text.slice(0, absoluteOffset), dialect);
      if (instantiated) {
        for (const sourceDoc of [doc, ...[...docs.values()].filter((d) => d.document !== doc.document)]) {
          const ports = getIndex(sourceDoc).modules.get(instantiated);
          if (!ports?.length) continue;
          for (const port of ports) {
            const score = matchScore(port.name, portPrefix);
            if (score === null) continue;
            pushItem("0", score, {
              label: port.name,
              kind: KIND.FIELD,
              detail: `${instantiated}.${port.name} (${port.detail})`,
              insertText: `${port.name}(\${1:${port.name}})`,
              snippet: true,
              range,
              filterText: port.name,
            });
          }
        }
      }
      if (!candidates.length) {
        for (const sym of currentIndex.symbols.values()) {
          if (sym.kind !== KIND.VARIABLE && sym.kind !== KIND.FIELD) continue;
          const score = matchScore(sym.name, portPrefix);
          if (score === null) continue;
          pushItem("1", score, {
            label: sym.name,
            kind: KIND.FIELD,
            detail: sym.detail,
            insertText: sym.name,
            snippet: false,
            range,
            filterText: sym.name,
          });
        }
      }
      return finalize(candidates);
    }

    // 情境 5：一般識別字、常用關鍵字、跨檔符號、冷門關鍵字與階梯模板
    const wordMatch = /(?<![A-Za-z0-9_$])([A-Za-z_][A-Za-z0-9_$]*)$/.exec(beforeInLine);
    const prefix = wordMatch ? wordMatch[1] : "";
    if (!prefix && trigger !== "invoked" && character !== "#") {
      return { items: [], isIncomplete: false };
    }
    const range = makeRange(wordMatch ? wordMatch.index : cursorOffsetInLine);

    // Winc 會對 filterText 再做子序列篩選；此處回傳已比對的查詢讓近似字也能顯示。
    // 文字再變動時須讓宿主重查，避免把舊查詢拿來篩新候選。
    const filterFor = (name) => prefix || name;
    // 5a. 目前文件的符號會立即更新，並優先於同級的保留字與模板。
    for (const sym of currentIndex.symbols.values()) {
      const score = matchScore(sym.name, prefix);
      if (score === null) continue;
      pushItem("0", score, {
        label: sym.name,
        kind: sym.kind,
        detail: sym.detail,
        insertText: sym.name,
        snippet: false,
        range,
        filterText: filterFor(sym.name),
      });
    }

    // 5b. 標準保留字只接受前綴相符，核心字優先於同分符號，冷門字放在跨檔符號後。
    const isAms = dialect === "verilog-ams";
    const keywordEntries = [
      ...IEEE_1364_2005_KEYWORDS.map((w) => [w, "kw.verilog_std"]),
      ...(isSv ? IEEE_1800_2017_SV_ONLY_KEYWORDS.map((w) => [w, "kw.sv_std"]) : []),
      ...(isAms ? VERILOG_AMS_ONLY_KEYWORDS.map((w) => [w, "kw.ams_std"]) : []),
    ];
    for (const [word, fallbackKey] of keywordEntries) {
      const score = matchPrefixScore(word, prefix);
      if (score === null) continue;
      const isCore = CORE_RTL_KEYWORDS.has(word);
      // 保留短觸發字 mod 的常用宣告入口，完整輸入 mode 時則照常保留訊號。
      const prio = word === "module" && prefix === "mod" ? "0" : isCore ? "1" : "3";
      const tier = isCore ? "0" : COMMON_KEYWORDS.has(word) ? "1" : "2";
      const lenPad = String(word.length).padStart(3, "0");
      pushItem(prio, score, {
        label: word,
        kind: KIND.KEYWORD,
        detail: keywordDetail(word, fallbackKey),
        insertText: word,
        snippet: false,
        range,
        filterText: filterFor(word),
        sortText: `${score}${prio}_${tier}_${lenPad}_${word.toLowerCase()}`,
      }, `kw:${word}`);
    }

    // 5c. 其他已開啟文件的符號（優先度 2：跨檔案模組等）
    const crossFileKinds = isSv
      ? [KIND.MODULE, KIND.INTERFACE, KIND.TYPE_PARAMETER, KIND.ENUM, KIND.STRUCT, KIND.CONSTANT, KIND.FUNCTION, KIND.METHOD]
      : [KIND.MODULE, KIND.CONSTANT, KIND.FUNCTION, KIND.METHOD];
    for (const other of docs.values()) {
      if (other.document === doc.document) continue;
      const otherIdx = getIndex(other);
      const fileTag = other.path ? basename(other.path) : (other.name || t("comp.other_file"));
      for (const sym of otherIdx.symbols.values()) {
        if (!crossFileKinds.includes(sym.kind)) continue;
        const score = matchScore(sym.name, prefix);
        if (score === null) continue;
        pushItem("2", score, {
          label: sym.name,
          kind: sym.kind,
          detail: `${sym.detail} (${fileTag})`,
          insertText: sym.name,
          snippet: false,
          range,
          filterText: filterFor(sym.name),
        });
      }
    }

    // 5c-2. 外部符號提供者（優先度 2：Universal Ctags 索引的未開啟專案檔案；不壓過核心關鍵字）
    if (getExternalSymbols && prefix) {
      try {
        const external = getExternalSymbols(doc, dialect) || [];
        for (const sym of external) {
          if (!sym?.name) continue;
          const score = matchScore(sym.name, prefix);
          if (score === null) continue;
          pushItem("2", score, {
            label: sym.name,
            kind: sym.kind ?? KIND.VARIABLE,
            detail: sym.detail ?? t("comp.ctags_symbol"),
            insertText: sym.name,
            snippet: false,
            range,
            filterText: filterFor(sym.name),
          });
        }
      } catch {
        // Ctags 不可用時不影響內建補全
      }
    }

    // 5d. 階梯式可編譯程式碼模板（優先度 4，依 01→11 由簡到進階排序，並附帶 Markdown 程式碼預覽）
    const templateBoundary = atTemplateBoundary(doc.text, absoluteOffset - cursorOffsetInLine, beforeInLine.slice(0, wordMatch?.index ?? cursorOffsetInLine));
    const templates = !templateBoundary ? [] : isAms ? AMS_FRAGMENTS : [...(isSv ? SV_TEMPLATES : VERILOG_TEMPLATES), ...VERILOG_FRAGMENTS];
    for (const tpl of templates) {
      const score = matchPrefixScore(tpl.trigger, prefix);
      if (score === null) continue;
      pushItem("4", score, {
        label: tpl.trigger,
        kind: KIND.SNIPPET,
        detail: `${t(tpl.detailKey)} (${t("tpl.tag")})`,
        documentation: formatSnippetDocumentation(tpl.body, dialect),
        insertText: tpl.body,
        snippet: true,
        range,
        filterText: filterFor(tpl.trigger),
        sortText: `${score}4_${tpl.order}_${tpl.trigger.toLowerCase()}`,
      }, `snippet:${tpl.id}`);
    }

    return finalize(candidates, Boolean(prefix));
  }

  function finalize(candidates, isIncomplete = false) {
    candidates.sort((a, b) => a.item.sortText.localeCompare(b.item.sortText));
    return {
      items: candidates.slice(0, MAX_ITEMS).map((entry) => entry.item),
      isIncomplete,
    };
  }

  function handle({ id, method, params = {} }) {
    if (method === "winc/documentOpened") {
      if (typeof params.document === "number" && typeof params.text === "string") {
        const path = typeof params.path === "string" ? params.path : "";
        const uri = typeof params.uri === "string" ? params.uri : "";
        const name = typeof params.name === "string" ? params.name : "";
        docs.set(params.document, {
          document: params.document,
          revision: Number(params.revision) || 0,
          path,
          uri,
          name,
          language: typeof params.language === "string" ? params.language : "",
          dialect: detectDialect({ path, uri, name }),
          text: params.text,
          index: null,
        });
      }
      return true;
    }
    if (method === "winc/documentChanged") {
      const existing = docs.get(params.document);
      if (typeof params.text === "string") {
        const path = typeof params.path === "string" ? params.path : (existing?.path ?? "");
        const uri = typeof params.uri === "string" ? params.uri : (existing?.uri ?? "");
        const name = typeof params.name === "string" ? params.name : (existing?.name ?? "");
        docs.set(params.document, {
          document: params.document,
          revision: Number(params.revision) || 0,
          path,
          uri,
          name,
          language: typeof params.language === "string" ? params.language : (existing?.language ?? ""),
          dialect: detectDialect({ path, uri, name }),
          text: params.text,
          index: null,
        });
      } else if (existing && Array.isArray(params.changes)) {
        existing.text = applyDocumentChanges(existing.text, params.changes);
        existing.revision = Number(params.revision) || existing.revision;
        existing.index = null;
      }
      return true;
    }
    if (method === "winc/documentClosed") {
      docs.delete(params.document);
      return true;
    }
    if (method === "winc/completion") {
      if (id !== undefined) {
        try {
          send({ id, result: complete(params) });
        } catch (error) {
          send({ id, error: { code: -32603, message: t("comp.error", { error: error.message }) } });
        }
      }
      return true;
    }
    if (method === "$/cancelRequest") {
      return true;
    }
    return false;
  }

  return { handle, complete, getDocument: (id) => docs.get(id), getAllDocuments: () => [...docs.values()] };
}
