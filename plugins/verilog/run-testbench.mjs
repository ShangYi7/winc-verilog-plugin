import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join } from "node:path";

/**
 * 執行 Icarus 工具，保留 Winc 擷取檔案與行號所需的原始輸出。
 * @param {string} program 執行檔名稱
 * @param {string[]} args 逐項傳入的參數
 * @param {string} cwd 工具所在的工作目錄
 * @returns {number} 工具的結束碼
 */
function runTool(program, args, cwd) {
  const result = spawnSync(program, args, {
    cwd,
    encoding: "utf8",
    input: "",
    timeout: 30_000,
    maxBuffer: 1024 * 1024,
    killSignal: "SIGKILL",
    windowsHide: true,
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) {
    const message = {
      ENOENT: "找不到執行檔，請確認工具已加入 PATH。",
      ETIMEDOUT: "執行超過 30 秒，已停止。",
      ENOBUFS: "輸出超過 1 MiB，已停止。",
    }[result.error.code] ?? result.error.message;
    process.stderr.write(`${program}：${message}\n`);
  }
  return result.status ?? 1;
}

/**
 * 編譯並執行目前檔案的 testbench。
 * @param {string | undefined} sourcePath Winc 傳入的檔案絕對路徑
 * @returns {number} 編譯或模擬的結束碼
 */
function runTestbench(sourcePath) {
  if (!sourcePath || !isAbsolute(sourcePath) || ![".v", ".sv"].includes(extname(sourcePath).toLowerCase())) {
    process.stderr.write("請開啟並儲存一份 Verilog 或 SystemVerilog testbench。\n");
    return 1;
  }

  const workingDirectory = dirname(sourcePath);
  const fileList = join(workingDirectory, "iverilog.f");
  // 每次執行使用獨立目錄，避免同時模擬時互相覆蓋產物。
  const scratch = mkdtempSync(join(tmpdir(), "winc-verilog-"));
  try {
    const executable = join(scratch, "testbench.vvp");
    // 清單只列相依檔案，接在目前檔案前可保留套件的編譯順序。
    const dependencies = existsSync(fileList) ? ["-f", fileList] : [];
    const compileStatus = runTool("iverilog", ["-g2012", "-o", executable, ...dependencies, sourcePath], workingDirectory);
    if (compileStatus !== 0) return compileStatus;

    // -n 把 $stop 視為結束，避免背景指令停在互動提示。
    const status = runTool("vvp", ["-n", executable], workingDirectory);
    if (status === 0) process.stdout.write(`模擬已結束（${basename(sourcePath)}）。\n`);
    return status;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

try {
  process.exitCode = runTestbench(process.argv[2]);
} catch (error) {
  process.stderr.write(`無法執行 testbench：${error.message}\n`);
  process.exitCode = 1;
}
