import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveWincLocale } from "../plugins/verilog/i18n.mjs";

test("保留 Winc 的簡中與英文選擇，並還原被 0.4.0 併入簡中的繁中", () => {
  assert.equal(resolveWincLocale("zh-CN", "zh-TW", "en-US"), "zh-TW");
  assert.equal(resolveWincLocale("zh-CN", "auto", "zh-Hant-TW"), "zh-TW");
  assert.equal(resolveWincLocale("zh-CN", "zh-CN", "zh-TW"), "zh-CN");
  assert.equal(resolveWincLocale("zh-CN", "auto", "zh-Hans-TW"), "zh-CN");
  assert.equal(resolveWincLocale("en-US", "zh-TW", "zh-TW"), "en-US");
  assert.equal(resolveWincLocale("zh-TW", "zh-CN", "en-US"), "zh-TW");
});
