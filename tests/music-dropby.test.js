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
  TOGETHER_COOLDOWN_MS,
  TOGETHER_MIN_PROGRESS_S,
  TOGETHER_QUIET_MS,
  decideDropby,
  decideTogetherDropby,
  pickTogetherCandidates,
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

/* ── 合听时的主动搭话（2026-12-05）─────────────────────────────

 * 独听那条「路过搭一句」在 joined/invited 明确不插嘴，合听另走一条路：
 * 就着此刻真在放的那首说一句，一场只说一次，账独立于独听那本。
 */

const togetherBase = {
  together: { agentId: "nova", state: "joined", since: NOW.toISOString(), inviteId: "sess-1" },
  trackId: "t1",
  playing: true,
  sessionId: "sess-1",
  progress: 120,
  ownSessionId: "",
  lastAt: "",
  quietSessionId: "",
  quietTrackId: "",
  quietAt: "",
  now: NOW,
};

test("基线：独听那条在 joined/invited 明确不插嘴（合听另走一条路）", () => {
  assert.equal(decideDropby({ ...base, seen: seen(), together: { state: "joined", agentId: "nova" } }).reason, "together");
  assert.equal(decideDropby({ ...base, seen: seen(), together: { state: "invited", agentId: "nova" } }).reason, "together");
});

test("合听搭话：刚点开的不说，听进去一点才说", () => {
  assert.equal(decideTogetherDropby({ ...togetherBase, progress: 0 }).reason, "too-soon");
  assert.equal(decideTogetherDropby({ ...togetherBase, progress: TOGETHER_MIN_PROGRESS_S - 1 }).reason, "too-soon");
  assert.equal(decideTogetherDropby({ ...togetherBase, progress: TOGETHER_MIN_PROGRESS_S }).ok, true);
});

test("合听搭话：暂停、没歌、没场、不是这场的人都不说", () => {
  assert.equal(decideTogetherDropby({ ...togetherBase, playing: false }).reason, "not-playing");
  assert.equal(decideTogetherDropby({ ...togetherBase, trackId: "" }).reason, "no-track");
  assert.equal(decideTogetherDropby({ ...togetherBase, sessionId: "" }).reason, "no-session");
  assert.equal(decideTogetherDropby({ ...togetherBase, together: { ...togetherBase.together, state: "invited" } }).reason, "not-together");
  assert.equal(decideTogetherDropby({ ...togetherBase, together: null }).reason, "not-together");
});

test("合听搭话：一场只说一次，跨场冷却，独听那本账不算", () => {
  assert.equal(decideTogetherDropby({ ...togetherBase, ownSessionId: "sess-1" }).reason, "session-said");
  assert.equal(decideTogetherDropby({ ...togetherBase, lastAt: new Date(NOW.getTime() - 60 * 1000).toISOString() }).reason, "cooldown");
  assert.equal(decideTogetherDropby({
    ...togetherBase,
    lastAt: new Date(NOW.getTime() - TOGETHER_COOLDOWN_MS - 1000).toISOString(),
  }).ok, true);
  // 独听的 lastAt/said 跟这条无关：合听只读自己那本。
  assert.equal(decideTogetherDropby({ ...togetherBase, lastAt: "" }).ok, true);
});

test("合听搭话：安静过的那一次有界，不盯着同一首问", () => {
  const quiet = new Date(NOW.getTime() - 60 * 1000).toISOString();
  assert.equal(decideTogetherDropby({ ...togetherBase, quietSessionId: "sess-1", quietTrackId: "t1", quietAt: quiet }).reason, "quiet");
  assert.equal(decideTogetherDropby({ ...togetherBase, quietSessionId: "sess-1", quietTrackId: "t2", quietAt: quiet }).ok, true, "换了歌不算同一首");
  assert.equal(decideTogetherDropby({
    ...togetherBase, quietSessionId: "sess-1", quietTrackId: "t1",
    quietAt: new Date(NOW.getTime() - TOGETHER_QUIET_MS - 1000).toISOString(),
  }).ok, true, "过了安静窗还能再说");
});

test("合听候选：只挑 ta 自己歌单里同一位歌手的，排除此刻这首和她任何一张歌单里已有的", () => {
  const track = { id: "11", title: "此刻", artists: "周杰伦", album: "范特西" };
  const partnerLists = [{
    id: "lst_a", name: "夜里开车", tracks: [
      { id: "21", title: "夜曲", artists: "周杰伦", album: "十一月的萧邦" },
      { id: "22", title: "晴天", artists: "周杰伦", album: "叶惠美" },
      { id: "23", title: "消愁", artists: "毛不易", album: "平凡的一天" },
      { id: "24", title: "双人份", artists: "周杰伦、费玉清", album: "啊" },
    ],
  }];
  const herLists = [{
    id: "lst_her", name: "我喜欢的", tracks: [
      { id: "21", title: "夜曲", artists: "周杰伦", album: "十一月的萧邦" },
    ],
  }];
  const picks = pickTogetherCandidates({ track, partnerLists, herLists, limit: 3 });
  const ids = picks.map((row) => row.id);
  assert.equal(ids.includes("11"), false, "此刻这首不算");
  assert.equal(ids.includes("21"), false, "她任何一张歌单里已有的不算");
  assert.equal(ids.includes("23"), false, "不同歌手不算");
  assert.deepEqual(ids, ["22", "24"], "同歌手且不在她歌单里的，按歌单顺序取");
  assert.equal(picks[0].album, "叶惠美");
  assert.equal(picks[0].listName, "夜里开车");
  assert.deepEqual(pickTogetherCandidates({ track: { id: "11", title: "此刻", artists: "" }, partnerLists, herLists }), [], "没有歌手名不猜");
});

test("合听账本：一场一次、安静一次都落盘，独听那本不动", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-together-dropby-"));
  let clock = NOW;
  const book = createMusicDropby(dir, { now: () => clock });
  book.saw({ id: "t1", title: "夜曲", artists: "周杰伦" });
  const args = () => ({
    together: { agentId: "nova", state: "joined", since: NOW.toISOString(), inviteId: "sess-1" },
    trackId: "t1",
    playing: true,
    sessionId: "sess-1",
    progress: 120,
  });
  assert.equal(book.decideTogether(args()).ok, true);
  book.markTogetherQuiet("sess-1", "t1");
  assert.equal(book.decideTogether(args()).reason, "quiet");
  clock = new Date(NOW.getTime() + TOGETHER_QUIET_MS + 1000);
  assert.equal(book.decideTogether(args()).ok, true);
  book.markTogetherSent("sess-1", "t1");
  assert.equal(book.decideTogether(args()).reason, "session-said");
  // 独听那本照旧：saw 还在，decide 不看合听账。
  assert.equal(book.current()?.trackId, "t1");
  clock = new Date(NOW.getTime() + 60 * 1000);
  assert.equal(book.decide({ ownIds: ["t1"] }).mode, "invite", "独听账不看合听账");
});