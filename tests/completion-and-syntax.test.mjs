import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  completionProvider,
  expandSnippetPreview,
  detectDialect,
  IEEE_1364_2005_KEYWORDS,
  IEEE_1800_2017_SV_ONLY_KEYWORDS,
  VERILOG_AMS_ONLY_KEYWORDS,
  KIND,
  SV_TEMPLATES,
  VERILOG_TEMPLATES,
} from "../plugins/verilog/completion.mjs";

const PLUGIN_DIR = resolve("plugins/verilog");

/**
 * 依 1-based line/column 模擬編輯器套用補全項目的 range 與 insertText。
 */
function applyCompletion(text, item) {
  const lines = text.split("\n");
  const { start, end } = item.range;
  assert.equal(start.line, end.line, "單行補全 range 應在同一行");
  const line = lines[start.line - 1];
  const chars = [...line];
  const nextLine = [
    ...chars.slice(0, start.column - 1),
    item.insertText,
    ...chars.slice(end.column - 1),
  ].join("");
  lines[start.line - 1] = nextLine;
  return lines.join("\n");
}

function openDoc(provider, { document = 1, path, text, language = "verilog" }) {
  provider.handle({
    method: "winc/documentOpened",
    params: { document, revision: 1, path, name: path.split(/[\\/]/).pop(), language, text },
  });
}

test("方言判斷正確區分 Verilog、SystemVerilog 與 Verilog-AMS", () => {
  assert.equal(detectDialect("C:/proj/top.v"), "verilog");
  assert.equal(detectDialect("C:/proj/defs.vh"), "verilog");
  assert.equal(detectDialect("C:/proj/top.vl"), "verilog");
  assert.equal(detectDialect("C:/proj/top.sv"), "systemverilog");
  assert.equal(detectDialect("C:/proj/defs.svh"), "systemverilog");
  assert.equal(detectDialect("C:/proj/ip.svp"), "systemverilog");
  assert.equal(detectDialect("C:/proj/opamp.vams"), "verilog-ams");
  assert.equal(detectDialect("C:/proj/res.va"), "verilog-ams");
});

test("標準字表覆蓋檢查：.v 涵蓋全部 IEEE 1364-2005 保留字且不混入 SV 專屬字", () => {
  assert.ok(IEEE_1364_2005_KEYWORDS.length >= 102, "IEEE 1364-2005 保留字表應完整");
  const provider = completionProvider(() => {});
  for (const kw of IEEE_1364_2005_KEYWORDS) {
    const prefix = kw.slice(0, Math.min(3, kw.length));
    const text = `module m;\n  ${prefix}\nendmodule\n`;
    openDoc(provider, { document: 1, path: "C:/proj/m.v", text });
    const res = provider.complete({
      document: 1,
      revision: 1,
      position: { line: 2, column: 3 + prefix.length },
      trigger: "invoked",
    });
    const found = res.items.find((it) => it.label === kw && it.kind === KIND.KEYWORD);
    assert.ok(found, `.v 應包含標準保留字 ${kw}`);
    assert.equal(found.insertText, kw);
    assert.equal(found.snippet, false);
  }

  // 確認 SV 專屬關鍵字絕不以關鍵字身分出現在 .v
  for (const svKw of ["logic", "always_ff", "always_comb", "typedef", "interface", "covergroup", "chandle"]) {
    const text = `module m;\n  ${svKw.slice(0, 3)}\nendmodule\n`;
    openDoc(provider, { document: 2, path: "C:/proj/m.v", text });
    const res = provider.complete({
      document: 2,
      revision: 1,
      position: { line: 2, column: 6 },
      trigger: "invoked",
    });
    const leaked = res.items.find((it) => it.label === svKw && it.kind === KIND.KEYWORD);
    assert.equal(leaked, undefined, `.v 不應出現 SV 專屬保留字 ${svKw}`);
  }
});

test("標準字表覆蓋檢查：.sv 涵蓋全部 IEEE 1800-2017 SV 專屬保留字，.vams 涵蓋 AMS 保留字", () => {
  const provider = completionProvider(() => {});
  for (const kw of IEEE_1800_2017_SV_ONLY_KEYWORDS) {
    const prefix = kw.slice(0, Math.min(4, kw.length));
    const text = `module m;\n  ${prefix}\nendmodule\n`;
    openDoc(provider, { document: 10, path: "C:/proj/m.sv", text });
    const res = provider.complete({
      document: 10,
      revision: 1,
      position: { line: 2, column: 3 + prefix.length },
      trigger: "invoked",
    });
    const found = res.items.find((it) => it.label === kw && it.kind === KIND.KEYWORD);
    assert.ok(found, `.sv 應包含 SV 標準保留字 ${kw}`);
    assert.equal(found.insertText, kw);
    assert.equal(found.snippet, false);
  }

  for (const kw of VERILOG_AMS_ONLY_KEYWORDS) {
    const prefix = kw.slice(0, Math.min(4, kw.length));
    const text = `module a;\n  ${prefix}\nendmodule\n`;
    openDoc(provider, { document: 11, path: "C:/proj/a.vams", language: "verilog-ams", text });
    const res = provider.complete({
      document: 11,
      revision: 1,
      position: { line: 2, column: 3 + prefix.length },
      trigger: "invoked",
    });
    const found = res.items.find((it) => it.label === kw && it.kind === KIND.KEYWORD);
    assert.ok(found, `.vams 應包含 Verilog-AMS 保留字 ${kw}`);
  }
});

test("輸入 ass 自動彈出 assign，接受後完整替換為 assign（非 assassign、非模板）", () => {
  const provider = completionProvider(() => {});
  for (const path of ["C:/proj/dut.v", "C:/proj/dut.sv"]) {
    const text = "module dut(input a, output b);\n  ass\nendmodule\n";
    openDoc(provider, { document: 20, path, text });
    const res = provider.complete({
      document: 20,
      revision: 1,
      position: { line: 2, column: 6 },
      trigger: "character",
      character: "s",
    });
    assert.ok(res.items.length > 0, `${path} 輸入 ass 應有候選`);
    const top = res.items[0];
    assert.equal(top.label, "assign", `${path} 第一筆應為純關鍵字 assign`);
    assert.equal(top.kind, KIND.KEYWORD);
    assert.equal(top.insertText, "assign");
    assert.equal(top.snippet, false);
    assert.deepEqual(top.range, {
      start: { line: 2, column: 3 },
      end: { line: 2, column: 6 },
    });
    const applied = applyCompletion(text, top);
    assert.equal(applied, "module dut(input a, output b);\n  assign\nendmodule\n");

  }
});

test("按前綴優先選常見關鍵字，數值、註解與字串不提供補全", () => {
  const provider = completionProvider(() => {});
  const complete = (line, trigger = "character") => {
    const text = `module demo;\nlogic [7:0] data42, ax, busy, mode;\n${line}\nendmodule\n`;
    openDoc(provider, { path: "C:/proj/demo.sv", text });
    return provider.complete({ document: 1, position: { line: 3, column: line.length + 1 }, trigger, character: line.at(-1) });
  };
  assert.equal(complete("mod").items[0]?.label, "module");
  assert.equal(complete("alw").items[0]?.label, "always");
  assert.equal(complete("data4").items[0]?.label, "data42");
  assert.equal(complete("obj.data4").items[0]?.label, "data42");
  for (const line of ["radius[11:4", "#4", "#4.2ns", "1.", "1.2e-4", "'0", "8'b10", "8 'sb 1010", "4'hFF", "// mod", "/* ax", '"mod']) {
    for (const trigger of ["character", "invoked"]) {
      const response = complete(line, trigger);
      assert.deepEqual(response.items, [], line);
      assert.deepEqual(response.keep, [], line);
    }
  }
});

test("case 指定值時會補全含初始值的宣告、排序近似符號並省略模板", () => {
  const provider = completionProvider(() => {});
  const header = [
    "module task_core #(parameter A=$clog2(8), B=4)(input wire [B-1:0] input_bus, input clk);",
    "wire in_a = (ax*ax+ay*ay <= ra*ra), in_b = {ax, ay};",
    "wire anxt, an_x, any_value, anx;",
    "reg [3:0] candidate, valid;",
    "genvar index_gen;",
    "always @(posedge clk) begin",
    "  case (valid)",
  ];
  const complete = (prev, typed) => {
    const line = prev + typed;
    openDoc(provider, { path: "C:/proj/module.v", text: [...header, line, "  endcase", "end", "endmodule"].join("\n") });
    return provider.complete({ document: 1, position: { line: header.length + 1, column: line.length + 1 }, trigger: "character" });
  };
  for (const name of ["in_a", "in_b", "candidate", "valid", "index_gen", "input_bus", "B", "task_core"]) {
    const candidates = complete("    2'b00: candidate <= candidate + ", name).items;
    assert.equal(candidates[0]?.label, name);
    assert.equal(candidates[0].snippet, false);
    assert.equal(candidates.some((item) => item.kind === KIND.SNIPPET), false);
  }
  const fuzzy = complete("    2'b00: candidate <= candidate + ", "anx");
  const ordered = fuzzy.items.map((item) => item.label);
  assert.deepEqual(ordered.slice(0, 3), ["anx", "anxt", "an_x"]);
  assert.ok(ordered.indexOf("any_value") > ordered.indexOf("an_x"));
  assert.equal(fuzzy.items.find((item) => item.label === "any_value").filterText, "anx");
  assert.equal(fuzzy.isIncomplete, true);
  assert.equal(complete("    2'b00: candidate <= candidate + ", "in__a").items[0]?.label, "in_a");

  const continued = "module m;\nassign x = a +\n  ifndef_guard\nendmodule";
  openDoc(provider, { path: "C:/proj/m.v", text: continued });
  const items = provider.complete({ document: 1, position: { line: 3, column: 15 } }).items;
  assert.equal(items.some((item) => item.kind === KIND.SNIPPET), false);
});

test("每個階梯模板都有預覽和定位點，預設內容通過 Icarus 編譯", () => {
  const dir = mkdtempSync(join(tmpdir(), "verilog-template-"));
  try {
    for (const [ext, templates] of [["v", VERILOG_TEMPLATES], ["sv", SV_TEMPLATES]]) {
      const provider = completionProvider(() => {});
      for (const template of templates) {
        const body = expandSnippetPreview(template.body);
        assert.match(template.body, /\$\{1:/);
        assert.match(template.body, /\$0/);
        const path = join(dir, `${template.trigger}.${ext}`);
        openDoc(provider, { path, text: template.trigger });
        const result = provider.complete({ document: 1, position: { line: 1, column: template.trigger.length + 1 } });
        const item = result.items.find((candidate) => candidate.label === template.trigger);
        assert.equal(item.snippet, true);
        assert.ok(item.documentation.includes(body.trimEnd()));
        const storage = ext === "sv" ? "logic" : "reg";
        const fixture = !template.standalone
          ? `module test;\n${storage} a, y, clk, rst_n, q, d;\n${body}\nendmodule\n`
          : template.id === "sv_11_package" ? `${body}\nmodule test; import my_pkg::*; endmodule\n` : body;
        writeFileSync(path, fixture);
        const check = spawnSync("iverilog", [ext === "sv" ? "-g2012" : "-g2005", "-tnull", path], { encoding: "utf8" });
        assert.equal(check.status, 0, `${template.id}: ${check.error?.message || check.stderr}`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("使用者自訂識別字不被誤歸為關鍵字，且跨檔符號自動提供", () => {
  const provider = completionProvider(() => {});
  openDoc(provider, {
    document: 30,
    path: "C:/proj/sub.v",
    text: "module uart_tx(input clk, output tx);\nendmodule\n",
  });
  openDoc(provider, {
    document: 31,
    path: "C:/proj/top.v",
    text: "module top;\n  wire logic;\n  wire my_custom_bus;\n  log\nendmodule\n",
  });
  const res1 = provider.complete({
    document: 31,
    revision: 1,
    position: { line: 4, column: 6 },
    trigger: "invoked",
  });
  const userLogic = res1.items.find((it) => it.label === "logic");
  assert.ok(userLogic, ".v 中自訂的 wire logic 仍應出現於候選");
  assert.equal(userLogic.kind, KIND.VARIABLE, "自訂識別字應為 VARIABLE 而非 KEYWORD");

  // 跨檔模組符號自動提供
  openDoc(provider, {
    document: 32,
    path: "C:/proj/top2.v",
    text: "module top2;\n  uart\nendmodule\n",
  });
  const res2 = provider.complete({
    document: 32,
    revision: 1,
    position: { line: 2, column: 7 },
    trigger: "invoked",
  });
  const crossMod = res2.items.find((it) => it.label === "uart_tx");
  assert.ok(crossMod, "跨檔模組 uart_tx 應自動納入候選");
  assert.equal(crossMod.kind, KIND.MODULE);
});

test("未儲存目前文件即時提示使用者自訂變數、port、parameter/localparam 與區域變數（Ctags 未安裝仍可用，依可見範圍排序）", () => {
  // 模擬 Ctags 未安裝（external provider 拋錯），確認同檔未儲存宣告完全不受影響
  const provider = completionProvider(() => {}, {
    getExternalSymbols: () => { throw new Error("ctags not installed"); },
  });

  // 1. .v 未儲存內容：module port、parameter/localparam、wire/reg、for 區域變數
  const vSrc = [
    "module my_fifo #(",
    "  parameter FIFO_DEPTH = 16,",
    "  parameter FIFO_WIDTH = 8",
    ") (",
    "  input wire fifo_clk,",
    "  output reg [FIFO_WIDTH-1:0] fifo_dout",
    ");",
    "  localparam FIFO_MASK = 15, FIFO_HALF = 8;",
    "  wire fifo_empty_flag;",
    "  reg [3:0] fifo_wr_ptr;",
    "  integer fifo_loop_idx;",
    "  always @(*) begin",
    "    for (fifo_loop_idx = 0; fifo_loop_idx < 4; fifo_loop_idx = fifo_loop_idx + 1) begin",
    "    end",
    "  end",
    "  fifo_",
    "endmodule",
  ].join("\n");
  openDoc(provider, { document: 40, path: "C:/proj/unsaved_fifo.v", text: vSrc });
  const vRes = provider.complete({
    document: 40,
    revision: 1,
    position: { line: 16, column: 8 },
    trigger: "character",
    character: "_",
  });
  const vLabels = vRes.items.map((i) => i.label);
  for (const expected of ["FIFO_DEPTH", "FIFO_WIDTH", "FIFO_MASK", "FIFO_HALF", "fifo_clk", "fifo_dout", "fifo_empty_flag", "fifo_wr_ptr", "fifo_loop_idx"]) {
    assert.ok(vLabels.includes(expected), `.v 未儲存文件應即時提示 ${expected}`);
  }
  const pickedV = vRes.items.find((i) => i.label === "fifo_empty_flag");
  assert.equal(applyCompletion(vSrc, pickedV).split("\n")[15], "  fifo_empty_flag");

  // 2. .sv 未儲存內容：logic、function 參數、for (int local_cnt = ...) 區域變數，並驗證本檔優先於跨檔
  openDoc(provider, {
    document: 41,
    path: "C:/proj/other_mod.sv",
    text: "module sig_remote_mod; endmodule\n",
  });
  const svSrc = [
    "module sv_top(input logic sig_in_port, output logic sig_out_port);",
    "  localparam int sig_limit = 32;",
    "  logic [7:0] sig_local_bus;",
    "  function automatic logic sig_helper(input logic sig_arg_x);",
    "    for (int sig_iter = 0; sig_iter < 4; sig_iter++) begin",
    "      sig_",
    "    end",
    "    return sig_arg_x;",
    "  endfunction",
    "endmodule",
  ].join("\n");
  openDoc(provider, { document: 42, path: "C:/proj/unsaved_top.sv", text: svSrc });
  const svRes = provider.complete({
    document: 42,
    revision: 1,
    position: { line: 6, column: 11 },
    trigger: "character",
    character: "_",
  });
  const svLabels = svRes.items.map((i) => i.label);
  for (const expected of ["sig_in_port", "sig_out_port", "sig_limit", "sig_local_bus", "sig_helper", "sig_arg_x", "sig_iter", "sig_remote_mod"]) {
    assert.ok(svLabels.includes(expected), `.sv 應即時提示 ${expected}`);
  }
  // 驗證可見範圍排序：目前文件宣告排在跨檔模組之前
  assert.ok(
    svLabels.indexOf("sig_local_bus") < svLabels.indexOf("sig_remote_mod"),
    "目前文件變數應優先於跨檔符號",
  );
  const pickedSv = svRes.items.find((i) => i.label === "sig_local_bus");
  assert.equal(applyCompletion(svSrc, pickedSv).split("\n")[5], "      sig_local_bus");
});

test("snippets JSON 與 6 份語法檔皆存在且格式正確", () => {
  const vSnip = JSON.parse(readFileSync(join(PLUGIN_DIR, "snippets/verilog.json"), "utf8"));
  const vamsSnip = JSON.parse(readFileSync(join(PLUGIN_DIR, "snippets/verilog-ams.json"), "utf8"));
  const staticTriggers = Object.values(vSnip).flatMap((item) => item.prefix);
  assert.ok(staticTriggers.includes("begin_blk"));
  assert.ok(!staticTriggers.includes("module_tpl"));
  assert.ok(![...VERILOG_TEMPLATES, ...SV_TEMPLATES].some((item) => staticTriggers.includes(item.trigger)));
  assert.ok(Object.keys(vamsSnip).length >= 10);
  // 確認靜態 snippet 不以純 assign 搶占關鍵字，也不與 completion.mjs 動態模板重複
  const prefixes = Object.values(vSnip).map((entry) => entry.prefix);
  assert.ok(!prefixes.includes("assign"), "靜態 snippet 不應以純 assign 覆蓋純關鍵字");
  assert.ok(!prefixes.includes("assign_stmt"), "assign_stmt 由 completion.mjs 動態提供，靜態檔不應重複");

  for (const name of ["verilog-ams.syntax", "ucf.syntax", "sdc.syntax", "xdc.syntax", "upf.syntax", "verilog-filelist.syntax"]) {
    const content = readFileSync(join(PLUGIN_DIR, "grammars", name), "utf8");
    assert.match(content, /^language\s+/m, `${name} 應包含 language 指令`);
    assert.match(content, /^mode\s+code/m, `${name} 應包含 mode code`);
  }
});
