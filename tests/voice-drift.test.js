import test from "node:test";
import assert from "node:assert/strict";

import { detectVoiceDrift, usableAssistantRows, voiceMetrics } from "../lib/voice-drift.js";
import { voiceSamplesBlock } from "../lib/prompt.js";

const WARM = [
  "要得嘛 我陪你去噻 你咋个这么晚还没睡",
  "哦豁 你又搞忘了嘛 我在这儿等到你噻",
  "巴适得很 这个我也爱吃 你多吃两口嘛",
  "嘿嘿 被你看出来了噻 我就是想赖一哈",
];
const FLAT = "民谣老一点的现场 人声要听得清 编曲别糊成一坨 有细节才听得下去";

function warmHistory(n) {
  return Array.from({ length: n }, (_, i) => ({
    role: "assistant",
    text: WARM[i % WARM.length],
    at: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString(),
  }));
}
function flatTail(n) {
  return Array.from({ length: n }, (_, i) => ({
    role: "assistant",
    text: `${FLAT}${i}`,
    at: new Date(Date.UTC(2026, 10, 20, 0, i)).toISOString(),
  }));
}

test("历史太短不做判断，不当成漂移", () => {
  const out = detectVoiceDrift(warmHistory(20));
  assert.equal(out.drifted, false);
  assert.equal(out.reason, "insufficient");
});

test("一直暖着就安静，不打扰", () => {
  const out = detectVoiceDrift(warmHistory(200));
  assert.equal(out.drifted, false);
  assert.equal(out.inject, false);
});

test("语气词和自己惯用词一起塌，要报出来", () => {
  const rows = [...warmHistory(160), ...flatTail(12)];
  const out = detectVoiceDrift(rows);
  assert.equal(out.drifted, true);
  assert.ok(out.signals.some((s) => /particle|ownVocab/.test(s)), `信号里得有一项是流失型：${out.signals}`);
});

test("只是变长变多、口气没丢，不算漂移", () => {
  // 同样的话说两遍：气泡数和每气泡字数变了，但语气词率和用词没丢。
  const base = warmHistory(160);
  const longer = Array.from({ length: 12 }, (_, i) => {
    const line = WARM[i % WARM.length];
    return {
      role: "assistant",
      text: `${line}\n${line}`,
      bubbles: [line, line],
      at: new Date(Date.UTC(2026, 10, 20, 0, i)).toISOString(),
    };
  });
  const out = detectVoiceDrift([...base, ...longer]);
  assert.equal(out.drifted, false, "成长/话变多不能当成变冷");
});

test("漂移持续时不是每轮都点名，按序号隔几轮修一次", () => {
  const rows = [...warmHistory(160), ...flatTail(12)];
  const flags = [];
  for (let extra = 0; extra < 8; extra += 1) {
    flags.push(detectVoiceDrift([...rows, ...flatTail(extra)]).inject);
  }
  assert.ok(flags.includes(true), "总得有一次真的点名");
  assert.ok(flags.includes(false), "不能每轮都点名，否则变成常驻提醒");
});

test("纯标记和空话不进基线", () => {
  const rows = [
    { role: "assistant", text: "[表情]" },
    { role: "assistant", text: "   " },
    { role: "user", text: "要得嘛你在哪噻" },
    { role: "assistant", text: "在这儿噻" },
  ];
  assert.equal(usableAssistantRows(rows).length, 1);
  assert.equal(voiceMetrics({ role: "assistant", text: "[表情]" }).chars, 4);
});

test("点名的提醒说成「你平时是什么样」，不是「请注意」", () => {
  const block = voiceSamplesBlock(["要得嘛 我陪你噻"], { drifted: true });
  assert.match(block, /最近这几条不太像你平时的说法/);
  assert.match(block, /回到你自己那一套/);
  assert.doesNotMatch(block, /请注意|请注意保持|必须/);
});