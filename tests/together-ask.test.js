/**
 * 她放歌时 ta 要不要问一句（2026-12-14）。
 *
 * 她说的第一条是「别做成固定触发」：要看心情、关系、这首它喜不喜欢。
 * 这里钉的就是这道筛子——什么情况下根本不该开口。
 */
import test from "node:test";
import assert from "node:assert/strict";

import { likesHerTrack, shouldConsiderAsking, togetherAskSpec, parseTogetherAskReply } from "../lib/together-ask.js";

const close = { familiarity: { activeDays: 30, turns: 60 }, intimacy: { score: 40, signalDays: 6 } };
const stranger = { familiarity: { activeDays: 1, turns: 2 }, intimacy: { score: 1, signalDays: 0 } };

test("喜欢的判断：在自己歌单里算喜欢，判成那种改编舞曲算不喜欢，其余说不清", () => {
  assert.equal(likesHerTrack({ inPartnerLists: true }).liked, true);
  assert.equal(likesHerTrack({ inPartnerLists: true }).reason, "in-list");
  assert.equal(likesHerTrack({ judged: { verdict: "dirty" } }).liked, false);
  assert.equal(likesHerTrack({ playsToday: 3 }).liked, true);
  assert.equal(likesHerTrack({}).liked, null);
});

test("刚认识、睡着、忙不过来、心情差、这首不爱听：都不开口", () => {
  const base = { relationship: close, mood: { valence: 0 }, busy: "idle", like: { liked: null }, sleeping: false };
  assert.equal(shouldConsiderAsking(base).ok, true);

  assert.equal(shouldConsiderAsking({ ...base, relationship: stranger }).reason, "too-soon");
  assert.equal(shouldConsiderAsking({ ...base, sleeping: true }).reason, "sleeping");
  assert.equal(shouldConsiderAsking({ ...base, busy: "heavy" }).reason, "busy");
  assert.equal(shouldConsiderAsking({ ...base, mood: { valence: -2 } }).reason, "mood");
  assert.equal(shouldConsiderAsking({ ...base, like: { liked: false } }).reason, "disliked");
});

test("给它的材料：这首歌跟自己什么关系写清楚，不塞她的行为数据", () => {
  const liked = togetherAskSpec({
    now: new Date("2026-12-14T21:40:00+08:00"),
    track: { title: "雨水一盒", artists: "陈绮贞" },
    like: { liked: true, reason: "in-list" },
    moodId: "低落",
    relationship: close,
  });
  assert.match(liked.userText, /晚上/u);
  assert.match(liked.userText, /雨水一盒/u);
  assert.match(liked.userText, /本来就在你自己的歌单里/u);
  assert.match(liked.userText, /低落/u);
  assert.match(liked.systemPrompt, /不想问就把 ask 写成 false/u);

  const unknown = togetherAskSpec({ track: { title: "某首", artists: "" }, like: { liked: null } });
  assert.match(unknown.userText, /不在你的歌单里/u);
});

test("回包：不是明确要问的，一律当不问", () => {
  assert.deepEqual(parseTogetherAskReply('{"ask":false,"note":""}'), { ask: false, note: "" });
  assert.deepEqual(parseTogetherAskReply("随口一句"), { ask: false, note: "" });
  assert.deepEqual(parseTogetherAskReply('```json\n{"ask":false,"note":"算了"}\n```'), { ask: false, note: "" });
  assert.equal(parseTogetherAskReply('{"ask":true,"note":"这首我也喜欢"}').ask, true);
  assert.equal(parseTogetherAskReply('{"ask":true,"note":"这首我也喜欢"}').note, "这首我也喜欢");
});
