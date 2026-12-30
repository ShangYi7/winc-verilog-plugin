import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { parseConfiguredMacros } from "./preprocessor.mjs";
import { loadProject, PROJECT_FILE } from "./project-settings.mjs";

const TOOL_CATALOG = [
  { id: "node", category: "核心", command: "node", versionArgs: ["--version"], required: true },
  { id: "ctags", category: "核心", command: "ctags", versionArgs: ["--version"], universalCheck: true },
  { id: "iverilog", category: "模擬／Linter", command: "iverilog", versionArgs: ["-V"] },
  { id: "vvp", category: "模擬／Linter", command: "vvp", versionArgs: ["-V"] },
  { id: "verilator", category: "模擬／Linter", command: "verilator", versionArgs: ["--version"] },
  { id: "modelsim", category: "模擬／Linter", command: "vlog", versionArgs: ["-version"] },
  { id: "xvlog", category: "模擬／Linter", command: "xvlog", versionArgs: ["--version"] },
  { id: "slang", category: "模擬／Linter", command: "slang", versionArgs: ["--version"] },
  { id: "verible-lint", category: "模擬／Linter", command: "verible-verilog-lint", versionArgs: ["--version"] },
  { id: "verible-format", category: "格式化", command: "verible-verilog-format", versionArgs: ["--version"] },
  { id: "verilog-format", category: "格式化", command: "verilog-format", versionArgs: ["--version"] },
  { id: "istyle", category: "格式化", command: "iStyle", versionArgs: ["--help"] },
  { id: "verible-ls", category: "語言伺服器", command: "verible-verilog-ls", versionArgs: ["--version"] },
  { id: "svls", category: "語言伺服器", command: "svls", versionArgs: ["--version"] },
  { id: "veridian", category: "語言伺服器", command: "veridian", versionArgs: ["--version"] },
  { id: "hdl_checker", category: "語言伺服器", command: "hdl_checker", versionArgs: ["--version"] },
  { id: "vhdl_ls", category: "語言伺服器", command: "vhdl_ls", versionArgs: ["--version"] },
  { id: "tclsp", category: "語言伺服器", command: "tclsp", versionArgs: ["--version"] },
  { id: "surfer", category: "波形檢視器", command: "surfer", versionArgs: ["--version"] },
  { id: "gtkwave", category: "波形檢視器", command: "gtkwave", versionArgs: ["--version"] },
];

function probeTool(command, versionArgs, execFn) {
  const res = execFn(command, versionArgs);
  if (res.error) {
    return { available: false, version: "", error: res.error.code || res.error.message };
  }
  const combined = `${res.stdout || ""}\n${res.stderr || ""}`.trim();
  const firstLine = combined.split(/\r?\n/).find((l) => l.trim())?.trim() || "";
  return {
    available: res.status === 0 || Boolean(firstLine),
    version: firstLine.slice(0, 120),
    raw: combined,
  };
}

function defaultExec(cmd, args) {
  return spawnSync(cmd, args, {
    encoding: "utf8",
    timeout: 4000,
    windowsHide: true,
    shell: false,
  });
}

function probeWsl(settings, execFn) {
  if (process.platform !== "win32") {
    return { platform: process.platform, available: false, distros: [], note: "非 Windows 系統，不需 WSL。" };
  }
  const res = execFn("wsl", ["--list", "--quiet"]);
  if (res.error || res.status !== 0) {
    return {
      platform: "win32",
      available: false,
      distros: [],
      note: res.error ? `未安裝或無法執行 wsl（${res.error.message}）` : "目前沒有可用的 WSL 發行版。",
    };
  }
  // wsl --list --quiet 在 Windows 上可能輸出 UTF-16LE NUL 字元，先行去除
  const cleaned = String(res.stdout || "").replace(/\u0000/g, "");
  const distros = cleaned
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const selected = typeof settings.wslDistro === "string" && settings.wslDistro.trim()
    ? settings.wslDistro.trim()
    : (distros[0] || "");
  return {
    platform: "win32",
    available: distros.length > 0,
    useWsl: Boolean(settings.useWsl),
    selectedDistro: selected,
    distros,
    note: distros.length
      ? `偵測到 ${distros.length} 個 WSL 發行版（${distros.join(", ")}）`
      : "未偵測到已安裝的 WSL 發行版。",
  };
}

/**
 * 執行嚴格只讀的環境診斷（Doctor）：檢查工具、WSL、include 路徑、專案設定與目前插件設定，
 * 過程中絕不建立、修改或刪除任何 HDL 或工作區檔案。
 * @param {{ workspaceRoot?: string, activeFile?: string, settings?: object, exec?: Function }} [options]
 * @returns {object} 結構化診斷報告
 */
export function runDoctor(options = {}) {
  const settings = options.settings || {};
  const workspaceRoot = options.workspaceRoot || (options.activeFile ? dirname(options.activeFile) : "");
  const execFn = options.exec || defaultExec;

  // 1. 檢查外部工具
  const tools = TOOL_CATALOG.map((entry) => {
    let command = entry.command;
    if (entry.id === "ctags" && typeof settings.ctagsPath === "string" && settings.ctagsPath.trim()) {
      command = settings.ctagsPath.trim();
    }
    const info = probeTool(command, entry.versionArgs, execFn);
    let note = info.available ? info.version : `未安裝或不在 PATH（${info.error || "not found"}）`;
    let status = info.available ? "ok" : "missing";
    if (entry.universalCheck && info.available && !/Universal Ctags/i.test(info.raw || "")) {
      status = "warning";
      note = `偵測到非 Universal Ctags（${info.version}），建議改裝 Universal Ctags`;
    }
    return { id: entry.id, category: entry.category, command, status, note };
  });

  // 2. 檢查 WSL
  const wsl = probeWsl(settings, execFn);

  // 3. 檢查專案設定、filelist 與 includeDirs（嚴格只讀）
  const configFiles = [];
  if (workspaceRoot) {
    for (const rel of [PROJECT_FILE, "iverilog.f", "verible.filelist"]) {
      const full = join(workspaceRoot, rel);
      configFiles.push({
        name: rel,
        path: full,
        exists: existsSync(full),
      });
    }
  }

  let projectStatus = { found: false, valid: true, path: "", message: "尚未偵測到 winc-verilog.json（將採單檔模式）。" };
  const includeChecks = [];
  const checkTarget = options.activeFile || (workspaceRoot ? join(workspaceRoot, "__probe__.v") : "");
  if (checkTarget) {
    try {
      const proj = loadProject(checkTarget);
      if (proj) {
        projectStatus = {
          found: true,
          valid: true,
          path: proj.path,
          message: `有效（${proj.sources.length} 份來源檔${proj.top ? `，top=${proj.top}` : ""}）`,
        };
        for (let i = 0; i < (proj.options?.length ?? 0) - 1; i += 2) {
          if (proj.options[i] === "-I") {
            const dir = proj.options[i + 1];
            includeChecks.push({ path: dir, source: PROJECT_FILE, exists: Boolean(statSync(dir, { throwIfNoEntry: false })?.isDirectory()) });
          }
        }
      }
    } catch (err) {
      projectStatus = { found: true, valid: false, path: "", message: err.message };
    }
  }

  if (typeof settings.includeDirs === "string" && settings.includeDirs.trim()) {
    for (const part of settings.includeDirs.split(/[,;\r\n]+/)) {
      const p = part.trim();
      if (!p) continue;
      const full = isAbsolute(p) ? p : resolve(workspaceRoot || process.cwd(), p);
      includeChecks.push({
        path: full,
        source: "settings.includeDirs",
        exists: Boolean(statSync(full, { throwIfNoEntry: false })?.isDirectory()),
      });
    }
  }

  const configuredMacros = [...parseConfiguredMacros(settings.defines)];

  // 4. 彙整設定檢查與建議
  const findings = [];
  const toolById = new Map(tools.map((t) => [t.id, t]));
  const selectedLinter = String(settings.linter || "iverilog");
  const linterToolMap = {
    iverilog: "iverilog",
    verilator: "verilator",
    modelsim: "modelsim",
    xvlog: "xvlog",
    slang: "slang",
    verible: "verible-lint",
  };
  if (selectedLinter !== "none" && toolById.get(linterToolMap[selectedLinter])?.status !== "ok") {
    findings.push(`目前選用的 Linter「${selectedLinter}」未在本機偵測到，請安裝該工具或於設定改選已安裝的 Linter（例如 iverilog）。`);
  }
  const selectedFormatter = String(settings.formatter || "verible-verilog-format");
  const fmtToolMap = {
    "verible-verilog-format": "verible-format",
    "verilog-format": "verilog-format",
    istyle: "istyle",
  };
  if (toolById.get(fmtToolMap[selectedFormatter])?.status !== "ok") {
    findings.push(`目前選用的格式化工具「${selectedFormatter}」未在 PATH 中偵測到。`);
  }
  if (!projectStatus.valid) {
    findings.push(`專案設定無效：${projectStatus.message}`);
  }
  for (const inc of includeChecks) {
    if (!inc.exists) findings.push(`Include 目錄不存在（${inc.source}）：${inc.path}`);
  }

  return {
    readOnly: true,
    workspaceRoot,
    activeFile: options.activeFile || "",
    tools,
    wsl,
    configFiles,
    projectStatus,
    includeChecks,
    configuredMacros,
    settingsSummary: {
      linter: selectedLinter,
      lintOnOpen: settings.lintOnOpen !== false,
      lintOnSave: settings.lintOnSave !== false,
      formatter: selectedFormatter,
      waveformViewer: String(settings.waveformViewer || "auto"),
      languageServer: String(settings.languageServer || "verible-verilog-ls"),
      vhdlLanguageServer: String(settings.vhdlLanguageServer || "vhdl_ls"),
      tclLanguageServer: String(settings.tclLanguageServer || "tclsp"),
      preprocessorHighlight: settings.preprocessorHighlight !== false,
    },
    findings,
  };
}

/**
 * 將 Doctor 報告轉為 Winc 原生頁面節點陣列。
 * @param {ReturnType<typeof runDoctor>} report Doctor 報告
 * @returns {Array<object>} Winc render nodes
 */
export function buildDoctorPageNodes(report) {
  const nodes = [
    { type: "heading", text: "Verilog 環境診斷（Doctor — 只讀模式）" },
    { type: "text", text: `工作區：${report.workspaceRoot || "（未開啟資料夾）"}    │    不修改任何 HDL 檔案` },
    { type: "box", direction: "row", children: [{ type: "button", id: "doctor-refresh", text: "重新檢查", primary: true }] },
  ];

  if (report.findings.length) {
    nodes.push({ type: "heading", text: "需要注意的項目" });
    for (const f of report.findings) {
      nodes.push({ type: "text", text: `• ${f}`, tone: "warning" });
    }
  } else {
    nodes.push({ type: "text", text: "目前選用的工具與設定皆無異常。", tone: "success" });
  }

  nodes.push({ type: "heading", text: "目前設定摘要" });
  nodes.push({
    type: "table",
    head: [["項目", "目前值"]],
    body: [
      ["Linter", `${report.settingsSummary.linter}（開檔：${report.settingsSummary.lintOnOpen ? "開" : "關"}／儲存：${report.settingsSummary.lintOnSave ? "開" : "關"}）`],
      ["格式化工具", report.settingsSummary.formatter],
      ["波形檢視器", report.settingsSummary.waveformViewer],
      ["Verilog/SV LSP", report.settingsSummary.languageServer],
      ["VHDL LSP", report.settingsSummary.vhdlLanguageServer],
      ["Tcl/約束 LSP", report.settingsSummary.tclLanguageServer],
      ["前處理器淡化", `${report.settingsSummary.preprocessorHighlight ? "啟用" : "停用"}（設定巨集：${report.configuredMacros.join(", ") || "無"}）`],
      ["WSL 狀態", report.wsl.note],
      ["專案設定", report.projectStatus.message],
    ],
  });

  if (report.includeChecks.length) {
    nodes.push({ type: "heading", text: "Include 搜尋路徑檢查" });
    nodes.push({
      type: "table",
      head: [["來源", "狀態", "路徑"]],
      body: report.includeChecks.map((inc) => [inc.source, inc.exists ? "存在" : "不存在", inc.path]),
    });
  }

  nodes.push({ type: "heading", text: "外部工具檢查" });
  nodes.push({
    type: "table",
    head: [["分類", "工具", "狀態", "版本／訊息"]],
    body: report.tools.map((t) => [
      t.category,
      t.command,
      t.status === "ok" ? "可用" : t.status === "warning" ? "警告" : "缺少",
      t.note,
    ]),
  });

  return nodes;
}
