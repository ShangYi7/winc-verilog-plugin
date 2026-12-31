import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  buildLinterCommand,
  parseLinterOutput,
  parseSafeArgs,
  runLinter,
} from "../plugins/verilog/linter.mjs";
import { buildFullDocumentEdits, formatVerilogSource } from "../plugins/verilog/formatter.mjs";
import { setLocale } from "../plugins/verilog/i18n.mjs";
import { detectTool } from "../plugins/verilog/auto-detect.mjs";
import { gitChangedLineRanges, selectedLines } from "../plugins/verilog/formatter-scope.mjs";
import { createLiveLint } from "../plugins/verilog/live-lint.mjs";
import { setTimeout as wait } from "node:timers/promises";

setLocale("en-US");

test("Icarus 開檔、存檔與未儲存檢查按需載入同層模組", () => {
  const root = mkdtempSync(join(tmpdir(), "winc-sibling-lint-"));
  try {
    const file = join(root, "lab.v");
    const disk = "module lab;\nVGA_Control vga();\nIR_RECEIVE ir();\nendmodule\n";
    writeFileSync(file, disk);
    writeFileSync(join(root, "VGA_Control.v"), "module VGA_Control; endmodule\n");
    writeFileSync(join(root, "IR_RECEIVE.sv"), "module IR_RECEIVE; endmodule\n");
    writeFileSync(join(root, "lab_tb.v"), "這個不相關的檔案不能一起編譯。\n");
    const settings = { linter: "iverilog" };
    assert.deepEqual(runLinter(file, settings).files[0].items, []);
    assert.deepEqual(runLinter(file, settings, { text: disk, revision: 3 }).files[0].items, []);
    const missing = runLinter(file, settings, { text: disk.replace("IR_RECEIVE", "MISSING"), revision: 4 });
    assert.equal(missing.files[0].revision, 4);
    assert.ok(missing.files[0].items.some((item) => item.start.line === 3 && /Unknown module type: MISSING/.test(item.message)));
    assert.equal(readFileSync(file, "utf8"), disk);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("未儲存的 Icarus 內容取代清單內的原稿，含相對路徑、標頭與原始行號", () => {
  const root = mkdtempSync(join(tmpdir(), "winc-live project-"));
  try {
    const inc = join(root, "inc");
    mkdirSync(inc);
    writeFileSync(join(inc, "defs.vh"), "`define VALUE 1\n");
    const file = join(root, "main.sv");
    const disk = "module main; endmodule\n";
    writeFileSync(file, disk);
    writeFileSync(join(root, "dep.sv"), "module dep; endmodule\n");
    writeFileSync(join(root, "iverilog.f"), "+incdir+inc\nmain.sv\ndep.sv\n");
    const buffer = '`include "defs.vh"\nmodule main;\ndep dut();\nwire x = `VALUE;\nendmodule\n';
    const options = { workspaceRoot: root, revision: 7 };
    const valid = runLinter(file, { linter: "iverilog" }, { ...options, text: buffer });
    assert.equal(valid.ok, true, valid.error);
    assert.equal(valid.rawOutput, "");
    const broken = runLinter(file, { linter: "iverilog" }, { ...options, text: buffer.replace("`VALUE;", ";") });
    assert.equal(broken.files[0].path, file);
    assert.equal(broken.files[0].revision, 7);
    assert.ok(broken.files[0].items.some((item) => item.start.line === 4 && item.severity === "error"));
    assert.equal(readFileSync(file, "utf8"), disk);
    let tempPath;
    runLinter(file, { linter: "iverilog" }, {
      ...options, text: buffer,
      runner(_command, args, cwd) {
        assert.equal(cwd, root);
        tempPath = args.find((arg) => arg !== file && arg.endsWith("main.sv"));
        assert.equal(readFileSync(tempPath, "utf8"), buffer);
        throw new Error("測試啟動失敗後的清理");
      },
    });
    assert.ok(tempPath && !existsSync(tempPath));
    const unsupported = runLinter(file, { linter: "iverilog", linterArguments: "-o main.sv" }, { ...options, text: buffer });
    assert.equal(unsupported.ok, false);
    assert.equal(readFileSync(file, "utf8"), disk);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("打字檢查預設啟用，捨棄舊修訂且停用時不再排程", async () => {
  let document = { document: 1, path: resolve("source.sv"), revision: 1, text: "first" };
  const events = [];
  const jobs = [];
  let release;
  const controller = createLiveLint({
    getDocument: () => document,
    notify: (method, params) => events.push({ method, params }),
    run(job) {
      jobs.push(job);
      return new Promise((resolvePromise) => { release = resolvePromise; });
    },
  });
  const update = (settings = {}) => controller.changed(document, { liveLintDelay: 200, ...settings }, "", "en-US");
  const finish = (revision) => release({ ok: true, files: [{ path: document.path, revision, items: [] }] });
  const until = async (ready) => {
    for (let i = 0; i < 100 && !ready(); i++) await wait(20);
    assert.ok(ready());
  };
  update();
  await until(() => jobs.length === 1);
  document = { ...document, revision: 2, text: "second" };
  update();
  document = { ...document, revision: 3, text: "latest" };
  update();
  finish(1);
  await until(() => jobs.length === 2);
  assert.deepEqual(jobs.map(({ revision }) => revision), [1, 3]);
  assert.equal(events.length, 0);
  finish(3);
  await until(() => events.length === 1);
  assert.equal(events[0].params.files[0].revision, 3);
  update({ lintWhileTyping: false });
  await wait(250);
  assert.equal(jobs.length, 2);
});

test("隨附 Verible Syntax 使用標準輸入檢查且略過 EOF 未完成診斷", {
  skip: process.platform !== "win32" || process.arch !== "x64",
}, () => {
  const binary = new URL("../plugins/verilog/vendor/verible/verible-verilog-syntax.exe", import.meta.url);
  assert.equal(createHash("sha256").update(readFileSync(binary)).digest("hex"), "93cc0a525439988d46e8da77808b688bbd0ecadf4d30df140b24f50688ea8176");
  const path = resolve("not-on-disk.sv");
  const options = { detector: () => ({ found: false }), revision: 3 };
  const bad = runLinter(path, {}, { ...options, text: "module m;\nassign x = ;\nendmodule\n" });
  assert.equal(bad.linter, "verible-syntax");
  assert.equal(bad.files[0].items[0].start.line, 2);
  assert.equal(bad.files[0].items[0].severity, "error");
  assert.equal(runLinter(path, {}, { ...options, text: "module m;" }).files[0].items.length, 0);
});

test("parseSafeArgs 正確切分安全參數並攔截 shell 注入字元", () => {
  assert.deepEqual(parseSafeArgs("-Wall --timing \"-DNAME=1\""), ["-Wall", "--timing", "-DNAME=1"]);
  assert.throws(() => parseSafeArgs("-Wall; whoami"), /forbidden characters/);
  assert.throws(() => parseSafeArgs("-Wall | cat"), /forbidden characters/);
  assert.throws(() => parseSafeArgs("`id`"), /forbidden characters/);
});

test("[真實工具 iverilog] 驗證正常編譯、語法錯誤診斷、includeDir 與 defines", () => {
  const dir = mkdtempSync(join(tmpdir(), "winc-lint-real-"));
  try {
    const incDir = join(dir, "inc");
    mkdirSync(incDir, { recursive: true });
    writeFileSync(join(incDir, "defs.vh"), "`define MY_W 4\n", "utf8");

    const okFile = join(dir, "ok.sv");
    writeFileSync(okFile, [
      "`include \"defs.vh\"",
      "module ok(input logic [`MY_W-1:0] a, output logic [`MY_W-1:0] b);",
      "`ifdef ENABLE_INV",
      "  assign b = ~a;",
      "`else",
      "  assign b = a;",
      "`endif",
      "endmodule",
    ].join("\n"), "utf8");

    const okRes = runLinter(okFile, {
      linter: "iverilog",
      includeDirs: "inc",
      defines: "ENABLE_INV=1",
    }, { workspaceRoot: dir, revision: 2 });
    assert.equal(okRes.ok, true, okRes.error);
    assert.equal(okRes.files.length, 1);
    assert.equal(okRes.files[0].revision, 2);
    assert.equal(okRes.files[0].items.length, 0);

    // 語法錯誤檔
    const badFile = join(dir, "bad.sv");
    writeFileSync(badFile, "module bad(input logic a);\n  assign x = \nendmodule\n", "utf8");
    const badRes = runLinter(badFile, { linter: "iverilog" }, { workspaceRoot: dir, revision: 5 });
    assert.equal(badRes.ok, true);
    assert.ok(badRes.files[0].items.length >= 1, "應擷取到至少一筆語法錯誤診斷");
    assert.equal(badRes.files[0].items[0].severity, "error");
    assert.ok(badRes.files[0].items[0].start.line >= 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("[模擬] Verilator / ModelSim / Vivado xvlog / Slang / Verible 命令、暫存目錄隔離與診斷解析", () => {
  const dir = mkdtempSync(join(tmpdir(), "winc-lint-sim-"));
  try {
    const f = join(dir, "dut.sv");
    writeFileSync(f, "module dut; endmodule\n", "utf8");

    // 1. Verilator（模擬）
    const verilatorRes = runLinter(f, { linter: "verilator", defines: "SIM=1" }, {
      runner: (cmd, args) => {
        assert.equal(cmd, "verilator");
        assert.ok(args.includes("--lint-only"));
        assert.ok(args.includes("-DSIM"));
        return {
          status: 1,
          stdout: "",
          stderr: `%Warning-WIDTH: ${f}:10:5: Operator ASSIGN expects 8 bits\n%Error: ${f}:12:1: syntax error`,
        };
      },
    });
    assert.equal(verilatorRes.ok, true);
    assert.equal(verilatorRes.files[0].items.length, 2);
    assert.equal(verilatorRes.files[0].items[0].code, "WIDTH");
    assert.equal(verilatorRes.files[0].items[0].severity, "warning");
    assert.equal(verilatorRes.files[0].items[1].severity, "error");

    // 2. ModelSim vlog（模擬 + 確認 work 暫存隔離與清理）
    let modelCwd = "";
    const modelRes = runLinter(f, { linter: "modelsim" }, {
      runner: (cmd, args, cwd) => {
        modelCwd = cwd;
        assert.equal(cmd, "vlog");
        assert.ok(args.includes("-lint"));
        assert.ok(args.includes("-sv"));
        assert.notEqual(cwd, dir, "ModelSim 應在獨立暫存目錄執行");
        return {
          status: 2,
          stdout: `** Error: (vlog-13069) ${f}(7): near ";": syntax error.\n** Warning: ${f}(9): Signal unused.`,
          stderr: "",
        };
      },
    });
    assert.equal(modelRes.ok, true);
    assert.equal(existsSync(modelCwd), false, "ModelSim 暫存目錄應已自動清除");
    assert.equal(modelRes.files[0].items.length, 2);
    assert.equal(modelRes.files[0].items[0].code, "vlog-13069");

    // 3. Vivado xvlog（模擬 + 確認 xvlog 暫存目錄建立與清理）
    let xvlogCwd = "";
    const xvlogRes = runLinter(f, { linter: "xvlog" }, {
      runner: (cmd, args, cwd) => {
        xvlogCwd = cwd;
        assert.equal(cmd, "xvlog");
        assert.ok(args.includes("--sv"));
        assert.ok(args.includes("--log"));
        assert.notEqual(cwd, dir, "xvlog 應在獨立暫存目錄執行避免汙染專案");
        return {
          status: 1,
          stdout: `ERROR: [VRFC 10-4982] syntax error near 'endmodule' [${f}:3]\nWARNING: [VRFC 10-2989] unused port [${f}:2]`,
          stderr: "",
        };
      },
    });
    assert.equal(xvlogRes.ok, true);
    assert.equal(existsSync(xvlogCwd), false, "xvlog 暫存目錄應已自動清除");
    assert.equal(xvlogRes.files[0].items.length, 2);
    assert.equal(xvlogRes.files[0].items[0].code, "VRFC 10-4982");

    // 4. Slang（模擬）
    const slangParsed = parseLinterOutput("slang", `${f}:4:8: error: undeclared identifier 'foo' [-Wundeclared]`, f, dir);
    assert.equal(slangParsed.length, 1);
    assert.equal(slangParsed[0].item.start.line, 4);
    assert.equal(slangParsed[0].item.start.column, 8);
    assert.equal(slangParsed[0].item.code, "-Wundeclared");

    // 5. Verible lint（模擬）
    const veribleCmd = buildLinterCommand("verible", f, { extraArgs: ["--rules=-line-length"] });
    assert.equal(veribleCmd.command, "verible-verilog-lint");
    const veribleParsed = parseLinterOutput("verible", `${f}:5:1: Line length exceeds max [line-length]`, f, dir);
    assert.equal(veribleParsed.length, 1);
    assert.equal(veribleParsed[0].item.code, "line-length");
    assert.equal(veribleParsed[0].item.severity, "warning");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("[模擬] 多 Formatter 轉接驗證（verible-verilog-format / verilog-format / iStyle）與失敗處理", () => {
  const src = "module m;wire a;endmodule\n";
  const expected = "module m;\n  wire a;\nendmodule\n";

  // 1. Verible formatter（模擬）
  const r1 = formatVerilogSource(src, { formatter: "verible-verilog-format", formatterArguments: "--indentation_spaces=2" }, {
    bundledPath: "",
    runner: (cmd, args, input) => {
      assert.equal(cmd, "verible-verilog-format");
      assert.ok(args.includes("--failsafe_success=false"));
      assert.ok(args.includes("--indentation_spaces=2"));
      assert.equal(input, src);
      return { status: 0, stdout: expected, stderr: "" };
    },
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.edits.length, 1);
  assert.equal(r1.edits[0].text, expected);

  // 2. verilog-format（模擬暫存檔原地修改並清理）
  let capturedTmp = "";
  const r2 = formatVerilogSource(src, { formatter: "verilog-format" }, {
    filePath: "C:/proj/m.v",
    runner: (cmd, args) => {
      assert.equal(cmd, "verilog-format");
      assert.equal(args[0], "-f");
      capturedTmp = args[1];
      assert.equal(readFileSync(capturedTmp, "utf8"), src);
      writeFileSync(capturedTmp, expected, "utf8");
      return { status: 0, stdout: "", stderr: "" };
    },
  });
  assert.equal(r2.ok, true);
  assert.equal(r2.text, expected);
  assert.equal(existsSync(capturedTmp), false, "verilog-format 暫存檔應已清除");

  // 2b. verilog-format 指向官方 .jar 檔時自動以 java -jar 執行
  const r2Jar = formatVerilogSource(src, { formatter: "verilog-format", formatterPath: "C:/tools/verilog-format.jar" }, {
    filePath: "C:/proj/m.v",
    runner: (cmd, args) => {
      assert.equal(cmd, "java");
      assert.equal(args[0], "-jar");
      assert.equal(args[1], "C:/tools/verilog-format.jar");
      assert.equal(args[2], "-f");
      writeFileSync(args[3], expected, "utf8");
      return { status: 0, stdout: "", stderr: "" };
    },
  });
  assert.equal(r2Jar.ok, true);
  assert.equal(r2Jar.text, expected);

  // 3. iStyle（模擬）
  const r3 = formatVerilogSource(src, { formatter: "istyle", formatterArguments: "--style=ansi" }, {
    runner: (cmd, args, input) => {
      assert.equal(cmd, "iStyle");
      assert.deepEqual(args, ["--style=ansi"]);
      assert.equal(input, src);
      return { status: 0, stdout: expected, stderr: "" };
    },
  });
  assert.equal(r3.ok, true);
  assert.equal(r3.text, expected);

  // 4. 缺少工具失敗處理
  const rFail = formatVerilogSource(src, { formatter: "istyle" }, {
    runner: () => ({ error: new Error("ENOENT") }),
  });
  assert.equal(rFail.ok, false);
  assert.match(rFail.error, /Could not run istyle/);

  // 5. 無變動時回傳空 edits
  assert.deepEqual(buildFullDocumentEdits(src, src), []);
});

test("內建格式化保留註解、跳脫識別字和換行，重複執行結果一致", () => {
  const source = "module demo (\r\ninput x,\noutput y\r\n);\nwire \\a(if) ;\nassign y = x; // 保留空白  \n/* 圖示\n  +----+  \n*/\r\nendmodule\r\n";
  const missing = (id) => ({ command: id, source: "missing", found: false });
  const result = formatVerilogSource(source, { formatter: "auto" }, { detector: missing, bundledPath: "", runner: () => assert.fail("內建格式化不應啟動任何工具") });
  assert.equal(result.formatter, "builtin");
  assert.equal(result.text, "module demo (\r\n    input  x,\n    output y\r\n  );\n  wire \\a(if) ;\n  assign y = x; // 保留空白\n  /* 圖示\n  +----+\n*/\r\nendmodule\r\n");
  assert.deepEqual(formatVerilogSource(result.text, { formatter: "builtin" }).edits, []);
  const macro = "`define STR(x) `\"x`\"\nmodule demo;\ninitial $display(`STR(\n  1));\nendmodule\n";
  assert.equal(formatVerilogSource(macro, { formatter: "builtin" }).text, macro);
});

test("內建格式化整理語元間距，Icarus 編譯與模擬結果相同", () => {
  const source = [
    "`timescale 1ns / 1ps  ",
    "module demo(input logic a,b,output logic y);  ",
    "wire \\signal&odd   ;",
    "assign \\signal&odd   =a;",
    "always_comb begin  ",
    "if(a<=b&&b!=1'b0) y=1'b1;",
    "else y=1'b0;  // keep <=, and spaces  ",
    "end",
    "endmodule",
    "module tb;",
    "logic a=0,b=1,q=0,y;",
    "demo dut(a,b,y);",
    "initial begin",
    "q<=1;",
    "#1;",
    'if(!q||!y) $fatal(1,"bad<=result,  ");',
    'if((8\'h FF>>1)!==8\'h7f) $fatal(1,"bad shift");',
    '$display("value <= %b, %b  ",q,y);',
    "end",
    "endmodule",
    "",
  ].join("\r\n");
  const settings = { formatter: "builtin" };
  const formatted = formatVerilogSource(source, settings).text;
  assert.match(formatted, /input logic a, b, output logic y\);\r\n/);
  assert.ok(formatted.includes("if (a <= b && b != 1'b0) y = 1'b1;"));
  assert.ok(formatted.includes("q <= 1;"));
  assert.ok(formatted.includes("8'h FF >> 1"));
  assert.ok(formatted.includes("\\signal&odd   "));
  assert.ok(formatted.includes('"value <= %b, %b  ", q, y'));
  assert.ok(formatted.includes("// keep <=, and spaces\r\n"));
  assert.ok(formatted.startsWith("`timescale 1ns / 1ps\r\n"));
  assert.equal(formatVerilogSource(formatted, settings).text, formatted);
  const unknown = "module m;\n  §a=b,c;  \n  (* untouched = 1 *)   logic x ;  \nendmodule\n";
  assert.equal(formatVerilogSource(unknown, settings).text, unknown.replace(/ +$/gm, ""));

  const dir = mkdtempSync(join(tmpdir(), "winc-spacing-"));
  try {
    const simulate = (name, text) => {
      const input = join(dir, `${name}.sv`);
      const output = join(dir, `${name}.vvp`);
      writeFileSync(input, text);
      const compile = spawnSync("iverilog", ["-g2012", "-s", "tb", "-o", output, input], { encoding: "utf8" });
      assert.equal(compile.status, 0, compile.stderr || compile.error?.message);
      const simulation = spawnSync("vvp", [output], { encoding: "utf8" });
      assert.equal(simulation.status, 0, simulation.stdout || simulation.error?.message);
      return simulation.stdout;
    };
    assert.equal(simulate("after", formatted), simulate("before", source));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Windows 自動偵測並安全執行有空白路徑的 .cmd 與 .bat，拒絕不安全值", { skip: process.platform !== "win32" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "winc batch fixture "));
  try {
    const source = join(dir, "design file.sv");
    writeFileSync(source, "module design; endmodule\n");
    const environments = { PATH: dir, PATHEXT: ".EXE;.CMD;.BAT" };
    const detector = (id, options) => detectTool(id, { ...options, env: environments });
    const settings = { linter: "auto", linterArguments: '"--label=two words"' };
    for (const ext of ["cmd", "bat"]) {
      const launcher = join(dir, `verible-verilog-lint.${ext}`);
      writeFileSync(launcher, "@echo off\r\nif not exist \"%~2\" exit /b 3\r\nif not \"%~1\"==\"--label=two words\" exit /b 4\r\necho %~2:1:1: Fixture lint line [fixture]\r\nexit /b 0\r\n");
      const result = runLinter(source, settings, { detector });
      assert.equal(result.ok, true, result.error);
      assert.equal(result.linter, "verible");
      assert.match(result.rawOutput, /Fixture lint line/);
      rmSync(launcher);
    }

    const flag = join(dir, "launch-marker.txt");
    const launcher = join(dir, "safety probe.cmd");
    writeFileSync(launcher, "@echo off\r\necho invoked>launch-marker.txt\r\nexit /b 0\r\n");
    for (const path of [join(dir, "a & b.sv"), join(dir, "a % b.sv"), join(dir, "a ! b.sv")]) {
      writeFileSync(path, "module design; endmodule\n");
      const result = runLinter(path, { linter: "verible", linterPath: launcher });
      assert.equal(result.ok, false);
      assert.match(result.error, /cannot be passed safely/);
      assert.equal(existsSync(flag), false);
    }
    const unsafeLauncher = join(dir, "tool & folder.cmd");
    writeFileSync(unsafeLauncher, readFileSync(launcher));
    const result = runLinter(source, { linter: "verible", linterPath: unsafeLauncher });
    assert.equal(result.ok, false);
    assert.match(result.error, /cannot be passed safely/);
    assert.equal(existsSync(flag), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("格式化自動選擇順序、顯式設定優先，以及工具啟動失敗時回落", () => {
  const present = new Set(["verible-format", "verilog-format", "istyle"]);
  const detector = (id) => ({ command: id, source: "PATH", found: present.has(id) });
  const source = "module m;\nwire a;\nendmodule\n";
  assert.equal(formatVerilogSource(source, {}, { detector, bundledPath: "", runner: (command) => {
    assert.equal(command, "verible-format");
    return { error: new Error("ENOENT") };
  } }).fallbackFrom, "verible-verilog-format");
  assert.equal(formatVerilogSource(source, { formatterPath: "C:/tools/iStyle.exe" }, { runner: (command) => {
    assert.equal(command, "C:/tools/iStyle.exe");
    return { status: 0, stdout: source };
  } }).formatter, "istyle");
});

test("指定區間使用完整文件的縮排上下文，只送出選取行的編輯", () => {
  const source = "module m;\r\nwire a=1;\r\nwire b=1;\r\nendmodule\r\n";
  const ranges = selectedLines({ start: { line: 2, column: 1 }, end: { line: 3, column: 1 } });
  const result = formatVerilogSource(source, { formatter: "builtin", builtinIndentSize: "4" }, { ranges });
  assert.equal(result.text, "module m;\r\n    wire a = 1;\r\nwire b=1;\r\nendmodule\r\n");
  assert.deepEqual(result.edits, [{ start: { line: 2, column: 1 }, end: { line: 3, column: 1 }, text: "    wire a = 1;\r\n" }]);
  const outside = formatVerilogSource(source, { formatter: "verible-verilog-format" }, {
    ranges, bundledPath: "", runner: () => ({ status: 0, stdout: source.replace("wire b=1", "wire b = 1") }),
  });
  assert.equal(outside.ok, false);
  assert.equal(outside.text, source);
  assert.deepEqual(outside.edits, []);
  const timeout = formatVerilogSource(source, {}, {
    detector: () => ({ found: true, command: "mock-verible", source: "PATH" }),
    runner: () => ({ error: Object.assign(new Error("timed out"), { code: "ETIMEDOUT" }) }),
  });
  assert.equal(timeout.ok, false);
  assert.equal(timeout.text, source);
  assert.deepEqual(timeout.edits, []);
});

test("所有格式化引擎都清理註解尾端，保留字串、混合換行和範圍外空白", () => {
  const source = 'module m;\r\n  //計算中 \t\u3000\n  //  保留註解開頭 \t\r\n  initial $display("保留 \t\u3000"); \r\nendmodule';
  const expected = 'module m;\r\n  //計算中\n  //  保留註解開頭\r\n  initial $display("保留 \t\u3000");\r\nendmodule';
  const runner = (_command, args, input) => {
    if (args[0] === "-f") {
      writeFileSync(args[1], source.replaceAll("\r\n", "\n") + "\n");
      return { status: 0 };
    }
    assert.ok(input.includes('"保留 \t\u3000"'));
    return { status: 0, stdout: source.replaceAll("\r\n", "\n") + "\n" };
  };
  for (const formatter of ["builtin", "verible-verilog-format", "verilog-format", "istyle"]) {
    assert.equal(formatVerilogSource(source, { formatter }, { runner }).text, expected, formatter);
    const ranges = [[2, 2]];
    const scoped = formatVerilogSource(source, { formatter }, { ranges, runner: () => ({
      status: 0, stdout: expected.replaceAll("\r\n", "\n"),
    }) });
    assert.equal(scoped.ok, true, scoped.error);
    assert.equal(scoped.text, source.replace("計算中 \t\u3000", "計算中"), formatter);
  }
  const unsafe = 'initial $display("正在輸入  \n保留字串中的空白  ';
  assert.equal(formatVerilogSource(unsafe, { formatter: "builtin" }).text, unsafe);
  assert.equal(formatVerilogSource("module m;\nendmodule\n  \t", { formatter: "builtin" }).text, "module m;\nendmodule\n");
});

test("VGA 條件鏈精確對齊且可關閉，保留範圍、欄寬限制和不安全分支", () => {
  const lines = [
    "if (!rst) {VGA_R, VGA_G, VGA_B} <= C_BLACK;",
    "else if (!in_field) {VGA_R, VGA_G, VGA_B} <= C_WHITE;",
    "else if (on_grid) {VGA_R, VGA_G, VGA_B} <= C_GRID;",
    "else if (is_block) {VGA_R, VGA_G, VGA_B} <= C_WHITE;",
    "else {VGA_R, VGA_G, VGA_B} <= C_BLACK;",
  ];
  const aligned = [
    "if      (!rst)      {VGA_R, VGA_G, VGA_B} <= C_BLACK;",
    "else if (!in_field) {VGA_R, VGA_G, VGA_B} <= C_WHITE;",
    "else if (on_grid)   {VGA_R, VGA_G, VGA_B} <= C_GRID;",
    "else if (is_block)  {VGA_R, VGA_G, VGA_B} <= C_WHITE;",
    "else                {VGA_R, VGA_G, VGA_B} <= C_BLACK;",
  ];
  const header = [
    "module video(input clk25M, rst, in_field, on_grid, is_block, output reg VGA_R, VGA_G, VGA_B);",
    "  localparam C_BLACK = 3'b000, C_WHITE = 3'b111, C_GRID = 3'b001;",
    "  always @(posedge clk25M) begin",
  ];
  const tail = ["  end", "endmodule", ""];
  const format = (body) => [...header, ...body.map((line) => "    " + line), ...tail].join("\r\n");
  const source = format(lines);
  const expected = format(aligned);
  const settings = { formatter: "builtin" };
  assert.equal(formatVerilogSource(source, settings).text, expected);
  assert.equal(formatVerilogSource(expected, settings).text, expected);
  assert.equal(formatVerilogSource(source, { ...settings, alignConditionalAssignments: false }).text, source);
  assert.equal(formatVerilogSource(source, settings, { ranges: [[4, 8]] }).text, expected);
  assert.equal(formatVerilogSource(source, settings, { ranges: [[4, 6]] }).text, source);
  const external = (text, formatterArguments) => formatVerilogSource(text, {
    formatter: "verible-verilog-format", formatterArguments,
  }, { runner: (_command, _args, input) => ({ status: 0, stdout: input }) }).text;
  assert.equal(external(source), expected);
  assert.equal(external(source, "--column_limit=50"), source);
  for (const unsafe of ["else if (on_grid) begin", lines[2] + " // 說明", 'else if (on_grid) value = "a";']) {
    const variant = format([lines[0], lines[1], unsafe, ...lines.slice(3)]);
    assert.equal(external(variant), variant);
  }
  const mixedTargets = external("if (a) x <= y;\nelse begin_flag <= z;\n");
  const data = mixedTargets.split("\n");
  assert.equal(data[0].indexOf("x"), data[1].indexOf("begin_flag"));
  assert.equal(data[0].indexOf("<="), data[1].indexOf("<="));
  const root = mkdtempSync(join(tmpdir(), "winc-vga-format-"));
  try {
    const path = join(root, "video.sv");
    writeFileSync(path, expected);
    const compile = spawnSync("iverilog", ["-g2012", "-tnull", path], { encoding: "utf8" });
    assert.equal(compile.status, 0, compile.stderr);
    if (process.platform === "win32" && process.arch === "x64") {
      const installedMissing = () => ({ found: false });
      const result = formatVerilogSource(source, {}, { detector: installedMissing, filePath: path });
      assert.equal(result.ok, true, result.error);
      assert.equal(result.source, "bundled");
      assert.ok(result.text.includes(aligned.map((line) => "    " + line).join("\r\n")));
      assert.equal(formatVerilogSource(result.text, {}, { detector: installedMissing, filePath: path }).text, result.text);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const GROUPED_PORT_SOURCE = [
  "module hit_check (",
  "  input [3:0] x, y,",
  "  output [3:0] target",
  ");",
  "  assign target = x + y;",
  "endmodule",
  "module lab (",
  "  input clk, rst,",
  "  output VGA_HS, VGA_VS,",
  "  output alive",
  ");",
  "  assign VGA_HS = clk;",
  "  assign VGA_VS = rst;",
  "  assign alive = clk;",
  "endmodule",
  "",
].join("\n");

test("各格式化入口還原原稿同列的連接埠名稱，保留語元與混合換行", () => {
  const source = GROUPED_PORT_SOURCE.replace("module lab (\n", "module lab (\r\n");
  const split = (text) => text.replace("x, y,", "x,\n    y,")
    .replace("clk, rst,", "clk,\n    rst,").replace("VGA_HS, VGA_VS,", "VGA_HS,\n    VGA_VS,");
  for (const formatter of ["builtin", "verible-verilog-format", "verilog-format", "istyle"]) {
    const runner = (_command, args, input) => {
      if (args[0] === "-f") writeFileSync(args[1], split(readFileSync(args[1], "utf8")));
      return { status: 0, stdout: input ? split(input) : "" };
    };
    const settings = { formatter };
    const result = formatVerilogSource(source, settings, { runner });
    assert.equal(result.ok, true, result.error);
    assert.match(result.text, /x, y,\n/);
    assert.match(result.text, /clk, rst,\n/);
    assert.match(result.text, /VGA_HS, VGA_VS,\n/);
    assert.equal(result.text.replace(/\s/g, ""), source.replace(/\s/g, ""));
    assert.equal(result.text.match(/\r\n|\n/g).join(""), source.match(/\r\n|\n/g).join(""));
    assert.equal(formatVerilogSource(result.text, settings, { runner }).text, result.text);
  }
});

test("連接埠分組不跨越原有換行、註解或欄寬，且不修補格式化器改過的語元", () => {
  const source = GROUPED_PORT_SOURCE.replace("x, y,", "x, y, // 保留註解位置")
    .replace("VGA_HS, VGA_VS,", "VGA_HS,\n  VGA_VS,");
  const output = source.replace("x, y,", "x,\n    y,").replace("clk, rst,", "clk,\n    rst,");
  const settings = { formatter: "verible-verilog-format" };
  const runner = () => ({ status: 0, stdout: output });
  const formatted = formatVerilogSource(source, settings, { runner }).text;
  assert.match(formatted, /x,\n    y, \/\/ 保留註解位置/);
  assert.match(formatted, /input  clk, rst,\n  output VGA_HS,\n  VGA_VS,/);
  const limited = formatVerilogSource(source, { ...settings, formatterArguments: "--column_limit=12" }, { runner }).text;
  assert.match(limited, /clk,\n    rst,/);

  const changed = output.replace("rst,", "duplicate_rst,");
  assert.match(formatVerilogSource(source, settings, { runner: () => ({ status: 0, stdout: changed }) }).text, /clk,\n    duplicate_rst,/);
});

test("重算 reset 七行、宣告及具名連線的欄寬，範圍內仍保持冪等", () => {
  const names = ["sum1", "c1", "sum2", "square2", "abc2", "square3", "cube3"];
  const assignments = ["sum1    <= 0;", "c1    <= 0;", "sum2    <= 0;", "square2 <= 0;", "abc2 <= 0;", "square3 <= 0;", "cube3 <= 0;"];
  const lines = [
    "module top(input clk, reset);",
    "  logic     [7:0] sum1, c1, sum2;",
    "  logic [7:0]         square2, abc2, square3, cube3;",
    "  wire    a   = 0;",
    "  wire      longer = 0;",
    "  always @(posedge clk) begin",
    "    if (reset) begin",
    ...assignments.map((line) => "      " + line),
    "",
    "      c1    = 0;",
    "      sum1    = 0;",
    "      // 分開兩個群組",
    "      cube3     <= 1;",
    "    end",
    "  end",
    "  child u_child (",
    "    .a        (a),",
    "    .longer  (longer)",
    "  );",
    "endmodule",
    "module child(input a, longer);",
    "endmodule",
    "",
  ];
  const source = lines.join("\n");
  const expected = names.map((name) => "      " + name.padEnd(7) + " <= 0;").join("\n");
  const split = (_command, args, input) => {
    if (args[0] === "-f") return { status: 0 };
    return { status: 0, stdout: input };
  };
  for (const formatter of ["builtin", "verible-verilog-format", "verilog-format", "istyle"]) {
    const result = formatVerilogSource(source, { formatter }, { runner: split });
    assert.equal(result.ok, true, result.error);
    assert.ok(result.text.includes(expected), formatter);
    assert.match(result.text, /logic \[7:0\] sum1, c1, sum2;\n  logic \[7:0\] square2, abc2, square3, cube3;/);
    assert.match(result.text, /wire a      = 0;\n  wire longer = 0;/);
    assert.match(result.text, /\n\n      c1   = 0;\n      sum1 = 0;\n      \/\/ 分開兩個群組\n      cube3 <= 1;/);
    assert.match(result.text, /\.a     \(a\),\n    \.longer\(longer\)/);
    assert.equal(result.text.replace(/\s/g, ""), source.replace(/\s/g, ""));
    assert.equal(formatVerilogSource(result.text, { formatter }, { runner: split }).text, result.text);
  }
  const scope = { ranges: [[8, 14]], runner: split };
  const result = formatVerilogSource(source, { formatter: "verible-verilog-format" }, scope);
  assert.equal(result.text, source.replace(assignments.map((line) => "      " + line).join("\n"), expected));

  const dir = mkdtempSync(join(tmpdir(), "winc-align-rows-"));
  try {
    const path = join(dir, "rows.sv");
    const options = { detector: () => ({ found: false }), filePath: path };
    const real = formatVerilogSource(source, {}, options);
    assert.equal(real.ok, true, real.error);
    assert.ok(real.text.includes(expected));
    assert.equal(formatVerilogSource(real.text, {}, options).text, real.text);
    writeFileSync(path, real.text);
    const compile = spawnSync("iverilog", ["-g2012", "-tnull", path], { encoding: "utf8" });
    assert.equal(compile.status, 0, compile.stderr || compile.error?.message);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("真實 Verible 保留向量與純量連接埠分組，選取和 Git 模式只改目標行", {
  skip: process.platform !== "win32" || process.arch !== "x64",
}, () => {
  const root = mkdtempSync(join(tmpdir(), "winc-grouped-ports-"));
  const path = join(root, "grouped.sv");
  const options = { filePath: path, workspaceRoot: root, detector: () => ({ found: false }) };
  const git = (...args) => {
    const result = spawnSync("git", ["-c", "core.autocrlf=false", ...args], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
  };
  try {
    git("init", "-q");
    const before = GROUPED_PORT_SOURCE.replace("x, y,", "x, original_y,");
    writeFileSync(path, before);
    git("add", ".");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture");
    const full = formatVerilogSource(GROUPED_PORT_SOURCE, {}, options);
    assert.equal(full.ok, true, full.error);
    assert.equal(full.source, "bundled");
    assert.ok(full.text.startsWith("module hit_check (\n    input  [3:0] x, y,\n    output [3:0] target\n);"));
    assert.match(full.text, /    input  clk, rst,\n    output VGA_HS, VGA_VS,/);
    assert.equal(formatVerilogSource(full.text, {}, options).text, full.text);

    const selection = selectedLines({ start: { line: 2, column: 1 }, end: { line: 3, column: 1 } });
    const changed = gitChangedLineRanges(path, GROUPED_PORT_SOURCE);
    assert.deepEqual(changed, selection);
    for (const ranges of [selection, changed]) {
      const scoped = formatVerilogSource(GROUPED_PORT_SOURCE, {}, { ...options, ranges });
      assert.equal(scoped.ok, true, scoped.error);
      assert.equal(scoped.text, GROUPED_PORT_SOURCE.replace("  input [3:0]", "    input [3:0]"));
      assert.equal(scoped.edits.length, 1);
    }
    assert.equal(readFileSync(path, "utf8"), before);
    for (const [name, text] of [["original", GROUPED_PORT_SOURCE], ["formatted", full.text]]) {
      const fixture = join(root, name + ".sv");
      writeFileSync(fixture, text);
      const compiled = spawnSync("iverilog", ["-g2012", "-tnull", fixture], { encoding: "utf8" });
      assert.equal(compiled.status, 0, compiled.stderr || compiled.error?.message);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Git 變更行包含巢狀路徑的未儲存新增與修改，略過純刪除", () => {
  const dir = mkdtempSync(join(tmpdir(), "winc-formatter-git-"));
  try {
    const git = (...args) => {
      const result = spawnSync("git", ["-c", "core.autocrlf=false", ...args], { cwd: dir, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr || result.error?.message);
    };
    git("init", "-q");
    mkdirSync(join(dir, "nested folder"));
    const filePath = join(dir, "nested folder", "demo.sv");
    const previous = "module m;\nwire a=0;\nwire removed;\nendmodule\n";
    writeFileSync(filePath, previous);
    git("add", ".");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture");
    assert.deepEqual(gitChangedLineRanges(filePath, "module m;\nwire a=0;\nendmodule\n"), []);
    const edited = "module m;\nwire a=1;\nwire b=1;\nendmodule\n";
    assert.deepEqual(gitChangedLineRanges(filePath, edited), [[2, 3]]);
    assert.equal(readFileSync(filePath, "utf8"), previous);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("隨附 Windows x64 Verible 可用、遵從專案風格，且保留錯誤及選取區間外的內容", { skip: process.platform !== "win32" || process.arch !== "x64" }, () => {
  const binary = resolve("plugins/verilog/vendor/verible/verible-verilog-format.exe");
  assert.equal(createHash("sha256").update(readFileSync(binary)).digest("hex"), "1303582b81f08f6698144138cc137aa2f762ac8d84a2f61487601b923aa445e9");
  const dir = mkdtempSync(join(tmpdir(), "winc-verible-bundle-"));
  try {
    const filePath = join(dir, "design.sv");
    const file = join(dir, ".verible-format.flags");
    writeFileSync(file, "# Style\n--indentation_spaces=6\n--port_declarations_alignment=align\n--module_net_variable_alignment=align\n");
    const text = "module m;\nwire a=1'b0;\nwire wider = 1'b0;\nendmodule\n";
    writeFileSync(filePath, text);
    const detector = () => ({ found: false });
    const options = { filePath, workspaceRoot: dir, detector };
    const result = formatVerilogSource(text, { formatterArguments: "--indentation_spaces 4" }, options);
    assert.equal(result.ok, true, result.error);
    assert.equal(result.source, "bundled");
    assert.match(result.text, /^    wire\s+a\s+=/m);
    assert.equal(formatVerilogSource(result.text, { formatterArguments: "--indentation_spaces 4" }, options).text, result.text);
    const scoped = formatVerilogSource(text, {}, { ...options, ranges: [[2, 2]] });
    assert.equal(scoped.ok, true, scoped.error);
    assert.match(scoped.text, /^      wire a\s*=\s*1'b0;/m);
    assert.ok(scoped.text.includes("\nwire wider = 1'b0;\n"));
    const compiled = join(dir, "formatted.sv");
    writeFileSync(compiled, result.text);
    const compile = spawnSync("iverilog", ["-g2012", "-tnull", compiled], { encoding: "utf8" });
    assert.equal(compile.status, 0, compile.stderr || compile.error?.message);
    const broken = "module broken; initial if(\n";
    assert.deepEqual(formatVerilogSource(broken, {}, options).edits, []);
    writeFileSync(file, "--flagfile=other.flags\n");
    assert.match(formatVerilogSource(text, {}, options).error, /Unsupported Verible/);
    assert.equal(readFileSync(filePath, "utf8"), text);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
