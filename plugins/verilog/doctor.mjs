import { existsSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { t } from "./i18n.mjs";
import { parseConfiguredMacros } from "./preprocessor.mjs";
import { loadProject, PROJECT_FILE } from "./project-settings.mjs";
import { detectProjectFacts, detectSimulators, detectTool, probeWslDistros, resolveBestFormatter, resolveBestLinter } from "./auto-detect.mjs";
import { formatterTimeoutMs } from "./formatter.mjs";

const TOOL_CATALOG = [
  { id: "node", categoryKey: "doctor.cat.core", command: "node" },
  { id: "ctags", categoryKey: "doctor.cat.core", command: "ctags" },
  { id: "iverilog", categoryKey: "doctor.cat.lint", command: "iverilog" },
  { id: "vvp", categoryKey: "doctor.cat.lint", command: "vvp" },
  { id: "verilator", categoryKey: "doctor.cat.lint", command: "verilator" },
  { id: "modelsim", categoryKey: "doctor.cat.lint", command: "vlog" },
  { id: "vsim", categoryKey: "doctor.cat.lint", command: "vsim" },
  { id: "xvlog", categoryKey: "doctor.cat.lint", command: "xvlog" },
  { id: "xsim", categoryKey: "doctor.cat.lint", command: "xsim" },
  { id: "slang", categoryKey: "doctor.cat.lint", command: "slang" },
  { id: "verible-lint", categoryKey: "doctor.cat.lint", command: "verible-verilog-lint" },
  { id: "verible-format", categoryKey: "doctor.cat.format", command: "verible-verilog-format" },
  { id: "verilog-format", categoryKey: "doctor.cat.format", command: "verilog-format" },
  { id: "istyle", categoryKey: "doctor.cat.format", command: "iStyle" },
  { id: "verible-ls", categoryKey: "doctor.cat.lsp", command: "verible-verilog-ls" },
  { id: "svls", categoryKey: "doctor.cat.lsp", command: "svls" },
  { id: "veridian", categoryKey: "doctor.cat.lsp", command: "veridian" },
  { id: "hdl_checker", categoryKey: "doctor.cat.lsp", command: "hdl_checker" },
  { id: "vhdl_ls", categoryKey: "doctor.cat.lsp", command: "vhdl_ls" },
  { id: "tclsp", categoryKey: "doctor.cat.lsp", command: "tclsp" },
  { id: "surfer", categoryKey: "doctor.cat.wave", command: "surfer" },
  { id: "gtkwave", categoryKey: "doctor.cat.wave", command: "gtkwave" },
];

function probeWsl(settings, execFn) {
  if (process.platform !== "win32") {
    return { platform: process.platform, available: false, distros: [], note: t("doctor.wsl_non_win") };
  }
  const { distros } = probeWslDistros({ exec: execFn });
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
      ? t("doctor.wsl_found", { count: distros.length, list: distros.join(", ") })
      : t("doctor.wsl_none"),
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
  const formatter = resolveBestFormatter(settings, { filePath: options.activeFile });
  const linter = resolveBestLinter(settings);
  const formatterTool = { "verible-verilog-format": "verible-format", "verilog-format": "verilog-format", istyle: "istyle" }[formatter.id];
  const linterTool = linter.id === "verible" ? "verible-lint" : linter.id;
  const explicitPaths = {
    ctags: settings.ctagsPath,
    [formatterTool]: settings.formatterPath,
    [linterTool]: settings.linterPath,
    surfer: settings.waveformViewer === "surfer" ? settings.externalWaveformViewerPath : "",
    gtkwave: settings.waveformViewer === "gtkwave" ? settings.externalWaveformViewerPath : "",
  };

  // 1. 檢查外部工具
  const tools = TOOL_CATALOG.map((entry) => {
    const info = entry.id === linterTool && linter.inWsl ? linter : detectTool(entry.id, { explicitPath: explicitPaths[entry.id] });
    return { id: entry.id, category: t(entry.categoryKey), command: entry.command, status: info.found ? "ok" : "missing", note: info.found ? info.command : "", source: info.source };
  });

  // 2. 檢查 WSL
  const wsl = probeWsl(settings, options.exec);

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

  let projectStatus = { found: false, valid: true, path: "", message: t("doctor.proj_none") };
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
          message: t("doctor.proj_valid", {
            count: proj.sources.length,
            top: proj.top ? `, top=${proj.top}` : "",
          }),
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
  if (linter.id !== "none" && !linter.found) {
    findings.push(t("doctor.finding_linter", { name: linter.id }));
  }
  if (!formatter.found) {
    findings.push(t("doctor.finding_formatter", { name: formatter.id }));
  }
  if (!projectStatus.valid) {
    findings.push(t("doctor.finding_project", { error: projectStatus.message }));
  }
  for (const inc of includeChecks) {
    if (!inc.exists) findings.push(t("doctor.finding_include", { source: inc.source, path: inc.path }));
  }

  return {
    readOnly: true,
    workspaceRoot,
    activeFile: options.activeFile || "",
    tools,
    simulators: detectSimulators(),
    wsl,
    configFiles,
    projectFacts: detectProjectFacts(workspaceRoot, options.activeFile),
    projectStatus,
    includeChecks,
    configuredMacros,
    settingsSummary: {
      linter: linter.id,
      lintOnOpen: settings.lintOnOpen === true,
      lintOnSave: settings.lintOnSave === true,
      formatter: formatter.id,
      formatterSource: formatter.source,
      formatterCommand: formatter.id === "builtin" ? "" : formatter.command,
      formatterTimeout: formatterTimeoutMs(settings),
      lastFormatter: options.lastFormatter,
      lastFormatterSource: options.lastFormatterSource,
      waveformViewer: String(settings.waveformViewer || "auto"),
      languageServer: String(settings.languageServer || "none"),
      vhdlLanguageServer: String(settings.vhdlLanguageServer || "none"),
      tclLanguageServer: String(settings.tclLanguageServer || "none"),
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
  const settingLabel = (value) => ["auto", "builtin", "none"].includes(value) ? t(`doctor.mode.${value}`) : value;
  const nodes = [
    { type: "heading", text: t("doctor.heading") },
    { type: "text", text: t("doctor.workspace", { ws: report.workspaceRoot || t("doctor.no_ws") }) },
    { type: "box", direction: "row", children: [{ type: "button", id: "doctor-refresh", text: t("doctor.refresh"), primary: true }] },
  ];

  if (report.findings.length) {
    nodes.push({ type: "heading", text: t("doctor.findings") });
    for (const f of report.findings) {
      nodes.push({ type: "text", text: `• ${f}`, tone: "warning" });
    }
  } else {
    nodes.push({ type: "text", text: t("doctor.all_ok"), tone: "success" });
  }

  nodes.push({ type: "heading", text: t("doctor.settings") });
  nodes.push({
    type: "table",
    head: [[t("doctor.col.item"), t("doctor.col.value")]],
    body: [
      [
        t("doctor.row.linter"),
        t("doctor.row.linter_val", {
          linter: settingLabel(report.settingsSummary.linter),
          open: report.settingsSummary.lintOnOpen ? t("doctor.on") : t("doctor.off"),
          save: report.settingsSummary.lintOnSave ? t("doctor.on") : t("doctor.off"),
        }),
      ],
      [t("doctor.row.formatter"), settingLabel(report.settingsSummary.formatter)],
      [t("doctor.row.formatter_source"), t(`doctor.source.${report.settingsSummary.formatterSource}`)],
      ...(report.settingsSummary.formatterCommand ? [[t("doctor.col.path"), report.settingsSummary.formatterCommand],
        [t("doctor.row.formatter_timeout"), `${report.settingsSummary.formatterTimeout} ms`]] : []),
      ...(report.settingsSummary.lastFormatter ? [[t("doctor.row.last_formatter"), `${settingLabel(report.settingsSummary.lastFormatter)} · ${t(`doctor.source.${report.settingsSummary.lastFormatterSource}`)}`]] : []),
      [t("doctor.row.wave"), settingLabel(report.settingsSummary.waveformViewer)],
      [t("doctor.row.simulators"), report.simulators.filter((tool) => tool.found).map((tool) => tool.id).join(", ") || t("doctor.none")],
      [t("doctor.row.v_lsp"), settingLabel(report.settingsSummary.languageServer)],
      [t("doctor.row.vhdl_lsp"), settingLabel(report.settingsSummary.vhdlLanguageServer)],
      [t("doctor.row.tcl_lsp"), settingLabel(report.settingsSummary.tclLanguageServer)],
      [
        t("doctor.row.preproc"),
        t("doctor.row.preproc_val", {
          state: report.settingsSummary.preprocessorHighlight ? t("doctor.enabled") : t("doctor.disabled"),
          macros: report.configuredMacros.join(", ") || t("doctor.none"),
        }),
      ],
      [t("doctor.row.wsl"), report.wsl.note],
      [t("doctor.row.project"), report.projectStatus.message],
    ],
  });

  nodes.push({ type: "heading", text: t("doctor.detected_project") });
  nodes.push({
    type: "table",
    head: [[t("doctor.col.item"), t("doctor.col.value")]],
    body: Object.entries(report.projectFacts).map(([key, values]) => [t(`doctor.project.${key}`), values.join("\n") || t("doctor.none")]),
  });

  if (report.includeChecks.length) {
    nodes.push({ type: "heading", text: t("doctor.includes") });
    nodes.push({
      type: "table",
      head: [[t("doctor.col.source"), t("doctor.col.status"), t("doctor.col.path")]],
      body: report.includeChecks.map((inc) => [
        inc.source,
        inc.exists ? t("doctor.exists.yes") : t("doctor.exists.no"),
        inc.path,
      ]),
    });
  }

  nodes.push({ type: "heading", text: t("doctor.tools") });
  nodes.push({
    type: "table",
    head: [[t("doctor.col.category"), t("doctor.col.tool"), t("doctor.col.status"), t("doctor.col.source"), t("doctor.col.path")]],
    body: report.tools.map((item) => [
      item.category,
      item.command,
      item.status === "ok" ? t("doctor.status.ok") : item.status === "warning" ? t("doctor.status.warning") : t("doctor.status.missing"),
      t(`doctor.source.${item.source}`),
      item.note,
    ]),
  });

  return nodes;
}
