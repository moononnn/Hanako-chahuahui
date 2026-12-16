/**
 * 她拨出去，ta 接不接、几秒接（2026-12-14）。
 *
 * 这里盯的是尺子：睡着的人接不起来，忙的人拖，刚认识的人要想一下，
 * 连着拨更容易接。真接起来之后的声音与字幕在 call.test.js 那一侧。
 */
import test from "node:test";
import assert from "node:assert/strict";

import { planIncomingCall, dialMissLine, callAnswerSpec, RING_MAX_MS, ANSWER_MIN_MS } from "../lib/call-dial.js";

/** 熟透了：跨日、轮次、亲密度、有信号的日子都够（getStage 看的是这几项）。 */
const close = { familiarity: { activeDays: 30, turns: 60 }, intimacy: { score: 40, signalDays: 6 } };
/** 刚认识：什么都还没攒起来。 */
const stranger = { familiarity: { activeDays: 1, turns: 2 }, intimacy: { score: 1, signalDays: 0 } };
const rolls = (...values) => {
  let n = 0;
  return () => (n < values.length ? values[n++] : 0.5);
};

test("睡着：掷高就不接，理由说得清", () => {
  const plan = planIncomingCall({ sleeping: true, relationship: close, random: rolls(0.99) });
  assert.equal(plan.answer, false);
  assert.equal(plan.reason, "sleeping");
  assert.equal(plan.afterMs, RING_MAX_MS);
  assert.match(dialMissLine(plan.reason), /睡着/u);
});

test("睡着但掷得低：接了，也是迷迷糊糊地慢", () => {
  const plan = planIncomingCall({ sleeping: true, relationship: close, random: rolls(0.01) });
  assert.equal(plan.answer, true);
  assert.ok(plan.afterMs > 6000, `睡着的接起该比平时慢，实际 ${plan.afterMs}`);
});

test("刚认识：比熟人慢；忙得腾不开手：更容易接不起来", () => {
  const fresh = planIncomingCall({ relationship: stranger, random: rolls(0.01) });
  const familiar = planIncomingCall({ relationship: close, random: rolls(0.01) });
  assert.ok(fresh.afterMs > familiar.afterMs, `生疏的该更慢：${fresh.afterMs} vs ${familiar.afterMs}`);

  const heavy = planIncomingCall({ relationship: close, busy: "heavy", random: rolls(0.7) });
  assert.equal(heavy.answer, false);
  assert.equal(heavy.reason, "busy");
  assert.match(dialMissLine(heavy.reason), /忙/u);
});

test("连着拨更容易接：同一档骰子，第二通接了", () => {
  const first = planIncomingCall({ relationship: stranger, busy: "medium", redialCount: 0, random: rolls(0.7) });
  const second = planIncomingCall({ relationship: stranger, busy: "medium", redialCount: 1, random: rolls(0.7) });
  assert.equal(first.answer, false);
  assert.equal(second.answer, true);
});

test("刚聊完接得更快；等的时间永远在范围内", () => {
  const justTalked = planIncomingCall({ relationship: close, lastTalkMinutes: 1, random: rolls(0.01) });
  const longAgo = planIncomingCall({ relationship: close, lastTalkMinutes: 600, random: rolls(0.01) });
  assert.ok(justTalked.afterMs < longAgo.afterMs);
  for (const plan of [justTalked, longAgo]) {
    assert.ok(plan.afterMs >= ANSWER_MIN_MS && plan.afterMs < RING_MAX_MS, `越界：${plan.afterMs}`);
  }
});

test("心情低落时更容易没接，文案也不一样", () => {
  const low = planIncomingCall({ relationship: close, mood: { valence: -2 }, random: rolls(0.98) });
  assert.equal(low.answer, false);
  assert.equal(low.refuse, false);
  assert.equal(low.reason, "mood");
  assert.match(dialMissLine(low.reason), /情绪/u);
});

test("拒接：响两三声就挂，比响到底短得多；连着拨就不挂了", () => {
  // 睡着 + 不接 + 第二颗骰子很低 → 直接挂。
  const refused = planIncomingCall({ sleeping: true, relationship: close, random: rolls(0.99, 0.01, 0.4) });
  assert.equal(refused.answer, false);
  assert.equal(refused.refuse, true);
  assert.equal(refused.reason, "refused");
  assert.ok(refused.afterMs < 6000, `挂断要短，实际 ${refused.afterMs}`);
  assert.match(dialMissLine("refused"), /挂了/u);

  // 同一号码再拨：不挂人电话。
  const redial = planIncomingCall({ sleeping: true, relationship: close, redialCount: 1, random: rolls(0.99, 0.01, 0.4) });
  assert.equal(redial.refuse, false);
});

test("接起来那句开场白的材料：深夜和忙都写得进去，不把旧聊天递进去当话头", () => {
  const spec = callAnswerSpec({
    now: new Date("2026-12-15T02:30:00+08:00"),
    busy: "heavy",
    lastUserLine: "你喜欢嘛？喜欢的话我们就去加点动效，然后就上架去！",
    lastTalkMinutes: 50,
  });
  assert.match(spec.userText, /凌晨/u);
  assert.match(spec.userText, /忙/u);
  assert.match(spec.userText, /最近一次说话是\s*50 分钟前/u);
  assert.doesNotMatch(spec.userText, /你喜欢嘛|加点动效/u, "旧聊天那句不递进去，免得 ta 接起电话就答旧问题");
  assert.match(spec.systemPrompt, /不是在接着聊天窗口往下回话/u);
  assert.match(spec.systemPrompt, /别直接回答聊天里上一句旧话/u);
  assert.match(spec.systemPrompt, /二十字以内/u);
  // 睡着那条要压过忙：被吵醒的人不会先想工作。
  const asleep = callAnswerSpec({ now: new Date("2026-12-15T02:30:00+08:00"), sleeping: true, busy: "heavy" });
  assert.match(asleep.userText, /被这通电话吵醒/u);
});
