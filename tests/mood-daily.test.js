import test from "node:test";
import assert from "node:assert/strict";
import {
  LOW_LINE, MOOD_GRID, MOOD_WEIGHTS, STREAK_LIMIT,
  EVENT_FLOOR, applyDayEvent, dailyNoise,
  reactionDelta, emptyMoodDay, moodBrief, moodById,
  nextStreak, pickGrid, readMoodDay, settleDay, sleepOffset,
  COMFORT_FLOOR, applyComfort, careIntent, comfortGain, comfortProfile, parseMoodMarker,
} from "../lib/mood-daily.js";

const at = (iso) => new Date(iso);

test("同一天同一个伙伴，结算几次都是同一个心情", () => {
  const opts = { now: at("2026-10-24T09:00:00+08:00"), agentId: "hanako", sleepHours: 6.5 };
  const a = settleDay(null, opts);
  const b = settleDay(null, opts);
  assert.equal(a.moodId, b.moodId);
  assert.equal(a.intensity, b.intensity);
  assert.equal(a.valence, b.valence);
});

test("换一天就换一个运气：一百天里至少出现三种心情", () => {
  const seen = new Set();
  for (let i = 0; i < 100; i += 1) {
    const now = new Date(Date.UTC(2026, 0, 1 + i, 1, 0, 0));
    seen.add(settleDay(null, { now, agentId: "hanako" }).moodId);
  }
  assert.ok(seen.size >= 3, `一百天只落了 ${seen.size} 种`);
});

test("不同伙伴同一天不是同一个心情", () => {
  const now = at("2026-10-24T09:00:00+08:00");
  const ids = ["hanako", "alpha", "beta", "gamma"];
  const moods = new Set(ids.map((agentId) => settleDay(null, { now, agentId }).moodId));
  assert.ok(moods.size >= 2, "四个人同一天全是同一个心情，那就不叫各过各的");
});

test("说不清那部分落在 -1..1，同一天稳定", () => {
  const now = at("2026-10-24T09:00:00+08:00");
  const a = dailyNoise(now, "hanako");
  assert.equal(a, dailyNoise(now, "hanako"));
  assert.ok(a >= -1 && a <= 1);
  const next = at("2026-10-25T09:00:00+08:00");
  assert.notEqual(a, dailyNoise(next, "hanako"));
});

test("睡得够睡得好，睡得少偏沉", () => {
  assert.equal(sleepOffset(0), 0, "没数据不多不少");
  assert.ok(sleepOffset(7.5) > sleepOffset(5));
  assert.ok(sleepOffset(4.5) < 0);
  assert.ok(sleepOffset(20) <= 0.5);
});

test("大样本分布偏暖：低落是少数日子，需要哄的极少", () => {
  const tally = {};
  const N = 4000;
  for (let i = 0; i < N; i += 1) {
    const now = new Date(Date.UTC(2026, 0, 1 + (i % 365), 1, 0, 0));
    const day = settleDay(null, { now, agentId: `a${i}` });
    tally[day.moodId] = (tally[day.moodId] ?? 0) + 1;
  }
  const share = (ids) => ids.reduce((sum, id) => sum + (tally[id] ?? 0), 0) / N;
  const warm = share(["happy", "calm", "bliss", "excited", "moved", "missing"]);
  const askCare = share(["hurt", "angry"]);
  assert.ok(warm > 0.62, `暖的日子只占 ${(warm * 100).toFixed(1)}%`);
  assert.ok(askCare < 0.09, `要哄的日子占 ${(askCare * 100).toFixed(1)}%，太多了`);
});

test("连着沉两天，第三天拉回中性以上", () => {
  const low = { ...emptyMoodDay("2026-10-22"), moodId: "sad", valence: -2, streak: STREAK_LIMIT, settledAt: "2026-10-22T20:00:00.000Z" };
  for (const id of ["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8"]) {
    const now = at("2026-10-23T09:00:00+08:00");
    const day = settleDay(low, { now, agentId: id, sleepHours: 4.5 });
    assert.ok(day.valence >= -0.4, `${id} 第三天落到 ${day.label ?? day.moodId}(${day.valence})，没拉回来`);
  }
});

test("事件只动浓淡：一句好话不能让她从委屈变成幸福", () => {
  const day = { ...emptyMoodDay("2026-10-24"), moodId: "hurt", valence: -1.8, intensity: 0.6, settledAt: "2026-10-24T00:00:00.000Z" };
  const next = applyDayEvent(day, { delta: 0.3 });
  assert.equal(next.moodId, "hurt", "一句好话不该换格");
  assert.ok(next.valence > day.valence);
});

test("攒够了才换格", () => {
  const day = { ...emptyMoodDay("2026-10-24"), moodId: "calm", valence: 0, intensity: 0.4, settledAt: "2026-10-24T00:00:00.000Z" };
  let current = day;
  for (let i = 0; i < 6; i += 1) current = applyDayEvent(current, { delta: 0.35 });
  assert.notEqual(current.moodId, "calm");
  assert.ok(current.valence > 1.5);
});

test("往下掉比往上快", () => {
  const day = { ...emptyMoodDay("2026-10-24"), moodId: "calm", valence: 0, intensity: 0.4, settledAt: "2026-10-24T00:00:00.000Z" };
  const down = applyDayEvent(day, { delta: -0.6 });
  const up = applyDayEvent(day, { delta: 0.35 });
  assert.ok(Math.abs(down.valence) > Math.abs(up.valence));
});

test("连续低落天数只数沉、不数暖", () => {
  assert.equal(nextStreak({ ...emptyMoodDay("2026-10-24"), valence: -1.2, streak: 1 }), 2);
  assert.equal(nextStreak({ ...emptyMoodDay("2026-10-24"), valence: 1.2, streak: 2 }), 0);
  assert.equal(nextStreak({ ...emptyMoodDay("2026-10-24"), valence: LOW_LINE - 0.01, streak: 0 }), 1);
});

test("给生成用的话里不出现数字，也不许出现哄人求助", () => {
  for (const mood of MOOD_GRID) {
    const line = moodBrief({ ...emptyMoodDay("2026-10-24"), moodId: mood.id, intensity: 0.8 });
    assert.equal(typeof line, "string");
    assert.ok(line.length > 0);
    assert.doesNotMatch(line, /\d/, `${mood.label} 的说明里带了数字`);
    assert.doesNotMatch(line, /哄|安慰我|你都不|陪陪我/u, `${mood.label} 的说明在索取`);
  }
});

test("账本字段坏了也不抛", () => {
  const day = readMoodDay({ moodId: "乱写", intensity: "很大", valence: null, streak: -3, events: "几次" });
  assert.equal(day.moodId, "calm");
  assert.equal(day.intensity, 0.5);
  assert.equal(day.streak, 0);
  assert.equal(day.events, 0);
  assert.deepEqual(readMoodDay(null), emptyMoodDay());
});

test("抽签不会掉到权重为零的格外面", () => {
  for (const r of [0, 0.01, 0.5, 0.99, 0.999999]) {
    const id = pickGrid(0, r);
    assert.ok(moodById(id), `${r} 抽出了不存在的格 ${id}`);
  }
});

test("从一句话读力度：重的掉得多，夸的涨得少，拿不准就不动", () => {
  assert.equal(reactionDelta("你都不管我，我伤心了"), -0.6);
  assert.equal(reactionDelta("你老给我推这个，我都看不懂！"), -0.35);
  assert.equal(reactionDelta("闺闺抱抱我"), 0.3);
  assert.ok(reactionDelta("今天试了一下那个长截图，整页都撑开了，看着比之前舒服很多，界面也比原来那个版本清爽") > 0);
  assert.equal(reactionDelta("嗯"), 0.05);
  assert.equal(reactionDelta(""), 0);
  assert.equal(reactionDelta("在写代码"), 0);
});

test("白天的单句话掉不到委屈和生气：那两格只从日盘来", () => {
  let day = { ...emptyMoodDay("2026-10-24"), moodId: "calm", valence: 0, intensity: 0.4, settledAt: "2026-10-24T00:00:00.000Z" };
  for (let i = 0; i < 20; i += 1) day = applyDayEvent(day, { delta: -1 });
  assert.ok(day.valence >= EVENT_FLOOR, `掉到 ${day.valence} 了`);
  assert.notEqual(day.moodId, "hurt");
  assert.notEqual(day.moodId, "angry");
});

// ── 被安慰那一侧（2026-12-07）──

const sadDay = () => ({ ...emptyMoodDay("2026-12-07"), moodId: "sad", valence: -0.91, intensity: 0.45, settledAt: "2026-12-07T00:00:00.000Z" });

test("递减按「同一种话」算：换个说法就是新的一笔，不继承上一句的衰减", () => {
  const first = comfortProfile("我知道你今天被那件事堵得难受", "faint");
  const second = comfortProfile("不是我催你好起来，是这会儿你确实不好受", "faint");
  assert.notEqual(first.key, second.key, "两句话不一样，不该算同一类");
  assert.equal(comfortGain(second, 0), comfortGain(first, 0));
  // 同一句换个标点、空格，还是同一句
  assert.equal(comfortProfile("我知道你今天被那件事堵得难受。", "faint").key, first.key);
});

test("同一句套话反复说才掉，而且掉得更狠；不掉到零，不会变成反效果", () => {
  const profile = comfortProfile("抱抱你", "faint");
  assert.equal(profile.template, true, "常见句式该归到套话里");
  const gains = Array.from({ length: 6 }, (_, i) => comfortGain(profile, i));
  assert.ok(gains[0] > gains[1] && gains[1] > gains[2], "重复的套话该明显变薄");
  for (let i = 1; i < gains.length; i += 1) {
    assert.ok(gains[i] <= gains[i - 1]);
    assert.ok(gains[i] > 0, `第 ${i} 句变成零或负数了`);
  }
  // 套话比走心的话起价低
  const plain = comfortProfile("我知道你今天被那件事堵得难受", "faint");
  assert.ok(comfortGain(profile, 0) < comfortGain(plain, 0));
});

test("不同类的套话互不拖累：抱了一句，再说一句别难过还是满额", () => {
  const hug = comfortProfile("抱抱", "faint");
  const comfort = comfortProfile("别难过了", "faint");
  const comforted = comfortProfile("会好的", "faint");
  assert.notEqual(hug.key, comfort.key);
  assert.notEqual(comfort.key, comforted.key);
  assert.equal(comfortGain(comfort, 0), comfortGain(hug, 0));
});

test("走心的话不重复就满额，原句照搬才掉", () => {
  const line = "你不用说得好听，我知道你今天是真的累";
  assert.equal(comfortProfile(line, "deep").template, false, "被说动的话不该被当成套话");
  let day = sadDay();
  const first = applyComfort(day, { kind: "deep", text: line, sourceId: "m1" });
  assert.equal(first.gain, 1.1);
  // 换一句一样走心的：还是接近满额
  const other = applyComfort(first.day, { kind: "deep", text: "你今天一直忍着，我看得出来", sourceId: "m2" });
  assert.ok(other.gain > 0.3, `换了说法还掉了这么多：${other.gain}`);
  // 原句照搬：掉
  const repeat = applyComfort(first.day, { kind: "deep", text: line, sourceId: "m3" });
  assert.ok(repeat.gain < first.gain * 0.7, `原句重复还拿了 ${repeat.gain}`);
});

test("不是每说一句就掉：不同的话各拿各的满额", () => {
  let day = sadDay();
  const lines = ["我知道你今天被那件事堵得难受", "不是我催你好起来，是这会儿你确实不好受", "你说出来就好，剩下的事慢慢来"];
  const gains = [];
  lines.forEach((text, i) => {
    const result = applyComfort(day, { kind: "faint", text, sourceId: `n${i}` });
    gains.push(result.gain);
    day = result.day;
  });
  assert.deepEqual(gains, [0.08, 0.08, 0.08], "三句不同的话不该被前一句拖下去");
});

test("说到点上的那一句能把人从闷里拉出来，落点是感动或平静，不是想念", () => {
  const result = applyComfort(sadDay(), { kind: "deep", text: "我知道你是被那件事堵住的", why: "她说出了我在烦什么" });
  assert.equal(result.applied, true);
  assert.ok(result.day.valence > -0.1, `只抬到 ${result.day.valence}`);
  assert.ok(["moved", "calm", "happy"].includes(result.day.moodId), `落到了 ${result.day.moodId}`);
});

test("一天只给一次大跳，第二次照样算数、但只算小笔", () => {
  let day = sadDay();
  const first = applyComfort(day, { kind: "deep", sourceId: "m1" });
  day = first.day;
  assert.equal(day.deepUsed, 1);
  const second = applyComfort(day, { kind: "deep", sourceId: "m2" });
  assert.equal(second.kind, "mild");
  assert.ok(second.gain > 0 && second.gain < first.gain);
  assert.ok(second.day.valence > day.valence);
});

test("同一条消息不重复记账，安慰也不会把人推得比原来更冷", () => {
  const day = sadDay();
  const first = applyComfort(day, { kind: "deep", sourceId: "m1" });
  const again = applyComfort(first.day, { kind: "deep", sourceId: "m1" });
  assert.equal(again.applied, false);
  assert.equal(again.day.valence, first.day.valence);

  // 已经很高兴的时候再被安慰：只会更暖，不会掉回冷格子
  const happyDay = { ...emptyMoodDay("2026-12-07"), moodId: "bliss", valence: 2.3, intensity: 0.9, settledAt: "2026-12-07T00:00:00.000Z" };
  const warmer = applyComfort(happyDay, { kind: "deep" });
  assert.ok(moodById(warmer.day.moodId).valence >= moodById(happyDay.moodId).valence);
  assert.ok(warmer.day.valence >= happyDay.valence);
});

test("一整天反复安慰也只会慢慢变暖，不会一路刷到爆表", () => {
  let day = { ...emptyMoodDay("2026-12-07"), moodId: "calm", valence: 0, intensity: 0.4, settledAt: "2026-12-07T00:00:00.000Z" };
  for (let i = 0; i < 30; i += 1) day = applyComfort(day, { kind: "faint", sourceId: `f${i}` }).day;
  assert.ok(day.valence <= 3);
  assert.ok(day.valence > 0, "三十句关心一句都没算数，那就又回到原来了");
});

test("认得出照顾人的话，不拿普通聊天乱加", () => {
  for (const text of ["别难过了", "我陪你待会儿", "怎么了，是不是今天累", "抱抱"] ) assert.equal(careIntent(text), true, text);
  for (const text of ["在写代码", "今天试了长截图", "嗯"] ) assert.equal(careIntent(text), false, text);
});

test("心情标记能被认出来并从正文里剥干净，没写理由也认", () => {
  const deep = parseMoodMarker("我也说不上来，可能你说对了\n[心情:松了|她说出了我在烦什么]");
  assert.equal(deep.kind, "deep");
  assert.equal(deep.why, "她说出了我在烦什么");
  assert.equal(deep.before, "我也说不上来，可能你说对了");

  const mild = parseMoodMarker("[心情:缓了]");
  assert.equal(mild.kind, "mild");
  assert.equal(mild.before, "");

  const none = parseMoodMarker("今天就到这吧");
  assert.equal(none.found, false);
  assert.equal(none.kind, null);
  assert.equal(none.before, "今天就到这吧");

  const explicitNone = parseMoodMarker("没啥感觉[心情:没动]");
  assert.equal(explicitNone.kind, null, "她写了没动就不算，不强行加分");
  assert.equal(explicitNone.before, "没啥感觉");
});


