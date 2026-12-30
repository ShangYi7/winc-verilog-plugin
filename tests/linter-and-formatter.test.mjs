import test from "node:test";
import assert from "node:assert/strict";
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

setLocale("en-US");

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

test("內建格式化只修改行首縮排，重複執行結果一致", () => {
  const source = "module demo (\r\ninput x,\noutput y\r\n);\nwire \\a(if) ;\nassign y = x; // 保留空白  \n/* 圖示\n  +----+  \n*/\r\nendmodule\r\n";
  const missing = (id) => ({ command: id, source: "missing", found: false });
  const result = formatVerilogSource(source, { formatter: "auto" }, { detector: missing, runner: () => assert.fail("內建格式化不應啟動任何工具") });
  assert.equal(result.formatter, "builtin");
  assert.equal(result.text, "module demo (\r\n    input x,\n    output y\r\n  );\n  wire \\a(if) ;\n  assign y = x; // 保留空白  \n  /* 圖示\n  +----+  \n*/\r\nendmodule\r\n");
  assert.deepEqual(formatVerilogSource(result.text, { formatter: "builtin" }).edits, []);
  const macro = "`define STR(x) `\"x`\"\nmodule demo;\ninitial $display(`STR(\n  1));\nendmodule\n";
  assert.equal(formatVerilogSource(macro, { formatter: "builtin" }).text, macro);
});

test("格式化自動選擇順序、顯式設定優先，以及工具啟動失敗時回落", () => {
  const present = new Set(["verible-format", "verilog-format", "istyle"]);
  const detector = (id) => ({ command: id, source: "PATH", found: present.has(id) });
  const source = "module m;\nwire a;\nendmodule\n";
  assert.equal(formatVerilogSource(source, {}, { detector, runner: (command) => {
    assert.equal(command, "verible-format");
    return { error: new Error("ENOENT") };
  } }).fallbackFrom, "verible-verilog-format");
  assert.equal(formatVerilogSource(source, { formatterPath: "C:/tools/iStyle.exe" }, { runner: (command) => {
    assert.equal(command, "C:/tools/iStyle.exe");
    return { status: 0, stdout: source };
  } }).formatter, "istyle");
});
