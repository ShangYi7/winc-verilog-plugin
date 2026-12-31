import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { parseSafeArgs } from "./linter.mjs";
import { resolveBestFormatter } from "./auto-detect.mjs";
import { alignVerilogConditionalAssignments, alignVerilogRows, formatVerilogBuiltin, trimVerilogLineEnds } from "./builtin-formatter.mjs";
import { t } from "./i18n.mjs";
import { formattedLineRanges, scopedFormatEdits } from "./formatter-scope.mjs";
import { preserveGroupedPorts } from "./formatter-ports.mjs";
import { veribleStyleArguments } from "./formatter-style.mjs";

const DEFAULT_COMMANDS = {
  "verible-verilog-format": "verible-verilog-format",
  "verilog-format": "verilog-format",
  istyle: "iStyle",
};

/** 恢復外部工具重寫的換行符號，並保留未選取行原有的尾端空白。 */
function keepLineEndings(original, formatted, ranges) {
  const before = original.split(/(\r\n|\n|\r)/);
  const after = formatted.split(/\r\n|\n|\r/);
  const hasFinalBreak = /[\r\n]$/.test(original);
  const formattedHasFinalBreak = /[\r\n]$/.test(formatted);
  if (hasFinalBreak && !formattedHasFinalBreak) after.push("");
  else if (!hasFinalBreak && formattedHasFinalBreak && after.length !== (before.length + 1) / 2) after.pop();
  const separators = new Set(before.filter((_, index) => index % 2 === 1));
  if (after.length !== (before.length + 1) / 2 && separators.size > 1) {
    // 行數改變時無法可靠地把混合換行配回原行；這次只清理行尾。
    return trimVerilogLineEnds(original, ranges);
  }
  const defaultBreak = separators.values().next().value ?? "\n";
  return after.map((line, index) => {
    const originalLine = before[index * 2];
    const ending = index < after.length - 1 ? (before[index * 2 + 1] ?? defaultBreak) : "";
    // Verible 可能全域清空行尾，即使指定了範圍。在行對得上時還原範圍外的空白。
    if (ranges && after.length === (before.length + 1) / 2 &&
        !ranges.some(([start, end]) => index + 1 >= start && index + 1 <= end) &&
        originalLine.replace(/[ \t\u3000]+$/, "") === line.replace(/[ \t\u3000]+$/, "")) {
      return originalLine + ending;
    }
    return line + ending;
  }).join("");
}

/**
 * 計算全文取代的 Winc `winc/format` 單一編輯區間。
 * @param {string} original 原始全文
 * @param {string} formatted 格式化後全文
 * @returns {Array<{ start: { line: number, column: number }, end: { line: number, column: number }, text: string }>}
 */
export function buildFullDocumentEdits(original, formatted) {
  if (original === formatted) return [];
  const lines = original.split(/\r\n|\r|\n/);
  const lastLine = lines.length;
  const lastCol = [...(lines[lastLine - 1] ?? "")].length + 1;
  return [{
    start: { line: 1, column: 1 },
    end: { line: lastLine, column: lastCol },
    text: formatted,
  }];
}

/** Winc 儲存時有更短的宿主時限，外掛仍以設定值限制子行程的執行時間。 */
export function formatterTimeoutMs(settings) {
  return Math.max(100, Math.min(15000, Math.trunc(Number(settings.formatterTimeout)) || 2500));
}

/**
 * 依據設定執行選定的格式化工具（verible-verilog-format / verilog-format / iStyle）。
 * @param {string} text 原始檔案內容
 * @param {object} [settings] 插件設定
 * @param {{ filePath?: string, workspaceRoot?: string, ranges?: number[][], editor?: { tabSize?: number, insertSpaces?: boolean }, runner?: Function }} [options] 執行選項
 * @returns {{ ok: boolean, formatter: string, text: string, edits: Array<object>, error?: string }}
 */
export function formatVerilogSource(text, settings = {}, options = {}) {
  const explicit = typeof settings.formatterPath === "string" ? settings.formatterPath.trim() : "";
  const effective = explicit && options.workspaceRoot && !isAbsolute(explicit) && /[\\/]/.test(explicit)
    ? { ...settings, formatterPath: resolve(options.workspaceRoot, explicit) } : settings;
  const selection = resolveBestFormatter(effective, options);
  const formatter = selection.id;
  const ranges = options.ranges;
  let columnLimit = 100;
  const success = (output) => {
    const tabSize = Math.max(1, Math.min(16, Math.trunc(Number(options.editor?.tabSize)) || 4));
    const grouped = preserveGroupedPorts(text, output, { ranges, columnLimit, tabSize });
    const cleaned = keepLineEndings(text, trimVerilogLineEnds(grouped, ranges), ranges);
    const outputRanges = formattedLineRanges(text, cleaned, ranges);
    const aligned = alignVerilogRows(cleaned, { ranges: outputRanges, columnLimit, tabSize });
    const formatted = effective.alignConditionalAssignments !== false
      ? alignVerilogConditionalAssignments(aligned, { ranges: outputRanges, columnLimit, tabSize }) : aligned;
    try {
      const scope = ranges ?? [[1, text.split(/\r\n|\r|\n/).length]];
      const edits = scopedFormatEdits(text, formatted, scope);
      return { ok: true, formatter, source: selection.source, text: formatted, edits };
    } catch (error) {
      // 全文模式可退回單一編輯；指定區間時不能犧牲未選取行來降低差異數量。
      if (!ranges) return { ok: true, formatter, source: selection.source, text: formatted, edits: buildFullDocumentEdits(text, formatted) };
      return { ok: false, formatter, text, edits: [], error: error.message };
    }
  };
  const builtin = () => {
    const indentSize = Number(effective.builtinIndentSize || options.editor?.tabSize) || 2;
    const useTabs = !effective.builtinIndentSize && options.editor?.insertSpaces === false;
    return success(formatVerilogBuiltin(text, { indentSize, useTabs, ranges }));
  };
  if (ranges?.length === 0) return success(text);
  if (formatter === "builtin") return builtin();
  if (ranges && formatter !== "verible-verilog-format") {
    // iStyle 與 verilog-format 沒有等價的行範圍，改用能保護未選取行的內建引擎。
    const result = formatVerilogSource(text, { ...effective, formatter: "builtin" }, options);
    return { ...result, source: "builtin" };
  }
  const defaultCmd = DEFAULT_COMMANDS[formatter];
  if (!defaultCmd) {
    return { ok: false, formatter, text, edits: [], error: t("tool.unsupported_formatter", { formatter }) };
  }
  const command = selection.command || defaultCmd;
  const failed = (res) => {
    const launchError = res.error && /^(ENOENT|EACCES|ENOEXEC|EINVAL|UNKNOWN)$/.test(res.error.code || res.error.message);
    if (selection.autoSelected && launchError) {
      const retry = formatVerilogSource(text, effective, {
        ...options, skipInstalled: true, skipBundled: selection.source === "bundled" || options.skipBundled,
      });
      return retry.ok ? { ...retry, fallbackFrom: formatter } : retry;
    }
    const detail = res.error?.message || String(res.stderr || "").trim() || String(res.status);
    return { ok: false, formatter, text, edits: [], error: t("tool.format_error", { formatter, detail }) };
  };
  if (!selection.found && !options.runner) return failed({ error: new Error(t("simulation.tool_missing")) });

  let extraArgs;
  try {
    extraArgs = formatter === "verible-verilog-format" ? veribleStyleArguments(effective, options) : parseSafeArgs(effective.formatterArguments);
    const columnFlag = extraArgs.find((flag) => /^--column_limit=\d+$/.test(flag));
    if (columnFlag) columnLimit = Number(columnFlag.split("=")[1]);
  } catch (err) {
    return { ok: false, formatter, text, edits: [], error: err.message };
  }

  const timeout = formatterTimeoutMs(effective);
  const input = trimVerilogLineEnds(text, ranges);
  const execFn = options.runner || ((cmd, args, input, cwd) => spawnSync(cmd, args, {
    input,
    cwd,
    encoding: "utf8",
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    shell: false,
  }));

  if (formatter === "verible-verilog-format") {
    const args = ["--failsafe_success=false", ...extraArgs];
    if (ranges) args.push(`--lines=${ranges.map(([start, end]) => `${start}-${end}`).join(",")}`);
    if (options.filePath) args.push(`--stdin_name=${options.filePath}`);
    const res = execFn(command, [...args, "-"], input, options.filePath ? dirname(options.filePath) : undefined);
    if (res.error || res.status !== 0) return failed(res);
    const formatted = String(res.stdout ?? "");
    if (text.trim() && !formatted.trim()) return failed({ stderr: t("tool.format_empty") });
    return success(formatted);
  }

  if (formatter === "istyle") {
    const args = [...extraArgs];
    const res = execFn(command, args, input, undefined);
    if (res.error || res.status !== 0) return failed(res);
    const formatted = String(res.stdout ?? "");
    if (text.trim() && !formatted.trim()) return failed({ stderr: t("tool.format_empty") });
    return success(formatted);
  }

  // verilog-format：採用暫存檔執行 `-f <tmp>`，避免直接改寫編輯器磁碟原檔；若路徑指向 .jar 則自動透過 java -jar 執行
  let tempDir;
  try {
    tempDir = mkdtempSync(join(tmpdir(), "winc-vfmt-"));
    const ext = extname(options.filePath || "") || ".v";
    const tmpFile = join(tempDir, basename(options.filePath || `buffer${ext}`));
    writeFileSync(tmpFile, input, "utf8");
    const isJar = /\.jar$/i.test(command);
    const actualCmd = isJar ? "java" : command;
    const args = isJar
      ? ["-jar", command, "-f", tmpFile, ...extraArgs]
      : ["-f", tmpFile, ...extraArgs];
    const res = execFn(actualCmd, args, undefined, tempDir);
    if (res.error || res.status !== 0) return failed(res);
    const formatted = readFileSync(tmpFile, "utf8");
    return success(formatted);
  } catch (error) {
    return failed({ error });
  } finally {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  }
}
