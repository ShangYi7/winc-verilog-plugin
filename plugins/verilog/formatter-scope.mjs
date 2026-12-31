import { spawnSync } from "node:child_process";
import { basename, dirname, isAbsolute } from "node:path";
import { findInPath } from "./auto-detect.mjs";
import { t } from "./i18n.mjs";

const MAX_DIFF_CELLS = 1_000_000;

/** 以行為單位比對，先略過相同的頭尾，以免局部修改需要比對整份文件。 */
function diffLines(before, after) {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = before.length;
  let nextEnd = after.length;
  while (end > start && nextEnd > start && before[end - 1] === after[nextEnd - 1]) {
    end--;
    nextEnd--;
  }
  const rows = end - start;
  const cols = nextEnd - start;
  if (rows === 0 || cols === 0) return rows + cols ? [{ start, end, nextStart: start, nextEnd }] : [];
  if ((rows + 1) * (cols + 1) > MAX_DIFF_CELLS) throw new Error(t("tool.format_diff_limit"));

  const width = cols + 1;
  const lengths = new Uint32Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = cols - 1; j >= 0; j--) {
      const cell = i * width + j;
      lengths[cell] = before[start + i] === after[start + j]
        ? lengths[cell + width + 1] + 1 : Math.max(lengths[cell + width], lengths[cell + 1]);
    }
  }

  const changes = [];
  let current;
  let i = 0;
  let j = 0;
  while (i < rows || j < cols) {
    if (i < rows && j < cols && before[start + i] === after[start + j]) {
      if (current) changes.push(current);
      current = undefined;
      i++;
      j++;
    } else {
      current ??= { start: start + i, nextStart: start + j };
      if (j === cols || (i < rows && lengths[(i + 1) * width + j] >= lengths[i * width + j + 1])) i++;
      else j++;
      current.end = start + i;
      current.nextEnd = start + j;
    }
  }
  if (current) changes.push(current);
  return changes;
}

/** 保留每一行自己的換行符號，以便只替換目標行。 */
function lineRecords(text) {
  return text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? [];
}

/** 工具可能在目標行插入換行，將原範圍換算成後處理使用的輸出行號。 */
export function formattedLineRanges(before, after, ranges) {
  if (!ranges) return undefined;
  const original = lineRecords(before);
  const result = lineRecords(after);
  if (original.length === result.length) return ranges;
  let changes;
  try {
    changes = diffLines(original, result);
  } catch {
    return []; // 校對範圍超限時，最終編輯驗證仍會拒絕跨區修改。
  }
  const mapped = [];
  let cursor = 0;
  let offset = 0;
  const unchanged = (end) => {
    for (const [first, last] of ranges) {
      const from = Math.max(first, cursor + 1);
      const to = Math.min(last, end);
      if (from <= to) mapped.push([from + offset, to + offset]);
    }
  };
  for (const { start, end, nextStart, nextEnd } of changes) {
    unchanged(start);
    const selected = ranges.some(([first, last]) =>
      start === end ? start >= first - 1 && start <= last : start + 1 >= first && end <= last);
    if (selected && nextStart < nextEnd) mapped.push([nextStart + 1, nextEnd]);
    cursor = end;
    offset = nextEnd - end;
  }
  unchanged(original.length);
  return mapped;
}

/** 轉換 Winc 的半開選取區間，最後一行若只碰到欄首則不選取。 */
export function selectedLines(range) {
  if (!range) return undefined;
  const { start, end } = range;
  if (!start || !end || !Number.isInteger(start.line) || !Number.isInteger(end.line) || end.line < start.line) return [];
  return [[start.line, end.line > start.line && end.column === 1 ? end.line - 1 : end.line]];
}

/** 只接受指定行中的修改，格式化器若變更區間外的內容就拒絕整個結果。 */
export function scopedFormatEdits(before, after, ranges) {
  const original = lineRecords(before);
  const result = lineRecords(after);
  const changes = diffLines(original, result);
  const allowed = (index) => ranges.some(([first, last]) => index + 1 >= first && index + 1 <= last);
  const position = (index) => {
    if (index < original.length || /[\r\n]$/.test(before) || original.length === 0) return { line: index + 1, column: 1 };
    return { line: original.length, column: [...original.at(-1)].length + 1 };
  };
  if (changes.length > 1000) throw new Error(t("tool.format_diff_limit"));
  return changes.map(({ start, end, nextStart, nextEnd }) => {
    if (start === end && !allowed(start) && !allowed(start - 1)) throw new Error(t("tool.format_scope"));
    for (let line = start; line < end; line++) {
      if (!allowed(line)) throw new Error(t("tool.format_scope"));
    }
    return { start: position(start), end: position(end), text: result.slice(nextStart, nextEnd).join("") };
  });
}

/** 直接讀取 Git 的 HEAD blob，將未儲存的編輯器內容一起納入比較。 */
export function gitChangedLineRanges(filePath, text) {
  const command = findInPath(["git"]);
  if (!command || !filePath || !isAbsolute(filePath) || /[\u0000-\u001f]/.test(filePath)) throw new Error(t("tool.format_git"));
  const run = (args) => spawnSync(command, args, {
    cwd: dirname(filePath), encoding: "utf8", windowsHide: true, shell: false, timeout: 3000, maxBuffer: 16 * 1024 * 1024,
  });
  const prefix = run(["rev-parse", "--show-prefix"]);
  if (prefix.error || prefix.status !== 0) throw new Error(t("tool.format_git"));
  const ref = run(["rev-parse", "--verify", "-q", "HEAD"]);
  if (ref.error || (ref.status !== 0 && ref.status !== 1)) throw new Error(t("tool.format_git"));
  let base = "";
  if (ref.status === 0) {
    const relative = prefix.stdout.replace(/\r?\n$/, "") + basename(filePath);
    const commit = ref.stdout.trim();
    const entry = run(["--literal-pathspecs", "ls-tree", "--full-tree", "-z", commit, "--", relative]);
    if (entry.error || entry.status !== 0) throw new Error(t("tool.format_git"));
    if (entry.stdout) {
      const blob = run(["cat-file", "blob", `${commit}:${relative}`]);
      if (blob.error || blob.status !== 0) throw new Error(t("tool.format_git"));
      base = blob.stdout;
    }
  }
  const normalized = (value) => lineRecords(value).map((line) => line.replace(/[\r\n]+$/, ""));
  return diffLines(normalized(base), normalized(text))
    .filter((change) => change.nextStart < change.nextEnd)
    .map((change) => [change.nextStart + 1, change.nextEnd]);
}
