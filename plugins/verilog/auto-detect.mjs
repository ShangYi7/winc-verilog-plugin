import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, opendirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { delimiter, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

// NOTE: 惰性偵測快取（預設 30 秒 TTL），避免重複掃描也絕不在啟動階段阻塞。
const CACHE_TTL_MS = 30000;
let toolCache = new Map();
let wslInfoCache = null;

export function clearAutoDetectCache() {
  toolCache.clear();
  wslInfoCache = null;
}

const TOOL_BINARIES = {
  node: ["node"],
  ctags: ["ctags", "uctags"],
  iverilog: ["iverilog"],
  vvp: ["vvp"],
  verilator: ["verilator", "verilator_bin"],
  modelsim: ["vlog"],
  vsim: ["vsim"],
  xvlog: ["xvlog"],
  xsim: ["xsim"],
  slang: ["slang"],
  "verible-lint": ["verible-verilog-lint"],
  "verible-format": ["verible-verilog-format"],
  "verilog-format": ["verilog-format"],
  istyle: ["iStyle", "istyle"],
  "verible-ls": ["verible-verilog-ls"],
  svls: ["svls"],
  veridian: ["veridian"],
  hdl_checker: ["hdl_checker"],
  vhdl_ls: ["vhdl_ls"],
  tclsp: ["tclsp"],
  surfer: ["surfer"],
  gtkwave: ["gtkwave"],
};

/**
 * 在純檔案系統上掃描 PATH（零子行程開銷），回傳找到的執行檔完整路徑。
 * @param {string[]} names 候選執行檔名稱
 * @param {NodeJS.ProcessEnv} [env] 環境變數
 * @returns {string | null}
 */
export function findInPath(names, env = process.env) {
  const pathVal = env.PATH || env.Path || "";
  if (!pathVal) return null;
  const dirs = pathVal.split(delimiter).map((d) => d.trim().replace(/^"|"$/g, "")).filter(isAbsolute);
  const isWin = process.platform === "win32";
  const exts = isWin
    ? (env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";").map((e) => e.trim().toLowerCase()).filter(Boolean)
    : [""];

  for (const dir of dirs) {
    for (const name of names) {
      const hasExt = isWin && /\.[a-z0-9]+$/i.test(name);
      const candidates = hasExt ? [join(dir, name)] : exts.map((ext) => join(dir, name + ext));
      for (const full of candidates) {
        try {
          if (!statSync(full, { throwIfNoEntry: false })?.isFile()) continue;
          if (!isWin) accessSync(full, constants.X_OK);
          return full;
        } catch {
          // 忽略權限錯誤
        }
      }
    }
  }
  return null;
}

/**
 * 展開單層版本目錄（例如 C:\Xilinx\Vivado\*\bin\xvlog.bat），純只讀且不遞迴深掃。
 * @param {string} baseDir 父目錄
 * @param {string} subPath 版本目錄後的相對路徑
 * @returns {string[]}
 */
function expandVersionDirs(baseDir, subPath) {
  if (!existsSync(baseDir)) return [];
  try {
    const entries = readdirSync(baseDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort()
      .reverse();
    return entries.map((ver) => join(baseDir, ver, subPath));
  } catch {
    return [];
  }
}

/**
 * 產生 Windows 常見工具安裝路徑清單（只讀檢查，絕不安裝或修改任何檔案）。
 * @param {string} toolId 工具 ID
 * @param {NodeJS.ProcessEnv} [env] 環境變數
 * @returns {string[]}
 */
export function commonWindowsInstallCandidates(toolId, env = process.env) {
  if (process.platform !== "win32") return [];
  const home = env.USERPROFILE || "";
  const localApp = env.LOCALAPPDATA || "";
  const appData = env.APPDATA || "";
  const prog = env.ProgramFiles || "C:\\Program Files";
  const scoop = home ? join(home, "scoop", "shims") : "";
  const choco = "C:\\ProgramData\\chocolatey\\bin";
  const cargo = home ? join(home, ".cargo", "bin") : "";

  const list = [];
  if (toolId === "iverilog" || toolId === "vvp") {
    const exe = `${toolId}.exe`;
    list.push(join("C:\\iverilog", "bin", exe), join(prog, "iverilog", "bin", exe), join(scoop, exe), join(choco, exe));
  } else if (toolId === "ctags") {
    list.push(
      join(prog, "Universal Ctags", "ctags.exe"),
      "C:\\ctags\\ctags.exe",
      join(localApp, "Programs", "ctags", "ctags.exe"),
      join(scoop, "ctags.exe"),
      join(choco, "ctags.exe"),
    );
  } else if (toolId === "verilator") {
    list.push(
      "C:\\msys64\\ucrt64\\bin\\verilator_bin.exe",
      "C:\\msys64\\mingw64\\bin\\verilator_bin.exe",
      "C:\\msys64\\usr\\bin\\verilator",
    );
  } else if (toolId === "modelsim" || toolId === "vsim") {
    const exe = toolId === "modelsim" ? "vlog.exe" : "vsim.exe";
    for (const root of ["C:\\intelFPGA", "C:\\intelFPGA_lite", "C:\\intelFPGA_pro"]) {
      list.push(...expandVersionDirs(root, join("modelsim_ase", "win32aloem", exe)));
      list.push(...expandVersionDirs(root, join("questa_fse", "win64", exe)));
      list.push(...expandVersionDirs(root, join("questa_fe", "win64", exe)));
    }
    list.push(...expandVersionDirs("C:\\", join("win64", exe)).filter((p) => /questa|modeltech/i.test(p)));
  } else if (toolId === "xvlog" || toolId === "xsim") {
    const programs = [`${toolId}.exe`, `${toolId}.cmd`, `${toolId}.bat`];
    for (const drive of ["C:", "D:", "E:"]) {
      for (const program of programs) {
        list.push(...expandVersionDirs(`${drive}\\Xilinx\\Vivado`, join("bin", program)));
        list.push(...expandVersionDirs(`${drive}\\AMD\\Vivado`, join("bin", program)));
      }
    }
  } else if (toolId === "slang") {
    list.push("C:\\slang\\bin\\slang.exe", join(localApp, "Programs", "slang", "bin", "slang.exe"), join(scoop, "slang.exe"));
  } else if (toolId === "verible-lint" || toolId === "verible-format" || toolId === "verible-ls") {
    const exe = `${TOOL_BINARIES[toolId][0]}.exe`;
    list.push(`C:\\verible\\bin\\${exe}`, join(localApp, "Programs", "verible", "bin", exe), join(scoop, exe));
  } else if (toolId === "istyle") {
    list.push("C:\\iStyle\\iStyle.exe", join(localApp, "Programs", "iStyle", "iStyle.exe"), join(scoop, "iStyle.exe"));
  } else if (toolId === "verilog-format") {
    list.push("C:\\verilog-format\\verilog-format.exe", join(localApp, "Programs", "verilog-format", "verilog-format.exe"));
  } else if (toolId === "svls" || toolId === "veridian" || toolId === "vhdl_ls" || toolId === "surfer") {
    const exe = `${TOOL_BINARIES[toolId][0]}.exe`;
    if (cargo) list.push(join(cargo, exe));
    if (scoop) list.push(join(scoop, exe));
    if (localApp) list.push(join(localApp, "Programs", toolId, exe));
  } else if (toolId === "gtkwave") {
    list.push(
      "C:\\iverilog\\gtkwave\\bin\\gtkwave.exe",
      join(prog, "gtkwave", "bin", "gtkwave.exe"),
      join(scoop, "gtkwave.exe"),
    );
  } else if (toolId === "hdl_checker" || toolId === "tclsp") {
    const exe = `${toolId}.exe`;
    if (appData) list.push(...expandVersionDirs(join(appData, "Python"), join("Scripts", exe)));
    if (localApp) list.push(...expandVersionDirs(join(localApp, "Programs", "Python"), join("Scripts", exe)));
    if (home) list.push(join(home, ".local", "bin", exe));
  }
  return list.filter(Boolean);
}

/**
 * 查詢 WSL 是否可用及預設發行版（惰性快取）。
 * @param {{ exec?: Function }} [options]
 * @returns {{ available: boolean, distros: string[] }}
 */
export function probeWslDistros(options = {}) {
  if (process.platform !== "win32") return { available: false, distros: [] };
  if (wslInfoCache && Date.now() - wslInfoCache.time < CACHE_TTL_MS && !options.exec) {
    return wslInfoCache.value;
  }
  const execFn = options.exec || ((cmd, args) => spawnSync(cmd, args, {
    encoding: "utf8",
    timeout: 3000,
    windowsHide: true,
    shell: false,
  }));
  const res = execFn("wsl", ["--list", "--quiet"]);
  let value = { available: false, distros: [] };
  if (!res.error && res.status === 0) {
    const distros = String(res.stdout || "").replace(/\u0000/g, "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    value = { available: distros.length > 0, distros };
  }
  if (!options.exec) wslInfoCache = { time: Date.now(), value };
  return value;
}

/**
 * 偵測單一工具的位置與來源：顯式設定 → PATH → Windows 常見安裝目錄 → （選配）WSL。
 * @param {string} toolId 工具 ID
 * @param {{ explicitPath?: string, checkWsl?: boolean, wslDistro?: string, env?: NodeJS.ProcessEnv, exec?: Function, exists?: (p: string) => boolean }} [options]
 * @returns {{ id: string, found: boolean, command: string, source: "setting" | "PATH" | "windows-install" | "WSL" | "missing", inWsl: boolean, wslDistro?: string }}
 */
export function detectTool(toolId, options = {}) {
  const explicit = typeof options.explicitPath === "string" ? options.explicitPath.trim() : "";
  if (explicit) {
    const hasDirectories = /[\\/]/.test(explicit);
    const command = hasDirectories ? explicit : findInPath([explicit], options.env || process.env);
    let found = false;
    try {
      found = hasDirectories ? Boolean(statSync(explicit, { throwIfNoEntry: false })?.isFile()) : Boolean(command);
    } catch {
      // 無法讀取設定指定的路徑時，保留原值供使用者修正。
    }
    return { id: toolId, found, command: command || explicit, source: "setting", inWsl: false };
  }

  const useCache = !options.env && !options.exec && !options.exists;
  const cacheKey = `${toolId}|wsl:${Boolean(options.checkWsl)}:${Boolean(options.wslOnly)}|d:${options.wslDistro || ""}`;
  if (useCache) {
    const cached = toolCache.get(cacheKey);
    if (cached && Date.now() - cached.time < CACHE_TTL_MS) return cached.value;
  }

  const names = TOOL_BINARIES[toolId] || [toolId];
  const existsFn = options.exists || existsSync;

  // 1. 掃描 PATH（純 FS，不開子行程）
  const inPath = !options.wslOnly && findInPath(names, options.env || process.env);
  if (inPath) {
    const val = { id: toolId, found: true, command: inPath, source: "PATH", inWsl: false };
    if (useCache) toolCache.set(cacheKey, { time: Date.now(), value: val });
    return val;
  }

  // 2. 掃描 Windows 常見安裝目錄（純 FS）
  for (const candidate of options.wslOnly ? [] : commonWindowsInstallCandidates(toolId, options.env || process.env)) {
    try {
      if (isAbsolute(candidate) && existsFn(candidate)) {
        const val = { id: toolId, found: true, command: candidate, source: "windows-install", inWsl: false };
        if (useCache) toolCache.set(cacheKey, { time: Date.now(), value: val });
        return val;
      }
    } catch {
      // 忽略
    }
  }

  // 3. 選配 WSL 探測（僅當 checkWsl=true 且 Windows 有 WSL 時只讀查 which）
  if (options.checkWsl && process.platform === "win32") {
    const wsl = probeWslDistros({ exec: options.exec });
    if (wsl.available) {
      const distro = (options.wslDistro || "").trim() || wsl.distros[0];
      const execFn = options.exec || ((cmd, args) => spawnSync(cmd, args, {
        encoding: "utf8",
        timeout: 3000,
        windowsHide: true,
        shell: false,
      }));
      const args = distro ? ["-d", distro, "--", "which", names[0]] : ["--", "which", names[0]];
      const res = execFn("wsl", args);
      const command = String(res.stdout || "").trim().split(/\r?\n/)[0];
      if (!res.error && res.status === 0 && command.startsWith("/")) {
        const val = {
          id: toolId,
          found: true,
          command,
          source: "WSL",
          inWsl: true,
          wslDistro: distro,
        };
        if (useCache) toolCache.set(cacheKey, { time: Date.now(), value: val });
        return val;
      }
    }
  }

  const missing = { id: toolId, found: false, command: names[0], source: "missing", inWsl: false };
  if (useCache) toolCache.set(cacheKey, { time: Date.now(), value: missing });
  return missing;
}

const FORMATTER_PRIORITY = [
  { id: "verible-verilog-format", toolId: "verible-format" },
  { id: "verilog-format", toolId: "verilog-format" },
  { id: "istyle", toolId: "istyle" },
];
const BUNDLED_VERIBLE = process.platform === "win32" && process.arch === "x64"
  ? fileURLToPath(new URL("./vendor/verible/verible-verilog-format.exe", import.meta.url)) : "";

/**
 * 決定目前生效的格式化工具：顯式設定永遠優先；auto 依序挑選最佳已安裝外部工具，否則自動回落 builtin。
 * @param {object} [settings] 插件設定
 * @param {{ detector?: typeof detectTool }} [options]
 * @returns {{ id: string, command: string, source: string, autoSelected: boolean }}
 */
export function resolveBestFormatter(settings = {}, options = {}) {
  const detector = options.detector || detectTool;
  const configured = String(settings.formatter || "auto").toLowerCase();
  const explicitPath = typeof settings.formatterPath === "string" ? settings.formatterPath.trim() : "";
  const bundledPath = options.bundledPath ?? BUNDLED_VERIBLE;
  const bundled = bundledPath && !options.skipBundled && existsSync(bundledPath)
    ? { id: "verible-verilog-format", command: bundledPath, source: "bundled", autoSelected: true, found: true }
    : null;

  if (configured === "builtin") {
    return { id: "builtin", command: "builtin", source: "setting", autoSelected: false, found: true };
  }
  if (configured !== "auto") {
    const entry = FORMATTER_PRIORITY.find((f) => f.id === configured);
    if (!entry) {
      return { id: configured, command: explicitPath || configured, source: "setting", autoSelected: false };
    }
    const found = detector(entry.toolId, { explicitPath });
    if (!explicitPath && !found.found && configured === "verible-verilog-format" && bundled) return { ...bundled, autoSelected: false };
    return {
      id: entry.id,
      command: found.command,
      source: explicitPath ? "setting" : found.source,
      autoSelected: false,
      found: found.found,
    };
  }

  // 明確路徑優先。檔名無法辨識時，沿用此設定原本使用的 Verible 介面。
  if (explicitPath) {
    const filename = explicitPath.split(/[\\/]/).at(-1).toLowerCase();
    const id = filename.startsWith("istyle") ? "istyle"
      : filename.startsWith("verilog-format") || filename.endsWith(".jar") ? "verilog-format" : "verible-verilog-format";
    return resolveBestFormatter({ ...settings, formatter: id }, options);
  }
  if (!options.skipInstalled && !/\.(va|vams)$/i.test(options.filePath ?? "")) {
    const found = detector("verible-format", {});
    if (found.found && !found.inWsl && !/\.(cmd|bat)$/i.test(found.command)) {
      return { id: "verible-verilog-format", command: found.command, source: found.source, autoSelected: true, found: true };
    }
  }
  // Verible 的語法範圍是 Verilog 與 SystemVerilog，AMS 保留內建格式化。
  if (bundled && !/\.(va|vams)$/i.test(options.filePath ?? "")) return bundled;
  return { id: "builtin", command: "builtin", source: "builtin", autoSelected: true, found: true };
}

const LINTER_PRIORITY = [
  { id: "verilator", toolId: "verilator" },
  { id: "slang", toolId: "slang" },
  { id: "verible", toolId: "verible-lint" },
  { id: "iverilog", toolId: "iverilog" },
  { id: "modelsim", toolId: "modelsim" },
  { id: "xvlog", toolId: "xvlog" },
];

/**
 * 決定目前生效的 Linter：顯式設定永遠優先；auto 依序挑選本機最佳已安裝 Linter。
 * @param {object} [settings] 插件設定
 * @param {{ detector?: typeof detectTool }} [options]
 * @returns {{ id: string, command: string, source: string, autoSelected: boolean, found: boolean }}
 */
export function resolveBestLinter(settings = {}, options = {}) {
  const detector = options.detector || detectTool;
  const configured = String(settings.linter || "auto").toLowerCase();

  if (configured === "none") {
    return { id: "none", command: "", source: "setting", autoSelected: false, found: true };
  }
  if (configured !== "auto") {
    const entry = LINTER_PRIORITY.find((l) => l.id === configured);
    if (!entry) return { id: configured, command: configured, source: "setting", autoSelected: false, found: false };
    const useWsl = process.platform === "win32" && settings.useWsl === true && ["verilator", "slang"].includes(configured) && !settings.linterPath;
    const found = detector(entry.toolId, { explicitPath: settings.linterPath, wslOnly: useWsl, checkWsl: useWsl, wslDistro: settings.wslDistro });
    return { ...found, id: entry.id, autoSelected: false, wslRequested: useWsl };
  }

  for (const entry of LINTER_PRIORITY) {
    const found = detector(entry.toolId, {});
    if (found.found && !found.inWsl) {
      return { id: entry.id, command: found.command, source: found.source, autoSelected: true, found: true };
    }
  }
  return { id: "none", command: "", source: "missing", autoSelected: true, found: false };
}

/**
 * 偵測可用的模擬器清單（iverilog+vvp / verilator / modelsim / xsim），純只讀供 Doctor 與執行使用。
 * @param {{ detector?: typeof detectTool, checkWsl?: boolean, wslDistro?: string }} [options]
 * @returns {Array<{ id: string, found: boolean, command: string, source: string }>}
 */
export function detectSimulators(options = {}) {
  const detector = options.detector || detectTool;
  const opts = { checkWsl: options.checkWsl, wslDistro: options.wslDistro };
  const iv = detector("iverilog", opts);
  const vvp = detector("vvp", opts);
  const vl = detector("verilator", opts);
  const vlog = detector("modelsim", opts);
  const ms = detector("vsim", opts);
  const xvlog = detector("xvlog", opts);
  const xs = detector("xsim", opts);
  return [
    { id: "iverilog", found: iv.found && vvp.found, command: iv.command, source: iv.source },
    { id: "verilator", found: vl.found, command: vl.command, source: vl.source },
    { id: "modelsim", found: vlog.found && ms.found, command: ms.command, source: ms.source },
    { id: "xsim", found: xvlog.found && xs.found, command: xs.command, source: xs.source },
  ];
}

const COMMON_INCLUDE_NAMES = new Set(["inc", "include", "includes", "hdr", "headers"]);
const SKIP_DIRS = new Set([".git", "node_modules", "dist", "obj_dir", ".cache", "graft"]);

/**
 * 輕量只讀掃描工作區，自動推斷專案資訊：include 目錄、filelist、頂層模組、Testbench 與波形路徑。
 * 只讀取三層目錄、最多 240 筆項目及 60 份 HDL，避免在大型工作區阻塞。
 * @param {string} workspaceRoot 工作區根目錄
 * @param {string} [activeFile] 目前作用中檔案
 * @returns {{ includeDirs: string[], filelists: string[], topModules: string[], testbenches: string[], waveforms: string[] }}
 */
export function detectProjectFacts(workspaceRoot, activeFile = "") {
  const root = workspaceRoot || (activeFile ? dirname(activeFile) : "");
  const result = { includeDirs: [], filelists: [], topModules: [], testbenches: [], waveforms: [] };
  if (!root || !existsSync(root)) return result;

  const hdlFiles = [];
  const waveSet = new Set();
  const incSet = new Set();
  const queue = [{ dir: root, depth: 0 }];
  let scannedEntries = 0;

  while (queue.length && scannedEntries < 240) {
    const { dir, depth } = queue.shift();
    let directory;
    try {
      directory = opendirSync(dir);
    } catch {
      continue;
    }
    try {
      for (let ent; scannedEntries < 240 && (ent = directory.readSync()); scannedEntries++) {
        const full = join(dir, ent.name);
        if (ent.isDirectory()) {
          if (SKIP_DIRS.has(ent.name) || ent.name.startsWith(".")) continue;
          if (COMMON_INCLUDE_NAMES.has(ent.name.toLowerCase())) incSet.add(full);
          if (depth < 2) queue.push({ dir: full, depth: depth + 1 });
          continue;
        }
        if (!ent.isFile()) continue;
        const ext = extname(ent.name).toLowerCase();
        if ([".fl", ".flist"].includes(ext) || ["iverilog.f", "verible.filelist"].includes(ent.name.toLowerCase())) {
          result.filelists.push(full);
        } else if (ext === ".vcd" || ext === ".fst") {
          waveSet.add(full);
        } else if (ext === ".v" || ext === ".sv") {
          hdlFiles.push(full);
        }
      }
    } catch {
      // 掃描期間目錄可能被搬移或權限發生變更，保留已取得的候選。
    } finally {
      directory.closeSync();
    }
  }

  const allModules = new Map();
  const instantiated = new Set();
  const files = [...new Set([...(activeFile && /\.(v|sv)$/i.test(activeFile) ? [activeFile] : []), ...hdlFiles])];
  for (const file of files.slice(0, 60)) {
    let text = "";
    try {
      const st = statSync(file);
      if (!st.isFile() || st.size > 256 * 1024) continue;
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    // 保留字串，讓同一個掃描可辨識 dumpfile。其餘分析先遮蔽字串與註解。
    const uncommented = text.replace(/"(?:\\[\s\S]|[^"\\])*"|\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*/g,
      (token) => token.startsWith('"') ? token : token.replace(/[^\r\n]/g, " "));
    const code = uncommented.replace(/"(?:\\[\s\S]|[^"\\])*"/g, (token) => " ".repeat(token.length));
    for (const m of code.matchAll(/\bmodule\s+(?:(?:automatic|static)\s+)?([A-Za-z_][A-Za-z0-9_$]*)(?=\s|[;(])/g)) {
      const [, modName] = m;
      allModules.set(modName, file);
      const end = code.indexOf("endmodule", m.index + m[0].length);
      const body = code.slice(m.index, end < 0 ? undefined : end);
      if (/^(tb_|test_)|(_tb|_test)$/i.test(modName) || /\$dumpfile\s*\(/.test(body)) {
        if (!result.testbenches.includes(modName)) result.testbenches.push(modName);
      } else {
        // 測試平台引用待測模組時，該模組仍可作為設計的頂層。
        for (const match of body.matchAll(/(?:^|[;\n])[ \t]*([A-Za-z_][A-Za-z0-9_$]*)\s+(?:#\s*\([^;]*?\)\s*)?[A-Za-z_][A-Za-z0-9_$]*\s*\(/g)) {
          instantiated.add(match[1]);
        }
      }
    }
    for (const d of uncommented.matchAll(/"(?:\\[\s\S]|[^"\\])*"|\$dumpfile\s*\(\s*"([^"\r\n]+)"\s*\)/g)) {
      if (!d[1]) continue;
      const waveform = resolve(dirname(file), d[1]);
      const rel = relative(root, waveform);
      if (rel && !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`)) waveSet.add(waveform);
    }
  }

  for (const modName of allModules.keys()) {
    if (!instantiated.has(modName) && !result.testbenches.includes(modName)) {
      result.topModules.push(modName);
    }
  }

  result.includeDirs = [...incSet];
  result.waveforms = [...waveSet];
  return result;
}
