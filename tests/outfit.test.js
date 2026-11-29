import test from "node:test";
import assert from "node:assert/strict";
import { readTodayLook, shouldShareOutfit, outfitPhotoPrompt, outfitConsistencyHint, apparelContextText, OUTFIT_LOOK_LIMIT } from "../lib/outfit.js";
import { parseChatImage } from "../lib/chat-image.js";

test("今日穿搭跨天作废：昨天的衣服不穿到今天", () => {
  const raw = { date: "2026-11-25", look: "米白针织开衫 + 灰蓝直筒裤", at: "2026-11-25T10:00:00.000Z", photoAt: null };
  assert.equal(readTodayLook(raw, "2026-11-26"), null, "日期对不上就当没有");
  assert.equal(readTodayLook(raw, "2026-11-25")?.look, "米白针织开衫 + 灰蓝直筒裤");
});

test("今日穿搭形状坏了就回落到「今天还没定」", () => {
  for (const raw of [null, undefined, {}, [], 1, "x", { date: "2026-11-26" }, { date: "2026-11-26", look: "   " }]) {
    assert.equal(readTodayLook(raw, "2026-11-26"), null);
  }
  // 空日期、空当天都不猜。
  assert.equal(readTodayLook({ date: "", look: "裙子" }, "2026-11-26"), null);
  assert.equal(readTodayLook({ date: "2026-11-26", look: "裙子" }, ""), null);
});

test("今日穿搭去掉多余空白、按上限截断，不把长文塞进上下文", () => {
  const look = `${"白衬衫 ".repeat(80)}`;
  const row = readTodayLook({ date: "2026-11-26", look: `  米白  针织\n开衫  ` }, "2026-11-26");
  assert.equal(row.look, "米白 针织 开衫");
  const long = readTodayLook({ date: "2026-11-26", look }, "2026-11-26");
  assert.equal(long.look.length, OUTFIT_LOOK_LIMIT);
});

test("今日穿搭四闸：没开、没参考照、今天已拍过、今天还没定，都不走", () => {
  assert.equal(shouldShareOutfit({ enabled: false, hasReference: true, look: { look: "白衬衫" } }), false);
  assert.equal(shouldShareOutfit({ enabled: true, hasReference: false, look: { look: "白衬衫" } }), false);
  assert.equal(shouldShareOutfit({ enabled: true, hasReference: true, sentToday: true, look: { look: "白衬衫" } }), false);
  assert.equal(shouldShareOutfit({ enabled: true, hasReference: true, look: null }), false, "今天还没定就不拍");
  assert.equal(shouldShareOutfit({ enabled: true, hasReference: true, look: { look: "   " } }), false);
  assert.equal(shouldShareOutfit({ enabled: true, hasReference: true, look: { look: "白衬衫 + 灰裤" } }), true);
});

test("穿搭提示词：今天定过就锁死这套，没定就让它自己定并写回标记", () => {
  const first = outfitPhotoPrompt({ look: null, hasReference: true });
  assert.match(first, /今天还没定穿什么/);
  assert.match(first, /写进标记的 outfit 字段/);
  assert.match(first, /一天最多一张穿搭照/);

  const later = outfitPhotoPrompt({ look: { look: "黑红旗袍 + 银色细环" }, hasReference: true });
  assert.match(later, /你今天穿的是这套：黑红旗袍 \+ 银色细环/);
  assert.match(later, /照片必须和这套一致，不许换衣服/);
  assert.doesNotMatch(later, /今天还没定穿什么/);
});

test("穿搭提示词：没参考照只能拍衣服，不拿身体冒充自己", () => {
  const text = outfitPhotoPrompt({ look: null, hasReference: false });
  assert.match(text, /只能拍衣服和配饰（self=false）/);
  assert.doesNotMatch(text, /可以露脸/);
});

test("同一套的一致性提示只在今天定过时出现", () => {
  assert.equal(outfitConsistencyHint(null), "");
  assert.equal(outfitConsistencyHint({}), "");
  assert.match(outfitConsistencyHint({ look: "白衬衫" }), /你今天穿的是：白衬衫/);
});

test("聊天里的穿搭上下文：这是她自己挑的，评价只是建议", () => {
  const text = apparelContextText("米白开衫 + 灰蓝直筒裤", "阿澈");
  assert.match(text, /【你今天穿的】米白开衫 \+ 灰蓝直筒裤/);
  assert.match(text, /不是等她点头才定的/);
  assert.match(text, /那只是建议/);
  assert.match(text, /不是为了让她高兴/);
  assert.match(text, /阿澈的审美踩一脚/);
  // 今天还没定就不塞这一段，也不替她编一套衣服。
  assert.equal(apparelContextText(""), "");
  assert.equal(apparelContextText(null), "");
  assert.equal(apparelContextText("   "), "");
});

test("生图标记认 outfit，旧标记照旧，坏字段整条丢弃", () => {
  const withOutfit = parseChatImage('配文 [生图:{"prompt":"镜前自拍","self":true,"outfit":"米白开衫 + 灰蓝裤"}]');
  assert.equal(withOutfit.status, "valid");
  assert.equal(withOutfit.request.outfit, "米白开衫 + 灰蓝裤");
  assert.equal(withOutfit.text, "配文");

  const legacy = parseChatImage('配文 [生图:{"prompt":"一杯咖啡","self":false}]');
  assert.equal(legacy.status, "valid");
  assert.equal(legacy.request.outfit, undefined, "旧标记不带 outfit 也能用");

  // 不认识的键仍然算坏协议，不能悄悄放过。
  const bad = parseChatImage('[生图:{"prompt":"镜前自拍","self":true,"whatever":1}]');
  assert.equal(bad.status, "invalid");
  assert.equal(bad.request, null);
  assert.equal(bad.text, "");

  // outfit 不是字符串就当没写，标记本身不废。
  const notString = parseChatImage('[生图:{"prompt":"镜前自拍","self":true,"outfit":123}]');
  assert.equal(notString.status, "valid");
  assert.equal(notString.request.outfit, undefined);
});

test("outfit 太长按上限截断，不撑爆上下文", () => {
  const long = "长".repeat(OUTFIT_LOOK_LIMIT + 80);
  const parsed = parseChatImage(`[生图:{"prompt":"镜前自拍","self":true,"outfit":"${long}"}]`);
  assert.equal(parsed.status, "valid");
  assert.equal(parsed.request.outfit.length, OUTFIT_LOOK_LIMIT);
});