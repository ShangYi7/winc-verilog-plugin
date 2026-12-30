import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  completionProvider,
  detectDialect,
  IEEE_1364_2005_KEYWORDS,
  IEEE_1800_2017_SV_ONLY_KEYWORDS,
  VERILOG_AMS_ONLY_KEYWORDS,
  KIND,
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

    // 確認完整指令模板以清楚名稱另列於其後
    const tpl = res.items.find((it) => it.label === "assign_stmt");
    assert.ok(tpl, `${path} 應另提供清楚名稱的 assign_stmt 模板`);
    assert.equal(tpl.kind, KIND.SNIPPET);
    assert.equal(tpl.snippet, true);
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

test("snippets JSON 與 6 份語法檔皆存在且格式正確", () => {
  const vSnip = JSON.parse(readFileSync(join(PLUGIN_DIR, "snippets/verilog.json"), "utf8"));
  const vamsSnip = JSON.parse(readFileSync(join(PLUGIN_DIR, "snippets/verilog-ams.json"), "utf8"));
  assert.ok(Object.keys(vSnip).length >= 15);
  assert.ok(Object.keys(vamsSnip).length >= 10);
  // 確認靜態 snippet 沒有用純 assign 搶占關鍵字
  const prefixes = Object.values(vSnip).map((entry) => entry.prefix);
  assert.ok(!prefixes.includes("assign"), "靜態 snippet 不應以純 assign 覆蓋純關鍵字");

  for (const name of ["verilog-ams.syntax", "ucf.syntax", "sdc.syntax", "xdc.syntax", "upf.syntax", "verilog-filelist.syntax"]) {
    const content = readFileSync(join(PLUGIN_DIR, "grammars", name), "utf8");
    assert.match(content, /^language\s+/m, `${name} 應包含 language 指令`);
    assert.match(content, /^mode\s+code/m, `${name} 應包含 mode code`);
  }
});
