/**
 * 一起听里 ta 自己掂量要不要先走（2026-12-15）。
 *
 * 只管纯逻辑：什么时候值得问一次、怎么拆回包、账本每场只记一次。
 * 真退出仍走 listen-together-core；后台巡检接线见 together-leave-tick.test.js。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  TOGETHER_LEAVE_MIN_MS,
  decideTogetherLeave,
  togetherLeaveSpec,
  parseTogetherLeaveReply,
  createTogetherLeaveBook,
} from "../lib/together-leave.js";

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-together-leave-"));
}

const joined = (extra = {}) => ({
  agentId: "nova",
  state: "joined",
  by: "user",
  since: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
  joinedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
  inviteId: "sess-1",
  listId: "lst_1",
  trackId: "11",
  ...extra,
});

test("没在一起听、没在放歌、刚开一场：都不去问 ta 要不要走", () => {
  const now = new Date();
  assert.equal(decideTogetherLeave({ together: null, now }).reason, "not-joined");
  assert.equal(decideTogetherLeave({ together: joined({ state: "invited" }), now }).reason, "not-joined");
  assert.equal(decideTogetherLeave({ together: joined(), playing: false, now }).reason, "not-playing");
  const fresh = joined({ joinedAt: new Date(now.getTime() - 60 * 1000).toISOString() });
  assert.equal(decideTogetherLeave({ together: fresh, playing: true, now }).reason, "too-soon");
});

test("一起听满一会儿、真在放歌：给 ta 一次掂量的机会", () => {
  const now = new Date();
  const decision = decideTogetherLeave({ together: joined(), playing: true, now });
  assert.equal(decision.ok, true);
  assert.equal(decision.sessionId, "sess-1");
});

test("没有 joinedAt 的旧场次退回 since；同一场问过就不再问", () => {
  const now = new Date();
  const old = joined({ joinedAt: null, since: new Date(now.getTime() - TOGETHER_LEAVE_MIN_MS - 60_000).toISOString() });
  assert.equal(decideTogetherLeave({ together: old, playing: true, now }).ok, true);
  assert.equal(decideTogetherLeave({ together: old, playing: true, now, consideredSessionId: "sess-1" }).reason, "considered");
  assert.equal(decideTogetherLeave({ together: old, playing: true, now, consideredSessionId: "sess-old" }).ok, true, "换了一场可以重新掂量");
});

test("提示词给的是此刻实情，也说明了去留由 ta 自己定", () => {
  const { systemPrompt, userText } = togetherLeaveSpec({
    partnerName: "诺娃",
    track: { title: "消愁", artists: "毛不易" },
    minutes: 12.4,
    progress: 95,
    cuts: 1,
    lastUserLine: "这首你也听腻了吧",
    personalityText: "嘴硬心软",
    now: new Date("2026-12-15T20:30:00+08:00"),
  });
  assert.match(systemPrompt, /不用她批准/u);
  assert.match(systemPrompt, /别把退出演成闹脾气/u);
  assert.match(userText, /《消愁》（毛不易）/u);
  assert.match(userText, /12 分钟/u);
  assert.match(userText, /1:35/u);
  assert.match(userText, /切过 1 首/u);
  assert.match(userText, /这首你也听腻了吧/u);
  assert.match(userText, /嘴硬心软/u);
});

test("拆回包：留下、要走带一句、要走没说话都能分开认", () => {
  assert.deepEqual(parseTogetherLeaveReply('{"leave":false,"note":""}'), { leave: false, note: "" });
  assert.deepEqual(parseTogetherLeaveReply('{"leave":true,"note":"这首不想听了，先走啦"}'), { leave: true, note: "这首不想听了，先走啦" });
  assert.deepEqual(parseTogetherLeaveReply('```json\n{"leave":true,"note":"我去忙了"}\n```'), { leave: true, note: "我去忙了" });
  assert.equal(parseTogetherLeaveReply("乱七八糟").leave, false);
  assert.equal(parseTogetherLeaveReply('{"leave":true}').leave, true);
  assert.equal(parseTogetherLeaveReply('{"leave":true}').note, "", "空 note 交给调用方兜一句，不在这里瞎编");
});

test("桌面端：轮询发现 ta 主动退出时，按发起人收尾并提示", () => {
  const panel = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");
  assert.match(panel, /wasJoined && !joinedNow && mineNow\?\.leftBy === "partner"/, "要认出是 ta 主动退出");
  assert.match(panel, /prevMine\?\.by === "partner" && !prevMine\?\.fromAsk[\s\S]{0,120}data\?\.playback\?\.playing === false/, "只有 ta 发起、且真的还原停住时，才替她按停并摆回队列");
  assert.match(panel, /ta 先退出一起听了，你自己的歌单回来了/, "ta 走了要提示她");
  assert.match(panel, /ta 先退出一起听了，你自己的音乐照放/, "她自己发起的那场不该被按停");
});

test("账本每场记一次：选了留下也记住，换一场才重新给机会", () => {
  const dir = tempDir();
  const book = createTogetherLeaveBook(dir);
  const now = new Date();
  const old = joined({ joinedAt: new Date(now.getTime() - 10 * 60 * 1000).toISOString(), inviteId: "sess-2" });
  assert.equal(book.decide("nova", { together: old, sessionId: "sess-2", playing: true, now }).ok, true);
  book.mark("nova", "sess-2", "stay");
  assert.equal(book.decide("nova", { together: old, sessionId: "sess-2", playing: true, now }).reason, "considered");
  const next = joined({ joinedAt: new Date(now.getTime() - 10 * 60 * 1000).toISOString(), inviteId: "sess-3" });
  assert.equal(book.decide("nova", { together: next, sessionId: "sess-3", playing: true, now }).ok, true);
  const reread = createTogetherLeaveBook(dir).get("nova");
  assert.equal(reread.sessionId, "sess-2");
  assert.equal(reread.outcome, "stay");
});
