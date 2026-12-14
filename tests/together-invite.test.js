import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  decideTogetherInvite,
  parseTogetherInviteReply,
  togetherInviteSpec,
  createTogetherInviteBook,
  INVITE_GAP_MS,
  INVITE_DAILY_CAP,
  INVITE_TRACK_KEEP,
} from "../lib/together-invite.js";

/**
 * ta 自己想起来邀她听歌（2026-12-04）。
 *
 * 她说得对：邀不邀不该挂在她手上在不在放歌。这个文件盯两件事：
 *   · 该拦的时候真拦得住（她已经有一场挂着、她正在放歌、刚邀过、今天邀过了）；
 *   · 不拦的时候真拦不住——不然功能写完和没写一样。
 */

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-invite-"));
}

const NOW = new Date("2026-12-04T20:00:00+08:00");

test("什么时候不该问它想不想邀：挂着、她在放歌、刚邀过、今天邀过", () => {
  // 已经有一场等她回话 / 已经在听
  assert.equal(
    decideTogetherInvite({ together: { state: "invited" }, now: NOW }).ok,
    false,
  );
  assert.equal(
    decideTogetherInvite({ together: { state: "joined" }, now: NOW }).ok,
    false,
  );
  // 她放歌时那一问还挂着（asked）：也不许再发新邀
  assert.equal(
    decideTogetherInvite({ together: { state: "asked" }, now: NOW }).ok,
    false,
  );
  // 她正在放歌：那条路归「放歌时搭一句」，不能两头同时开口
  const playing = decideTogetherInvite({ playing: true, now: NOW });
  assert.equal(playing.ok, false);
  assert.equal(playing.reason, "her-listening");
  // 刚邀过
  const recent = decideTogetherInvite({ lastAt: new Date(NOW.getTime() - 60 * 60 * 1000).toISOString(), now: NOW });
  assert.equal(recent.ok, false);
  assert.equal(recent.reason, "cooldown");
  // 今天已经邀过一次
  const capped = decideTogetherInvite({
    day: "2026-12-04",
    todayCount: INVITE_DAILY_CAP,
    now: NOW,
  });
  assert.equal(capped.ok, false);
  assert.equal(capped.reason, "daily-cap");
});

test("什么时候该放行：隔够了、今天还没邀、她也没在放歌", () => {
  const ok = decideTogetherInvite({
    lastAt: new Date(NOW.getTime() - INVITE_GAP_MS - 60 * 1000).toISOString(),
    day: "2026-12-03",
    todayCount: 1,
    now: NOW,
  });
  assert.equal(ok.ok, true);

  // 从没邀过
  assert.equal(decideTogetherInvite({ now: NOW }).ok, true);
});

test("拆回包：只认 invite 与 note，不挑歌", () => {
  const yes = parseTogetherInviteReply(JSON.stringify({ invite: true, note: "这个点适合放这首。" }));
  assert.equal(yes.invite, true);
  assert.equal(yes.note, "这个点适合放这首。");
  assert.equal(yes.trackId, undefined, "planner 不再产出 trackId");

  // 模型顺手多写了一个 trackId 也当没看见：邀的是此刻在放的那首。
  const chatty = parseTogetherInviteReply('好。\n{"invite":true,"trackId":"111","note":"嗯"}');
  assert.equal(chatty.invite, true);
  assert.equal(chatty.note, "嗯");

  // 明确说不邀
  const no = parseTogetherInviteReply(JSON.stringify({ invite: false, note: "" }));
  assert.equal(no.invite, false);
});

test("问它的那段材料：给时刻、给此刻在放的那首，不给她的行为数据", () => {
  const spec = togetherInviteSpec({
    partnerName: "小花",
    currentTrack: { id: "111", title: "大裂缝", artists: "陈粒" },
    now: new Date("2026-12-04T23:10:00+08:00"),
    lastTalkMinutes: 130,
    lastUserLine: "今天累得很",
  });

  assert.match(spec.userText, /深夜/u);
  assert.match(spec.userText, /23 点 10 分/u);
  assert.match(spec.userText, /大裂缝》 - 陈粒/u);
  assert.match(spec.userText, /此刻正在放/u);
  assert.match(spec.userText, /2 小时前/u);
  // 提示词里要有「不想就不开口」，不然它天天硬开口
  assert.match(spec.systemPrompt, /不想邀就把 invite 写成 false/u);
  // 不再列歌单让它挑
  assert.doesNotMatch(spec.userText, /你手上这些歌单/u);
});

test("账本：发出去才记，记了日、次数、最近邀过的歌", () => {
  const book = createTogetherInviteBook(tempDir());
  const first = book.get("hana");
  assert.equal(first.lastAt, "");
  assert.deepEqual(first.tracks, []);

  book.markSent("hana", "111");
  book.markSent("hana", "222");
  const after = book.get("hana");
  assert.ok(after.lastAt);
  assert.equal(after.tracks.length, 2);
  assert.deepEqual(book.recentTracks("hana"), ["111", "222"]);

  // 同一首再记一次不会重复堆
  book.markSent("hana", "222");
  assert.deepEqual(book.recentTracks("hana"), ["111", "222"]);

  // 记到上限就只留最近这些
  for (let i = 0; i < INVITE_TRACK_KEEP + 5; i += 1) book.markSent("hana", `t${i}`);
  assert.equal(book.get("hana").tracks.length, INVITE_TRACK_KEEP);
});
