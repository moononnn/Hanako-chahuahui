/**
 * 一起听的队列边界（2026-12-05）。
 *
 * 现场：她接受 ta 的邀请后，全局队列被换成 ta 那份；以前散场只把状态改成 declined，
 * ta 的队列一直留在她的播放器上（重载也在）。更糟的是旧版本漏下来的队列没有任何账可还。
 *
 * 这里跑的是真路由（bootChahuahui）与真账本（lib/music-*）：
 *   · 接管前快照她自己的队列/来源/位置/进度；
 *   · 手动退出、ta 退出、结束、重载四条路都还得回去；
 *   · 没有旧队列可还时清掉 ta 的，不编进度、不自动开声；
 *   · 不是这一场的人不许动她的队列；
 *   · 旧版本漏下的队列在运行路径上修掉，且绝不动歌单本身。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createMusicLists } from "../lib/music-lists.js";
import { createMusicQueue } from "../lib/music-queue.js";
import { createMusicPlayback } from "../lib/music-playback.js";
import { createMusicSolo, captureSoloSnapshot } from "../lib/music-solo.js";
import { performTogetherAction } from "../lib/listen-together-core.js";
import { bootChahuahui, reopenThread } from "./helpers/app-harness.js";

// 网易云曲目 id 必须是纯数字（normalizeTrack 的硬规矩），测试里也别图省事写 h1/t1。
const HER = ["11", "12", "13", "14"].map((id, index) => ({ id, title: `她的${index + 1}`, artists: "某人", durationMs: 180000 }));
const TA = ["21", "22", "23", "24"].map((id, index) => ({ id, title: `ta的${index + 1}`, artists: "某人", durationMs: 180000 }));

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-together-queue-"));
}

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

const soloFile = (dir) => path.join(dir, "v2", "music-solo.json");
const queueIds = (queue) => (queue?.tracks ?? []).map((one) => one.id);

/** 她自己的歌单与队列：从 12 开始，走到 13（位置和进度都要能精确还回去）。 */
function seedHerQueue(dir, { index = 1, progress = 12.3, playing = true } = {}) {
  const lists = createMusicLists(dir);
  const hers = lists.createWithTracks({ agentId: "", name: "我喜欢的", tracks: HER });
  const queue = createMusicQueue(dir);
  queue.fromList(hers, "12");
  for (let i = 0; i < index; i += 1) queue.step(1);
  const at = queue.get();
  const playback = createMusicPlayback(dir);
  playback.set({
    listId: hers.id,
    index,
    trackId: at.current.id,
    playing,
    progress,
    lyricsLine: "",
    lyricsAt: 0,
  });
  return { lists, hers, queue, playback, current: at.current };
}

/** ta 的歌单。 */
function seedPartnerList(dir) {
  const lists = createMusicLists(dir);
  return lists.createWithTracks({ agentId: "nova", name: "夜里开车的", tracks: TA });
}

/** 一张 ta 发起的待回邀请（可在真 App 里直接走 accept）。 */
function seedPartnerInvite(playback, ta, { sinceMinutesAgo = 0, inviteId = "inv-1", trackId = "22" } = {}) {
  const since = new Date(Date.now() - sinceMinutesAgo * 60_000).toISOString();
  return playback.set({
    together: {
      agentId: "nova", state: "invited", since, reply: "", by: "partner",
      listId: ta.id, trackId, inviteId,
    },
  }).together;
}

test("接管 ta 的邀请前先快照：她的顺序、位置、那一点进度一张都不差", async () => {
  const dir = tempDir();
  const { hers, playback } = seedHerQueue(dir, { index: 1, progress: 12.3 });
  const ta = seedPartnerList(dir);
  seedPartnerInvite(playback, ta);

  const app = await bootChahuahui({ dataDir: dir });
  const accepted = await app.request("POST", "/music/together", {
    json: { action: "accept", agentId: "nova", expectInviteId: "inv-1" },
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  // 接下的这一刻，队列确实是 ta 那份（这是这场该有的样子）
  assert.deepEqual(queueIds(accepted.body.queue), ["22", "23", "24"]);
  assert.equal(accepted.body.queue.source.listId, ta.id);

  const snap = readJson(soloFile(dir))?.solo;
  assert.ok(snap, "接管前要留下快照");
  assert.deepEqual(queueIds(snap.queue), ["12", "13", "14"], "顺序不能变");
  assert.equal(snap.queue.index, 1, "位置要精确到她那首");
  assert.equal(snap.queue.source.listId, hers.id, "来源也要记下");
  assert.equal(snap.resume.trackId, "13");
  assert.equal(snap.resume.progress, 12.3);
});

test("手动退出：把她自己的队列原样还回去，先停着不自动开声", async () => {
  const dir = tempDir();
  const { playback } = seedHerQueue(dir, { index: 1, progress: 12.3 });
  const ta = seedPartnerList(dir);
  seedPartnerInvite(playback, ta);

  const app = await bootChahuahui({ dataDir: dir });
  await app.request("POST", "/music/together", {
    json: { action: "accept", agentId: "nova", expectInviteId: "inv-1" },
  });
  const left = await app.request("POST", "/music/together", { json: { action: "leave", agentId: "nova" } });
  assert.equal(left.status, 200, JSON.stringify(left.body));
  assert.deepEqual(queueIds(left.body.queue), ["12", "13", "14"]);
  assert.equal(left.body.queue.index, 1);
  assert.equal(left.body.queue.current.id, "13");
  assert.equal(left.body.playback.playing, false, "散场一律先停着");
  assert.equal(left.body.playback.trackId, "13");
  assert.equal(left.body.playback.progress, 12.3, "进度还得回去，但只是下次点开的位置");
  assert.equal(left.body.playback.together.state, "declined");

  // 盘上也是这份，重启不会又变回 ta 的
  const reread = await app.request("GET", "/music/queue");
  assert.deepEqual(queueIds(reread.body.queue), ["12", "13", "14"]);

  const again = await bootChahuahui({ dataDir: dir });
  const afterReload = await again.request("GET", "/music/queue");
  assert.deepEqual(queueIds(afterReload.body.queue), ["12", "13", "14"], "重载后仍是她自己的队列");
  assert.equal(readJson(soloFile(dir))?.solo ?? null, null, "快照一次散场只用一次");
});

test("重载发生在合听中途：开机把 ta 的队列换掉，还回她自己的", async () => {
  const dir = tempDir();
  const { playback } = seedHerQueue(dir, { index: 1, progress: 7.5 });
  const ta = seedPartnerList(dir);
  seedPartnerInvite(playback, ta);

  const app = await bootChahuahui({ dataDir: dir });
  await app.request("POST", "/music/together", {
    json: { action: "accept", agentId: "nova", expectInviteId: "inv-1" },
  });
  // 不退出，直接重载（旧版本这里会把 ta 的队列一直留着）
  const reloaded = await bootChahuahui({ dataDir: dir });
  const state = await reloaded.request("GET", "/music/queue");
  assert.deepEqual(queueIds(state.body.queue), ["12", "13", "14"]);
  assert.equal(state.body.queue.index, 1);
  assert.equal(state.body.playback.playing, false);
  assert.equal(state.body.playback.trackId, "13");
  assert.equal(state.body.playback.progress, 7.5);
  assert.equal(state.body.playback.together, null, "重载后上一场一起听照例收掉");
});

test("ta 那边退出（工具 leave）：同样按快照还回，且只还一次", async () => {
  const dir = tempDir();
  const { lists, playback, queue: seededQueue } = seedHerQueue(dir, { index: 1, progress: 9.2 });
  const ta = seedPartnerList(dir);
  seedPartnerInvite(playback, ta, { sinceMinutesAgo: 20 });
  const musicQueue = createMusicQueue(dir);
  const musicSolo = createMusicSolo(dir);
  // 接管前按真实路径拍快照，再把队列换成 ta 那份、状态落成 joined。
  captureSoloSnapshot({ musicQueue, musicPlayback: playback, solo: musicSolo });
  assert.deepEqual(queueIds(seededQueue.get()), ["12", "13", "14"]);
  playback.set({ together: { ...playback.get().together, state: "joined" } });
  musicQueue.fromList(ta, "22");

  const result = await performTogetherAction(
    { playback, musicQueue, musicSolo, musicLists: lists },
    { agentId: "nova", action: "leave" },
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(queueIds(result.queue), ["12", "13", "14"]);
  assert.equal(result.queue.index, 1);
  assert.equal(result.playback.playing, false);
  assert.equal(result.playback.trackId, "13");
  assert.equal(result.playback.progress, 9.2);
  assert.equal(createMusicSolo(dir).peek(), null, "快照取走后就清空");
});

test("接受前她的队列是空的：散场不留 ta 的队列，也不编旧进度", async () => {
  const dir = tempDir();
  const lists = createMusicLists(dir);
  lists.createWithTracks({ agentId: "", name: "我喜欢的", tracks: HER });
  const ta = seedPartnerList(dir);
  const playback = createMusicPlayback(dir);
  playback.set({ trackId: "", playing: false, progress: 0 });
  seedPartnerInvite(playback, ta);

  const app = await bootChahuahui({ dataDir: dir });
  const accepted = await app.request("POST", "/music/together", {
    json: { action: "accept", agentId: "nova", expectInviteId: "inv-1" },
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(readJson(soloFile(dir))?.solo ?? null, null, "空队列不留快照");

  const left = await app.request("POST", "/music/together", { json: { action: "leave", agentId: "nova" } });
  assert.deepEqual(queueIds(left.body.queue), [], "ta 的队列不能留下来");
  assert.equal(left.body.playback.trackId, "");
  assert.equal(left.body.playback.progress, 0, "没有旧进度就不许编一个");
  assert.equal(left.body.playback.playing, false);

  const reread = await app.request("GET", "/music/queue");
  assert.deepEqual(queueIds(reread.body.queue), []);
});

test("合听中途她切回自己的歌：散场只改状态，不许把这份新选择当旧账清掉", async () => {
  const dir = tempDir();
  const { lists, hers, playback } = seedHerQueue(dir, { index: 1, progress: 12.3 });
  const ta = seedPartnerList(dir);
  seedPartnerInvite(playback, ta);

  const app = await bootChahuahui({ dataDir: dir });
  await app.request("POST", "/music/together", {
    json: { action: "accept", agentId: "nova", expectInviteId: "inv-1" },
  });
  const switched = await app.request("POST", "/music/queue/play", {
    json: { listId: hers.id, trackId: "14" },
  });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  assert.deepEqual(queueIds(switched.body.queue), ["14"]);

  const left = await app.request("POST", "/music/together", { json: { action: "leave", agentId: "nova" } });
  assert.equal(left.body.queue, undefined, "队列已经换成她的了，没有「还回去」这回事");
  const after = await app.request("GET", "/music/queue");
  assert.deepEqual(queueIds(after.body.queue), ["14"], "她新点的这首得留着");
  assert.ok(readJson(soloFile(dir))?.solo, "旧快照留着也不碍事，下一次接管会重新拍");
});

test("她发起的场（听她自己的歌单）：散场不动队列，也不装模作样地「恢复」", async () => {
  const dir = tempDir();
  const { lists, playback } = seedHerQueue(dir, { index: 0, progress: 3 });
  const musicQueue = createMusicQueue(dir);
  const musicSolo = createMusicSolo(dir);
  const hers = lists.all().find((one) => !one.agentId);
  playback.set({
    together: {
      agentId: "nova", state: "invited", since: new Date().toISOString(), reply: "",
      by: "user", listId: hers.id, trackId: "12", inviteId: "u1",
    },
  });

  const accepted = await performTogetherAction(
    { playback, musicQueue, musicSolo, musicLists: lists },
    { agentId: "nova", action: "accept" },
  );
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  assert.equal(queueIds(musicQueue.get()).join(","), "12,13,14", "她发起的场合听，队列本来就是她的");
  playback.set({ together: { ...playback.get().together, since: new Date(Date.now() - 20 * 60_000).toISOString() } });

  const left = await performTogetherAction(
    { playback, musicQueue, musicSolo, musicLists: lists },
    { agentId: "nova", action: "leave" },
  );
  assert.equal(left.ok, true, JSON.stringify(left));
  assert.equal(left.queue, undefined, "不是 ta 发起的场，没有「还队列」这回事");
  assert.deepEqual(queueIds(musicQueue.get()), ["12", "13", "14"]);
});

test("她放歌时那句「我也能一起听吗」：答应了要回填结果，不能永远停在问号上", async () => {
  const dir = tempDir();
  const { playback } = seedHerQueue(dir, { index: 1, progress: 12.3 });
  const musicQueue = createMusicQueue(dir);
  const asked = await performTogetherAction(
    { playback, musicQueue },
    { agentId: "nova", action: "ask", reply: "这首我也喜欢" },
  );
  assert.equal(asked.ok, true, asked.error);
  const inviteId = playback.get().together.inviteId;
  let askId = "";
  const app = await bootChahuahui({
    dataDir: dir,
    seed(store) {
      const row = store.appendMessage("nova", { role: "assistant", text: "这首我也喜欢", proactive: true });
      askId = String(row?.id ?? "");
      assert.ok(askId, "得有一条问话的消息");
      const pb = createMusicPlayback(dir);
      pb.set({ together: { ...pb.get().together, askMessageId: askId } });
    },
  });
  const joined = await app.request("POST", "/music/together", {
    json: { action: "join", agentId: "nova", expectInviteId: inviteId, expectTrackId: "13" },
  });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  const row = reopenThread(dir, "nova").find((m) => m.id === askId);
  assert.ok(row, "那句问话还在");
  assert.match(String(row.text), /（一起听了）$/u, "答应了要回填");
});

test("她放歌时 ta 问一起听（asked）：她答应再退出，不许清掉她自己的队列", async () => {
  const dir = tempDir();
  const { playback } = seedHerQueue(dir, { index: 1, progress: 12.3 });
  const musicQueue = createMusicQueue(dir);

  const asked = await performTogetherAction(
    { playback, musicQueue },
    { agentId: "nova", action: "ask", reply: "这首我也喜欢" },
  );
  assert.equal(asked.ok, true, asked.error);
  assert.equal(playback.get().together.state, "asked");
  assert.equal(playback.get().together.fromAsk, true, "asked 场要记着来源，散场时才好区别对待");

  // 她点了「一起听」，这一场过了二十分钟她想退
  playback.set({
    together: {
      ...playback.get().together,
      state: "joined",
      since: new Date(Date.now() - 20 * 60_000).toISOString(),
    },
  });
  const left = await performTogetherAction(
    { playback, musicQueue },
    { agentId: "nova", action: "leave" },
  );
  assert.equal(left.ok, true, left.error);
  assert.equal(left.queue, undefined, "队列本来就是她的，没有「还回去」这回事");
  assert.deepEqual(queueIds(musicQueue.get()), ["12", "13", "14"], "她自己的队列不许被清掉");
  assert.equal(playback.get().playing, true, "也不许把她停播");
});

test("她正在放歌：ta 的 invite 被拦（两头会打架），顺着她那一首就好", async () => {
  const dir = tempDir();
  const { playback } = seedHerQueue(dir, { playing: true });
  const played = await performTogetherAction(
    { playback, currentPlaying: () => ({ track: { id: "22", title: "ta的2" }, listId: "l9", listName: "ta" }) },
    { agentId: "nova", action: "invite", reply: "听听这首" },
  );
  assert.equal(played.ok, false);
  assert.match(String(played.error), /正放着/u);
  assert.equal(playback.get().together ?? null, null);
});

 test("不是这一场的人：拒绝、退出都不许动她的队列", async () => {
  const dir = tempDir();
  const { playback } = seedHerQueue(dir, { index: 1, progress: 12.3 });
  const ta = seedPartnerList(dir);
  seedPartnerInvite(playback, ta);

  const app = await bootChahuahui({ dataDir: dir });
  const wrongAccept = await app.request("POST", "/music/together", {
    json: { action: "accept", agentId: "luna", expectInviteId: "inv-1" },
  });
  assert.equal(wrongAccept.status, 409);
  const stale = await app.request("GET", "/music/queue");
  assert.deepEqual(queueIds(stale.body.queue), ["12", "13", "14"], "别人的回话不能顶掉她的队列");

  await app.request("POST", "/music/together", {
    json: { action: "accept", agentId: "nova", expectInviteId: "inv-1" },
  });
  const wrongLeave = await app.request("POST", "/music/together", { json: { action: "leave", agentId: "luna" } });
  assert.equal(wrongLeave.body.idle, true);
  const afterWrong = await app.request("GET", "/music/queue");
  assert.deepEqual(queueIds(afterWrong.body.queue), ["22", "23", "24"], "别人按退出不该把这场散了");
  assert.ok(readJson(soloFile(dir))?.solo, "快照还在，等她自己来退");
});

test("旧版本漏下的 ta 队列：运行路径上修掉，播放回到安全暂停，歌单一首不动", async () => {
  const dir = tempDir();
  const lists = createMusicLists(dir);
  const hers = lists.createWithTracks({ agentId: "", name: "我喜欢的", tracks: HER });
  const ta = lists.createWithTracks({ agentId: "nova", name: "夜里开车的", tracks: TA });
  createMusicQueue(dir).fromList(ta, "21");
  createMusicPlayback(dir).set({
    listId: ta.id, index: 0, trackId: "21", playing: true, progress: 5, together: null,
  });

  const before = readJson(path.join(dir, "v2", "music-lists.json"));
  const app = await bootChahuahui({ dataDir: dir });
  const state = await app.request("GET", "/music/queue");
  assert.deepEqual(queueIds(state.body.queue), [], "ta 的队列不能留在她的播放器上");
  assert.equal(state.body.playback.trackId, "");
  assert.equal(state.body.playback.progress, 0);
  assert.equal(state.body.playback.playing, false);
  const after = readJson(path.join(dir, "v2", "music-lists.json"));
  assert.deepEqual(after, before, "只碰队列与播放账，歌单原样不动");
  assert.ok(JSON.stringify(after).includes(hers.id) && JSON.stringify(after).includes(ta.id));
});

test("漏队列是在读队列这条运行路径上被认出来的（不在开机那一下才算数）", async () => {
  const dir = tempDir();
  const lists = createMusicLists(dir);
  // 开机时这份来源还挂在她自己名下，所以不算漏；随后归属才落到 novа 名下。
  const list = lists.createWithTracks({ agentId: "", name: "暂存", tracks: TA });
  createMusicQueue(dir).fromList(list, "21");
  createMusicPlayback(dir).set({
    listId: list.id, index: 0, trackId: "21", playing: true, progress: 4, together: null,
  });

  const app = await bootChahuahui({ dataDir: dir });
  const clean = await app.request("GET", "/music/queue");
  assert.deepEqual(queueIds(clean.body.queue), ["21", "22", "23", "24"], "归属未明时不误伤");

  const file = path.join(dir, "v2", "music-lists.json");
  const rows = readJson(file);
  const owned = rows.lists.map((one) => (one.id === list.id ? { ...one, agentId: "nova" } : one));
  fs.writeFileSync(file, JSON.stringify({ lists: owned }), "utf8");

  const repaired = await app.request("GET", "/music/queue");
  assert.equal(repaired.body.repaired, true);
  assert.deepEqual(queueIds(repaired.body.queue), []);
  assert.equal(repaired.body.playback.playing, false);
  assert.equal(repaired.body.playback.trackId, "");
});

test("面板侧：散场按后端还回的队列摆，先停住；轮询认出 repaired 也照样清", () => {
  const panel = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");
  const leaveAt = panel.indexOf("async function leaveListenTogether()");
  const leaveBody = panel.slice(leaveAt, panel.indexOf("async function onMusicDeclineClick", leaveAt));
  assert.match(leaveBody, /if \(data\?\.queue\) \{\s*applyRestoredMusic\(data\)/, "退出要消费后端还回的队列");
  assert.match(panel, /function applyRestoredMusic\(data\)/);
  assert.match(panel, /audio\.pause\(\);\s*audio\.removeAttribute\("src"\)/, "还回来的默认是停着的");
  assert.match(panel, /musicRestoreQuietUntil/, "旧曲目上报要静默一小段，免得被当成过时又追着换");
  const refreshAt = panel.indexOf("async function refreshMusicTogether()");
  const refreshBody = panel.slice(refreshAt, panel.indexOf("function startPolling", refreshAt));
  assert.match(refreshBody, /data\?\.repaired/, "轮询认出后端修掉了漏队列");
});
