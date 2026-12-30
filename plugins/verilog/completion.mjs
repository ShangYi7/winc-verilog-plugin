import { basename, extname } from "node:path";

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

// IEEE 1364-2005 Verilog-2005 完整標準保留字表（含常見中文說明；未列說明者自動標示為標準保留字）
const VERILOG_KEYWORD_DETAILS = new Map([
  ["module", "模組宣告"],
  ["endmodule", "結束模組"],
  ["input", "輸入埠"],
  ["output", "輸出埠"],
  ["inout", "雙向埠"],
  ["wire", "連線型別"],
  ["reg", "暫存器型別"],
  ["integer", "32 位元四態整數"],
  ["real", "雙精度浮點數"],
  ["realtime", "浮點模擬時間"],
  ["time", "64 位元無號模擬時間"],
  ["signed", "有號修飾詞"],
  ["unsigned", "無號修飾詞"],
  ["parameter", "模組參數"],
  ["localparam", "區域常數"],
  ["assign", "連續賦值"],
  ["deassign", "解除程序連續賦值"],
  ["always", "行為區塊"],
  ["initial", "模擬初始化區塊"],
  ["begin", "區塊開始"],
  ["end", "區塊結束"],
  ["if", "條件判斷"],
  ["else", "否則分支"],
  ["case", "多路分支"],
  ["casex", "含 X/Z 不關心位元的多路分支"],
  ["casez", "含 Z/? 不關心位元的多路分支"],
  ["default", "預設分支"],
  ["endcase", "結束多路分支"],
  ["for", "迴圈"],
  ["while", "條件迴圈"],
  ["repeat", "固定次數迴圈"],
  ["forever", "無限迴圈"],
  ["generate", "產生區塊開始"],
  ["endgenerate", "產生區塊結束"],
  ["genvar", "產生迴圈變數"],
  ["function", "函式宣告"],
  ["endfunction", "結束函式"],
  ["task", "任務宣告"],
  ["endtask", "結束任務"],
  ["automatic", "自動儲存生命週期"],
  ["posedge", "正緣觸發"],
  ["negedge", "負緣觸發"],
  ["edge", "邊緣觸發"],
  ["or", "事件或邏輯閘"],
  ["and", "AND 邏輯閘"],
  ["not", "NOT 邏輯閘"],
  ["nand", "NAND 邏輯閘"],
  ["nor", "NOR 邏輯閘"],
  ["xor", "XOR 邏輯閘"],
  ["xnor", "XNOR 邏輯閘"],
  ["buf", "緩衝器"],
  ["tri", "三態連線"],
  ["supply0", "固定邏輯 0 電源線"],
  ["supply1", "固定邏輯 1 電源線"],
  ["disable", "停用區塊"],
  ["fork", "並行區塊開始"],
  ["join", "等待全部並行分支"],
  ["wait", "等待條件成立"],
  ["event", "事件型別"],
  ["force", "強制賦值"],
  ["release", "解除強制賦值"],
  ["defparam", "覆寫參數（舊式）"],
  ["specify", "時序路徑區塊"],
  ["endspecify", "結束時序路徑區塊"],
  ["specparam", "時序規格參數"],
  ["primitive", "使用者自訂基本元件"],
  ["endprimitive", "結束基本元件"],
  ["table", "真值表開始"],
  ["endtable", "結束真值表"],
  ["config", "設計組態宣告"],
  ["endconfig", "結束設計組態"],
  ["uwire", "單驅動連線（Verilog-2005）"],
]);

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

// 核心高頻 RTL 關鍵字，在同前綴、同長度時優先於較冷門保留字（例如 .sv 中 assign 優先於 assert）
const CORE_RTL_KEYWORDS = new Set([
  "module", "endmodule", "input", "output", "inout", "wire", "reg", "logic",
  "assign", "always", "always_ff", "always_comb", "always_latch", "initial",
  "begin", "end", "if", "else", "case", "casez", "default", "endcase",
  "for", "generate", "endgenerate", "genvar", "parameter", "localparam",
  "function", "endfunction", "task", "endtask", "posedge", "negedge",
  "typedef", "enum", "struct", "interface", "package", "import",
]);

const VERILOG_KEYWORDS = IEEE_1364_2005_KEYWORDS.map((w) => [
  w,
  VERILOG_KEYWORD_DETAILS.get(w) ?? "Verilog 標準保留字",
]);

// SystemVerilog 專屬保留字說明
const SV_ONLY_KEYWORD_DETAILS = new Map([
  ["logic", "四態邏輯型別（SystemVerilog）"],
  ["bit", "二態位元型別（SystemVerilog）"],
  ["byte", "8 位元有號整數（SystemVerilog）"],
  ["shortint", "16 位元有號整數（SystemVerilog）"],
  ["int", "32 位元有號整數（SystemVerilog）"],
  ["longint", "64 位元有號整數（SystemVerilog）"],
  ["shortreal", "單精度浮點數（SystemVerilog）"],
  ["always_ff", "時序邏輯區塊（SystemVerilog）"],
  ["always_comb", "組合邏輯區塊（SystemVerilog）"],
  ["always_latch", "鎖存器邏輯區塊（SystemVerilog）"],
  ["unique", "唯一匹配修飾詞（SystemVerilog）"],
  ["unique0", "零或唯一匹配修飾詞（SystemVerilog）"],
  ["priority", "優先匹配修飾詞（SystemVerilog）"],
  ["do", "後測條件迴圈（SystemVerilog）"],
  ["foreach", "陣列走訪迴圈（SystemVerilog）"],
  ["break", "跳出迴圈（SystemVerilog）"],
  ["continue", "跳至下一次迭代（SystemVerilog）"],
  ["return", "函式回傳（SystemVerilog）"],
  ["static", "靜態儲存生命週期（SystemVerilog）"],
  ["const", "常數修飾詞（SystemVerilog）"],
  ["ref", "傳參考參數（SystemVerilog）"],
  ["void", "無回傳型別（SystemVerilog）"],
  ["string", "字串型別（SystemVerilog）"],
  ["typedef", "型別別名宣告（SystemVerilog）"],
  ["struct", "結構體（SystemVerilog）"],
  ["packed", "緊密排列修飾詞（SystemVerilog）"],
  ["union", "聯合體（SystemVerilog）"],
  ["enum", "列舉型別（SystemVerilog）"],
  ["interface", "介面宣告（SystemVerilog）"],
  ["endinterface", "結束介面（SystemVerilog）"],
  ["modport", "介面埠方向視圖（SystemVerilog）"],
  ["package", "套件宣告（SystemVerilog）"],
  ["endpackage", "結束套件（SystemVerilog）"],
  ["import", "匯入套件符號（SystemVerilog）"],
  ["export", "匯出套件符號（SystemVerilog）"],
  ["class", "類別宣告（SystemVerilog）"],
  ["endclass", "結束類別（SystemVerilog）"],
  ["extends", "繼承類別（SystemVerilog）"],
  ["implements", "實作介面類別（SystemVerilog）"],
  ["virtual", "虛擬修飾詞（SystemVerilog）"],
  ["extern", "外部實作宣告（SystemVerilog）"],
  ["pure", "純虛擬修飾詞（SystemVerilog）"],
  ["super", "父類別參考（SystemVerilog）"],
  ["this", "目前物件參考（SystemVerilog）"],
  ["new", "建構函式（SystemVerilog）"],
  ["null", "空參考（SystemVerilog）"],
  ["assert", "斷言檢查（SystemVerilog）"],
  ["assume", "假設條件（SystemVerilog）"],
  ["cover", "覆蓋率檢查（SystemVerilog）"],
  ["property", "屬性宣告（SystemVerilog）"],
  ["endproperty", "結束屬性（SystemVerilog）"],
  ["sequence", "序列宣告（SystemVerilog）"],
  ["endsequence", "結束序列（SystemVerilog）"],
  ["iff", "條件啟用（SystemVerilog）"],
  ["join_any", "等待任一並行分支（SystemVerilog）"],
  ["join_none", "不等待並行分支（SystemVerilog）"],
  ["inside", "範圍集合判斷（SystemVerilog）"],
  ["rand", "隨機變數（SystemVerilog）"],
  ["randc", "循環隨機變數（SystemVerilog）"],
  ["constraint", "隨機約束（SystemVerilog）"],
  ["covergroup", "覆蓋率群組（SystemVerilog）"],
  ["endgroup", "結束覆蓋率群組（SystemVerilog）"],
  ["clocking", "時脈區塊（SystemVerilog）"],
  ["endclocking", "結束時脈區塊（SystemVerilog）"],
  ["program", "測試程式區塊（SystemVerilog）"],
  ["endprogram", "結束測試程式區塊（SystemVerilog）"],
  ["timeunit", "時間單位宣告（SystemVerilog）"],
  ["timeprecision", "時間精度宣告（SystemVerilog）"],
]);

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

const SV_ONLY_KEYWORDS = IEEE_1800_2017_SV_ONLY_KEYWORDS.map((w) => [
  w,
  SV_ONLY_KEYWORD_DETAILS.get(w) ?? "SystemVerilog 標準保留字",
]);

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

const VERILOG_AMS_KEYWORDS = VERILOG_AMS_ONLY_KEYWORDS.map((w) => [
  w,
  "Verilog-AMS 類比混合訊號保留字",
]);

// Verilog (.v / .vh) 專用模板（使用清楚模板名稱，避免與純關鍵字混淆）
const VERILOG_SNIPPETS = [
  [
    "module_v",
    "module_tpl",
    "module ${1:module_name} (\n  input  wire ${2:clk},\n  input  wire ${3:rst_n},\n  $0\n);\n\nendmodule",
    "Verilog 模組宣告骨架",
  ],
  [
    "modulep",
    "modulep",
    "module ${1:module_name} #(\n  parameter ${2:WIDTH} = ${3:8}\n) (\n  input  wire ${4:clk},\n  input  wire ${5:rst_n},\n  input  wire [${2:WIDTH}-1:0] ${6:din},\n  output reg  [${2:WIDTH}-1:0] ${7:dout}\n);\n  $0\nendmodule",
    "含參數的 Verilog 模組宣告",
  ],
  [
    "always_pos",
    "always_pos",
    "always @(posedge ${1:clk} or negedge ${2:rst_n}) begin\n  if (!${2:rst_n}) begin\n    ${3:q} <= 0;\n  end else begin\n    $0\n  end\nend",
    "Verilog 正緣時序邏輯區塊",
  ],
  [
    "always_star",
    "always_star",
    "always @(*) begin\n  $0\nend",
    "Verilog 組合邏輯區塊",
  ],
  [
    "assign_v",
    "assign_stmt",
    "assign ${1:lhs} = ${2:rhs};$0",
    "Verilog 連續賦值敘述模板",
  ],
  [
    "for_v",
    "for_loop",
    "for (${1:i} = 0; ${1:i} < ${2:N}; ${1:i} = ${1:i} + 1) begin\n  $0\nend",
    "Verilog for 迴圈",
  ],
  [
    "function_v",
    "function_tpl",
    "function [${1:7}:0] ${2:func_name};\n  input [${1:7}:0] ${3:a};\n  begin\n    $0\n  end\nendfunction",
    "Verilog 函式宣告",
  ],
  [
    "task_v",
    "task_tpl",
    "task ${1:task_name};\n  input ${2:a};\n  begin\n    $0\n  end\nendtask",
    "Verilog 任務宣告",
  ],
  [
    "tb",
    "tb",
    "`timescale 1ns / 1ps\n\nmodule ${1:tb_top};\n  reg clk = 1'b0;\n  reg rst_n = 1'b0;\n\n  always #5 clk = ~clk;\n\n  ${2:dut_module} u_dut (\n    .clk  (clk),\n    .rst_n(rst_n)\n  );\n\n  initial begin\n    \\$dumpfile(\"${1:tb_top}.vcd\");\n    \\$dumpvars(0, ${1:tb_top});\n    #20 rst_n = 1'b1;\n    $0\n    #100 \\$finish;\n  end\nendmodule",
    "Verilog testbench 骨架（含時脈與 VCD 傾印）",
  ],
];

// SystemVerilog (.sv / .svh) 專用模板（使用清楚模板名稱，避免與純關鍵字混淆）
const SV_SNIPPETS = [
  [
    "module_sv",
    "module_tpl",
    "module ${1:module_name} (\n  input  logic ${2:clk},\n  input  logic ${3:rst_n},\n  $0\n);\n\nendmodule",
    "SystemVerilog 模組宣告骨架",
  ],
  [
    "modulep",
    "modulep",
    "module ${1:module_name} #(\n  parameter int ${2:WIDTH} = ${3:8}\n) (\n  input  logic ${4:clk},\n  input  logic ${5:rst_n},\n  input  logic [${2:WIDTH}-1:0] ${6:din},\n  output logic [${2:WIDTH}-1:0] ${7:dout}\n);\n  $0\nendmodule",
    "含參數的 SystemVerilog 模組宣告",
  ],
  [
    "always_ff_blk",
    "always_ff_blk",
    "always_ff @(posedge ${1:clk} or negedge ${2:rst_n}) begin\n  if (!${2:rst_n}) begin\n    ${3:q} <= '0;\n  end else begin\n    $0\n  end\nend",
    "SystemVerilog 正緣時序邏輯區塊",
  ],
  [
    "always_comb_blk",
    "always_comb_blk",
    "always_comb begin\n  $0\nend",
    "SystemVerilog 組合邏輯區塊",
  ],
  [
    "always_latch_blk",
    "always_latch_blk",
    "always_latch begin\n  if (${1:en}) begin\n    $0\n  end\nend",
    "SystemVerilog 鎖存器邏輯區塊",
  ],
  [
    "assign_sv",
    "assign_stmt",
    "assign ${1:lhs} = ${2:rhs};$0",
    "SystemVerilog 連續賦值敘述模板",
  ],
  [
    "for_sv",
    "for_loop",
    "for (int ${1:i} = 0; ${1:i} < ${2:N}; ${1:i}++) begin\n  $0\nend",
    "SystemVerilog for 迴圈",
  ],
  [
    "function_sv",
    "function_tpl",
    "function automatic ${1:logic} ${2:func_name}(${3:input logic a});\n  $0\nendfunction",
    "SystemVerilog automatic 函式宣告",
  ],
  [
    "task_sv",
    "task_tpl",
    "task automatic ${1:task_name}(${2:input logic a});\n  $0\nendtask",
    "SystemVerilog automatic 任務宣告",
  ],
  [
    "enum_sv",
    "enum_tpl",
    "typedef enum logic [${1:1}:0] {\n  ${2:IDLE},\n  ${3:RUN}\n} ${4:state_t};$0",
    "狀態機常用 typedef enum（SystemVerilog）",
  ],
  [
    "struct_sv",
    "struct_tpl",
    "typedef struct packed {\n  logic ${1:valid};\n  logic [${2:7}:0] ${3:data};\n} ${4:pkt_t};$0",
    "typedef struct packed 結構體（SystemVerilog）",
  ],
  [
    "interface_sv",
    "interface_tpl",
    "interface ${1:bus_if} (input logic ${2:clk});\n  $0\nendinterface",
    "SystemVerilog 介面宣告",
  ],
  [
    "package_sv",
    "package_tpl",
    "package ${1:my_pkg};\n  $0\nendpackage",
    "SystemVerilog 套件宣告",
  ],
  [
    "class_sv",
    "class_tpl",
    "class ${1:my_class};\n  $0\n  function new();\n  endfunction\nendclass",
    "SystemVerilog 類別宣告",
  ],
  [
    "assert_sv",
    "assert_prop",
    "assert property (@(posedge ${1:clk}) ${2:expr});$0",
    "SystemVerilog 並發斷言屬性",
  ],
  [
    "covergroup_sv",
    "covergroup_tpl",
    "covergroup ${1:cg} @(posedge ${2:clk});\n  coverpoint ${3:sig};\nendgroup$0",
    "SystemVerilog 覆蓋率群組",
  ],
  [
    "tb",
    "tb",
    "`timescale 1ns / 1ps\n\nmodule ${1:tb_top};\n  logic clk = 1'b0;\n  logic rst_n = 1'b0;\n\n  always #5 clk = ~clk;\n\n  ${2:dut_module} u_dut (\n    .clk  (clk),\n    .rst_n(rst_n)\n  );\n\n  initial begin\n    \\$dumpfile(\"${1:tb_top}.vcd\");\n    \\$dumpvars(0, ${1:tb_top});\n    #20 rst_n = 1'b1;\n    $0\n    #100 \\$finish;\n  end\nendmodule",
    "SystemVerilog testbench 骨架（含時脈與 VCD 傾印）",
  ],
];

const DIRECTIVES = [
  ["`timescale", "`timescale ${1:1ns} / ${2:1ps}", true, "設定模擬時間單位與精度"],
  ["`define", "`define ${1:NAME} ${2:VALUE}", true, "定義巨集"],
  ["`undef", "`undef ${1:NAME}", true, "取消巨集定義"],
  ["`include", "`include \"${1:file.vh}\"", true, "引入標頭檔"],
  ["`ifdef", "`ifdef ${1:MACRO}\n  $0\n`endif", true, "巨集已定義時編譯"],
  ["`ifndef", "`ifndef ${1:MACRO}\n`define ${1:MACRO}\n$0\n`endif", true, "巨集未定義時編譯"],
  ["`elsif", "`elsif ${1:MACRO}", true, "否則若巨集已定義"],
  ["`else", "`else", false, "條件編譯否則分支"],
  ["`endif", "`endif", false, "結束條件編譯"],
  ["`default_nettype", "`default_nettype ${1:none}", true, "設定隱含連線預設型別"],
  ["`resetall", "`resetall", false, "重設所有編譯器指令為預設值"],
  ["`celldefine", "`celldefine", false, "標記標準元件開始"],
  ["`endcelldefine", "`endcelldefine", false, "標記標準元件結束"],
  ["`begin_keywords", "`begin_keywords \"${1:1800-2012}\"", true, "指定關鍵字版本範圍"],
  ["`end_keywords", "`end_keywords", false, "結束關鍵字版本範圍"],
  ["`pragma", "`pragma ${1:name}", true, "編譯器 pragma 指令"],
  ["`line", "`line ${1:1} \"${2:file.v}\" ${3:0}", true, "指定原始碼行號對照"],
];

// Verilog 與 SystemVerilog 共用系統任務/函式
const VERILOG_SYSTEM_TASKS = [
  ["$display", "$display(\"${1:%0t}: ${2:msg}\", ${3:$time});", true, "印出訊息並換行"],
  ["$write", "$write(\"${1:msg}\");", true, "印出訊息不換行"],
  ["$strobe", "$strobe(\"${1:%0t}: ${2:msg}\", ${3:$time});", true, "於時間步末尾印出穩定值"],
  ["$monitor", "$monitor(\"${1:%0t}: ${2:sig}=%0h\", $time, ${2:sig});", true, "訊號變化時自動印出"],
  ["$finish", "$finish;", false, "結束模擬"],
  ["$stop", "$stop;", false, "暫停模擬"],
  ["$time", "$time", false, "目前模擬時間（64 位元整數）"],
  ["$realtime", "$realtime", false, "目前模擬時間（實數）"],
  ["$stime", "$stime", false, "目前模擬時間（32 位元整數）"],
  ["$dumpfile", "$dumpfile(\"${1:tb.vcd}\");", true, "指定 VCD 波形輸出檔案"],
  ["$dumpvars", "$dumpvars(${1:0}, ${2:tb});", true, "指定要記錄波形的模組階層"],
  ["$dumpall", "$dumpall;", false, "立即傾印所有訊號值"],
  ["$dumpoff", "$dumpoff;", false, "暫停波形記錄"],
  ["$dumpon", "$dumpon;", false, "恢復波形記錄"],
  ["$readmemh", "$readmemh(\"${1:mem.hex}\", ${2:mem});", true, "從十六進位檔案載入記憶體"],
  ["$readmemb", "$readmemb(\"${1:mem.bin}\", ${2:mem});", true, "從二進位檔案載入記憶體"],
  ["$clog2", "$clog2(${1:VALUE})", true, "計算以 2 為底的上取整對數"],
  ["$signed", "$signed(${1:expr})", true, "將運算式轉為有號數"],
  ["$unsigned", "$unsigned(${1:expr})", true, "將運算式轉為無號數"],
  ["$random", "$random", false, "產生 32 位元有號隨機數"],
  ["$fopen", "$fopen(\"${1:file.txt}\", \"${2:w}\")", true, "開啟檔案"],
  ["$fclose", "$fclose(${1:fd});", true, "關閉檔案"],
  ["$fdisplay", "$fdisplay(${1:fd}, \"${2:msg}\");", true, "寫入一行至檔案"],
  ["$fwrite", "$fwrite(${1:fd}, \"${2:msg}\");", true, "寫入內容至檔案"],
  ["$fscanf", "$fscanf(${1:fd}, \"${2:%h}\", ${3:val})", true, "從檔案格式化讀取"],
  ["$feof", "$feof(${1:fd})", true, "判斷是否抵達檔案結尾"],
];

// SystemVerilog 專屬系統任務/函式（僅於 .sv / .svh 顯示）
const SV_ONLY_SYSTEM_TASKS = [
  ["$bits", "$bits(${1:expr})", true, "取得型別或運算式的總位元數（SystemVerilog）"],
  ["$size", "$size(${1:arr})", true, "取得陣列維度大小（SystemVerilog）"],
  ["$left", "$left(${1:arr})", true, "取得陣列左邊界索引（SystemVerilog）"],
  ["$right", "$right(${1:arr})", true, "取得陣列右邊界索引（SystemVerilog）"],
  ["$high", "$high(${1:arr})", true, "取得陣列最大索引（SystemVerilog）"],
  ["$low", "$low(${1:arr})", true, "取得陣列最小索引（SystemVerilog）"],
  ["$urandom", "$urandom", false, "產生 32 位元無號隨機數（SystemVerilog）"],
  ["$urandom_range", "$urandom_range(${1:max}, ${2:min})", true, "產生指定範圍內的無號隨機數（SystemVerilog）"],
  ["$sformatf", "$sformatf(\"${1:%0d}\", ${2:val})", true, "回傳格式化字串（SystemVerilog）"],
  ["$info", "$info(\"${1:message}\");", true, "輸出一般資訊診斷（SystemVerilog）"],
  ["$warning", "$warning(\"${1:message}\");", true, "輸出警告診斷（SystemVerilog）"],
  ["$error", "$error(\"${1:message}\");", true, "輸出錯誤診斷（SystemVerilog）"],
  ["$fatal", "$fatal(${1:1}, \"${2:message}\");", true, "輸出致命錯誤並中止模擬（SystemVerilog）"],
  ["$cast", "$cast(${1:dest}, ${2:src})", true, "動態型別轉換檢查（SystemVerilog）"],
  ["$typename", "$typename(${1:expr})", true, "取得型別名稱字串（SystemVerilog）"],
  ["$onehot", "$onehot(${1:expr})", true, "檢查是否恰好只有 1 個位元為 1（SystemVerilog）"],
  ["$onehot0", "$onehot0(${1:expr})", true, "檢查是否至多只有 1 個位元為 1（SystemVerilog）"],
  ["$countones", "$countones(${1:expr})", true, "計算位元值為 1 的個數（SystemVerilog）"],
  ["$isunknown", "$isunknown(${1:expr})", true, "檢查是否含有 X 或 Z（SystemVerilog）"],
  ["$rose", "$rose(${1:sig})", true, "檢查訊號是否正緣變化（SystemVerilog）"],
  ["$fell", "$fell(${1:sig})", true, "檢查訊號是否負緣變化（SystemVerilog）"],
  ["$stable", "$stable(${1:sig})", true, "檢查訊號是否維持不變（SystemVerilog）"],
  ["$past", "$past(${1:sig})", true, "取得前一個時脈週期的訊號值（SystemVerilog）"],
];

const VERILOG_KEYWORD_SET = new Set(VERILOG_KEYWORDS.map(([word]) => word));
const SV_KEYWORD_SET = new Set([...VERILOG_KEYWORD_SET, ...SV_ONLY_KEYWORDS.map(([word]) => word)]);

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
        i++;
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
  const entries = portSection.split(",");
  let currentDirection = "";
  let currentType = "";
  for (const rawEntry of entries) {
    const entry = rawEntry.replace(/=[\s\S]*$/, "").trim();
    if (!entry) continue;
    const dirMatch = dirPattern.exec(entry);
    if (dirMatch) currentDirection = dirMatch[1];
    const typeMatch = typePattern.exec(entry);
    if (typeMatch) currentType = typeMatch[1];
    const dimMatch = /(\[[^\]]+\](?:\s*\[[^\]]+\])*)/.exec(entry);
    const cleaned = entry.replace(/\[[^\]]*\]/g, " ").trim();
    const nameMatch = /([A-Za-z_][A-Za-z0-9_$]*)\s*$/.exec(cleaned);
    if (!nameMatch) continue;
    const name = nameMatch[1];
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
    macros.set(name, { name, detail: `巨集 \`define ${name}${params}` });
  }

  const code = stripCommentsAndStrings(text);

  // 2. module / interface 宣告與埠口（Verilog 模式僅掃描 module，避免誤把名為 interface 的識別符當關鍵字）
  const moduleHeaderPattern = dialect === "systemverilog"
    ? /\b(module|interface)\s+(?:(?:automatic|static)\s+)?([A-Za-z_][A-Za-z0-9_$]*)\s*(?:#\s*\(([\s\S]*?)\)\s*)?(?:\(([\s\S]*?)\))?\s*;/g
    : /\b(module)\s+(?:automatic\s+)?([A-Za-z_][A-Za-z0-9_$]*)\s*(?:#\s*\(([\s\S]*?)\)\s*)?(?:\(([\s\S]*?)\))?\s*;/g;

  for (const match of code.matchAll(moduleHeaderPattern)) {
    const [, kindWord, name, paramList, portList] = match;
    addSymbol(name, kindWord === "interface" ? KIND.INTERFACE : KIND.MODULE, kindWord);
    if (paramList) {
      for (const p of paramList.matchAll(/\b(?:parameter|localparam)\b[^,;)]*?\b([A-Za-z_][A-Za-z0-9_$]*)\s*(?==|,|$)/g)) {
        addSymbol(p[1], KIND.CONSTANT, "parameter");
      }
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
    for (const part of body.split(",")) {
      const m = /\b([A-Za-z_][A-Za-z0-9_$]*)\s*=/.exec(part);
      if (m) addSymbol(m[1], KIND.CONSTANT, pKind);
    }
  }

  // 5. function / task 與其形式參數
  for (const match of code.matchAll(/\b(function|task)\s+(?:(?:automatic|static)\s+)?(?:[^;(\r\n]*?\s+)?([A-Za-z_][A-Za-z0-9_$]*)\s*(?:\(([^)]*)\))?\s*;/g)) {
    addSymbol(match[2], match[1] === "function" ? KIND.FUNCTION : KIND.METHOD, match[1]);
    if (match[3]) {
      for (const arg of parseModulePorts(match[3], dialect)) {
        addSymbol(arg.name, KIND.VARIABLE, `${match[2]} 參數 (${arg.detail})`);
      }
    }
  }

  // 5b. for 迴圈區域變數（例如 for (int idx = 0; ...) 或 for (integer i = 0; ...)）
  const forVarPattern = dialect === "systemverilog"
    ? /\bfor\s*\(\s*(?:int|integer|byte|shortint|longint|logic|bit|genvar)\s+(?:signed|unsigned\s+)?(?:\[[^\]]*\]\s*)?([A-Za-z_][A-Za-z0-9_$]*)\s*=/g
    : /\bfor\s*\(\s*(?:integer|genvar)\s+([A-Za-z_][A-Za-z0-9_$]*)\s*=/g;
  for (const match of code.matchAll(forVarPattern)) {
    addSymbol(match[1], KIND.VARIABLE, "迴圈區域變數");
  }

  // 6. 訊號與變數宣告（依方言只辨識合法型別關鍵字，確保 .v 中 `wire logic;` 會擷取 `logic` 為變數名）
  const declPattern = dialect === "systemverilog"
    ? /\b(input|output|inout|wire|reg|logic|bit|byte|shortint|int|longint|integer|real|time|genvar|string)\b(?:\s+(?:wire|reg|logic|signed|unsigned|var))*\s*(?:\[[^\]]*\]\s*)*([^;()]+);/g
    : /\b(input|output|inout|wire|reg|integer|real|time|genvar)\b(?:\s+(?:wire|reg|signed|unsigned))*\s*(?:\[[^\]]*\]\s*)*([^;()]+);/g;

  for (const match of code.matchAll(declPattern)) {
    const [, declKind, rest] = match;
    for (const part of rest.split(",")) {
      const stripped = part.replace(/=[\s\S]*$/, "").replace(/\[[^\]]*\]/g, " ").trim();
      const nameMatch = /([A-Za-z_][A-Za-z0-9_$]*)\s*$/.exec(stripped);
      if (nameMatch) addSymbol(nameMatch[1], KIND.VARIABLE, declKind);
    }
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
 * 比對候選標籤與前綴，回傳排序權重（null 表示不匹配）。
 * 0 = 完全前綴匹配（區分大小寫），1 = 不分大小寫前綴匹配，2 = 首字元相同且為子序列匹配。
 * @param {string} label 候選標籤
 * @param {string} prefix 目前輸入前綴
 * @returns {number | null} 匹配分數
 */
function matchScore(label, prefix) {
  if (!prefix) return 0;
  if (label.startsWith(prefix)) return 0;
  const lowLabel = label.toLowerCase();
  const lowPrefix = prefix.toLowerCase();
  if (lowLabel.startsWith(lowPrefix)) return 1;
  if (lowLabel[0] !== lowPrefix[0]) return null;
  let p = 0;
  for (let i = 0; i < lowLabel.length && p < lowPrefix.length; i++) {
    if (lowLabel[i] === lowPrefix[p]) p++;
  }
  return p === lowPrefix.length ? 2 : null;
}

/**
 * 建立 Verilog / SystemVerilog 補全狀態機，處理 Winc 文件追蹤與 `winc/completion` 請求。
 * @param {function(object): void} send Winc JSON-RPC 傳送函式
 * @returns {{ handle: function(object): boolean, complete: function(object): { items: object[], isIncomplete: boolean }, getDocument: function(number): object | undefined }}
 */
export function completionProvider(send, options = {}) {
  const getExternalSymbols = typeof options.getExternalSymbols === "function"
    ? options.getExternalSymbols
    : null;
  /** @type {Map<number, { document: number, revision: number, path: string, uri: string, name: string, language: string, dialect: "verilog" | "systemverilog" | "verilog-ams", text: string, index: ReturnType<typeof extractSymbols> | null }>} */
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

    if (isInsideCommentOrString(doc.text, absoluteOffset)) {
      return { items: [], isIncomplete: false };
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
        const score = matchScore(label, fullPrefix);
        if (score === null) continue;
        pushItem("0", score, { label, kind: KIND.KEYWORD, detail, insertText, snippet, range, filterText: label });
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
      for (const [label, insertText, snippet, detail] of tasks) {
        const score = matchScore(label, fullPrefix);
        if (score === null) continue;
        pushItem("0", score, { label, kind: KIND.FUNCTION, detail, insertText, snippet, range, filterText: label });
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

    // 情境 5：一般識別字、方言專屬模板與關鍵字
    const wordMatch = /([A-Za-z_][A-Za-z0-9_$]*)$/.exec(beforeInLine);
    const prefix = wordMatch ? wordMatch[1] : "";
    if (!prefix && trigger !== "invoked" && character !== "#") {
      return { items: [], isIncomplete: false };
    }
    const range = makeRange(wordMatch ? wordMatch.index : cursorOffsetInLine);

    // 5a. 目前文件的符號（使用者自訂名稱永遠優先且不被 SV 關鍵字清單誤濾）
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
        filterText: sym.name,
      });
    }

    // 5b. 其他已開啟文件的符號（跨檔案模組等；Verilog 檔不混入他檔 SV interface/typedef/enum/struct）
    const crossFileKinds = isSv
      ? [KIND.MODULE, KIND.INTERFACE, KIND.TYPE_PARAMETER, KIND.ENUM, KIND.STRUCT, KIND.CONSTANT, KIND.FUNCTION, KIND.METHOD]
      : [KIND.MODULE, KIND.CONSTANT, KIND.FUNCTION, KIND.METHOD];
    for (const other of docs.values()) {
      if (other.document === doc.document) continue;
      const otherIdx = getIndex(other);
      const fileTag = other.path ? basename(other.path) : (other.name || "其他檔案");
      for (const sym of otherIdx.symbols.values()) {
        if (!crossFileKinds.includes(sym.kind)) continue;
        const score = matchScore(sym.name, prefix);
        if (score === null) continue;
        pushItem("1", score, {
          label: sym.name,
          kind: sym.kind,
          detail: `${sym.detail} (${fileTag})`,
          insertText: sym.name,
          snippet: false,
          range,
          filterText: sym.name,
        });
      }
    }

    // 5b-2. 外部符號提供者（例如 Universal Ctags 索引的未開啟專案檔案）
    if (getExternalSymbols && prefix) {
      try {
        const external = getExternalSymbols(doc, dialect) || [];
        for (const sym of external) {
          if (!sym?.name) continue;
          const score = matchScore(sym.name, prefix);
          if (score === null) continue;
          pushItem("1", score, {
            label: sym.name,
            kind: sym.kind ?? KIND.VARIABLE,
            detail: sym.detail ?? "Ctags 符號",
            insertText: sym.name,
            snippet: false,
            range,
            filterText: sym.name,
          });
        }
      } catch {
        // Ctags 不可用時不影響內建補全
      }
    }

    // 5c. 依副檔名區分的標準保留字（.v/.vh 僅 IEEE 1364-2005；.sv/.svh 含 IEEE 1800-2017；.vams/.va 含 Verilog-AMS）
    // 關鍵字排在模板之前，且同分時以字詞長度由短到長排序（確保 `assign` / `always` 永遠排在模板之前）。
    const isAms = dialect === "verilog-ams";
    const keywords = isSv
      ? [...VERILOG_KEYWORDS, ...SV_ONLY_KEYWORDS]
      : isAms
        ? [...VERILOG_KEYWORDS, ...VERILOG_AMS_KEYWORDS]
        : VERILOG_KEYWORDS;
    for (const [word, detail] of keywords) {
      const score = matchScore(word, prefix);
      if (score === null) continue;
      const tier = CORE_RTL_KEYWORDS.has(word) ? "0" : "1";
      const lenPad = String(word.length).padStart(3, "0");
      pushItem("2", score, {
        label: word,
        kind: KIND.KEYWORD,
        detail,
        insertText: word,
        snippet: false,
        range,
        filterText: word,
        sortText: `${score}2_${tier}_${lenPad}_${word.toLowerCase()}`,
      }, `kw:${word}`);
    }

    // 5d. 依副檔名區分的常用程式碼模板（Verilog vs SystemVerilog），排在對應純關鍵字之後
    const dialectSnippets = isSv ? SV_SNIPPETS : VERILOG_SNIPPETS;
    for (const [id, triggerPrefix, body, detail] of dialectSnippets) {
      const score = matchScore(triggerPrefix, prefix);
      if (score === null) continue;
      const lenPad = String(triggerPrefix.length).padStart(3, "0");
      pushItem("3", score, {
        label: triggerPrefix,
        kind: KIND.SNIPPET,
        detail: `${detail}（模板）`,
        insertText: body,
        snippet: true,
        range,
        filterText: triggerPrefix,
        sortText: `${score}3_${lenPad}_${triggerPrefix.toLowerCase()}`,
      }, `snippet:${id}`);
    }

    return finalize(candidates);
  }

  function finalize(candidates) {
    candidates.sort((a, b) => a.item.sortText.localeCompare(b.item.sortText));
    return {
      items: candidates.slice(0, MAX_ITEMS).map((entry) => entry.item),
      isIncomplete: false,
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
          send({ id, error: { code: -32603, message: `補全處理失敗：${error.message}` } });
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
