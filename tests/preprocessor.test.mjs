import test from "node:test";
import assert from "node:assert/strict";
import {
  buildInactiveHighlightPayloads,
  computeInactiveRegions,
  parseConfiguredMacros,
} from "../plugins/verilog/preprocessor.mjs";

test("parseConfiguredMacros 支援逗號、空白、賦值與物件格式", () => {
  assert.deepEqual([...parseConfiguredMacros("SIM=1, SYNTHESIS; DEBUG_MODE")], ["SIM", "SYNTHESIS", "DEBUG_MODE"]);
  assert.deepEqual([...parseConfiguredMacros({ A: 1, B: null, C: false })], ["A", "B"]);
  assert.deepEqual([...parseConfiguredMacros("")], []);
});

test("computeInactiveRegions 正確處理 ifdef / ifndef / elsif / else / endif 與巢狀", () => {
  const src = [
    "`define FOO 1",          // 1: active
    "`ifdef FOO",             // 2: directive (active)
    "  wire active_a;",       // 3: active
    "`elsif BAR",             // 4: directive (inactive)
    "  wire inactive_b;",     // 5: inactive
    "`else",                  // 6: directive (inactive)
    "  wire inactive_c;",     // 7: inactive
    "`endif",                 // 8: directive
    "`ifndef FOO",            // 9: directive (inactive)
    "  `define SHOULD_NOT_SET", // 10: inactive (不應生效)
    "  wire inactive_d;",     // 11: inactive
    "`else",                  // 12: directive (active)
    "  `ifdef SHOULD_NOT_SET", // 13: directive (inactive)
    "    wire inactive_e;",   // 14: inactive
    "  `endif",               // 15: directive
    "  wire active_f;",       // 16: active
    "`endif",                 // 17: directive
    "`undef FOO",             // 18: active
    "`ifdef FOO",             // 19: directive (inactive after undef)
    "  wire inactive_g;",     // 20: inactive
    "`endif",                 // 21: directive
  ].join("\n");

  const { inactiveLines, inactiveBlocks } = computeInactiveRegions(src);
  assert.deepEqual(inactiveLines, [5, 7, 10, 11, 14, 20]);
  assert.ok(inactiveBlocks.length >= 4);
});

test("computeInactiveRegions 跳過註解與字串內的假指令，並支援外部設定巨集", () => {
  const src = [
    "// `ifdef FAKE_COMMENT",
    "/* `ifdef FAKE_BLOCK",
    "   wire not_directive;",
    "*/",
    "`ifdef EXT_MACRO",
    "  wire enabled_by_ext;",
    "`else",
    "  wire disabled_by_ext;",
    "`endif",
  ].join("\n");

  const withExt = computeInactiveRegions(src, ["EXT_MACRO"]);
  assert.deepEqual(withExt.inactiveLines, [8]);

  const withoutExt = computeInactiveRegions(src, []);
  assert.deepEqual(withoutExt.inactiveLines, [6]);
});

test("buildInactiveHighlightPayloads 產生正確的 winc/setColors 與 winc/setDecorations 載荷", () => {
  const doc = {
    document: 7,
    revision: 3,
    text: "`ifdef UNDEF_M\n  wire 中文訊號;\n`endif\n",
  };
  const payload = buildInactiveHighlightPayloads(doc, [], { enabled: true });
  assert.equal(payload.colors.document, 7);
  assert.equal(payload.colors.revision, 3);
  assert.deepEqual(payload.colors.kinds, ["comment"]);
  // 第 2 行 "  wire 中文訊號;" 長度為 12 個 Unicode 字元
  assert.deepEqual(payload.colors.data, [2, 1, 12, 0]);
  assert.equal(payload.decorations.items.length, 1);
  assert.equal(payload.decorations.items[0].line, 1);
  assert.match(payload.decorations.items[0].text, /UNDEF_M/);

  // 停用時應回傳空資料以清除舊淡化
  const disabled = buildInactiveHighlightPayloads(doc, [], { enabled: false });
  assert.deepEqual(disabled.colors.data, []);
  assert.deepEqual(disabled.decorations.items, []);
});
