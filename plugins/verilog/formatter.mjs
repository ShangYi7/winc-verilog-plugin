import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { parseSafeArgs } from "./linter.mjs";

const DEFAULT_COMMANDS = {
  "verible-verilog-format": "verible-verilog-format",
  "verilog-format": "verilog-format",
  istyle: "iStyle",
};

/**
 * 計算全文取代的 Winc `winc/format` 單一編輯區間。
 * @param {string} original 原始全文
 * @param {string} formatted 格式化後全文
 * @returns {Array<{ start: { line: number, column: number }, end: { line: number, column: number }, text: string }>}
 */
export function buildFullDocumentEdits(original, formatted) {
  if (original === formatted) return [];
  const lines = original.split(/\r?\n/);
  const lastLine = lines.length;
  const lastCol = [...(lines[lastLine - 1] ?? "")].length + 1;
  return [{
    start: { line: 1, column: 1 },
    end: { line: lastLine, column: lastCol },
    text: formatted,
  }];
}

/**
 * 依據設定執行選定的格式化工具（verible-verilog-format / verilog-format / iStyle）。
 * @param {string} text 原始檔案內容
 * @param {object} [settings] 插件設定
 * @param {{ filePath?: string, runner?: Function }} [options] 執行選項（runner 供測試注入模擬）
 * @returns {{ ok: boolean, formatter: string, text: string, edits: Array<object>, error?: string }}
 */
export function formatVerilogSource(text, settings = {}, options = {}) {
  const formatter = String(settings.formatter || "verible-verilog-format").toLowerCase();
  const defaultCmd = DEFAULT_COMMANDS[formatter];
  if (!defaultCmd) {
    return { ok: false, formatter, text, edits: [], error: `不支援的格式化工具：${formatter}` };
  }

  let extraArgs;
  try {
    extraArgs = parseSafeArgs(settings.formatterArguments);
  } catch (err) {
    return { ok: false, formatter, text, edits: [], error: err.message };
  }

  const command = (typeof settings.formatterPath === "string" && settings.formatterPath.trim()) || defaultCmd;
  const execFn = options.runner || ((cmd, args, input, cwd) => spawnSync(cmd, args, {
    input,
    cwd,
    encoding: "utf8",
    timeout: 15000,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    shell: false,
  }));

  if (formatter === "verible-verilog-format") {
    const args = ["--failsafe_success=false", ...extraArgs, "-"];
    const res = execFn(command, args, text, undefined);
    if (res.error) {
      return { ok: false, formatter, text, edits: [], error: `無法執行 ${command}：${res.error.message}` };
    }
    if (res.status !== 0) {
      return { ok: false, formatter, text, edits: [], error: (res.stderr || `格式化失敗（exit ${res.status}）`).trim() };
    }
    const formatted = String(res.stdout ?? "");
    return { ok: true, formatter, text: formatted, edits: buildFullDocumentEdits(text, formatted) };
  }

  if (formatter === "istyle") {
    const args = [...extraArgs];
    const res = execFn(command, args, text, undefined);
    if (res.error) {
      return { ok: false, formatter, text, edits: [], error: `無法執行 ${command}：${res.error.message}` };
    }
    if (res.status !== 0) {
      return { ok: false, formatter, text, edits: [], error: (res.stderr || `iStyle 格式化失敗（exit ${res.status}）`).trim() };
    }
    const formatted = String(res.stdout ?? "");
    return { ok: true, formatter, text: formatted, edits: buildFullDocumentEdits(text, formatted) };
  }

  // verilog-format：採用暫存檔執行 `-f <tmp>`，避免直接改寫編輯器磁碟原檔；若路徑指向 .jar 則自動透過 java -jar 執行
  const tempDir = mkdtempSync(join(tmpdir(), "winc-vfmt-"));
  const ext = extname(options.filePath || "") || ".v";
  const tmpFile = join(tempDir, basename(options.filePath || `buffer${ext}`));
  try {
    writeFileSync(tmpFile, text, "utf8");
    const isJar = /\.jar$/i.test(command);
    const actualCmd = isJar ? "java" : command;
    const args = isJar
      ? ["-jar", command, "-f", tmpFile, ...extraArgs]
      : ["-f", tmpFile, ...extraArgs];
    const res = execFn(actualCmd, args, undefined, tempDir);
    if (res.error) {
      return { ok: false, formatter, text, edits: [], error: `無法執行 ${actualCmd}：${res.error.message}` };
    }
    if (res.status !== 0) {
      return { ok: false, formatter, text, edits: [], error: (res.stderr || `verilog-format 失敗（exit ${res.status}）`).trim() };
    }
    const formatted = readFileSync(tmpFile, "utf8");
    return { ok: true, formatter, text: formatted, edits: buildFullDocumentEdits(text, formatted) };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}
