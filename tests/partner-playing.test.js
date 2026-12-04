/**
 * 伙伴自己在听什么（2026-12-04）。
 *
 * 她定的规矩：这是分别听，而且谁也不 24 小时开着音箱——
 * 想起来才听一轮（15～45 分钟），一首放完接下一首，听完关掉，隔一两个钟头再开。
 * 偶尔特别想听某首才会单曲循环几遍。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  FALLBACK_TRACK_MS,
  LOOP_MAX_PLAYS,
  SESSION_MAX_MS,
  SESSION_MIN_MS,
  createPartnerPlaying,
  normalizePlayingTrack,
  pickPlayingTrack,
  trackLengthMs,
} from "../lib/partner-playing.js";

const TRACKS = [
  { id: "1", title: "夜曲", artists: "周杰伦", durationMs: 4 * 60 * 1000 },
  { id: "2", title: "星座になれたら", artists: "結束バンド", durationMs: 4 * 60 * 1000 },
  { id: "3", title: "鼓楼", artists: "赵雷", durationMs: 4 * 60 * 1000 },
];

function makeBook(rngValue = 0.5) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-playing-"));
  const clock = { at: new Date("2026-12-04T10:00:00Z") };
  const book = createPartnerPlaying(dir, { now: () => clock.at, rng: () => rngValue });
  const advance = (ms) => { clock.at = new Date(clock.at.getTime() + ms); };
  return { book, advance, clock };
}

test("来源不能丢：B 站那条 `bv:` 一旦被当成网易云就整首放不了", () => {
  const bili = normalizePlayingTrack({ id: "bv:BV11a4y1e77C:196134919", title: "阳台", artists: "郑兴" });
  assert.equal(bili.source, "bilibili", "一看前缀就得认出是 B 站");
  const netease = normalizePlayingTrack({ id: "2003496380", source: "netease", title: "星座になれたら" });
  assert.equal(netease.source, "netease");
  // 后端按 source + id 校验，缺了 source 就会整条丢掉
  assert.ok(normalizePlayingTrack({ id: "bv:BV11a4y1e77C:196134919", source: "bilibili", title: "阳台" }).source);
});

test("列表循环：一首放完接歌单下一首，不随机乱跳", () => {
  assert.equal(pickPlayingTrack(TRACKS, { afterId: "1" }).id, "2");
  assert.equal(pickPlayingTrack(TRACKS, { afterId: "3" }).id, "1", "到尾绕回第一首");
  assert.equal(pickPlayingTrack([], { afterId: "1" }), null);
  assert.equal(trackLengthMs({ durationMs: 0 }), FALLBACK_TRACK_MS, "没给时长就按四分钟");
  assert.equal(trackLengthMs({ durationMs: 44 * 1000 }), FALLBACK_TRACK_MS, "几十秒的片段不算一首歌");
});

test("想起来才开一轮：一轮听完就关，隔一阵再开", () => {
  const { book, advance } = makeBook(0.5);
  const first = book.refresh("hana", TRACKS, { awake: true });
  assert.equal(first.mode, "listening");
  const sessionMs = Number(new Date(first.sessionEndsAt)) - new Date("2026-12-04T10:00:00Z").getTime();
  assert.ok(sessionMs >= SESSION_MIN_MS && sessionMs <= SESSION_MAX_MS, "一轮 15～45 分钟");

  // 这一轮听够了：关掉
  advance(SESSION_MAX_MS);
  assert.equal(book.refresh("hana", TRACKS, { awake: true }), null);
  assert.equal(book.get("hana"), null);
  // 隔一阵还没到点：还是关着
  advance(10 * 60 * 1000);
  assert.equal(book.refresh("hana", TRACKS, { awake: true }), null);
  // 一两个小时后想起来
  advance(3 * 60 * 60 * 1000);
  assert.equal(book.refresh("hana", TRACKS, { awake: true })?.mode, "listening");
});

test("一首放完就换下一首（列表循环）", () => {
  const { book, advance } = makeBook(0.5);
  const first = book.refresh("hana", TRACKS, { awake: true });
  advance(Number(new Date(first.endsAt)) - new Date("2026-12-04T10:00:00Z").getTime() + 1000);
  const next = book.refresh("hana", TRACKS, { awake: true });
  assert.notEqual(next.track.id, first.track.id, "放完了就得换");
  assert.equal(next.loop, false);
});

test("偶尔特别想听某首：才单曲循环，而且有上限", () => {
  const { book, advance } = makeBook(0.1); // 0.1 < LOOP_CHANCE，这一轮就是循环
  const first = book.refresh("hana", TRACKS, { awake: true });
  assert.equal(first.loop, true);
  let current = first;
  for (let i = 0; i < LOOP_MAX_PLAYS - 1; i += 1) {
    advance(4 * 60 * 1000 + 1000);
    current = book.refresh("hana", TRACKS, { awake: true });
    assert.equal(current.track.id, first.track.id, `第 ${i + 2} 遍还是这首`);
  }
  advance(4 * 60 * 1000 + 1000);
  const after = book.refresh("hana", TRACKS, { awake: true });
  assert.notEqual(after.track.id, first.track.id, "循环到上限就回到歌单");
});

test("睡了就不在听，醒来重新开一轮", () => {
  const { book } = makeBook(0.5);
  book.refresh("hana", TRACKS, { awake: true });
  assert.ok(book.get("hana"));
  assert.equal(book.refresh("hana", TRACKS, { awake: false }), null);
  assert.equal(book.get("hana"), null);
  // 醒来立刻就有一轮（不留睡前那笔「什么时候再开」的旧账）
  assert.equal(book.refresh("hana", TRACKS, { awake: true })?.mode, "listening");
});

test("歌单空了也不在听；写盘之后还读得回来", () => {
  const { book } = makeBook(0.5);
  book.refresh("hana", TRACKS, { awake: true });
  assert.equal(book.refresh("hana", [], { awake: true }), null);
  assert.equal(book.get("hana"), null);

  const again = book.refresh("hana", TRACKS, { awake: true });
  assert.ok(again?.track?.id);
});