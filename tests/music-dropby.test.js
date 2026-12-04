/**
 * 她放歌时 ta 路过搭一句（2026-12-04）。
 *
 * 她定的规矩：歌在自己歌单里可以说一起听，不在的也可以偶尔问好不好听，不用太勤。
 * 这里钉的是「不用太勤」那几条线，和一口一句的记账。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  DROPBY_COOLDOWN_MS,
  DROPBY_DAILY_CAP,
  DROPBY_WINDOW_MS,
  decideDropby,
  createMusicDropby,
  dayOf,
} from "../lib/music-dropby.js";

const NOW = new Date("2026-12-04T10:00:00Z");
const ago = (ms) => new Date(NOW.getTime() - ms).toISOString();

function seen(atMs = 60 * 1000) {
  return { trackId: "t1", title: "夜曲", artists: "周杰伦", at: ago(atMs) };
}

const base = {
  ownIds: ["t1"],
  together: null,
  lastAt: "",
  day: dayOf(NOW),
  todayCount: 0,
  saidIds: [],
  now: NOW,
};

test("没在放、刚点开、放了太久：都不开口", () => {
  assert.equal(decideDropby({ ...base, seen: null }).ok, false);
  assert.equal(decideDropby({ ...base, seen: seen(5 * 1000) }).reason, "too-soon");
  assert.equal(decideDropby({ ...base, seen: seen(DROPBY_WINDOW_MS + 60 * 1000) }).reason, "stale");
});

test("一首只说一次：说过的同一首不再提", () => {
  const got = decideDropby({ ...base, seen: seen(), saidIds: ["t1"] });
  assert.equal(got.ok, false);
  assert.equal(got.reason, "already-said");
});

test("已经在一起听、或者在等她回话：不插嘴", () => {
  assert.equal(decideDropby({ ...base, seen: seen(), together: { state: "joined" } }).reason, "together");
  assert.equal(decideDropby({ ...base, seen: seen(), together: { state: "invited" } }).reason, "together");
});

test("冷却没到、今天说满了：都忍住", () => {
  assert.equal(
    decideDropby({ ...base, seen: seen(), lastAt: new Date(NOW.getTime() - 60 * 60 * 1000).toISOString() }).reason,
    "cooldown",
  );
  assert.equal(decideDropby({ ...base, seen: seen(), todayCount: DROPBY_DAILY_CAP }).reason, "daily-cap");
  // 冷却过了就能说
  assert.equal(
    decideDropby({
      ...base, seen: seen(), lastAt: new Date(NOW.getTime() - DROPBY_COOLDOWN_MS - 1000).toISOString(),
    }).ok,
    true,
  );
});

test("歌在自己歌单里是想一起听，不在就只是搭话", () => {
  assert.equal(decideDropby({ ...base, seen: seen() }).mode, "invite");
  assert.equal(decideDropby({ ...base, seen: seen(), ownIds: [] }).mode, "chat");
});

test("换日了次数重算，但「同一首只说一次」还作数", () => {
  const got = decideDropby({ ...base, seen: seen(), day: "2026-12-03", todayCount: DROPBY_DAILY_CAP });
  assert.equal(got.ok, true, "昨天说满了，今天不算");
  const sameSong = decideDropby({ ...base, seen: seen(), day: "2026-12-03", saidIds: ["t1"] });
  assert.equal(sameSong.reason, "already-said");
});

test("账本：同一首反复上报不刷新时间，真发了才记一次", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-dropby-"));
  let clock = NOW;
  const book = createMusicDropby(dir, { now: () => clock });
  book.saw({ id: "t1", title: "夜曲", artists: "周杰伦" });
  const firstAt = book.current().at;
  clock = new Date(NOW.getTime() + 5 * 60 * 1000);
  book.saw({ id: "t1", title: "夜曲", artists: "周杰伦" });
  assert.equal(book.current().at, firstAt, "同一首不刷新，不然永远停在前二十秒");

  assert.equal(book.decide({ ownIds: ["t1"] }).mode, "invite");
  book.markSent("t1");
  assert.equal(book.decide({ ownIds: ["t1"] }).reason, "already-said", "说过就不再提");

  // 换一首：冷却还在，得等
  clock = new Date(NOW.getTime() + 6 * 60 * 1000);
  book.saw({ id: "t2", title: "鼓楼", artists: "赵雷" });
  clock = new Date(NOW.getTime() + 7 * 60 * 1000);
  assert.equal(book.decide({ ownIds: [] }).reason, "cooldown");
  // 冷却是过了，但那首早就过了十分钟窗口——得是此刻在放的那首。
  clock = new Date(NOW.getTime() + DROPBY_COOLDOWN_MS + 5 * 60 * 1000);
  book.saw({ id: "t3", title: "庐州月", artists: "许嵩" });
  clock = new Date(NOW.getTime() + DROPBY_COOLDOWN_MS + 6 * 60 * 1000);
  assert.equal(book.decide({ ownIds: [] }).ok, true);
  book.markSent("t3");
  book.saw({ id: "t4", title: "宿敌", artists: "许嵩" });
  clock = new Date(clock.getTime() + 60 * 1000);
  assert.equal(book.decide({ ownIds: [] }).reason, "daily-cap", "一天两条说到顶");
});