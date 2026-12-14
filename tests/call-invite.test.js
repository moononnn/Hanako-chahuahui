import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  CALL_DAILY_CAP,
  CALL_MIN_GAP_MS,
  CALL_WEEKLY_CAP,
  INVITE_TTL_MS,
  callChance,
  cooldownAfterReject,
  createCallInviteBook,
  dayOf,
  decideCallInvite,
  weekOf,
} from "../lib/call-invite.js";

/** 还在认识彼此。 */
const shallow = { familiarity: { activeDays: 0, turns: 0 }, intimacy: { score: 0, signalDays: 0 } };
/** 刚过第一级。 */
const early = { familiarity: { activeDays: 6, turns: 10 }, intimacy: { score: 15, signalDays: 2 } };
/** 已经很熟。 */
const close = { familiarity: { activeDays: 40, turns: 120 }, intimacy: { score: 60, signalDays: 5 } };

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "call-invite-"));

test("关系还浅就不打：熟悉度不到第一级，把握是 0", () => {
  assert.equal(callChance({ relationship: shallow }), 0);
  assert.equal(decideCallInvite({ relationship: shallow }).reason, "too-soon");
});

test("熟悉起来才有把握，越熟越可能", () => {
  const a = callChance({ relationship: early });
  const b = callChance({ relationship: close });
  assert.ok(a > 0, "过了第一级就该有一点把握");
  assert.ok(b > a, "更熟的人更愿意打");
});

test("性子暖的更常打，冷的那位更少", () => {
  const base = callChance({ relationship: close });
  const warm = callChance({ relationship: close, personality: { tags: ["活泼", "黏人"] } });
  const cool = callChance({ relationship: close, personality: { tags: ["克制", "慢热"] } });
  assert.ok(warm > base);
  assert.ok(cool < base);
});

test("共享池：合计一天两通、一周七通", () => {
  const now = new Date(2026, 11, 13, 15, 0, 0);
  const pool = { day: dayOf(now), dayCount: CALL_DAILY_CAP, week: weekOf(now), weekCount: 3, lastAt: "" };
  assert.equal(decideCallInvite({ now, pool, relationship: close }).reason, "daily-cap");

  const weekPool = { day: dayOf(now), dayCount: 0, week: weekOf(now), weekCount: CALL_WEEKLY_CAP, lastAt: "" };
  assert.equal(decideCallInvite({ now, pool: weekPool, relationship: close }).reason, "weekly-cap");
});

test("两通之间至少隔三小时，不论上一通接通还是没接", () => {
  const now = new Date(2026, 11, 13, 15, 0, 0);
  const base = {
    day: dayOf(now), dayCount: 1, week: weekOf(now), weekCount: 1,
    lastAt: new Date(now.getTime() - CALL_MIN_GAP_MS + 60000).toISOString(),
  };
  for (const lastResult of ["", "accepted", "rejected", "missed"]) {
    assert.equal(decideCallInvite({ now, pool: { ...base, lastResult }, relationship: close }).reason, "gap");
  }
  const later = { ...base, lastAt: new Date(now.getTime() - CALL_MIN_GAP_MS - 60000).toISOString() };
  assert.equal(decideCallInvite({ now, pool: later, relationship: close }).ok, true);
});

test("挂断之后要降温，挂着的那通挡新的", () => {
  const now = new Date(2026, 11, 13, 15, 0, 0);
  const agent = { cooldownUntil: new Date(now.getTime() + 60 * 60 * 1000).toISOString() };
  assert.equal(decideCallInvite({ now, agent, relationship: close }).reason, "cooldown");
  assert.equal(decideCallInvite({ now, pending: true, relationship: close }).reason, "pending");
});

test("挂断一次三天，连着两次一周", () => {
  const now = new Date(2026, 11, 13, 15, 0, 0);
  const one = new Date(cooldownAfterReject({ rejectStreak: 0 }, now)).getTime() - now.getTime();
  const two = new Date(cooldownAfterReject({ rejectStreak: 1 }, now)).getTime() - now.getTime();
  assert.equal(one, 3 * 24 * 60 * 60 * 1000);
  assert.equal(two, 7 * 24 * 60 * 60 * 1000);
});

test("账本：真发出才占额度，挂断进降温，没接不进", () => {
  const book = createCallInviteBook(tmpDir());
  const now = new Date(2026, 11, 13, 15, 0, 0);

  book.begin("a", "t1", now);
  const afterBegin = book.snapshot("a");
  assert.equal(afterBegin.pool.dayCount, 1);
  assert.equal(afterBegin.pending?.agentId, "a");

  book.settle("t1", "rejected", now);
  const afterReject = book.snapshot("a");
  assert.equal(afterReject.pending, null);
  assert.equal(afterReject.agent.rejectStreak, 1);
  assert.ok(Date.parse(afterReject.agent.cooldownUntil) > now.getTime());

  const later = new Date(now.getTime() + 4 * 60 * 60 * 1000);
  book.begin("b", "t2", later);
  book.settle("t2", "missed", later);
  const afterMiss = book.snapshot("b");
  assert.equal(afterMiss.agent.rejectStreak, 0, "没接不算拒绝");
  assert.equal(afterMiss.pool.dayCount, 2);
});

test("没接之后再挂断，仍算连着两次", () => {
  const book = createCallInviteBook(tmpDir());
  const now = new Date(2026, 11, 13, 15, 0, 0);
  book.begin("a", "t1", now);
  book.settle("t1", "rejected", now);
  book.begin("a", "t2", new Date(now.getTime() + 4 * 60 * 60 * 1000));
  book.settle("t2", "missed", new Date(now.getTime() + 4 * 60 * 60 * 1000));
  book.begin("a", "t3", new Date(now.getTime() + 8 * 60 * 60 * 1000));
  book.settle("t3", "rejected", new Date(now.getTime() + 8 * 60 * 60 * 1000));
  assert.equal(book.snapshot("a").agent.rejectStreak, 2);
});

test("过期邀请只取一次，取走之后就不挡新的", () => {
  const book = createCallInviteBook(tmpDir());
  const now = new Date(2026, 11, 13, 15, 0, 0);
  book.begin("a", "t1", now);
  assert.ok(book.pending(now), "三分钟内还算挂着");
  assert.equal(book.pending(new Date(now.getTime() + INVITE_TTL_MS + 1000)), null);
  const expired = book.takeExpired(new Date(now.getTime() + INVITE_TTL_MS + 1000));
  assert.equal(expired?.agentId, "a");
  assert.equal(book.takeExpired(new Date(now.getTime() + INVITE_TTL_MS + 2000)), null);
  assert.equal(book.snapshot("a").pool.lastResult, "missed");
});

test("她开口要的那通不吃共享池：不扣日/周额度，也不刷新三小时间隔", () => {
  const book = createCallInviteBook(tmpDir());
  const now = new Date(2026, 11, 14, 15, 0, 0);
  const begun = book.begin("a", "m1", now, "想你了", { countPool: false, source: "manual" });
  assert.ok(begun);
  const snap = book.snapshot("a");
  assert.equal(snap.pool.dayCount, 0);
  assert.equal(snap.pool.weekCount, 0);
  assert.equal(snap.pool.lastAt, "");
  assert.equal(snap.pending?.source, "manual");
  assert.equal(snap.pending?.note, "想你了");
  book.settle("m1", "accepted", now);
  const done = book.snapshot("a");
  assert.equal(done.pool.dayCount, 0, "接通了也不占池子");
  assert.equal(done.pool.lastAt, "", "不刷新间隔");
  assert.equal(done.agent.rejectStreak, 0);
});

test("她挂断自己开口要的那通：不进连挂、不触发三天降温", () => {
  const book = createCallInviteBook(tmpDir());
  const now = new Date(2026, 11, 14, 15, 0, 0);
  book.begin("a", "m1", now, "", { countPool: false, source: "manual" });
  book.settle("m1", "rejected", now);
  const snap = book.snapshot("a");
  assert.equal(snap.agent.rejectStreak, 0);
  assert.equal(snap.agent.cooldownUntil, "");
  assert.equal(snap.agent.lastResult, "rejected", "半小时内再要也不硬拨（decideManualCall 靠它）");
  // 池子也不动
  assert.equal(snap.pool.lastResult, "");
});

test("接听之后旧冷却和连挂一笔勾销", () => {
  const book = createCallInviteBook(tmpDir());
  const now = new Date(2026, 11, 13, 15, 0, 0);
  book.begin("a", "t1", now);
  book.settle("t1", "rejected", now);
  const cooled = book.snapshot("a").agent;
  assert.equal(cooled.rejectStreak, 1);
  assert.ok(cooled.cooldownUntil);
  const later = new Date(now.getTime() + 6 * 60 * 60 * 1000);
  book.begin("a", "m1", later, "", { countPool: false, source: "manual" });
  book.settle("m1", "accepted", later);
  const after = book.snapshot("a").agent;
  assert.equal(after.rejectStreak, 0);
  assert.equal(after.cooldownUntil, "");
});

test("连着两次挂断要在一周内才算；隔久了重新从三天算", () => {
  const book = createCallInviteBook(tmpDir());
  const now = new Date(2026, 11, 13, 15, 0, 0);
  book.begin("a", "t1", now);
  book.settle("t1", "rejected", now);
  const late = new Date(now.getTime() + 8 * 24 * 60 * 60 * 1000);
  book.begin("a", "t2", late);
  book.settle("t2", "rejected", late);
  const snap = book.snapshot("a").agent;
  assert.equal(snap.rejectStreak, 1, "隔了八天不算连着");
  assert.equal(Date.parse(snap.cooldownUntil) - late.getTime(), 3 * 24 * 60 * 60 * 1000);
});

test("已经有一通挂着时 begin 不覆盖（tick 与手动拨号撞车也护得住）", () => {
  const book = createCallInviteBook(tmpDir());
  const now = new Date(2026, 11, 14, 15, 0, 0);
  book.begin("a", "t1", now);
  assert.equal(book.begin("b", "t2", now), null);
  assert.equal(book.pending(now).token, "t1");
  // 过期之后可以接上新的
  const later = new Date(now.getTime() + INVITE_TTL_MS + 1000);
  assert.ok(book.begin("b", "t2", later));
});

test("同一周内两天算一周，跨周就分开", () => {
  assert.equal(weekOf(new Date(2026, 11, 7)), weekOf(new Date(2026, 11, 13)));
  assert.notEqual(weekOf(new Date(2026, 11, 13)), weekOf(new Date(2026, 11, 14)));
});
