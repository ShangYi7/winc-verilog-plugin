import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BUILTIN_VCD_MAX_BYTES,
  chooseWaveformViewer,
  launchExternalWaveformViewer,
} from "../plugins/verilog/waveform-viewer-router.mjs";
import { buildDoctorPageNodes, runDoctor } from "../plugins/verilog/doctor.mjs";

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
  assert.throws(() => chooseWaveformViewer("C:/sim/tb.fst", {}, { forceMode: "builtin" }), /僅支援 VCD/);

  // 5. 強制外部但沒有任何外部工具應清楚報錯
  assert.throws(() => chooseWaveformViewer("C:/sim/tb.vcd", {}, { forceMode: "external", probe: () => false }), /找不到可用的外部波形檢視器/);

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

test("[真實環境] Doctor 檢查本機工具、WSL、includeDirs 與設定，且嚴格不修改任何 HDL 檔案", () => {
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

    // 驗證 Winc Doctor 頁面節點可正確產生
    const nodes = buildDoctorPageNodes(report);
    assert.ok(nodes.length >= 6);
    assert.ok(nodes.some((n) => n.type === "table"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
