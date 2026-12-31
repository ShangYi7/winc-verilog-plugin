import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  checkCtags,
  findSymbolDefinitions,
  formatHoverMarkdown,
  generateInstantiationSnippet,
  indexFileWithCtags,
  indexWorkspaceWithCtags,
  parseModuleInterface,
  readDefinitionContext,
  wordAtPosition,
} from "../plugins/verilog/ctags.mjs";

const CTAGS_INFO = checkCtags("ctags");

test("同名模組在不同專案資料夾時，優先列出目前檔案旁的定義", () => {
  const root = mkdtempSync(join(tmpdir(), "winc-ctags-siblings-"));
  try {
    const local = join(root, "Lab11", "project");
    const other = join(root, "Lab10", "project");
    mkdirSync(local, { recursive: true });
    mkdirSync(other, { recursive: true });
    const currentFile = join(local, "top.v");
    writeFileSync(currentFile, "module top;\nVGA_Control vga();\nendmodule\n");
    const paths = [local, other].map((dir) => join(dir, "VGA_Control.v"));
    for (const path of paths) writeFileSync(path, "module VGA_Control;\nendmodule\n");
    const result = findSymbolDefinitions("VGA_Control", { currentFile, workspaceRoot: root });
    assert.equal(result.ok, true, result.error);
    assert.deepEqual(result.matches.map((match) => match.path), paths);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("本機 Universal Ctags 可執行且辨識為 Universal Ctags", () => {
  assert.equal(CTAGS_INFO.available, true, `ctags 應可用：${CTAGS_INFO.error}`);
  assert.equal(CTAGS_INFO.universal, true, `應為 Universal Ctags，實際：${CTAGS_INFO.version}`);
});

test("真實 Universal Ctags 索引單檔、跨檔、Hover、定義查找與模組實例化", () => {
  const dir = mkdtempSync(join(tmpdir(), "winc-ctags-test-"));
  try {
    const subFile = join(dir, "uart_tx.sv");
    const topFile = join(dir, "top.sv");
    writeFileSync(subFile, [
      "module uart_tx #(",
      "  parameter int BAUD = 115200,",
      "  parameter int WIDTH = 8",
      ") (",
      "  input  logic clk,",
      "  input  logic rst_n,",
      "  input  logic [WIDTH-1:0] data_in,",
      "  output logic tx_out",
      ");",
      "  localparam int DIV = 10;",
      "  assign tx_out = data_in[0];",
      "endmodule",
    ].join("\n"), "utf8");

    writeFileSync(topFile, [
      "module top(",
      "  input  logic clk,",
      "  input  logic rst_n,",
      "  output logic tx",
      ");",
      "  uart_tx u0(.clk(clk), .rst_n(rst_n), .data_in(8'hA5), .tx_out(tx));",
      "endmodule",
    ].join("\n"), "utf8");

    // 1. 單檔文件符號
    const single = indexFileWithCtags(subFile, { force: true });
    assert.equal(single.ok, true);
    const names = single.symbols.map((s) => s.name);
    assert.ok(names.includes("uart_tx"), "應解析出模組 uart_tx");
    assert.ok(names.includes("BAUD"), "應解析出參數 BAUD");
    assert.ok(names.includes("tx_out"), "應解析出埠口 tx_out");

    // 2. 跨檔工作區索引與跳轉定義查找
    const ws = indexWorkspaceWithCtags(dir);
    assert.equal(ws.ok, true);
    assert.ok(ws.symbols.some((s) => s.name === "uart_tx"));
    assert.ok(ws.symbols.some((s) => s.name === "top"));

    const word = wordAtPosition("  uart_tx u0(.clk(clk));", 1, 5);
    assert.equal(word, "uart_tx");
    const defs = findSymbolDefinitions(word, { currentFile: topFile, workspaceRoot: dir });
    assert.equal(defs.ok, true);
    assert.ok(defs.matches.some((m) => m.name === "uart_tx" && m.path === resolve(subFile) && m.line === 1));

    // 3. Hover 與 Peek 上下文
    const md = formatHoverMarkdown(defs.matches[0]);
    assert.match(md, /uart_tx/);
    assert.match(md, /uart_tx\.sv:1/);
    const peekCtx = readDefinitionContext(subFile, 1, 2);
    assert.match(peekCtx.snippet, /module uart_tx/);

    // 4. 模組介面解析與具名實例化 snippet（含參數與埠口）
    const iface = parseModuleInterface(
      "module uart_tx #(parameter int BAUD = 115200, parameter int WIDTH = 8) (input logic clk, input logic rst_n, input logic [WIDTH-1:0] data_in, output logic tx_out); endmodule",
      "uart_tx",
    );
    assert.ok(iface);
    assert.deepEqual(iface.params.map((p) => p.name), ["BAUD", "WIDTH"]);
    assert.deepEqual(iface.ports.map((p) => p.name), ["clk", "rst_n", "data_in", "tx_out"]);
    const snippet = generateInstantiationSnippet(iface);
    assert.match(snippet, /uart_tx #\(/);
    assert.match(snippet, /\.BAUD\s+\(\$\{2:115200\}\)/);
    assert.match(snippet, /\.tx_out\s+\(\$\{\d+:tx_out\}\)/);
    assert.match(snippet, /\);\$0$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("內建 ctags-lsp.mjs 真實 JSON-RPC 端對端驗證（initialize / documentSymbol / hover / definition / completion）", async () => {
  const dir = mkdtempSync(join(tmpdir(), "winc-ctags-lsp-"));
  const svFile = join(dir, "adder.sv");
  const source = "module adder(input logic a, input logic b, output logic sum);\n  assign sum = a ^ b;\nendmodule\n";
  writeFileSync(svFile, source, "utf8");

  const child = spawn(process.execPath, [resolve("plugins/verilog/ctags-lsp.mjs")], {
    stdio: ["pipe", "pipe", "pipe"],
  });

  const responses = new Map();
  let buf = Buffer.alloc(0);
  child.stdout.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length) {
      const idx = buf.indexOf("\r\n\r\n");
      if (idx < 0) break;
      const len = Number(/Content-Length:\s*(\d+)/i.exec(buf.subarray(0, idx).toString("ascii"))?.[1]);
      if (!len || buf.length < idx + 4 + len) break;
      const msg = JSON.parse(buf.subarray(idx + 4, idx + 4 + len).toString("utf8"));
      buf = buf.subarray(idx + 4 + len);
      if (msg.id !== undefined) {
        const resolver = responses.get(msg.id);
        if (resolver) {
          responses.delete(msg.id);
          resolver(msg);
        }
      }
    }
  });

  const sendRpc = (obj) => {
    const payload = JSON.stringify({ jsonrpc: "2.0", ...obj });
    child.stdin.write(`Content-Length: ${Buffer.byteLength(payload)}\r\n\r\n${payload}`);
  };
  const callRpc = (id, method, params) => new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`LSP ${method} 逾時`)), 8000);
    responses.set(id, (msg) => { clearTimeout(timer); res(msg); });
    sendRpc({ id, method, params });
  });

  try {
    const uri = pathToFileURL(svFile).href;
    const init = await callRpc(1, "initialize", { rootUri: pathToFileURL(dir).href });
    assert.equal(init.result.capabilities.documentSymbolProvider, true);
    assert.equal(init.result.capabilities.hoverProvider, true);
    assert.equal(init.result.capabilities.definitionProvider, true);

    sendRpc({ method: "textDocument/didOpen", params: { textDocument: { uri, text: source } } });

    const syms = await callRpc(2, "textDocument/documentSymbol", { textDocument: { uri } });
    assert.ok(syms.result.some((s) => s.name === "adder"));

    const hover = await callRpc(3, "textDocument/hover", { textDocument: { uri }, position: { line: 1, character: 10 } });
    assert.match(hover.result.contents.value, /sum/);

    const def = await callRpc(4, "textDocument/definition", { textDocument: { uri }, position: { line: 1, character: 10 } });
    assert.ok(def.result.length >= 1);
    assert.equal(def.result[0].range.start.line, 0);

    const comp = await callRpc(5, "textDocument/completion", { textDocument: { uri }, position: { line: 1, character: 10 } });
    assert.ok(comp.result.some((c) => c.label === "adder"));

    await callRpc(6, "shutdown", {});
    sendRpc({ method: "exit", params: {} });
  } finally {
    child.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
