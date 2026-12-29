import { spawn } from "node:child_process";
import { opendirSync, statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, parse } from "node:path";

const WAVE_EXTENSIONS = new Set([".vcd", ".fst"]);

/**
 * 找出要開啟的波形檔。無法判斷時交由使用者指定，以免開到別次模擬的結果。
 * @param {string | undefined} filePath Winc 傳入的檔案絕對路徑
 * @returns {string} 要交給 GTKWave 的檔案路徑
 */
function findWaveform(filePath) {
  if (!filePath || !isAbsolute(filePath)) {
    throw new Error("請選擇已儲存的 Verilog 原始碼或波形檔。");
  }

  const extension = extname(filePath).toLowerCase();
  if (WAVE_EXTENSIONS.has(extension)) {
    if (!statSync(filePath, { throwIfNoEntry: false })?.isFile()) {
      throw new Error("找不到選取的波形檔。");
    }
    return filePath;
  }
  if (extension !== ".v" && extension !== ".sv") {
    throw new Error("請選擇 Verilog 原始碼，或選擇 .vcd／.fst 波形檔。");
  }

  const { dir, name } = parse(filePath);
  const directory = opendirSync(dir);
  let first;
  let matching;
  let multiple = false;
  try {
    for (let entry = directory.readSync(); entry; entry = directory.readSync()) {
      const waveform = parse(entry.name);
      if (!entry.isFile() || !WAVE_EXTENSIONS.has(waveform.ext.toLowerCase())) continue;

      if (first) multiple = true;
      first ??= entry.name;
      if (waveform.name === name) {
        if (matching) {
          throw new Error("有多個同名波形檔。請在檔案樹對要看的 .vcd 或 .fst 選擇「Verilog：開啟波形」。");
        }
        matching = entry.name;
      }
    }
  } finally {
    directory.closeSync();
  }

  if (matching) return join(dir, matching);
  if (!first) {
    throw new Error("這個資料夾裡沒有 .vcd 或 .fst。請先執行會輸出波形的 testbench。");
  }
  if (multiple) {
    throw new Error("這個資料夾裡有多個波形檔。請在檔案樹對要看的檔案選擇「Verilog：開啟波形」。");
  }
  return join(dir, first);
}

/**
 * 將波形路徑當成單一參數傳給 GTKWave。Winc 的背景指令結束後，檢視器可繼續開著。
 * @param {string} waveformPath 要顯示的波形檔
 * @returns {Promise<void>} 檢視器成功啟動後完成
 */
function launchViewer(waveformPath) {
  return new Promise((resolve, reject) => {
    const viewer = spawn("gtkwave", ["--dump", waveformPath], {
      cwd: dirname(waveformPath),
      detached: true,
      stdio: "ignore",
    });
    viewer.once("error", reject);
    viewer.once("spawn", () => {
      viewer.unref();
      resolve();
    });
  });
}

try {
  const waveform = findWaveform(process.argv[2]);
  await launchViewer(waveform);
  process.stdout.write(`已啟動 GTKWave（${basename(waveform)}）。\n`);
} catch (error) {
  const message = error.code === "ENOENT" && error.syscall === "spawn gtkwave"
    ? "找不到 GTKWave，請確認 gtkwave 已加入 PATH。"
    : error.message;
  process.stderr.write(`無法開啟波形：${message}\n`);
  process.exitCode = 1;
}
