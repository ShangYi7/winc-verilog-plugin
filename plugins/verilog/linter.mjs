import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeToolOutput } from "./diagnostics.mjs";
import { parseConfiguredMacros } from "./preprocessor.mjs";
import { loadProject } from "./project-settings.mjs";
import { detectProjectFacts, resolveBestLinter } from "./auto-detect.mjs";
import { t } from "./i18n.mjs";

const UNSAFE_ARG_RE = /[;&|`$\r\n\0<>]/;
const BATCH_PATH = /^[\p{L}\p{M}\p{N} ._:\\/,+@=()\-]+$/u;
const BATCH_ARG = /^[\p{L}\p{M}\p{N} ._:\\/,+@=\-]*$/u;
const syntaxBinary = fileURLToPath(new URL("./vendor/verible/verible-verilog-syntax.exe", import.meta.url));
const sourceKey = (path) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);

/** 執行 Windows 批次啟動器。批次檔可能再次展開參數，所以可傳遞的字元須比原生命令更保守。 */
function launchWindowsBatch(command, args, cwd, spawnOptions) {
  const script = resolve(command);
  const unsafe = !BATCH_PATH.test(script) ? script : args.find((arg) => !BATCH_ARG.test(arg) || arg.endsWith("\\"));
  if (unsafe !== undefined) throw new Error(t("tool.batch_unsafe", { value: unsafe }));

  const systemRoot = process.env.SystemRoot;
  if (!systemRoot || !isAbsolute(systemRoot)) throw new Error(t("tool.batch_no_shell"));
  const cmd = join(systemRoot, "System32", "cmd.exe");
  const invocation = `"${[script, ...args].map((arg) => `"${arg}"`).join(" ")}"`;
  if (invocation.length > 8000) throw new Error(t("tool.batch_too_long"));
  // /s 移除最外層引號，保留每個值的引號。關閉 AutoRun 與延遲展開。
  return spawnSync(cmd, ["/d", "/v:off", "/s", "/c", invocation], { ...spawnOptions, cwd, windowsVerbatimArguments: true });
}

/**
 * 安全解析使用者提供的額外命令列參數（不經由 shell，拒絕危險字元）。
 * @param {string | string[] | null | undefined} raw 參數字串或陣列
 * @returns {string[]} 驗證過的安全參數陣列
 */
export function parseSafeArgs(raw) {
  if (!raw) return [];
  const tokens = Array.isArray(raw)
    ? raw.map((x) => String(x))
    : (String(raw).match(/(?:"[^"]*"|'[^']*'|\S+)/g) || []).map((t) =>
      (t.startsWith("\"") && t.endsWith("\"")) || (t.startsWith("'") && t.endsWith("'"))
        ? t.slice(1, -1)
        : t,
    );
  const safe = [];
  for (const tok of tokens) {
    const trimmed = tok.trim();
    if (!trimmed) continue;
    if (UNSAFE_ARG_RE.test(trimmed)) {
      throw new Error(t("tool.unsafe_args", { argument: trimmed }));
    }
    safe.push(trimmed);
  }
  return safe;
}

/**
 * 合併設定與專案檔中的 include 搜尋路徑與巨集定義。
 * @param {string} filePath 目標 HDL 檔案絕對路徑
 * @param {object} [settings] 插件設定
 * @param {string} [workspaceRoot] 工作區根目錄
 * @returns {{ includeDirs: string[], defines: string[], projectSources: string[] }}
 */
export function resolveLintContext(filePath, settings = {}, workspaceRoot = "") {
  const baseDir = workspaceRoot || dirname(filePath);
  const includeSet = new Set([dirname(filePath)]);
  const defineMap = new Map();
  let projectSources = [];
  let hasProjectSettings = false;

  try {
    const project = loadProject(filePath);
    if (project) {
      hasProjectSettings = true;
      projectSources = project.sources || [];
      for (let i = 0; i < (project.options?.length ?? 0) - 1; i += 2) {
        if (project.options[i] === "-I") includeSet.add(project.options[i + 1]);
        else if (project.options[i] === "-D") {
          const spec = project.options[i + 1];
          const eq = spec.indexOf("=");
          if (eq >= 0) defineMap.set(spec.slice(0, eq), spec.slice(eq + 1));
          else defineMap.set(spec, null);
        }
      }
    }
  } catch {
    // 專案設定無效時仍允許單檔 lint
  }

  if (typeof settings.includeDirs === "string" && settings.includeDirs.trim()) {
    for (const part of settings.includeDirs.split(/[,;\r\n]+/)) {
      const p = part.trim();
      if (!p) continue;
      const candidate = isAbsolute(p) ? p : resolve(baseDir, p);
      if (statSync(candidate, { throwIfNoEntry: false })?.isDirectory()) {
        includeSet.add(candidate);
      }
    }
  } else if (!hasProjectSettings) {
    for (const dir of detectProjectFacts(workspaceRoot || baseDir, filePath).includeDirs) includeSet.add(dir);
  }

  for (const name of parseConfiguredMacros(settings.defines)) {
    if (!defineMap.has(name)) defineMap.set(name, null);
  }

  const defines = [...defineMap.entries()].map(([k, v]) => (v === null ? k : `${k}=${v}`));
  return { includeDirs: [...includeSet], defines, projectSources };
}

/** 讓 Icarus 按模組名稱載入同層的來源，避免把無關的測試平台加入編譯。 */
export function iverilogSiblingLibraryArgs(fileDir) {
  return ["-y", fileDir, "-Y", ".sv", "-Y", ".vl", "-Y", ".svp", "-Y", ".verilog"];
}

/**
 * 依據所選 Linter 建立命令、參數與工作目錄（xvlog / modelsim 自動配置暫存目錄）。
 * @param {"iverilog" | "verilator" | "modelsim" | "xvlog" | "slang" | "verible"} linter Linter 名稱
 * @param {string} filePath 目標檔案絕對路徑
 * @param {{ includeDirs?: string[], defines?: string[], extraArgs?: string[], tempDir?: string }} [ctx] 情境
 * @returns {{ command: string, args: string[], cwd: string }}
 */
export function buildLinterCommand(linter, filePath, ctx = {}) {
  const includeDirs = ctx.includeDirs || [];
  const defines = ctx.defines || [];
  const extraArgs = ctx.extraArgs || [];
  const isSv = /\.(sv|svh|svp)$/i.test(extname(filePath));
  const fileDir = dirname(filePath);

  if (linter === "iverilog") {
    return {
      command: "iverilog",
      args: [
        "-g2012",
        "-tnull",
        ...includeDirs.flatMap((d) => ["-I", d]),
        ...defines.flatMap((d) => ["-D", d]),
        ...extraArgs,
        ...(ctx.libraryDir ? iverilogSiblingLibraryArgs(ctx.libraryDir) : []),
        filePath,
      ],
      cwd: fileDir,
    };
  }

  if (linter === "verilator") {
    return {
      command: "verilator",
      args: [
        "--lint-only",
        "-Wall",
        ...includeDirs.map((d) => `-I${d}`),
        ...defines.map((d) => `-D${d}`),
        ...extraArgs,
        filePath,
      ],
      cwd: fileDir,
    };
  }

  if (linter === "modelsim") {
    const workDir = ctx.tempDir ? join(ctx.tempDir, "work") : "work";
    return {
      command: "vlog",
      args: [
        "-nologo",
        "-lint",
        ...(isSv ? ["-sv"] : []),
        "-work",
        workDir,
        ...includeDirs.map((d) => `+incdir+${d}`),
        ...defines.map((d) => `+define+${d}`),
        ...extraArgs,
        filePath,
      ],
      cwd: ctx.tempDir || fileDir,
    };
  }

  if (linter === "xvlog") {
    const logPath = ctx.tempDir ? join(ctx.tempDir, "xvlog.log") : "xvlog.log";
    return {
      command: "xvlog",
      args: [
        "--nolog",
        ...(isSv ? ["--sv"] : []),
        "--log",
        logPath,
        ...includeDirs.flatMap((d) => ["-i", d]),
        ...defines.flatMap((d) => ["-d", d]),
        ...extraArgs,
        filePath,
      ],
      cwd: ctx.tempDir || fileDir,
    };
  }

  if (linter === "slang") {
    return {
      command: "slang",
      args: [
        "--lint-only",
        ...includeDirs.flatMap((d) => ["-I", d]),
        ...defines.flatMap((d) => ["-D", d]),
        ...extraArgs,
        filePath,
      ],
      cwd: fileDir,
    };
  }

  if (linter === "verible") {
    return {
      command: "verible-verilog-lint",
      args: [...extraArgs, filePath],
      cwd: fileDir,
    };
  }

  throw new Error(t("tool.unsupported_linter", { linter }));
}

function makeDiag(path, line, column, severity, message, code = "") {
  const ln = Math.max(1, Number(line) || 1);
  const col = Math.max(1, Number(column) || 1);
  const item = {
    start: { line: ln, column: col },
    end: { line: ln, column: col + 1 },
    severity,
    message: String(message || "").trim(),
  };
  if (code) item.code = code;
  return { path, item };
}

/**
 * 將各家 Linter 的原始輸出解析成標準診斷陣列。
 * @param {string} linter Linter 類型
 * @param {string} output 工具 stdout + stderr 文字
 * @param {string} defaultFile 預設檔案路徑
 * @param {string} [cwd] 工作目錄
 * @returns {Array<{ path: string, item: object }>}
 */
export function parseLinterOutput(linter, output, defaultFile, cwd = dirname(defaultFile)) {
  const results = [];
  const lines = String(output || "").split(/\r?\n/);

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (linter === "iverilog") {
      // 格式：file.v:12: syntax error / file.v:12: error: ... / file.v:12: warning: ...
      const m = /^(.+?\.(?:v|sv|vh|svh|vl|svp|vams|va|verilog)):(\d+)(?::(\d+))?:\s*(.+)$/i.exec(line);
      if (!m) continue;
      const [, f, ln, col, msg] = m;
      if (msg.startsWith(":")) continue;
      const sev = /^warning:/i.test(msg) ? "warning" : "error";
      results.push(makeDiag(resolve(cwd, f), ln, col || 1, sev, msg));
      continue;
    }

    if (linter === "verilator") {
      // 格式：%Warning-WIDTH: file.sv:10:5: Operator ... 或 %Error: file.sv:10:5: ...
      const m = /^%(Error|Warning)(?:-([A-Z0-9_]+))?:\s*(.+?):(\d+)(?::(\d+))?:\s*(.+)$/.exec(line);
      if (!m) continue;
      const [, kind, code, f, ln, col, msg] = m;
      const sev = kind === "Warning" ? "warning" : "error";
      results.push(makeDiag(resolve(cwd, f), ln, col || 1, sev, msg, code || ""));
      continue;
    }

    if (linter === "modelsim") {
      // 格式：** Error: (vlog-13069) file.sv(12): near ";": syntax error
      // 或 ** Warning: file.sv(15): ...
      const m = /^\*\*\s*(Error|Warning|Note)(?:\s*\([^)]*\))?:\s*(?:\(([^)]+)\)\s*)?(.+?)\((\d+)\):\s*(.+)$/i.exec(line);
      if (!m) continue;
      const [, kind, code, f, ln, msg] = m;
      const sev = /warn/i.test(kind) ? "warning" : /note/i.test(kind) ? "info" : "error";
      results.push(makeDiag(resolve(cwd, f), ln, 1, sev, msg, code || ""));
      continue;
    }

    if (linter === "xvlog") {
      // 格式：ERROR: [VRFC 10-4982] syntax error near 'endmodule' [C:/proj/dut.sv:8]
      const m = /^(ERROR|WARNING|CRITICAL WARNING|INFO):\s*\[([^\]]+)\]\s*(.+?)\s*\[(.+?):(\d+)\]\s*$/i.exec(line);
      if (!m) continue;
      const [, kind, code, msg, f, ln] = m;
      const sev = /error/i.test(kind) ? "error" : /warn/i.test(kind) ? "warning" : "info";
      results.push(makeDiag(resolve(cwd, f), ln, 1, sev, msg, code));
      continue;
    }

    if (linter === "slang") {
      // 格式：file.sv:10:5: error: undeclared identifier 'x' [-Wundeclared]
      const m = /^(.+?):(\d+):(\d+):\s*(error|warning|note):\s*(.+?)(?:\s+\[([^\]]+)\])?$/i.exec(line);
      if (!m) continue;
      const [, f, ln, col, kind, msg, code] = m;
      const sev = kind.toLowerCase() === "warning" ? "warning" : kind.toLowerCase() === "note" ? "info" : "error";
      results.push(makeDiag(resolve(cwd, f), ln, col, sev, msg, code || ""));
      continue;
    }

    if (linter === "verible") {
      // 格式：file.sv:12:3: Line length exceeds max: 100 [line-length]
      const m = /^(.+?):(\d+):(\d+)(?:-\d+)?:\s*(.+?)(?:\s+\[([^\]]+)\])?$/.exec(line);
      if (!m) continue;
      const [, f, ln, col, msg, code] = m;
      const sev = /syntax error/i.test(msg) ? "error" : "warning";
      results.push(makeDiag(resolve(cwd, f), ln, col, sev, msg, code || ""));
    }
  }

  return results;
}

/**
 * 將解析出的診斷群組為 Winc `winc/setDiagnostics` 的 `files` 陣列格式。
 * @param {Array<{ path: string, item: object }>} entries 診斷清單
 * @param {string} targetFile 目標檔案路徑（即使 0 錯誤也會放空 items 以清除舊診斷）
 * @param {number | undefined} [revision] 文件修訂號
 * @returns {Array<{ path: string, revision?: number, items: object[] }>}
 */
export function groupDiagnosticsForWinc(entries, targetFile, revision) {
  const byFile = new Map();
  const normTarget = resolve(targetFile);
  byFile.set(normTarget, []);

  for (const entry of entries) {
    const p = resolve(entry.path);
    if (!byFile.has(p)) byFile.set(p, []);
    byFile.get(p).push(entry.item);
  }

  return [...byFile.entries()].slice(0, 100).map(([path, items]) => {
    const obj = { path, items: items.slice(0, 500) };
    if (path === normTarget && typeof revision === "number") obj.revision = revision;
    return obj;
  });
}

/** 將一般來源清單展開成真實路徑，才能把其中的磁碟原稿換成未儲存版本。 */
function liveSources(filePath, ctx, args, linter, workspaceRoot) {
  const fileDir = dirname(filePath);
  const sources = new Map();
  const addSource = (path) => sources.set(sourceKey(path), path);
  for (const source of ctx.projectSources) addSource(source);
  const lists = [];
  const lintFlags = [];
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (["-f", "-F", "-c"].includes(flag) && args[i + 1] && !args[i + 1].startsWith("-")) {
      lists.push({ path: resolve(fileDir, args[++i]), relativeToList: flag === "-F" });
    } else if (flag === "-D" && /^\w[\w=+'-]*$/.test(args[i + 1] ?? "")) {
      ctx.defines.push(args[++i]);
    } else if (/^-D\w[\w=+'-]*$/.test(flag)) {
      ctx.defines.push(flag.slice(2));
    } else if (flag === "-I" && args[i + 1] && !args[i + 1].startsWith("-")) {
      ctx.includeDirs.push(resolve(fileDir, args[++i]));
    } else if (/^-I[^-].*$/.test(flag)) {
      ctx.includeDirs.push(resolve(fileDir, flag.slice(2)));
    } else if (["iverilog", "verilator", "slang"].includes(linter) && /^-W[\w-]+$/.test(flag)) {
      lintFlags.push(flag);
    } else if (linter === "verilator" && ["--timing", "--no-timing"].includes(flag)) {
      lintFlags.push(flag);
    } else {
      // 只處理可轉換的參數，以免重複編譯原稿或在打字時產生工具輸出檔。
      throw new Error(t("tool.live_lint_args"));
    }
  }
  if (!lists.length && !sources.size && linter === "iverilog") {
    const list = [join(fileDir, "iverilog.f"), workspaceRoot && join(workspaceRoot, "iverilog.f")].find((path) => path && existsSync(path));
    if (list) lists.push({ path: list, relativeToList: true });
  }
  for (const { path, relativeToList } of lists) {
    const base = relativeToList ? dirname(path) : fileDir;
    if (!statSync(path, { throwIfNoEntry: false })?.isFile() || statSync(path).size > 128 * 1024) {
      throw new Error(t("tool.live_lint_filelist"));
    }
    for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || /^(?:#|\/\/)/.test(line)) continue;
      const source = line.replace(/^"(.*)"$/, "$1");
      if (/^[^+\-][^"$%*?]*\.(?:sv|v|vl|svp|svh|vh|verilog)$/i.test(source)) {
        addSource(resolve(base, source));
      } else if (line.startsWith("+incdir+") && !/[$%]/.test(line)) {
        ctx.includeDirs.push(...line.slice(8).split("+").filter(Boolean).map((part) => resolve(base, part)));
      } else if (/^\+define\+\w[\w=+'-]*$/.test(line)) {
        ctx.defines.push(...line.slice(8).split("+"));
      } else {
        throw new Error(t("tool.live_lint_filelist"));
      }
    }
  }
  // 保留原本在來源清單中的位置，因為巨集和套件可能依賴載入順序。
  const useSiblingLibrary = !sources.size && !lists.length;
  if (!sources.has(sourceKey(filePath))) addSource(filePath);
  return { sources: [...sources.values()], lintFlags, useSiblingLibrary };
}

/** 隨附工具只做單檔語法檢查，直接從標準輸入讀取，避免建立磁碟副本。 */
function runBundledSyntax(filePath, options) {
  const result = spawnSync(syntaxBinary, ["--error_limit=20", "-"], {
    input: options.text, windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024,
  });
  if (result.error) throw result.error;
  const rawOutput = [decodeToolOutput(result.stdout), decodeToolOutput(result.stderr)].join("\n");
  const entries = [];
  for (const line of rawOutput.split(/\r?\n/)) {
    const match = /^-:(\d+):(\d+)(?:-\d+)?:\s*(.*)$/.exec(line);
    if (match && !/unexpected EOF/i.test(match[3])) {
      entries.push(makeDiag(filePath, match[1], match[2], "error", match[3]));
    }
  }
  return { ok: true, linter: "verible-syntax", files: groupDiagnosticsForWinc(entries, filePath, options.revision), rawOutput, tempCleaned: true };
}

/**
 * 對單一檔案執行指定 Linter 並回傳 Winc 診斷載荷。
 * @param {string} filePath 檔案絕對路徑
 * @param {object} [settings] 插件設定
 * @param {{ workspaceRoot?: string, revision?: number, runner?: Function }} [options] 執行選項（runner 供測試注入模擬）
 * @returns {{ ok: boolean, linter: string, files: object[], rawOutput: string, error?: string, tempCleaned: boolean }}
 */
export function runLinter(filePath, settings = {}, options = {}) {
  const selected = resolveBestLinter(settings, options);
  const linter = selected.id;
  const live = typeof options.text === "string";
  if (live && !selected.found && !options.runner && selected.autoSelected &&
      process.platform === "win32" && process.arch === "x64" && existsSync(syntaxBinary)) {
    try {
      return runBundledSyntax(filePath, options);
    } catch {
      return { ok: false, missing: true, linter, files: [] };
    }
  }
  if (selected.wslRequested && !selected.inWsl) {
    return { ok: false, linter, files: [], rawOutput: "", error: t("tool.wsl_missing", { linter }), tempCleaned: true };
  }
  if (linter === "none") {
    return {
      ok: true,
      missing: selected.source === "missing",
      linter: "none",
      files: groupDiagnosticsForWinc([], filePath, options.revision),
      rawOutput: "",
      tempCleaned: true,
    };
  }
  if (!selected.found && !options.runner) {
    return { ok: false, missing: true, linter, files: [], rawOutput: "", error: t("tool.lint_error", { command: selected.command, detail: t("simulation.tool_missing") }), tempCleaned: true };
  }

  let extraArgs;
  try {
    extraArgs = parseSafeArgs(settings.linterArguments);
  } catch (err) {
    return { ok: false, linter, files: [], rawOutput: "", error: err.message, tempCleaned: true };
  }

  const ctx = resolveLintContext(filePath, settings, options.workspaceRoot || "");
  const needsTemp = live || linter === "xvlog" || linter === "modelsim";
  const tempDir = needsTemp ? mkdtempSync(join(tmpdir(), `winc-${linter}-`)) : undefined;
  let tempCleaned = !needsTemp;

  try {
    const spawnOptions = {
      timeout: live ? 5000 : 20000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
      shell: false,
    };
    const deadline = Date.now() + spawnOptions.timeout;
    const execFn = options.runner || ((cmd, args, cwd) => {
      const timeout = live ? deadline - Date.now() : spawnOptions.timeout;
      if (timeout <= 0) return { error: new Error(t("tool.live_lint_timeout")) };
      const invocation = { ...spawnOptions, timeout };
      return process.platform === "win32" && /\.(cmd|bat)$/i.test(cmd)
        ? launchWindowsBatch(cmd, args, cwd, invocation)
        : spawnSync(cmd, args, { ...invocation, cwd });
    });
    let source = filePath;
    let includeDirs = ctx.includeDirs;
    let liveContext;
    if (live) {
      liveContext = liveSources(filePath, ctx, extraArgs, linter, options.workspaceRoot);
      source = join(tempDir, basename(filePath));
      writeFileSync(source, options.text, { encoding: "utf8", flag: "wx", mode: 0o600 });
    }
    const wslArgs = selected.wslDistro ? ["--distribution", selected.wslDistro] : [];
    const hostPaths = new Map();
    if (selected.inWsl) {
      // 只轉換外掛產生的路徑。使用者自行指定的工具參數已是目標環境的語法。
      const linuxPath = (path) => {
        const result = execFn("wsl", [...wslArgs, "--exec", "wslpath", "-a", "-u", path], dirname(filePath));
        const converted = decodeToolOutput(result.stdout).trim();
        if (result.error || result.status !== 0 || !converted.startsWith("/")) throw new Error(t("tool.wsl_path", { path }));
        hostPaths.set(converted, path);
        return converted;
      };
      source = linuxPath(source);
      includeDirs = includeDirs.map(linuxPath);
    }
    const useSiblingLibrary = liveContext?.useSiblingLibrary ??
      (!ctx.projectSources.length && !extraArgs.some((arg) => /^-[fcF]/.test(arg)));
    // 即時檢查的主檔在暫存目錄，模組庫仍必須指向原始來源的資料夾。
    const libraryDir = linter === "iverilog" && useSiblingLibrary ? dirname(filePath) : undefined;
    const spec = buildLinterCommand(linter, source, {
      includeDirs, defines: ctx.defines, extraArgs: liveContext?.lintFlags ?? extraArgs, tempDir, libraryDir,
    });
    if (live && linter !== "verible") {
      spec.args.splice(-1, 1, ...liveContext.sources.map((path) => sourceKey(path) === sourceKey(filePath)
        ? source : selected.inWsl ? linuxPath(path) : path));
    }
    const command = options.runner && !options.detector && !settings.linterPath ? spec.command : (selected.command || spec.command);
    // 商用工具可能寫入工作資料。來源、標頭與清單已轉為絕對路徑，行程可留在暫存目錄。
    const useOriginalDirectory = selected.inWsl || (live && linter !== "modelsim" && linter !== "xvlog");
    const hostCwd = useOriginalDirectory ? dirname(filePath) : spec.cwd;
    const res = selected.inWsl
      ? execFn("wsl", [...wslArgs, "--exec", selected.command, ...spec.args], hostCwd)
      : execFn(command, spec.args, hostCwd);
    if (res.error) {
      return {
        ok: false,
        linter,
        files: [],
        rawOutput: "",
        error: t("tool.lint_error", { command, detail: res.error.message }),
        tempCleaned: false,
      };
    }
    let combined = `${decodeToolOutput(res.stdout)}\n${decodeToolOutput(res.stderr)}`.trim();
    for (const [linux, host] of hostPaths) combined = combined.replaceAll(linux, host);
    let parsed = parseLinterOutput(linter, combined, filePath, hostCwd);
    if (live) {
      const temporaryPath = join(tempDir, basename(filePath));
      // 只發布正在編輯的檔案，避免蓋掉標頭檔或其他開啟文件自己的診斷。
      parsed = parsed.filter(({ path }) => sourceKey(path) === sourceKey(temporaryPath))
        .map(({ item }) => ({ path: filePath, item: { ...item, message: item.message.replaceAll(temporaryPath, filePath) } }));
    }
    return {
      ok: true,
      linter,
      files: groupDiagnosticsForWinc(parsed, filePath, options.revision),
      rawOutput: combined,
      tempCleaned: true,
    };
  } catch (error) {
    return { ok: false, linter, files: [], rawOutput: "", error: error.message, tempCleaned: true };
  } finally {
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempCleaned = true;
    }
  }
}
