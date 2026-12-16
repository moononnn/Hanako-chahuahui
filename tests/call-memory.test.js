/**
 * 通话记录进记忆（2026-12-12）。
 *
 * 她问的是「语音通话的聊天记录会正常传入记忆不，就跟正常聊天一样那种」。
 * 查下来：挂断确实存了一条记录，但记忆和上下文只读 `row.text`，
 * 拿到的是「通话 3 分 20 秒」——电话里讲的事一个字都没进去。
 *
 * 这里钉住展开口径：通话记录在记忆、长期提取、回复上下文里都要带着双方原话，
 * 而且只展开一次（boundMaterialRows 递过的副本不能再拼一遍）。
 */

import test from "node:test";
import assert from "node:assert/strict";

import { messageSpeech } from "../lib/call-record.js";
import { summaryUnits } from "../lib/summarize.js";
import { renderForSummary } from "../lib/memory.js";
import { threadToMessages } from "../lib/prompt.js";
import { lookupHistoryMessages } from "../lib/history-lookup.js";

const AT = "2026-12-12T13:00:00.000Z";

function callRow(overrides = {}) {
  return {
    id: "m_call_1",
    role: "assistant",
    at: AT,
    kind: "call",
    text: "通话 3 分 20 秒",
    proactive: true,
    call: {
      startedAt: "2026-12-12T12:56:40.000Z",
      endedAt: AT,
      durationMs: 200_000,
      turns: [
        { role: "user", text: "我今天走了一趟老街", at: "2026-12-12T12:57:00.000Z" },
        { role: "assistant", text: "老街那边晚上灯亮起来最好看", at: "2026-12-12T12:57:20.000Z" },
      ],
    },
    ...overrides,
  };
}

test("展开通话记录：时长留下，双方原话都带上", () => {
  const text = messageSpeech(callRow(), { userName: "阿青", partnerName: "小花" });
  assert.match(text, /通话 3 分 20 秒/u);
  assert.match(text, /阿青：我今天走了一趟老街/u);
  assert.match(text, /小花：老街那边晚上灯亮起来最好看/u);
});

test("新通话记录带着谁打来的：记忆里也分得清方向", () => {
  const partnerCalled = messageSpeech(callRow({ call: { ...callRow().call, initiatedBy: "partner" } }), { userName: "阿青", partnerName: "小花" });
  assert.match(partnerCalled, /通话 3 分 20 秒（小花打给阿青的）/u);
  const userCalled = messageSpeech(callRow({ call: { ...callRow().call, initiatedBy: "user" } }), { userName: "阿青", partnerName: "小花" });
  assert.match(userCalled, /通话 3 分 20 秒（阿青打给小花的）/u);
  const old = messageSpeech(callRow(), { userName: "阿青", partnerName: "小花" });
  assert.doesNotMatch(old, /打给/u, "旧账没有方向就照旧，不瞎编");
});

test("普通消息原样返回，不套壳", () => {
  assert.equal(messageSpeech({ role: "user", text: "在吗" }), "在吗");
  assert.equal(messageSpeech({ role: "assistant", kind: "sticker", text: "[表情]" }), "[表情]");
});

test("已经展开过的副本不再拼一遍", () => {
  const once = messageSpeech(callRow(), { userName: "阿青", partnerName: "小花" });
  const twice = messageSpeech({ ...callRow(), text: once }, { userName: "阿青", partnerName: "小花" });
  assert.equal(twice, once);
});

test("只有时长的记录（对方一句没说）不硬编内容", () => {
  const row = callRow({ call: { turns: [] } });
  assert.equal(messageSpeech(row, { userName: "阿青", partnerName: "小花" }), "通话 3 分 20 秒");
});

test("句数太多时只留最近几句，并说清前面还有", () => {
  const turns = Array.from({ length: 30 }, (_, index) => ({
    role: index % 2 === 0 ? "user" : "assistant",
    text: `第${index + 1}句`,
  }));
  const text = messageSpeech(callRow({ call: { turns } }), { userName: "阿青", partnerName: "小花", maxTurns: 4 });
  assert.match(text, /前面还有 26 句没列/u);
  assert.match(text, /第30句/u);
  assert.doesNotMatch(text, /第26句/u, "只留最近四句");
});

test("摘要素材读得到电话里的话，不是只有时长", () => {
  const lines = summaryUnits([callRow()], "阿青", "小花");
  assert.equal(lines.length, 1);
  assert.match(lines[0], /老街/u);
});

test("关系档案与日账的原话素材同样带原话", () => {
  const text = renderForSummary([callRow()], "阿青", "小花");
  assert.match(text, /阿青：我今天走了一趟老街/u);
});

test("下一轮回复上下文看得到电话里说过什么", () => {
  const messages = threadToMessages([callRow()], 24, { userName: "阿青" });
  assert.equal(messages.length, 1);
  const body = String(messages[0].content?.[0]?.text ?? "");
  assert.match(body, /我今天走了一趟老街/u);
  assert.match(body, /老街那边晚上灯亮起来最好看/u);
  assert.doesNotMatch(body, /这条是你主动找她说的/u, "电话是两个人一起打的，不是她没接的独白");
});

test("翻旧话不把通话记录当一句引文", () => {
  const result = lookupHistoryMessages("老街", [callRow()], { userName: "阿青", partnerName: "小花" });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "no-candidates");
});
