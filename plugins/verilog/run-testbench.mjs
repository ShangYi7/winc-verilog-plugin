import { loadProject, PRECOMPILED_DUT } from "./project-settings.mjs";
import { decodeToolOutput, normalizeDiagnostics } from "./diagnostics.mjs";
import { detectProjectFacts, detectTool } from "./auto-detect.mjs";
import { iverilogSiblingLibraryArgs } from "./linter.mjs";
import { t } from "./i18n.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";

/**
 * 執行 Icarus 工具，保留 Winc 擷取檔案與行號所需的原始輸出。
 * @param {string} program 執行檔名稱
 * @param {string[]} args 逐項傳入的參數
 * @param {string} cwd 工具所在的工作目錄
 * @returns {number} 工具的結束碼
 */
function runTool(program, args, cwd, write) {
  const { command, found } = detectTool(program);
  if (!found) {
    write(`${program}: ${t("simulation.tool_missing")}\n`, true);
    return 1;
  }
  const result = spawnSync(command, args, {
    cwd,
    input: "",
    timeout: 30_000,
    maxBuffer: 1024 * 1024,
    killSignal: "SIGKILL",
    windowsHide: true,
  });
  const runtime = program === "vvp";
  const stdout = decodeToolOutput(result.stdout);
  const stderr = decodeToolOutput(result.stderr);
  if (stdout) write(normalizeDiagnostics(stdout, cwd, { runtime }), false);
  if (stderr) write(normalizeDiagnostics(stderr, cwd, { runtime }), true);
  if (result.error) {
    const message = {
      ENOENT: t("simulation.tool_missing"),
      ETIMEDOUT: t("simulation.timeout"),
      ENOBUFS: t("simulation.output_limit"),
    }[result.error.code] ?? result.error.message;
    write(`${program}: ${message}\n`, true);
  }
  return result.status ?? 1;
}

/**
 * 編譯並執行目前檔案的 testbench。
 * @param {string | undefined} sourcePath Winc 傳入的檔案絕對路徑
 * @returns {number} 編譯或模擬的結束碼
 */
export function runTestbench(sourcePath, write = (text, error) => (error ? process.stderr : process.stdout).write(text), mode = "run", workspaceRoot = "", stimulusDut = "") {
  if (!sourcePath || !isAbsolute(sourcePath) || ![".v", ".sv"].includes(extname(sourcePath).toLowerCase())) {
    write(`${t("simulation.open_saved")}\n`, true);
    return 1;
  }

  const projectSource = mode === "stimulus" && isAbsolute(stimulusDut) ? stimulusDut : sourcePath;
  const workingDirectory = dirname(projectSource);
  const project = loadProject(projectSource);
  const localList = join(workingDirectory, "iverilog.f");
  const relativeSource = workspaceRoot && isAbsolute(workspaceRoot) ? relative(workspaceRoot, projectSource) : "";
  const root = relativeSource && !isAbsolute(relativeSource) && relativeSource !== ".." && !relativeSource.startsWith(`..${sep}`) ? workspaceRoot : workingDirectory;
  const facts = project ? null : detectProjectFacts(root, projectSource);
  const rootList = join(root, "iverilog.f");
  const fileList = existsSync(localList) ? localList : facts?.filelists.includes(rootList) ? rootList : "";
  const compileDirectory = project ? dirname(project.path) : mode !== "check" && fileList ? dirname(fileList) : workingDirectory;
  const activeSource = realpathSync(sourcePath);
  const generated = mode === "stimulus" || sourcePath.endsWith(".winc-tb.sv");
  const dutSource = projectSource !== sourcePath ? projectSource
    : generated && sourcePath.endsWith(".winc-tb.sv") ? sourcePath.slice(0, -".winc-tb.sv".length) : "";
  const resolvedDut = dutSource && existsSync(dutSource) ? realpathSync(dutSource) : "";
  const sources = project ? [...project.sources] : [];
  // NOTE: 直接以命令列傳入待測模組並略過 `include，避免 Windows 非 UTF-8 環境下中文檔名 include 失敗。
  const precompiled = Boolean(resolvedDut);
  const options = project?.options ?? (facts?.includeDirs ?? []).flatMap((dir) => ["-I", dir]);
  const top = generated && mode !== "check" ? ["-s", "winc_stimulus_tb"]
    : mode === "check" && project?.top ? ["-s", project.top] : [];
  if (mode === "check") {
    // 有專案設定時檢查同一組來源，即使使用者正在編輯未列入的檔案。
    const checkArgs = project
      ? sources
      : [...(precompiled ? ["-D", PRECOMPILED_DUT, resolvedDut] : []), activeSource];
      const library = project ? [] : iverilogSiblingLibraryArgs(workingDirectory);
      return runTool("iverilog", ["-g2012", "-tnull", ...top, ...options, ...library, ...checkArgs], compileDirectory, write);
  }
  const dependencies = !project && fileList ? ["-f", fileList] : [];
  if (resolvedDut && !sources.includes(resolvedDut)) sources.push(resolvedDut);
  if (!sources.includes(activeSource)) sources.push(activeSource);
  const argumentsForProject = [...options, ...(precompiled ? ["-D", PRECOMPILED_DUT] : []), ...dependencies, ...sources];
  // 每次執行使用獨立目錄，避免同時模擬時互相覆蓋產物。
  const scratch = mkdtempSync(join(tmpdir(), "winc-verilog-"));
  try {
    const executable = join(scratch, "testbench.vvp");
    const compileStatus = runTool("iverilog", ["-g2012", ...top, "-o", executable, ...argumentsForProject], compileDirectory, write);
    if (compileStatus !== 0) return compileStatus;

    // -n 把 $stop 視為結束，避免背景指令停在互動提示。
    const status = runTool("vvp", ["-n", executable], workingDirectory, write);
    if (status === 0) write(`${t("simulation.finished", { file: basename(sourcePath) })}\n`, false);
    return status;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) try {
  process.exitCode = runTestbench(process.argv[2], undefined, process.argv[3] === "--check" ? "check" : process.argv[3] === "--stimulus" ? "stimulus" : "run", process.argv[4], process.argv[5]);
} catch (error) {
  process.stderr.write(`${t("simulation.error", { detail: error.message })}\n`);
  process.exitCode = 1;
}
