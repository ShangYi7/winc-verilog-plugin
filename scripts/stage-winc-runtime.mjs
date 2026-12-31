import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("..", import.meta.url));
const plugin = join(repository, "plugins", "verilog");
const target = resolve(process.argv[2] ?? "runtime-stage");
const nodeLicense = process.argv[3];
if (!nodeLicense) throw new Error("請提供官方 Node.js 授權檔路徑。");

const runtime = join(target, process.platform === "win32" ? "node.exe" : "node");
const app = join(target, "app");
mkdirSync(app, { recursive: true });
copyFileSync(process.execPath, runtime);
copyFileSync(nodeLicense, join(target, "NODE-LICENSE"));
copyFileSync(join(plugin, "LICENSE"), join(target, "LICENSE"));

// 封裝與來源外掛共用同一份執行檔清單，避免漏掉啟動後才載入的模組。
const { main } = JSON.parse(readFileSync(join(plugin, "plugin.json"), "utf8"));
const files = ["open-waveform.mjs", ...main.files.filter((path) => path.endsWith(".mjs"))];
for (const file of files) {
  const output = join(app, file);
  mkdirSync(dirname(output), { recursive: true });
  copyFileSync(join(plugin, file), output);
}
for (const directory of ["locales", "snippets"]) cpSync(join(plugin, directory), join(app, directory), { recursive: true });
if (process.platform === "win32" && process.arch === "x64") {
  cpSync(join(plugin, "vendor", "verible"), join(app, "vendor", "verible"), { recursive: true });
}

// 用封裝內的執行環境啟動主行程，確認工作目錄、檔案位置和相依模組都可用。
const exit = JSON.stringify({ jsonrpc: "2.0", method: "winc/exit", params: {} });
const smoke = spawnSync(runtime, [join(app, "open-waveform.mjs")], {
  cwd: target,
  input: `Content-Length: ${Buffer.byteLength(exit)}\r\n\r\n${exit}`,
  encoding: "utf8",
  timeout: 10000,
  windowsHide: true,
});
if (smoke.error || smoke.status !== 0) throw new Error(smoke.error?.message ?? smoke.stderr);
