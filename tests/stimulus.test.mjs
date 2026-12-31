import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { test } from "node:test";
import { detectProjectFacts } from "../plugins/verilog/auto-detect.mjs";
import { setLocale } from "../plugins/verilog/i18n.mjs";
import { createStimulus, loadStimulus, saveStimulus } from "../plugins/verilog/stimulus-model.mjs";
import { stimulusPage } from "../plugins/verilog/stimulus-page.mjs";

const plugin = new URL("../plugins/verilog/", import.meta.url);

test("保留清單全名與專用副檔名，普通 .f 檔交給 Fortran", (t) => {
  const root = mkdtempSync(join(tmpdir(), "winc-filelist-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const manifest = JSON.parse(readFileSync(new URL("plugin.json", plugin)));
  const grammar = readFileSync(new URL("grammars/verilog-filelist.syntax", plugin), "utf8");
  const language = manifest.contributes.languages.find(({ id }) => id === "verilog-filelist");
  assert.deepEqual(language.extensions, ["fl", "flist"]);
  assert.deepEqual(language.fileNames, ["verible.filelist", "iverilog.f"]);
  assert.match(grammar, /^extensions fl flist$/m);
  const names = ["demo.f", "demo.fl", "demo.flist", "iverilog.f", "verible.filelist"];
  for (const name of names) writeFileSync(join(root, name), "");
  assert.deepEqual(new Set(detectProjectFacts(root).filelists), new Set(names.slice(1).map((name) => join(root, name))));
});

function openFixture(path, onDiagnostics = () => {}) {
  const messages = [];
  const page = stimulusPage((message) => {
    messages.push(message);
    if (message.method === "winc/setDiagnostics") onDiagnostics(message.params);
  });
  const send = (method, params) => page.handle({ method, params: { tab: 1, ...params } });
  send("winc/pageOpened", { page: "stimulus", path });
  return {
    async simulate() {
      messages.length = 0;
      send("winc/click", { id: "simulate" });
      const deadline = Date.now() + 8000;
      while (messages.filter(({ method }) => method === "winc/render").length < 2 && Date.now() < deadline) await pause(20);
      assert.equal(messages.filter(({ method }) => method === "winc/render").length, 2, "模擬應完成並更新頁面");
      return messages.find(({ method }) => method === "winc/openFile")?.params.path;
    },
    close: () => send("winc/pageClosed", {}),
    dispose: page.dispose,
  };
}

test("刺激模擬隔離並行產物、保留使用者檔案，僅更新相關診斷", async (t) => {
  setLocale("en-US");
  const root = mkdtempSync(join(tmpdir(), "winc stimulus "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dut = join(root, "demo.sv");
  const unrelated = join(root, "other.sv");
  const goodSource = "module demo(input wire a, output wire y); assign y = a; endmodule\n";
  writeFileSync(dut, goodSource);
  writeFileSync(unrelated, "module other; endmodule\n");
  const path = createStimulus(dut);
  const { model, contents } = loadStimulus(path);
  saveStimulus(path, { ...model, watches: ["y"], signals: [{ name: "a", bits: 1, entries: [{ time: 0, value: "1" }] }] }, contents);
  const userArtifacts = ["demo.sv.winc-tb.sv", "winc-wave-user.vcd"].map((name) => join(root, name));
  for (const file of userArtifacts) writeFileSync(file, "屬於使用者");

  const existing = [{ message: "其他檔案的 lint 問題" }];
  const problems = new Map([[unrelated, existing]]);
  const first = openFixture(path, ({ replace, files }) => {
    assert.equal(replace, false);
    for (const entry of files) problems.set(entry.path, entry.items);
  });
  const second = openFixture(path);
  try {
    const [waveA, waveB] = await Promise.all([first.simulate(), second.simulate()]);
    assert.ok(waveA && waveB && waveA !== waveB, "同時模擬應產生各自可開啟的 VCD");
    assert.match(readFileSync(waveA, "utf8"), /\$var/);
    assert.match(readFileSync(waveB, "utf8"), /\$var/);
    assert.deepEqual(readdirSync(dirname(waveA)).sort(), ["wave.vcd", "wave.vcd.winc-view.json"]);
    const next = await first.simulate();
    assert.ok(next && next !== waveA);
    assert.equal(existsSync(dirname(waveA)), false);
    assert.equal(existsSync(waveB), true);

    writeFileSync(dut, "module demo(input wire a, output wire y);\nassign y = ;\nendmodule\n");
    assert.equal(await first.simulate(), undefined);
    assert.ok(problems.get(dut).length > 0);
    assert.equal(problems.get(unrelated), existing);
    assert.equal(existsSync(next), true, "編譯失敗應保留最後成功的波形");
    assert.equal(readdirSync(root).filter((name) => name.startsWith(".winc-stimulus-")).length, 2);
    first.close();
    assert.deepEqual(problems.get(dut), []);
    assert.equal(problems.get(unrelated), existing);

    writeFileSync(waveB, "使用者已修改");
    first.dispose();
    second.dispose();
    assert.equal(existsSync(next), false);
    assert.equal(readFileSync(waveB, "utf8"), "使用者已修改");
    for (const file of userArtifacts) assert.equal(readFileSync(file, "utf8"), "屬於使用者");

    // 子程序模擬 Winc 直接結束插件，故意不呼叫 dispose。
    writeFileSync(dut, goodSource);
    const entry = new URL("stimulus-page.mjs", plugin);
    const child = spawnSync(process.execPath, ["--input-type=module", "--eval", `
      import { stimulusPage } from ${JSON.stringify(entry.href)};
      const page = stimulusPage(({ method, params }) => {
        if (method === "winc/openFile") process.stdout.write(params.path);
      });
      page.handle({ method: "winc/pageOpened", params: { page: "stimulus", tab: 1, path: process.argv[1] } });
      page.handle({ method: "winc/click", params: { tab: 1, id: "simulate" } });
    `, path], { encoding: "utf8", timeout: 8000 });
    assert.equal(child.status, 0, child.stderr);
    assert.ok(child.stdout && existsSync(child.stdout));
    const restarted = openFixture(path);
    try {
      assert.ok(await restarted.simulate());
      assert.equal(existsSync(dirname(child.stdout)), false, "重開後應回收已結束的程序留下的波形");
      assert.equal(readFileSync(waveB, "utf8"), "使用者已修改");
    } finally {
      restarted.dispose();
    }
  } finally {
    first.dispose();
    second.dispose();
  }
});
