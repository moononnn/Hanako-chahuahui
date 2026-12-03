import test from "node:test";
import assert from "node:assert/strict";

import {
  SELF_STICKER_ERRAND_DAILY_LIMIT,
  SELF_STICKER_ERRAND_GAP_MS,
  SELF_STICKER_ERRAND_MAX_TRIES,
  detectSelfStickerErrand,
  errandDone,
  errandGaveUp,
  errandOwedLine,
  errandRipe,
  errandTryFailed,
  normalizeErrand,
} from "../lib/self-sticker-errand.js";

const at = (iso) => new Date(iso).toISOString();
const NOW = Date.parse("2026-12-02T10:00:00.000Z");

test("认得出她哪句话是在要一张「你自己的表情」", () => {
  // 实机原话（2026-12-02）
  assert.ok(detectSelfStickerErrand("那你也照着做一个你的早安表情包吧？"), "做一个你的");
  assert.ok(detectSelfStickerErrand("笨嘞，是那个参考我的早安表情包你自己做一版你的早安表情包呀"), "你自己做一版");
  assert.ok(detectSelfStickerErrand("hhhhh，做了新表情包跟你显摆咯，你喜欢的话也可以给自己做一个"), "放权也算");
  assert.ok(detectSelfStickerErrand("你想做就做哈"), "想做就做");
  assert.ok(detectSelfStickerErrand("照着这张做一个嘛"), "照这张做");
});

test("认不出的不硬认：点评一张图不算在点它", () => {
  assert.equal(detectSelfStickerErrand("这个可以做个表情包"), "");
  assert.equal(detectSelfStickerErrand("这张图好可爱"), "");
  assert.equal(detectSelfStickerErrand(""), "");
  assert.equal(detectSelfStickerErrand("   "), "");
  assert.equal(detectSelfStickerErrand("做个表情包吧"), "", "没说是它自己那张，不算欠条");
  // 2026-12-03 实机：她说「你自己做那张没做好诶，我重新给你做了一版」，
  // 描述的是已经做完的那张，结果被当成又点了一单，白画一张。
  assert.equal(detectSelfStickerErrand("你自己做那张没做好诶，我重新给你做了一版"), "", "描述已做完的不算点单");
  assert.equal(detectSelfStickerErrand("用你自己做的那张也行哈"), "", "同样是描述");
  assert.ok(detectSelfStickerErrand("你自己做一张嘛"), "带量词才是真要一张");
  assert.equal(detectSelfStickerErrand("啊".repeat(300)), "", "超长的灌水不认");
});

test("欠条只认自己写的形状，坏数据当没有", () => {
  assert.equal(normalizeErrand(null), null);
  assert.equal(normalizeErrand({}), null);
  assert.equal(normalizeErrand({ at: "不是时间" }), null);
  const row = normalizeErrand({ at: "2026-12-02T08:41:00.000Z", said: "给自己做一个", tries: -5, sourceId: "img_1" });
  assert.equal(row.tries, 0, "负数收成 0");
  assert.equal(row.said, "给自己做一个");
  assert.equal(normalizeErrand({ at: "2026-12-02T08:41:00.000Z", tries: 99 }).tries, 9, "次数有上限，不吃脏数据");
});

test("该不该动手：完成、认栽、试满、当天满额、两小时内都不做", () => {
  const errand = { at: at("2026-12-02T08:41:00.000Z"), said: "给自己做一个" };
  const base = { now: NOW, day: "2026-12-02" };
  assert.equal(errandRipe(errand, base), true, "干净的欠条该做");
  assert.equal(errandRipe(null, base), false, "没有欠条当然不做");
  assert.equal(errandRipe(errandDone(errand, { now: NOW }), base), false, "已经还完了");
  assert.equal(errandRipe(errandGaveUp(errand, { now: NOW }), base), false, "认栽了就不再试");
  assert.equal(errandRipe({ ...errand, tries: SELF_STICKER_ERRAND_MAX_TRIES }, base), false, "试满了不做");
  assert.equal(errandRipe(errand, { ...base, last: { day: "2026-12-02", count: SELF_STICKER_ERRAND_DAILY_LIMIT, at: at("2026-12-02T09:00:00.000Z") } }), false, "一天五张封顶");
  assert.equal(errandRipe(errand, { ...base, last: { day: "2026-12-02", at: new Date(NOW - 60 * 60_000).toISOString() } }), false, "一小时内刚做过");
  assert.equal(errandRipe(errand, { ...base, last: { day: "2026-12-02", at: new Date(NOW - SELF_STICKER_ERRAND_GAP_MS - 1000).toISOString() } }), true, "隔够两小时就能再来");
  assert.equal(errandRipe(errand, { ...base, last: { day: "2026-12-01", count: 9, at: at("2026-12-01T20:00:00.000Z") } }), true, "昨天做再多也不算今天");
});

test("没做成几次就认栽，不一直烧钱", () => {
  const errand = { at: at("2026-12-02T08:41:00.000Z") };
  let row = errand;
  for (let i = 0; i < SELF_STICKER_ERRAND_MAX_TRIES; i += 1) row = errandTryFailed(row, { now: NOW });
  assert.equal(row.tries, SELF_STICKER_ERRAND_MAX_TRIES);
  assert.ok(row.gaveUpAt, "到上限就认栽");
});

test("认栽之后会有一句交代，说过一次就不再念", () => {
  const errand = { at: at("2026-12-02T08:41:00.000Z") };
  assert.equal(errandOwedLine(errand), "", "还没认栽时不用交代，正做着");
  const gaveUp = errandGaveUp(errand, { now: NOW });
  const line = errandOwedLine(gaveUp);
  assert.match(line, /老实说/);
  assert.match(line, /没弄成/);
  assert.equal(errandOwedLine({ ...gaveUp, toldAt: at("2026-12-02T11:00:00.000Z") }), "", "说过了就不再念");
  assert.equal(errandOwedLine(errandDone(errand, { now: NOW })), "", "做成了不念");
});

test("点单那句话记进账里，同一句只认一次（2026-12-03）", () => {
  // 实机：21:37 点的单 21:40 就做好了，21:41 下一轮那句老话还在窗口里，
  // 又记一笔，于是 23:48 再还一次、第二天 06:49 又还一次，同一张表情包做了三遍。
  const row = normalizeErrand({ at: at("2026-12-02T12:37:00.000Z"), said: "你自己做一个", askedId: "m_abc", askedDay: "2026-12-02" });
  assert.equal(row.askedId, "m_abc");
  assert.equal(row.askedDay, "2026-12-02");
  // 老数据没这两个字段也不能炸
  const old = normalizeErrand({ at: at("2026-12-02T12:37:00.000Z"), said: "你自己做一个" });
  assert.equal(old.askedId, "");
  assert.equal(old.askedDay, "");
});

test("欠条不跨天还：睡一觉起来不该突然说「我那张弄好了」（2026-12-03）", () => {
  // 实机：21:47 点的单挂到第二天 06:49，她发张早安图就被拿去还账。
  const owed = normalizeErrand({ at: at("2026-12-02T13:47:00.000Z"), said: "你自己做一个", askedDay: "2026-12-02" });
  assert.equal(errandRipe(owed, { now: Date.parse("2026-12-02T21:50:00.000Z"), day: "2026-12-02" }), true, "当天内照还");
  assert.equal(errandRipe(owed, { now: Date.parse("2026-12-02T22:49:00.000Z"), day: "2026-12-03" }), false, "跨天就不还了");
  // 没记日期的老欠条不受这条影响
  const legacy = normalizeErrand({ at: at("2026-12-02T13:47:00.000Z"), said: "你自己做一个" });
  assert.equal(errandRipe(legacy, { now: Date.parse("2026-12-02T22:49:00.000Z"), day: "2026-12-03" }), true);
});
