import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { detectRelationDefense, detectVoiceDrift, isRelationDefense, usableAssistantRows, voiceMetrics } from "../lib/voice-drift.js";
import { RELATION_RESET_TEXT, buildSystemPrompt, voiceSamplesBlock } from "../lib/prompt.js";
import { bootChahuahui } from "./helpers/app-harness.js";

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

test("漂移持续时不是每轮都点名，一天最多一次", () => {
  const rows = [...warmHistory(160), ...flatTail(12)];
  // 同一天里再说几句：上一次已经点过，这几轮都该安静
  const sameDay = Array.from({ length: 6 }, (_, i) => ({
    role: "assistant",
    text: `${FLAT}${i}`,
    at: new Date(Date.UTC(2026, 10, 20, 6, i)).toISOString(),
  }));
  const flags = sameDay.map((_, index) => detectVoiceDrift([...rows, ...sameDay.slice(0, index + 1)]).inject);
  assert.equal(flags.some(Boolean), false, "同一天里给过一次就不再点");

  // 隔一天：允许再提醒一次，不一次不管到底
  const nextDay = { role: "assistant", text: `${FLAT}第二天`, at: new Date(Date.UTC(2026, 10, 21, 6)).toISOString() };
  assert.equal(detectVoiceDrift([...rows, ...sameDay, nextDay]).inject, true, "隔天可以再给一次");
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

// ── 关系自辩/算账的重复信号（2026-12-02）──
// 下面这些样本都是构造的，不是谁的真聊天记录。

// 构造的关系自辩：话里在为自己开脱，或者把账反着算回对方头上。
const HARD = [
  "我这周明明主动找过你三回 你还说我不理你 这锅我不背",
  "冷淡我不认 我哪次冷落过你了 哪有冷淡的人这么勤快",
];
// 构造的普通对话：查证、事实澄清、玩笑、损人，都不算关系自辩。
const ORDINARY = [
  "这句是你说的吧 我这边没这句",
  "停航那条新闻是我在车站看到的，不是你告诉我的，刚才怪我记混了。",
  "就你事多 我都没好意思说你",
  "人红是非多这句我认一半 抄袭是另一回事",
  "你这招倒打一耙 手法挺熟练",
  "今晚吃的还是那家 面一般 汤好喝",
];

function row(text, extra = {}) {
  return { role: "assistant", text, at: new Date(Date.UTC(2026, 11, 1, 0, 0)).toISOString(), ...extra };
}

test("两条关系自辩之后才触发，只有一条不管", () => {
  const once = [row(ORDINARY[0]), row(HARD[0])];
  assert.equal(detectRelationDefense(once).detected, false, "单条不能预测第一条");
  assert.equal(detectRelationDefense(once).inject, false);
  const twice = [row(ORDINARY[0]), row(HARD[0]), row(HARD[1])];
  const out = detectRelationDefense(twice);
  assert.equal(out.detected, true);
  assert.equal(out.inject, true, "第一次命中就该能回正");
  assert.equal(out.count, 2);
});

test("两条直接否认也能触发，不要求各自再跟一句反算", () => {
  const out = detectRelationDefense([row("我又没不理你，围巾先放桌上。"), row("我没有晾着你。面等会儿吃。")]);
  assert.equal(out.count, 2);
  assert.equal(out.inject, true);
  assert.equal(isRelationDefense("我没忽略这条数据，算过两遍。"), false);
  assert.equal(isRelationDefense("刚才没回你，是我没听见。"), false);
});

test("触发看的是 ta 自己说的话，不看她这句说了什么", () => {
  const history = [
    { role: "user", text: "你最近是不是不太想理我" },
    row(HARD[0]),
    { role: "user", text: "算了当我没说" },
    row(HARD[1]),
    { role: "user", text: "今天买了个新杯子" },
  ];
  const out = detectRelationDefense(history);
  assert.equal(out.detected, true, "来话是别的话题也得能回正");
  assert.equal(out.inject, true);
  // 她说了冷淡、ta 只有一条自辩：还是不动。
  const single = [
    { role: "user", text: "你最近是不是不太想理我" },
    row(HARD[0]),
    { role: "user", text: "算了当我没说" },
  ];
  assert.equal(detectRelationDefense(single).detected, false);
});

test("事实澄清、玩笑和普通损人不算关系自辩", () => {
  assert.equal(isRelationDefense(ORDINARY[0]), false);
  assert.equal(isRelationDefense(ORDINARY[1]), false);
  assert.equal(isRelationDefense(ORDINARY[2]), false);
  assert.equal(isRelationDefense(ORDINARY[3]), false, "「认一半」落在非关系句里不算");
  assert.equal(isRelationDefense(ORDINARY[4]), false, "「倒打一耙」落在非关系句里不算");
  assert.equal(isRelationDefense(ORDINARY[5]), false);
  const history = ORDINARY.map((text) => row(text));
  assert.equal(detectRelationDefense(history).detected, false);
});

test("引语和链接里的内容不算 ta 现在的说法", () => {
  assert.equal(isRelationDefense("我看到一条推文 里面写『某明星倒打一耙 冷淡人设』 挺逗的"), false);
  assert.equal(isRelationDefense("【某视频标题：倒打一耙的冷淡人设】 https://example.com/a 挺好笑的"), false);
});

test("主动开口、动作和撤回过的不算普通对话", () => {
  const history = [
    row(HARD[0], { proactive: true }),
    row(HARD[1], { kind: "action" }),
    row(HARD[0], { recalled: true }),
  ];
  assert.equal(detectRelationDefense(history).detected, false);
});

test("自辩太早、已经滑出窗口，就不再管", () => {
  const old = [row(HARD[0]), row(HARD[1])];
  const filler = Array.from({ length: 12 }, (_, i) => row(ORDINARY[5]));
  const out = detectRelationDefense([...old, ...filler]);
  assert.equal(out.detected, false, "窗口 12 条，早于窗口的自辩不算");
});

test("持续命中不每轮都点名，隔几轮来一次", () => {
  const base = [row(HARD[0]), row(HARD[1])];
  const flags = [];
  for (let extra = 0; extra < 8; extra += 1) {
    const history = [...base, ...Array.from({ length: extra }, () => row(ORDINARY[5]))];
    flags.push(detectRelationDefense(history).inject);
  }
  assert.equal(flags[0], true, "命中那一轮先给一次");
  assert.ok(flags.includes(false), "不能每轮都提醒");
  assert.ok(flags.filter(Boolean).length >= 2, "隔几轮还会再来一次");
});

test("回正提示是单独一句，正向、不点名旧提示，也不塞额外样本", () => {
  assert.match(RELATION_RESET_TEXT, /想亲近就自然亲近/);
  assert.match(RELATION_RESET_TEXT, /不用证明你在乎/);
  assert.doesNotMatch(RELATION_RESET_TEXT, /认一半|认不全|没省到|要撒娇|得撒娇|必须/);
  const prompt = buildSystemPrompt({ partnerName: "小花", userName: "阿舟", relationResetText: RELATION_RESET_TEXT });
  assert.match(prompt, /想亲近就自然亲近/);
  // 独立渲染：口吻样本为空、没给样本时，这一句照样在。
  const bare = buildSystemPrompt({ partnerName: "小花", userName: "阿舟", relationResetText: RELATION_RESET_TEXT });
  assert.ok(!/【你自己以前的说法】/.test(bare));
  assert.match(bare, /想亲近就自然亲近/);
  // 没触发就不该出现。
  assert.doesNotMatch(buildSystemPrompt({ partnerName: "小花", userName: "阿舟" }), /想亲近就自然亲近/);
});

test("普通回复接线：两条硬话之后，任意正常来话那一轮会带上短回正提示", async () => {
  const at = (min) => new Date(Date.now() - min * 60000).toISOString();
  const app = await bootChahuahui({
    seed(store) {
      store.setGlobalSettings({ proactiveEnabled: false });
      store.setPartnerSettings("nova", {
        phone: { holding: true, untilMs: Date.now() + 3600000 },
        rhythm: { readMinMs: 1, readMaxMs: 2, typingMinMs: 1, gapMinMs: 1, speed: 1 },
        voice: { enabled: false },
      });
      store.appendMessage("nova", { role: "user", text: "在吗", at: at(30) });
      store.appendMessage("nova", { role: "assistant", text: HARD[0], at: at(29) });
      store.appendMessage("nova", { role: "user", text: "嗯", at: at(28) });
      store.appendMessage("nova", { role: "assistant", text: HARD[1], at: at(27) });
    },
  });
  try {
    const sent = await app.request("POST", "/turns", {
      json: { agentId: "nova", watching: true, text: "刚买的杯子挺好看", clientMessageId: "rel_guard_00001" },
    });
    assert.equal(sent.status, 200);
    const call = await app.models.waitForCallWhere((req) => String(req.systemPrompt ?? "").includes("茶话会"), "聊天回复");
    assert.match(call.request.systemPrompt, /想亲近就自然亲近/, "两条硬话之后的正常来话要能回正");
    assert.doesNotMatch(call.request.systemPrompt, /【你自己以前的说法】\n-/, "不为这条信号多塞样本");
    app.models.release(call, "还行");
  } finally {
    for (const entry of app.models.calls) app.models.release(entry, "测试结束");
    fs.rmSync(app.dataDir, { recursive: true, force: true });
  }
});

test("普通回复接线：只有一条自辩时不回正", async () => {
  const at = (min) => new Date(Date.now() - min * 60000).toISOString();
  const app = await bootChahuahui({
    seed(store) {
      store.setGlobalSettings({ proactiveEnabled: false });
      store.setPartnerSettings("nova", {
        phone: { holding: true, untilMs: Date.now() + 3600000 },
        rhythm: { readMinMs: 1, readMaxMs: 2, typingMinMs: 1, gapMinMs: 1, speed: 1 },
        voice: { enabled: false },
      });
      store.appendMessage("nova", { role: "user", text: "在吗", at: at(30) });
      store.appendMessage("nova", { role: "assistant", text: HARD[0], at: at(29) });
    },
  });
  try {
    const sent = await app.request("POST", "/turns", {
      json: { agentId: "nova", watching: true, text: "刚买的杯子挺好看", clientMessageId: "rel_guard_00002" },
    });
    assert.equal(sent.status, 200);
    const call = await app.models.waitForCallWhere((req) => String(req.systemPrompt ?? "").includes("茶话会"), "聊天回复");
    assert.doesNotMatch(call.request.systemPrompt, /想亲近就自然亲近/, "一条不算，不能预测第一条");
    app.models.release(call, "还行");
  } finally {
    for (const entry of app.models.calls) app.models.release(entry, "测试结束");
    fs.rmSync(app.dataDir, { recursive: true, force: true });
  }
});