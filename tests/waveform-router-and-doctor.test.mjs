import test from "node:test";
import { setLocale } from "../plugins/verilog/i18n.mjs";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import {
  BUILTIN_VCD_MAX_BYTES,
  chooseWaveformViewer,
  launchExternalWaveformViewer,
  resolveWaveformViewer,
  sendWcpLoad,
} from "../plugins/verilog/waveform-viewer-router.mjs";
import { buildDoctorPageNodes, runDoctor } from "../plugins/verilog/doctor.mjs";

setLocale("en-US");

test("VCD 波形檢視器路由：自動選擇、強制內建、強制外部與失敗提示", () => {
  // 1. 本機小於 16 MiB 的 VCD 自動選內建
  const small = chooseWaveformViewer("C:/sim/tb.vcd", { waveformViewer: "auto" }, {
    stat: () => ({ size: 1024 }),
    probe: () => false,
  });
  assert.equal(small.mode, "builtin");

  // 2. 超過 16 MiB 的 VCD 自動轉外部檢視器（模擬 surfer 可用）
  const big = chooseWaveformViewer("C:/sim/big.vcd", { waveformViewer: "auto" }, {
    stat: () => ({ size: BUILTIN_VCD_MAX_BYTES + 1 }),
    probe: (cmd) => cmd === "surfer",
  });
  assert.equal(big.mode, "external");
  assert.equal(big.command, "surfer");

  // 3. FST 自動轉外部檢視器（模擬 gtkwave 可用）
  const fst = chooseWaveformViewer("C:/sim/tb.fst", { waveformViewer: "auto" }, {
    stat: () => ({ size: 512 }),
    probe: (cmd) => cmd === "gtkwave",
  });
  assert.equal(fst.mode, "external");
  assert.equal(fst.command, "gtkwave");

  // 4. 強制內建但遇到 FST 應清楚報錯
  assert.throws(() => chooseWaveformViewer("C:/sim/tb.fst", {}, { forceMode: "builtin" }), /viewer supports VCD/);

  // 5. 強制外部但沒有任何外部工具應清楚報錯
  assert.throws(() => chooseWaveformViewer("C:/sim/tb.vcd", {}, { forceMode: "external", probe: () => false }), /No external waveform viewer found/);

  // 6. [模擬] 啟動外部檢視器以非阻塞 detached + shell:false 執行
  let launchedArgs = null;
  const res = launchExternalWaveformViewer("surfer", "C:/sim/tb.vcd", (cmd, args, opts) => {
    launchedArgs = { cmd, args, opts };
    return { unref() {} };
  });
  assert.equal(res.ok, true);
  assert.equal(launchedArgs.cmd, "surfer");
  assert.deepEqual(launchedArgs.args, ["C:/sim/tb.vcd"]);
  assert.equal(launchedArgs.opts.shell, false);
  assert.equal(launchedArgs.opts.detached, true);
});

test("VaporView WCP v0 loopback 協定交握與 load 命令端對端驗證", async () => {
  // 1. chooseWaveformViewer 支援 vaporview 模式
  const route = chooseWaveformViewer("C:/sim/tb.vcd", { waveformViewer: "vaporview", wcpPort: 54322 });
  assert.equal(route.mode, "wcp");
  assert.equal(route.host, "127.0.0.1");
  assert.equal(route.port, 54322);

  // 2. 啟動符合 WCP_DOCS.md v0 規格（NUL 結尾 JSON）的本機 loopback 測試伺服器
  const received = [];
  const server = createServer((socket) => {
    let buf = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      let idx;
      while ((idx = buf.indexOf(0)) !== -1) {
        const msg = JSON.parse(buf.subarray(0, idx).toString("utf8"));
        buf = buf.subarray(idx + 1);
        received.push(msg);
        if (msg.type === "greeting") {
          socket.write(`${JSON.stringify({ type: "greeting", version: "0", commands: ["load", "reload"] })}\0`);
        } else if (msg.type === "command" && msg.command === "load") {
          socket.write(`${JSON.stringify({ type: "response", command: "ack" })}\0`);
          socket.write(`${JSON.stringify({ type: "event", event: "waveforms_loaded", source: msg.source })}\0`);
        }
      }
    });
  });

  await new Promise((res) => server.listen(0, "127.0.0.1", res));
  const port = server.address().port;
  try {
    const okRes = await sendWcpLoad("C:/sim/tb.vcd", { host: "127.0.0.1", port, timeoutMs: 3000 });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.loaded, true);
    assert.equal(received[0].type, "greeting");
    assert.equal(received[0].version, "0");
    assert.equal(received[1].type, "command");
    assert.equal(received[1].command, "load");
    assert.equal(received[1].source, "C:/sim/tb.vcd");
  } finally {
    await new Promise((res) => server.close(res));
  }

  // 3. 關閉伺服器後連線失敗應回報清楚錯誤
  const failRes = await sendWcpLoad("C:/sim/tb.vcd", { host: "127.0.0.1", port, timeoutMs: 1500 });
  assert.equal(failRes.ok, false);
  assert.match(failRes.error, /Could not connect to VaporView/);

  // 4. auto 模式：WCP 可用時優先選 VaporView，不可用時自動回落 Winc 內建檢視器
  const autoPreferWcp = await resolveWaveformViewer("C:/sim/tb.vcd", { waveformViewer: "auto", wcpPort: 54322 }, {
    probeWcp: async () => true,
    stat: () => ({ size: 1024 }),
  });
  assert.equal(autoPreferWcp.mode, "wcp");
  assert.equal(autoPreferWcp.port, 54322);

  const autoFallbackBuiltin = await resolveWaveformViewer("C:/sim/tb.vcd", { waveformViewer: "auto", wcpPort: 54322 }, {
    probeWcp: async () => false,
    stat: () => ({ size: 1024 }),
  });
  assert.equal(autoFallbackBuiltin.mode, "builtin");
});

test("[真實環境] Doctor 檢查本機工具、WSL、includeDirs 與設定，且嚴格不修改任何 HDL 檔案", () => {
  setLocale("zh-TW");
  const dir = mkdtempSync(join(tmpdir(), "winc-doctor-test-"));
  try {
    const incDir = join(dir, "inc");
    mkdirSync(incDir, { recursive: true });
    const hdlFile = join(dir, "counter.sv");
    const hdlContent = "module counter(input logic clk); endmodule\n";
    writeFileSync(hdlFile, hdlContent, "utf8");
    writeFileSync(join(dir, "winc-verilog.json"), JSON.stringify({
      version: 1,
      sources: ["counter.sv"],
      includeDirs: ["inc"],
      defines: { SIM: 1 },
    }), "utf8");

    const beforeStat = statSync(hdlFile);
    const report = runDoctor({
      workspaceRoot: dir,
      activeFile: hdlFile,
      settings: {
        linter: "iverilog",
        formatter: "verible-verilog-format",
        includeDirs: "inc, missing_inc",
        defines: "DEBUG=1",
      },
    });
    const afterStat = statSync(hdlFile);

    // 嚴格驗證只讀不修改 HDL 檔案
    assert.equal(report.readOnly, true);
    assert.equal(readFileSync(hdlFile, "utf8"), hdlContent);
    assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs);
    assert.equal(afterStat.size, beforeStat.size);

    // 驗證本機真實已安裝工具皆回報 ok
    const byId = new Map(report.tools.map((t) => [t.id, t]));
    assert.equal(byId.get("node")?.status, "ok");
    assert.equal(byId.get("ctags")?.status, "ok");
    assert.equal(byId.get("iverilog")?.status, "ok");
    assert.equal(byId.get("vvp")?.status, "ok");

    // 驗證專案設定與 includeDirs 檢查（inc 存在、missing_inc 不存在）
    assert.equal(report.projectStatus.found, true);
    assert.equal(report.projectStatus.valid, true);
    assert.ok(report.includeChecks.some((c) => c.exists === true));
    assert.ok(report.includeChecks.some((c) => c.exists === false));
    assert.ok(report.findings.some((f) => f.includes("Include 目錄不存在")));
    assert.deepEqual(report.projectFacts.topModules, ["counter"]);
    assert.deepEqual(report.projectFacts.includeDirs, [incDir]);

    // 驗證 Winc Doctor 頁面節點可正確產生
    const nodes = buildDoctorPageNodes(report);
    assert.ok(nodes.length >= 6);
    assert.ok(nodes.some((n) => n.type === "table"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
