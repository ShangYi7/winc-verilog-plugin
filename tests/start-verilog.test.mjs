import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test } from "node:test";

test("啟動入口可直接讀取原始碼，安裝封裝完整時優先使用隨附 Node.js", () => {
  const root = mkdtempSync(join(tmpdir(), "winc source & package "));
  try {
    const windows = process.platform === "win32";
    const launcher = windows ? "start-verilog.cmd" : "start-verilog.sh";
    const shell = windows ? process.env.ComSpec || "cmd.exe" : "sh";
    const args = windows ? ["/d", "/c", `.\\${launcher}`] : [join(root, launcher)];
    const node = windows ? "node.exe" : "node";
    const runtime = join(root, ".winc-bin");
    const script = 'process.stdout.write(JSON.stringify({ node: process.execPath, entry: process.argv[1] }));';
    copyFileSync(new URL(`../plugins/verilog/${launcher}`, import.meta.url), join(root, launcher));
    writeFileSync(join(root, "open-waveform.mjs"), script);

    function launch(path) {
      const result = spawnSync(shell, args, {
        cwd: root,
        env: { ...process.env, PATH: path },
        encoding: "utf8",
        timeout: 5000,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(result.stdout);
    }

    assert.deepEqual(launch([dirname(process.execPath), process.env.PATH].join(delimiter)), {
      node: process.execPath,
      entry: join(root, "open-waveform.mjs"),
    });

    mkdirSync(join(runtime, "app"), { recursive: true });
    copyFileSync(process.execPath, join(runtime, node));
    writeFileSync(join(runtime, "app", "open-waveform.mjs"), script);
    assert.deepEqual(launch(windows ? join(process.env.SystemRoot, "System32") : "/bin"), {
      node: join(runtime, node),
      entry: join(runtime, "app", "open-waveform.mjs"),
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
