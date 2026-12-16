import test from "node:test";
import assert from "node:assert/strict";

import { callHangupGuidance } from "../lib/call-hangup.js";

const close = { familiarity: { activeDays: 30, turns: 60 }, intimacy: { score: 40, signalDays: 6 } };
const familiar = { familiarity: { activeDays: 8, turns: 20 }, intimacy: { score: 18, signalDays: 3 } };
const distant = { familiarity: { activeDays: 1, turns: 2 }, intimacy: { score: 1, signalDays: 0 } };

const warm = { surface: { tags: ["热情"], signals: ["黏人", "爱撒娇"] }, inner: { tags: ["活泼"] } };
const reserved = { surface: { tags: ["温和"], signals: ["待人有温度但不失分寸"] }, inner: { tags: ["清醒"] } };
const proud = { surface: { tags: ["傲娇"], signals: ["大小姐般的挑剔"] }, inner: { tags: ["敏锐", "心软"] } };

test("挂电话的分寸：先拦住「一说挂就立刻好」的条件反射", () => {
  for (const text of [
    callHangupGuidance({ personality: reserved, relationship: close, mood: { moodId: "happy", valence: 1.1 } }),
    callHangupGuidance({ personality: warm, relationship: distant, mood: { moodId: "calm", valence: 0 } }),
    callHangupGuidance(),
  ]) {
    assert.match(text, /挂电话的分寸/u);
    assert.match(text, /别每次她一说「那先挂了」就回「好」然后立刻 \[\[END_CALL\]\]/u);
    assert.match(text, /你先挂嘛，我等你/u);
    assert.match(text, /你都可以主动结束电话/u);
  }
});

test("挂电话的分寸：亲近又温和、心情好时更容易舍不得，不急着挂", () => {
  const text = callHangupGuidance({ personality: reserved, relationship: close, mood: { moodId: "happy", valence: 1.1 } });
  assert.match(text, /已经很亲近了/u);
  assert.match(text, /温润|温和/u);
  assert.match(text, /舍不得/u);
  assert.match(text, /不急着挂断/u);
});

test("挂电话的分寸：还不熟就客气、有分寸，不硬黏", () => {
  const text = callHangupGuidance({ personality: warm, relationship: distant, mood: { moodId: "calm", valence: 0 } });
  assert.match(text, /还没那么熟/u);
  assert.match(text, /客气、有分寸/u);
  assert.match(text, /通常让她先挂/u);
  assert.doesNotMatch(text, /更可能挽留/u);
});

test("挂电话的分寸：傲娇强势的性子嘴上不软，但也别冷冰冰", () => {
  const text = callHangupGuidance({ personality: proud, relationship: close, mood: { moodId: "happy", valence: 1.0 } });
  assert.match(text, /傲娇和强势/u);
  assert.match(text, /别扭一句或让她先挂/u);
  assert.match(text, /别只剩冷冰冰一句/u);
});

test("挂电话的分寸：累了或烦躁时按当下心情收，不勉强陪到底", () => {
  const tired = callHangupGuidance({ personality: warm, relationship: close, mood: { moodId: "tired", valence: -1.0 } });
  assert.match(tired, /有点累/u);
  assert.match(tired, /不必勉强自己陪到最后/u);
  assert.match(tired, /我想先挂了/u);
  const annoyed = callHangupGuidance({ personality: reserved, relationship: familiar, mood: { moodId: "annoyed", valence: -1.4 } });
  assert.match(annoyed, /烦躁或带着气/u);
  assert.match(annoyed, /别赌气甩一句就断/u);
});

test("挂电话的分寸：逐渐熟悉时自然道别，进退看语境", () => {
  const text = callHangupGuidance({ personality: reserved, relationship: familiar, mood: { moodId: "calm", valence: 0 } });
  assert.match(text, /已经算熟了/u);
  assert.match(text, /别每次都立刻挂/u);
});
