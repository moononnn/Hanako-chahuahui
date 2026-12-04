/**
 * 伙伴自己在听什么（2026-12-04）。
 *
 * 她定的规矩：这是分别听——她点「我也要听」只换自己那台播放器，状态不变成一起听；
 * 真想一起听得她自己发消息问，ta 愿不愿意发邀请是 ta 的事。
 * 所以这份状态只回答一件事：ta 此刻在听哪首，而且换得慢、睡了就不在听。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  PLAYING_MAX_GAP_MS,
  PLAYING_MIN_GAP_MS,
  createPartnerPlaying,
  nextSwapAt,
  pickPlayingTrack,
} from "../lib/partner-playing.js";

const TRACKS = [
  { id: "1", title: "夜曲", artists: "周杰伦" },
  { id: "2", title: "星座になれたら", artists: "結束バンド" },
  { id: "3", title: "鼓楼", artists: "赵雷" },
];

function withBook(nowRef = { at: new Date("2026-12-04T10:00:00Z") }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-playing-"));
  const book = createPartnerPlaying(dir, { now: () => nowRef.at, rng: () => 0 });
  return { dir, book, nowRef };
}

test("挑歌不挑上一首：同一首挂两小时最假", () => {
  const picked = pickPlayingTrack(TRACKS, "2", () => 0);
  assert.notEqual(picked.id, "2");
  // 池子只剩一首时还是得给出来，不能空着
  const only = pickPlayingTrack([{ id: "9", title: "唯一" }], "9", () => 0);
  assert.equal(only.id, "9");
  assert.equal(pickPlayingTrack([], "1"), null);
});

test("换歌间隔卡在 35 到 75 分钟之间", () => {
  const now = new Date("2026-12-04T10:00:00Z");
  const fast = new Date(nextSwapAt(now, () => 0)).getTime() - now.getTime();
  const slow = new Date(nextSwapAt(now, () => 1)).getTime() - now.getTime();
  assert.equal(fast, PLAYING_MIN_GAP_MS);
  assert.ok(Math.abs(slow - PLAYING_MAX_GAP_MS) < 1000);
});

test("第一次看就挑一首，没到点不换，到点了才换", () => {
  const { book, nowRef } = withBook();
  const first = book.refresh("hana", TRACKS, { awake: true });
  assert.ok(first?.track?.id, "第一次得有一首");
  const same = book.refresh("hana", TRACKS, { awake: true });
  assert.equal(same.track.id, first.track.id, "没到点不许换");

  nowRef.at = new Date(Number(new Date(first.nextAt)) + 1000);
  const next = book.refresh("hana", TRACKS, { awake: true });
  assert.notEqual(next.track.id, first.track.id, "到点了换一首，而且不是刚才那首");
});

test("睡了就不在听；歌单空了也不在听", () => {
  const { book } = withBook();
  book.refresh("hana", TRACKS, { awake: true });
  assert.ok(book.get("hana"), "醒着的时候有");
  assert.equal(book.refresh("hana", TRACKS, { awake: false }), null);
  assert.equal(book.get("hana"), null, "睡了这条就得清掉，不能还挂着一首");

  book.refresh("hana", TRACKS, { awake: true });
  assert.equal(book.refresh("hana", [], { awake: true }), null);
  assert.equal(book.get("hana"), null, "歌单空了也算没在听");
});

test("歌单换掉了：旧那首不在里面就换新的", () => {
  const { book } = withBook();
  const first = book.refresh("hana", [{ id: "old", title: "旧歌" }], { awake: true });
  assert.equal(first.track.id, "old");
  const next = book.refresh("hana", TRACKS, { awake: true });
  assert.ok(TRACKS.some((one) => one.id === next.track.id), "旧歌没了就得换一张新的");
});

test("写盘之后还读得回来：重启不丢", () => {
  const { dir, book } = withBook();
  const one = book.refresh("hana", TRACKS, { awake: true });
  const again = createPartnerPlaying(dir);
  assert.equal(again.get("hana")?.track?.id, one.track.id);
  assert.equal(again.get("nobody"), null);
});