import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * 啟動真實插件主行程 open-waveform.mjs，提供 JSON-RPC 2.0 雙向通訊測試框架。
 */
function startPluginHost() {
  const child = spawn(process.execPath, [resolve("plugins/verilog/open-waveform.mjs")], {
    stdio: ["pipe", "pipe", "pipe"],
  });

  const notifications = [];
  const hostRequests = [];
  const pendingReplies = new Map();
  let hostResponder = null;
  let buf = Buffer.alloc(0);

  const sendRaw = (obj) => {
    const payload = JSON.stringify({ jsonrpc: "2.0", ...obj });
    child.stdin.write(`Content-Length: ${Buffer.byteLength(payload)}\r\n\r\n${payload}`);
  };

  child.stdout.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length) {
      const idx = buf.indexOf("\r\n\r\n");
      if (idx < 0) break;
      const len = Number(/Content-Length:\s*(\d+)/i.exec(buf.subarray(0, idx).toString("ascii"))?.[1]);
      if (!len || buf.length < idx + 4 + len) break;
      const msg = JSON.parse(buf.subarray(idx + 4, idx + 4 + len).toString("utf8"));
      buf = buf.subarray(idx + 4 + len);

      if (msg.method && msg.id !== undefined) {
        // 插件主動向宿主發起的請求（如 winc/getEditor, winc/showPick, winc/applyEdit）
        hostRequests.push(msg);
        if (hostResponder) {
          const result = hostResponder(msg);
          sendRaw({ id: msg.id, result });
        }
      } else if (msg.method) {
        notifications.push(msg);
      } else if (msg.id !== undefined) {
        const waiter = pendingReplies.get(msg.id);
        if (waiter) {
          pendingReplies.delete(msg.id);
          waiter(msg);
        }
      }
    }
  });

  let seq = 1;
  const callPlugin = (method, params) => {
    const id = seq++;
    return new Promise((res, rej) => {
      const timer = setTimeout(() => rej(new Error(`插件回應 ${method} 逾時`)), 10000);
      pendingReplies.set(id, (msg) => { clearTimeout(timer); res(msg); });
      sendRaw({ id, method, params });
    });
  };

  const waitForNotification = (predicate, timeoutMs = 8000) => new Promise((res, rej) => {
    const start = Date.now();
    const check = () => {
      const hit = notifications.find(predicate);
      if (hit) return res(hit);
      if (Date.now() - start > timeoutMs) return rej(new Error("等待插件通知逾時"));
      setTimeout(check, 25);
    };
    check();
  });

  return {
    child,
    notifications,
    hostRequests,
    sendNotification: (method, params) => sendRaw({ method, params }),
    callPlugin,
    waitForNotification,
    setHostResponder: (fn) => { hostResponder = fn; },
  };
}

test("Ctags 只在目前文件內自動定位，避免 Winc 跨檔開啟時崩潰", async () => {
  const root = mkdtempSync(join(tmpdir(), "winc-ctags-navigation-"));
  const current = join(root, "demo.sv");
  const other = join(root, "counter.sv");
  const source = "module demo;\n  counter cross_file();\n  helper this_file();\nendmodule\n\nmodule helper;\nendmodule\n";
  const countSource = "module counter;\nendmodule\n";
  writeFileSync(current, source);
  writeFileSync(other, countSource);
  const host = startPluginHost();
  const active = (path, line) => ({ path, selections: [{ start: { line, column: 5 } }] });
  let editor = active(current, 2);
  let switchOnPick = false;
  host.setHostResponder((request) => {
    if (request.method === "winc/getEditor") return editor;
    if (request.method === "winc/showPick") {
      if (switchOnPick) editor = active(other, 1);
      return { index: 0 };
    }
  });
  const act = (action) => host.sendNotification("winc/action", { action, context: { path: current } });
  const location = (name, offset = 0) => host.waitForNotification((message) =>
    host.notifications.indexOf(message) >= offset && message.method === "winc/notify" && message.params.message.includes(name));
  try {
    host.sendNotification("winc/initialize", { locale: "en-US", workspace: { path: root } });
    act("ctags-peek-definition");
    await location("counter.sv:1:1");
    act("ctags-goto-definition");
    const firstCount = host.notifications.length;
    await location("counter.sv:1:1", firstCount);
    assert.equal(host.notifications.some((message) => message.method === "winc/openFile"), false);

    editor = active(current, 3);
    act("ctags-peek-definition");
    const same = await host.waitForNotification((message) => message.method === "winc/openFile");
    assert.deepEqual(same.params, { path: current, line: 6, column: 1, view: "text" });

    editor = active(current, 3);
    switchOnPick = true;
    act("ctags-peek-definition");
    await location("demo.sv:6:1");
    assert.equal(host.notifications.filter((message) => message.method === "winc/openFile").length, 1);
    assert.equal(readFileSync(current, "utf8"), source);
    assert.equal(readFileSync(other, "utf8"), countSource);
  } finally {
    host.child.kill();
    rmSync(root, { recursive: true, force: true });
  }
});

test("[端對端主行程] 開檔淡化、真實 iverilog 診斷、輸入 ass 接受 assign、Ctags 實例化與 Doctor 只讀驗證", async () => {
  const dir = mkdtempSync(join(tmpdir(), "winc-e2e-"));
  const svFile = join(dir, "top.sv");
  const subFile = join(dir, "sub_alu.sv");
  const vcdFile = join(dir, "top.vcd");

  const subSrc = [
    "module sub_alu #(",
    "  parameter int W = 8",
    ") (",
    "  input  logic [W-1:0] a,",
    "  input  logic [W-1:0] b,",
    "  output logic [W-1:0] y",
    ");",
    "  assign y = a + b;",
    "endmodule",
  ].join("\n") + "\n";

  const topSrc = [
    "module top(input logic clk, output logic q);",
    "`ifdef NEVER_DEFINED",
    "  wire dead_wire;",
    "`endif",
    "  ass",
    "endmodule",
  ].join("\n") + "\n";

  writeFileSync(subFile, subSrc, "utf8");
  writeFileSync(svFile, topSrc, "utf8");
  writeFileSync(vcdFile, "$timescale 1ns $end\n$var wire 1 ! clk $end\n$enddefinitions $end\n#0\n0!\n#10\n1!\n", "utf8");

  const host = startPluginHost();
  try {
    // 1. 初始化與開檔：觸發非作用區域淡化 + 真實 iverilog 自動 lint
    host.sendNotification("winc/initialize", {
      locale: "zh-TW",
      workspace: { path: dir, remote: null },
      settings: { linter: "iverilog", lintOnOpen: true, preprocessorHighlight: true, waveformViewer: "auto" },
    });
    host.sendNotification("winc/documentOpened", {
      document: 1,
      revision: 1,
      path: svFile,
      name: "top.sv",
      language: "verilog",
      text: topSrc,
    });

    const colorMsg = await host.waitForNotification((n) => n.method === "winc/setColors" && n.params.document === 1);
    assert.deepEqual(colorMsg.params.kinds, ["comment"]);
    assert.ok(colorMsg.params.data.length >= 4, "應送出第 3 行非作用區域淡化");
    assert.equal(colorMsg.params.data[0], 3);

    const diagMsg = await host.waitForNotification((n) => n.method === "winc/setDiagnostics");
    assert.ok(diagMsg.params.files[0].items.length >= 1, "真實 iverilog 應針對不完整的 ass 行回報語法錯誤");

    // 2. 補全請求：輸入 ass → 第一筆必須是純關鍵字 assign 且替換範圍正確
    const compRes = await host.callPlugin("winc/completion", {
      document: 1,
      revision: 1,
      position: { line: 5, column: 6 },
      trigger: "character",
      character: "s",
    });
    const first = compRes.result.items[0];
    assert.equal(first.label, "assign");
    assert.equal(first.insertText, "assign");
    assert.equal(first.snippet, false);
    assert.deepEqual(first.range, { start: { line: 5, column: 3 }, end: { line: 5, column: 6 } });

    // 3. Universal Ctags 選模組並插入實例（透過真實 ctags 與宿主 winc/showPick + winc/applyEdit）
    let appliedEdit = null;
    host.setHostResponder((req) => {
      if (req.method === "winc/getEditor") {
        return { document: 1, revision: 1, path: svFile, selections: [{ active: { line: 5, column: 3 } }] };
      }
      if (req.method === "winc/showPick") {
        const idx = req.params.items.findIndex((it) => it.label === "sub_alu");
        return { index: idx >= 0 ? idx : 0 };
      }
      if (req.method === "winc/applyEdit") {
        appliedEdit = req.params;
        return { applied: true };
      }
      return {};
    });

    host.sendNotification("winc/action", { action: "ctags-instantiate-module", context: { path: svFile } });
    await host.waitForNotification((n) => n.method === "winc/notify" && /已插入模組 sub_alu/.test(n.params.message));
    assert.ok(appliedEdit, "應送出 winc/applyEdit 插入實例");
    assert.equal(appliedEdit.edits[0].snippet, true);
    assert.match(appliedEdit.edits[0].text, /sub_alu #\(/);
    assert.match(appliedEdit.edits[0].text, /\.y\s+\(\$\{\d+:y\}\)/);

    // 4. 開啟波形（auto 模式應選擇內建並送出 winc/openFile）
    host.sendNotification("winc/action", { action: "open-waveform", context: { path: svFile } });
    const openWave = await host.waitForNotification((n) => n.method === "winc/openFile" && n.params.path === vcdFile);
    assert.equal(openWave.params.path, vcdFile);

    // 5. Doctor 頁面渲染且不修改 HDL
    host.sendNotification("winc/pageOpened", { page: "doctor", tab: 99 });
    const docRender = await host.waitForNotification((n) => n.method === "winc/render" && n.params.page === "doctor");
    assert.ok(docRender.params.nodes.some((n) => n.type === "table"));
    assert.equal(readFileSync(svFile, "utf8"), topSrc, "Doctor 執行後不可更動 HDL 內容");
    assert.equal(readFileSync(subFile, "utf8"), subSrc, "Doctor 執行後不可更動其他 HDL 內容");

    // 6. 乾淨結束
    host.sendNotification("winc/exit", {});
    const exitCode = await new Promise((res) => host.child.on("exit", res));
    assert.equal(exitCode, 0);
  } finally {
    host.child.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
