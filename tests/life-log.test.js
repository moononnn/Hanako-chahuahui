import test from "node:test";
import assert from "node:assert/strict";

import {
  LIFE_DAY_CAP,
  LIFE_PROFILE_CAP,
  LIFE_PROFILE_HIT_TO_PROMOTE,
  normalizeLifeDay,
  pickSelfReportLines,
  appendLifeDayEntry,
  lifeDayText,
  normalizeLifeProfile,
  promoteProfileRows,
  pickProfileHits,
  touchProfileHits,
  touchDayHits,
  lifeProfileText,
} from "../lib/life-log.js";

// ── normalizeLifeDay ──

test("跨天作废：日期对不上或不是对象都回 null", () => {
  assert.equal(normalizeLifeDay({ date: "2026-12-10", entries: [] }, "2026-12-11"), null);
  assert.equal(normalizeLifeDay(null, "2026-12-11"), null);
  assert.equal(normalizeLifeDay("乱写", "2026-12-11"), null);
  assert.equal(normalizeLifeDay([], "2026-12-11"), null);
});

test("清洗：压空白、去控制字符、去重、空文本丢弃、kind 归 other、hits 归一", () => {
  const day = normalizeLifeDay({
    date: "2026-12-11",
    entries: [
      { text: " 吃了面 \n", kind: "eat", hits: 2, at: "t1" },
      { text: "吃了面", kind: "eat", hits: 9, at: "t2" },        // 清洗后同 text → 只留第一条
      { text: "   ", kind: "eat", hits: 1, at: "t3" },           // 空文本丢弃
      { text: "怪\u0000\u0001文本", kind: "bogus", hits: -5, at: "t4" }, // 控制字符去掉、kind→other、hits→0
    ],
  }, "2026-12-11");

  assert.equal(day.entries.length, 2);
  assert.equal(day.entries[0].text, "吃了面");
  assert.equal(day.entries[0].kind, "eat");
  assert.equal(day.entries[0].hits, 2);
  assert.equal(day.entries[1].text, "怪文本");
  assert.equal(day.entries[1].kind, "other");
  assert.equal(day.entries[1].hits, 0);
});

test("cap 截断：超过 LIFE_DAY_CAP 只留数组尾部（最新几条）", () => {
  const entries = [];
  for (let i = 0; i < LIFE_DAY_CAP + 2; i++) entries.push({ text: `第${i}条`, kind: "eat", hits: 1, at: `t${i}` });
  const day = normalizeLifeDay({ date: "2026-12-11", entries }, "2026-12-11");
  assert.equal(day.entries.length, LIFE_DAY_CAP);
  assert.equal(day.entries[0].text, "第2条");   // 丢最旧的前两条（第0、第1）
  assert.equal(day.entries.at(-1).text, `第${LIFE_DAY_CAP + 1}条`);
});

test("id 缺失时用 ld_序号 兜底", () => {
  const day = normalizeLifeDay({ date: "2026-12-11", entries: [{ text: "吃了面", kind: "eat" }] }, "2026-12-11");
  assert.equal(day.entries[0].id, "ld_0");
});

// ── pickSelfReportLines ──

test("正例：第一人称动作命中，kind 按动词粗分", () => {
  // 吃/喝/煮 → eat
  const eat = pickSelfReportLines("中午我煮了碗螺蛳粉 红油亮堂");
  assert.equal(eat.length, 1);
  assert.equal(eat[0].kind, "eat");

  // 洗/收拾 → make
  const make = pickSelfReportLines("我刚洗了碗");
  assert.equal(make[0].kind, "make");
  const tidy = pickSelfReportLines("我刚把桌子收拾了");
  assert.equal(tidy.length, 1);
  assert.equal(tidy[0].kind, "make");

  // 买/拿 → place
  const place = pickSelfReportLines("我买了袋橘子回来");
  assert.equal(place[0].kind, "place");

  // 其余 → other（晒、翻、在不在 eat/make/place 三组里）
  const other = pickSelfReportLines("我晒了会太阳");
  assert.equal(other[0].kind, "other");
});

test("真实穿帮原话：「被你说得我也整了一碗」必须入账且归 eat", () => {
  // 这是 2026-12-11 那次实机问题里的原句（她问「你也吃呀」，伙伴答不上来）。
  // 如果动词「整」不在动词表里，这句就进不了账，同样的穿帮会再来一遍。
  const lines = pickSelfReportLines("被你说得我也整了一碗 反正中午懒得动");
  assert.equal(lines.length, 1);
  assert.equal(lines[0].kind, "eat");
  assert.equal(lines[0].text, "被你说得我也整了一碗 反正中午懒得动");
});

test("泛动词看食物词分 eat/make：整了一碗→eat，整完桌子→make", () => {
  assert.equal(pickSelfReportLines("我也整了一碗")[0].kind, "eat");
  const noFood = pickSelfReportLines("我刚整完桌子");
  assert.equal(noFood[0].kind, "make");
});

test("宁漏不误：纯名词句「今天这粥配咖啡硬是香」不记（要记就得放开到任意食物词，会把她的话记成 ta 的）", () => {
  assert.deepEqual(pickSelfReportLines("今天这粥配咖啡硬是香"), []);
});

test("最多取 2 条，不改写原话", () => {
  const lines = pickSelfReportLines("中午我煮了碗螺蛳粉 红油亮堂\n我刚洗了碗\n我买了袋橘子");
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text, "中午我煮了碗螺蛳粉 红油亮堂");
  assert.equal(lines[1].text, "我刚洗了碗");
});

test("反例：问句、假设/将来词、方括号、链接都不记", () => {
  assert.deepEqual(pickSelfReportLines("我中午吃了个面？"), []);           // 含问号
  assert.deepEqual(pickSelfReportLines("如果我在家煮了面"), []);           // 如果
  assert.deepEqual(pickSelfReportLines("下次我洗了衣服"), []);             // 下次
  assert.deepEqual(pickSelfReportLines("[生图:我吃了面]"), []);            // 方括号
  assert.deepEqual(pickSelfReportLines("我吃了面 https://x.com/a"), []);   // 链接
  assert.deepEqual(pickSelfReportLines("我想吃面"), []);                  // 想（愿望，不是发生过）
  assert.deepEqual(pickSelfReportLines("你要不要我也煮一碗"), []);         // 要不要
});

// ── appendLifeDayEntry ──

test("appendLifeDayEntry 不改原对象、返回新对象", () => {
  const day = { date: "2026-12-11", entries: [] };
  const next = appendLifeDayEntry(day, { text: "吃了面", kind: "eat" });
  assert.notEqual(next, day);
  assert.deepEqual(day.entries, []);          // 原对象没被改
  assert.equal(next.entries.length, 1);
  assert.equal(next.entries[0].text, "吃了面");
  assert.equal(next.entries[0].hits, 0);
});

test("appendLifeDayEntry 同 text 或空文本原样返回（同一引用）", () => {
  const day = { date: "2026-12-11", entries: [{ id: "ld_x", text: "吃了面", kind: "eat", at: "t", hits: 0 }] };
  assert.equal(appendLifeDayEntry(day, { text: "吃了面", kind: "eat" }), day);   // 同 text
  assert.equal(appendLifeDayEntry(day, { text: "   ", kind: "eat" }), day);      // 空文本
});

// ── lifeDayText / lifeProfileText ──

test("lifeDayText：空串行为与形状、口径句固定", () => {
  assert.equal(lifeDayText(null), "");
  assert.equal(lifeDayText({ date: "d", entries: [] }), "");
  const text = lifeDayText({
    date: "2026-12-11",
    entries: [{ text: "中午给自己弄了一碗螺蛳粉", kind: "eat", at: null, hits: 0 }],
  }, { person: "她" });
  assert.match(text, /【你今天自己的日子】/);
  assert.match(text, /这些是你自己这边真发生过的事（说过的、拍过的都算），她问起就照实认，别反口说「那只是随口一说」：/);
  assert.match(text, /- 中午给自己弄了一碗螺蛳粉/);
});

test("lifeProfileText：空串行为与形状", () => {
  assert.equal(lifeProfileText([]), "");
  const text = lifeProfileText([{ text: "楼道里有只猫", kind: "pet", at: null, hits: 1 }], { person: "她" });
  assert.match(text, /【关于你自己的旧事】/);
  assert.match(text, /她这次提到了这些，你以前确实经历过；能拿来接话，但不用从头念一遍：/);
  assert.match(text, /- 楼道里有只猫/);
});

// ── pickProfileHits ──

test("pickProfileHits：命中、不命中、limit、只留长度 >= 2 的词块", () => {
  const profile = {
    rows: [
      { id: "a", text: "那碗螺蛳粉红油亮堂", kind: "eat", at: null, hits: 1 },
      { id: "b", text: "楼道里有只猫", kind: "pet", at: null, hits: 3 },
      { id: "c", text: "买了两斤橘子", kind: "place", at: null, hits: 2 },
    ],
  };

  // 命中：她这句带“螺蛳粉”（被标点切开成词块），档案 a 的 text 含“螺蛳粉”
  const hit = pickProfileHits(profile, { text: "螺蛳粉，还有吗" });
  assert.equal(hit.rows.length, 1);
  assert.equal(hit.ids[0], "a");

  // 不命中：“今天天气不错” 跟档案都不沾
  assert.deepEqual(pickProfileHits(profile, { text: "今天天气不错" }).rows, []);

  // 她自己分隔出来的「那碗」算实指，会命中 a；「猫」「呀」一个字不进 token。
  const short = pickProfileHits(profile, { text: "猫 呀 那碗" });
  assert.equal(short.rows.length, 1);
  assert.equal(short.ids[0], "a");

  // 虚词块不算凭据：「我也在」与「我也整了一碗」只共享「我也」，不该命中
  const onlyStop = pickProfileHits(
    { rows: [{ id: "d", text: "我也整了一碗螺蛳粉", kind: "eat", at: null, hits: 0 }] },
    { text: "我也在" },
  );
  assert.deepEqual(onlyStop.rows, []);

  // limit：三条都命中但只取 2 条，按 hits 降序
  const limited = pickProfileHits(profile, { text: "那碗螺蛳粉 楼道 橘子", limit: 2 });
  assert.equal(limited.rows.length, 2);
  assert.deepEqual(limited.ids, ["b", "c"]);   // hits 3 > 2，先取 b 再 c
});

// ── promoteProfileRows ──

test("promoteProfileRows：hits 未到阈值不升、到了才升、已存在则 hits+1 不重复加", () => {
  const profile = { rows: [] };

  // hits=1 不升：原样返回（同一引用）
  const dayLow = { date: "d", entries: [{ id: "ld_1", text: "吃了面", kind: "eat", at: "t", hits: 1 }] };
  assert.equal(promoteProfileRows(dayLow, profile), profile);

  // hits=2 升：新行进档案，hits 从 1 起
  const dayHigh = { date: "d", entries: [{ id: "ld_1", text: "吃了面", kind: "eat", at: "t", hits: 2 }] };
  const promoted = promoteProfileRows(dayHigh, profile);
  assert.equal(promoted.rows.length, 1);
  assert.equal(promoted.rows[0].text, "吃了面");
  assert.equal(promoted.rows[0].hits, 1);

  // 已在档案里：hits+1，不重复加
  const existing = { rows: [{ id: "lp_1", text: "吃了面", kind: "eat", at: "t", hits: 5 }] };
  const bumped = promoteProfileRows(dayHigh, existing);
  assert.equal(bumped.rows.length, 1);
  assert.equal(bumped.rows[0].hits, 6);
});

test("promoteProfileRows：照片阈值单开一档，hits=1 就升（跨天作废前得进档案）", () => {
  const profile = { rows: [] };
  // photo 条目 hits=1 → 升
  const dayPhoto = { date: "d", entries: [{ id: "ld_p", text: "桌上那碗螺蛳粉", kind: "photo", at: "t", hits: 1 }] };
  const promoted = promoteProfileRows(dayPhoto, profile);
  assert.equal(promoted.rows.length, 1);
  assert.equal(promoted.rows[0].kind, "photo");

  // 非 photo 的 hits=1 仍不升（对照）
  const dayText = { date: "d", entries: [{ id: "ld_t", text: "吃了面", kind: "eat", at: "t", hits: 1 }] };
  assert.equal(promoteProfileRows(dayText, profile), profile);
  assert.ok(LIFE_PROFILE_HIT_TO_PROMOTE === 2, "普通条目阈值仍是 2");
});

test("touchDayHits：命中 +1，不命中 changed=false 且 day 同一引用", () => {
  const day = {
    date: "2026-12-11",
    entries: [
      { id: "l1", text: "中午给自己弄了一碗螺蛳粉", kind: "eat", at: "t", hits: 0 },
      { id: "l2", text: "晒了会太阳", kind: "other", at: "t", hits: 3 },
    ],
  };

  // 命中：她的词块「螺蛳粉」落在第一条里
  const hit = touchDayHits(day, { text: "那碗螺蛳粉好吃吗" });
  assert.equal(hit.changed, true);
  assert.equal(hit.day.entries[0].hits, 1);
  assert.equal(hit.day.entries[1].hits, 3);        // 没命中的不动
  assert.equal(day.entries[0].hits, 0);            // 原对象没被改

  // 不命中：同一引用、changed=false
  const miss = touchDayHits(day, { text: "今天天气不错" });
  assert.equal(miss.changed, false);
  assert.equal(miss.day, day);
});

// ── touchProfileHits ──

test("touchProfileHits：ids 为空返回同一引用，否则 hits+1 且不改原对象", () => {
  const profile = { rows: [{ id: "a", text: "x", kind: "other", at: null, hits: 1 }] };
  assert.equal(touchProfileHits(profile, []), profile);   // 空 ids → 同一引用

  const touched = touchProfileHits(profile, ["a"]);
  assert.notEqual(touched, profile);
  assert.equal(touched.rows[0].hits, 2);
  assert.equal(profile.rows[0].hits, 1);                  // 原对象没变
});

// ── normalizeLifeProfile ──

test("normalizeLifeProfile：清洗、去重、cap、超了先掉 hits 低的", () => {
  const rows = [];
  for (let i = 0; i < LIFE_PROFILE_CAP + 3; i++) rows.push({ text: `旧事${i}`, kind: "other", hits: 1 });
  // 一条 hits 很高的、一条同 text 去重
  rows.push({ text: "特别重要的事", kind: "other", hits: 99 });
  rows.push({ text: "旧事0", kind: "other", hits: 1 });   // 与第一条同 text，去重

  const profile = normalizeLifeProfile({ rows });
  assert.ok(profile.rows.length <= LIFE_PROFILE_CAP);
  assert.ok(profile.rows.some((r) => r.text === "特别重要的事"), "hits 高的该留下");
});
