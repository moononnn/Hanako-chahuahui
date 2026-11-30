/**
 * 电脑那边忙不忙（2026-11-28）。
 *
 * 实机诉求：她在 Hana 那边跑测试、改代码的时候，茶话会这边同一个伙伴回得慢一点、
 * 话说得短一点、长话改用语音、偶尔一处笔误再补一条；忙完有一句收尾。
 * 这一轮钉住三件事：信号怎么算、拖多久、拖到什么程度停。
 */

import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

import {
  WORK_BUSY_LIGHT_MS,
  WORK_BUSY_MAX_DELAY_MS,
  WORK_BUSY_MEDIUM_MS,
  WORK_BUSY_MIN_MS,
  WORK_BUSY_STALE_MS,
  createWorkBusy,
  noteWorkBusyEnd,
  noteWorkBusyStart,
  workBusyDelay,
  workBusyJustFinished,
  workBusyLevel,
  workBusyPrompt,
  workBusyRecentlyActive,
} from "../lib/work-busy.js";

const T0 = 1_790_000_000_000;
const at = (offset) => T0 + offset;

test("刚开工那几秒不算忙：问一句答一句不耽误回她", () => {
  let state = noteWorkBusyStart(createWorkBusy(), { sessionPath: "s1", at: at(0) });
  assert.equal(workBusyLevel(state, { at: at(WORK_BUSY_MIN_MS - 1) }), "idle");
  assert.equal(workBusyLevel(state, { at: at(WORK_BUSY_MIN_MS) }), "light");
});

test("忙到什么程度分三档，越久越紧", () => {
  const state = noteWorkBusyStart(createWorkBusy(), { sessionPath: "s1", at: at(0) });
  assert.equal(workBusyLevel(state, { at: at(WORK_BUSY_LIGHT_MS - 1) }), "light");
  assert.equal(workBusyLevel(state, { at: at(WORK_BUSY_LIGHT_MS) }), "medium");
  assert.equal(workBusyLevel(state, { at: at(WORK_BUSY_MEDIUM_MS - 1) }), "medium");
  assert.equal(workBusyLevel(state, { at: at(WORK_BUSY_MEDIUM_MS) }), "heavy");
});

test("一轮收尾就回闲；长期不结束当成窗口关掉了，不能永远显示在忙", () => {
  let state = noteWorkBusyStart(createWorkBusy(), { sessionPath: "s1", at: at(0) });
  assert.equal(workBusyLevel(noteWorkBusyEnd(state, { sessionPath: "s1", at: at(60_000) }), { at: at(60_000) }), "idle");
  assert.equal(workBusyLevel(state, { at: at(WORK_BUSY_STALE_MS) }), "idle", "卡在忙里出不来最难看");
});

test("别的会话收尾不解除当前这一轮：两件事同时在跑时只有真结束才算", () => {
  const state = noteWorkBusyStart(createWorkBusy(), { sessionPath: "s1", at: at(0) });
  const other = noteWorkBusyEnd(state, { sessionPath: "s2", at: at(30_000) });
  assert.equal(workBusyLevel(other, { at: at(30_000) }), "light");
  // 不带会话的收尾事件当成本轮结束
  assert.equal(workBusyLevel(noteWorkBusyEnd(state, { at: at(30_000) }), { at: at(30_000) }), "idle");
});

test("拖多久：越忙越慢，但有上限，慢到像卡死就不对了", () => {
  assert.equal(workBusyDelay("idle"), 0);
  const light = workBusyDelay("light", { random: () => 0.5 });
  const medium = workBusyDelay("medium", { random: () => 0.5 });
  const heavy = workBusyDelay("heavy", { random: () => 0.5 });
  assert.ok(light > 0 && light < medium && medium < heavy);
  assert.ok(heavy <= WORK_BUSY_MAX_DELAY_MS);
  const heaviest = workBusyDelay("heavy", { random: () => 0.999 });
  assert.ok(heaviest <= WORK_BUSY_MAX_DELAY_MS && heaviest > 14_000, "最忙那档也卡在 15 秒以内");
  assert.ok(workBusyDelay("light", { random: () => 0 }) > 0, "再轻也要慢一点");
});

test("给模型的这段话只说行为，不写「你在忙」这种旁白", () => {
  assert.equal(workBusyPrompt("idle"), "");
  for (const level of ["light", "medium", "heavy"]) {
    const text = workBusyPrompt(level);
    assert.ok(text.trim(), `${level} 得有话说`);
    assert.doesNotMatch(text, /你在忙/u, "别写成解释自己在忙");
  }
  assert.match(workBusyPrompt("light"), /补上，只补那个词/u);
  assert.match(workBusyPrompt("medium"), /发语音/u);
  assert.match(workBusyPrompt("heavy"), /等我一下/u);
});

test("忙完那一下要给一句收尾：中重两档才算，轻忙不算", () => {
  // 重忙结束后 15 分钟内说话，带一句“刚弄完”。
  const heavy = noteWorkBusyStart(createWorkBusy(), { sessionPath: "s1", at: at(0) });
  const done = noteWorkBusyEnd(heavy, { sessionPath: "s1", at: at(WORK_BUSY_MEDIUM_MS + 1000) });
  assert.equal(workBusyJustFinished(done, { at: at(WORK_BUSY_MEDIUM_MS + 2000) }), true);
  assert.match(workBusyPrompt("idle", { justFinished: true }), /刚弄完/u);
  // 超过一刻钟就当这事儿过去了，别再每句都提。
  assert.equal(workBusyJustFinished(done, { at: at(WORK_BUSY_MEDIUM_MS + 16 * 60_000) }), false);
  // 轻忙（刚开工一会儿）结束时不算硬仗。
  const light = noteWorkBusyStart(createWorkBusy(), { sessionPath: "s1", at: at(0) });
  const lightDone = noteWorkBusyEnd(light, { sessionPath: "s1", at: at(WORK_BUSY_MIN_MS + 1000) });
  assert.equal(workBusyJustFinished(lightDone, { at: at(WORK_BUSY_MIN_MS + 2000) }), false);
  // 新一场活开了，就不再说“刚弄完”。
  assert.equal(workBusyJustFinished(noteWorkBusyStart(done, { sessionPath: "s2", at: at(WORK_BUSY_MEDIUM_MS + 3000) }), { at: at(WORK_BUSY_MEDIUM_MS + 4000) }), false);
});

test("接进了回复路径：算档位、拖时间、传提示词、忙时更愿意发语音", () => {
  const source = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");
  assert.match(source, /workBusyLevel\(workBusy\)/u);
  assert.match(source, /const busyDelay = workBusyDelay\(workBusyLevel\(workBusy\)\);/u);
  assert.match(source, /workBusyText: workBusyPrompt\(busyLevel, \{ justFinished: workBusyJustFinished\(workBusy\) \}\)/u);
  assert.match(source, /busy: workBusyLevel\(workBusy\) !== "idle"/u);
  // 事件配对：开工记上，收尾解除；联动关着也要解除，否则会永远显示在忙。
  assert.match(source, /workBusy = noteWorkBusyStart\(workBusy/u);
  assert.match(source, /workBusy = noteWorkBusyEnd\(workBusy/u);
  const endBlock = source.slice(source.indexOf('if (type === "message_end")'));
  assert.ok(endBlock.indexOf("noteWorkBusyEnd") < endBlock.indexOf("if (!workfeedOn()) return;"), "先解除再决定要不要记 workfeed");
});

test("她人还在不在电脑前：收尾后一刻钟内算在，过了就不算", () => {
  const done = noteWorkBusyEnd(
    noteWorkBusyStart(createWorkBusy(), { sessionPath: "s1", at: at(0) }),
    { sessionPath: "s1", at: at(60_000) },
  );
  assert.equal(workBusyRecentlyActive(done, { at: at(60_000 + 14 * 60_000) }), true, "刚收尾十四分钟，人还在");
  assert.equal(workBusyRecentlyActive(done, { at: at(60_000 + 25 * 60_000) }), false, "走了半小时就当不在了") ;
  assert.equal(workBusyRecentlyActive(createWorkBusy(), { at: at(0) }), false, "什么都没发生过就不是人在电脑前");
  const running = noteWorkBusyStart(createWorkBusy(), { sessionPath: "s1", at: at(0) });
  assert.equal(workBusyRecentlyActive(running, { at: at(5 * 60_000) }), true, "正在跑当然算");
  // 跟「忙到什么程度」不是一回事：轻档、并已过期也一样是「人在这里」。
  assert.equal(workBusyLevel(running, { at: at(WORK_BUSY_STALE_MS + 1000) }), "idle");
  assert.equal(workBusyRecentlyActive(running, { at: at(WORK_BUSY_STALE_MS + 1000) }), false, "二十多分钟没动静，人也该走了");
});