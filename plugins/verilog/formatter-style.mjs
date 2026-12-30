import { constants, openSync, closeSync, fstatSync, readSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { parseSafeArgs } from "./linter.mjs";
import { t } from "./i18n.mjs";

const MAX_FLAGS_BYTES = 16 * 1024;
const ALIGNMENT = /^(align|flush-left|preserve|infer)$/;
const INDENTATION = /^(indent|wrap)$/;
const BOOLEAN = /^(true|false)$/i;
const NUMERIC = /^[0-9]{1,4}$/;
const STYLES = new Map([
  ...["assignment_statement", "case_items", "class_member_variable", "distribution_items", "enum_assignment_statement", "formal_parameters", "module_net_variable", "named_parameter", "named_port", "parameter_declaration", "port_declarations", "struct_union_members"].map((name) => [`${name}_alignment`, ALIGNMENT]),
  ...["formal_parameters", "named_parameter", "named_port", "port_declarations"].map((name) => [`${name}_indentation`, INDENTATION]),
  ...["class_parameter_space", "compact_indexing_and_selections", "expand_coverpoints", "port_declarations_right_align_packed_dimensions", "port_declarations_right_align_unpacked_dimensions", "try_wrap_long_lines", "wrap_end_else_clauses"].map((name) => [name, BOOLEAN]),
  ...["column_limit", "indentation_spaces", "wrap_spaces", "line_break_penalty", "over_column_limit_penalty"].map((name) => [name, NUMERIC]),
  ["alignment_group_boundary", /^(none|blank-lines|separator-comments|blank-lines-and-separator-comments)$/],
  ["line_terminator", /^(auto|CR|LF|CRLF)$/i],
]);

function addStyleFlags(values, flags) {
  for (let i = 0; i < flags.length; i++) {
    const match = /^--([a-z][a-z_]*)(?:=(.*))?$/.exec(flags[i]);
    if (!match) throw new Error(t("tool.format_style", { flag: flags[i] }));
    let [, key, value] = match;
    if (key.startsWith("no") && STYLES.get(key.slice(2)) === BOOLEAN && value === undefined) {
      key = key.slice(2);
      value = "false";
    }
    const rule = STYLES.get(key);
    if (value === undefined) {
      if (i + 1 < flags.length && !flags[i + 1].startsWith("--")) value = flags[++i];
      else if (rule === BOOLEAN) value = "true";
    }
    if (value === undefined || !rule?.test(value)) throw new Error(t("tool.format_style", { flag: flags[i] }));
    values.set(key, value);
  }
}

function isBelow(root, path) {
  const tail = relative(root, path);
  return !isAbsolute(tail) && tail !== ".." && !tail.startsWith(`..${sep}`);
}

/** 僅搜尋工作區內最近的固定檔名，單次讀取有上限，也不解析巢狀旗標檔。 */
function readProjectFlagFile(workspaceRoot, filePath) {
  if (!workspaceRoot || !filePath || !isAbsolute(workspaceRoot) || !isAbsolute(filePath)) return "";
  const root = realpathSync(workspaceRoot);
  let dir = realpathSync(dirname(filePath));
  while (isBelow(root, dir)) {
    const path = join(dir, ".verible-format.flags");
    let fd;
    try {
      const resolved = realpathSync(path);
      if (!isBelow(root, resolved)) throw new Error(t("tool.format_flagfile"));
      const entry = statSync(resolved);
      if (!entry.isFile() || entry.size > MAX_FLAGS_BYTES) throw new Error(t("tool.format_flagfile"));
      fd = openSync(resolved, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > MAX_FLAGS_BYTES) throw new Error(t("tool.format_flagfile"));
      const buffer = Buffer.alloc(MAX_FLAGS_BYTES + 1);
      const length = readSync(fd, buffer, 0, buffer.length);
      if (length > MAX_FLAGS_BYTES) throw new Error(t("tool.format_flagfile"));
      return buffer.toString("utf8", 0, length);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
    if (dir === root) break;
    dir = dirname(dir);
  }
  return "";
}

/** 專案風格先套用，再由使用者設定覆寫。只傳給 Verible 已知的排版參數。 */
export function veribleStyleArguments(settings, options) {
  const file = settings.formatterProjectFlags === false ? "" : readProjectFlagFile(options.workspaceRoot, options.filePath);
  const lines = file.replace(/^\uFEFF/, "").split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  const values = new Map();
  addStyleFlags(values, lines.flatMap(parseSafeArgs));
  addStyleFlags(values, parseSafeArgs(settings.formatterArguments));
  return [...values].map(([key, value]) => `--${key}=${value}`);
}
