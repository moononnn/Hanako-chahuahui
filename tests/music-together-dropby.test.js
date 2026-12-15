/**
 * 合听时的主动搭话（2026-12-05）。
 *
 * 跑的是真路由（bootChahuahui）与真账本（lib/music-*、lib/music-dropby.js）：
 *   · 在一起听时，就着播放器此刻真在放的那首说一句，不是邀请里冻结的那首；
 *   · 候选是 ta 自己歌单里同一位歌手的，排除此刻这首和她任何一张歌单里已有的；
 *   · 暂停不说；模型跑得久、中途换了歌就作废，不记成「这场说过了」；
 *   · 独听那条照旧，不受合听账影响。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { bootChahuahui } from "./helpers/app-harness.js";
import { createMusicLists } from "../lib/music-lists.js";
import { createMusicQueue } from "../lib/music-queue.js";

// 有一批用例靠内测路由 /music/dropby/tick 驱动合听搭话；发布副本剥掉哨兵后那条路由不存在。
const SKIP_DEV = /const DEV_TOOLS = true;/.test(
  fs.readFileSync(new URL("../index.js", import.meta.url), "utf8"),
) ? false : "公开发布版不含内测巡检路由";

import { musicDropbySpec } from "../lib/compose.js";

test("合听原曲没有额外候选时只说来源，不推断换歌或缺收藏", () => {
  const { systemPrompt, userText } = musicDropbySpec({ partnerName: "星", userName: "听众", mode: "together",
    track: { title: "甲", artists: "歌手乙", invitation: "你邀请了她", source: "你的歌单《雨》" }, candidates: [] });
  assert.match(userText, /你邀请了她/);
  assert.match(userText, /来自你的歌单《雨》/);
  assert.doesNotMatch(systemPrompt + userText, /没有跟它|不是邀请时|已经排除|还有几首/);
});

const AGENT = "nova";
const HOUR = 3600_000;
const pad = (n) => String(n).padStart(2, "0");
const clockAt = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();

/** 把静默窗和作息窗都推到离现在很远的地方，避免用例跑在半夜或凌晨时误判。 */
function farWindows(now) {
  const base = new Date(now.getTime() + 7 * HOUR);
  const start = `${pad(base.getHours())}:${pad(base.getMinutes())}`;
  const end = `${pad((base.getHours() + 1) % 24)}:${pad(base.getMinutes())}`;
  return {
    quiet: { start, end },
    sleep: { shape: 2, start, hours: 7, nap: { start: end, minutes: 20 } },
  };
}

function seedWorld(store) {
  const windows = farWindows(new Date());
  store.setGlobalSettings({ rhythmProactiveEnabled: true, quiet: windows.quiet, publicEventsEnabled: false });
  store.setPartnerSettings(AGENT, {
    proactiveEnabled: true,
    tier: "often",
    model: { provider: "test-provider", model: "test-model" },
    hobbySeedTryAt: clockAt(0),
    sleep: windows.sleep,
    voice: { enabled: false },
  });
  const knowing = store.getKnowing(AGENT);
  store.saveKnowing(AGENT, {
    ...knowing,
    relationship: {
      ...knowing.relationship,
      familiarity: { ...knowing.relationship.familiarity, turns: 120, activeDays: 50 },
      intimacy: { ...knowing.relationship.intimacy, score: 18 },
    },
    personality: { surface: { tags: ["俏皮"], signals: [] }, inner: { tags: [], signals: [] } },
  });
  store.setProactiveState(AGENT, { lastSentAt: clockAt(-2 * HOUR), nextDueAt: clockAt(-HOUR) });
}

/** 她的歌单 + ta 的歌单 + 队列。队列是她名下那张，开机不会当漏队列清掉。 */
function seedMusic(ctx) {
  const lists = createMusicLists(ctx.dataDir);
  const hers = lists.createWithTracks({
    agentId: "",
    name: "我喜欢的",
    tracks: [
      { id: "11", title: "此刻", artists: "周杰伦", album: "范特西", durationMs: 180000 },
      { id: "12", title: "她的晴天", artists: "周杰伦", album: "叶惠美", durationMs: 180000 },
    ],
  });
  lists.createWithTracks({
    agentId: AGENT,
    name: "夜里开车",
    tracks: [
      { id: "21", title: "夜曲", artists: "周杰伦", album: "十一月的萧邦", durationMs: 180000 },
      { id: "22", title: "晴天", artists: "周杰伦", album: "叶惠美", durationMs: 180000 },
      { id: "23", title: "消愁", artists: "毛不易", album: "平凡的一天", durationMs: 180000 },
      { id: "12", title: "她的晴天", artists: "周杰伦", album: "叶惠美", durationMs: 180000 },
    ],
  });
  createMusicQueue(ctx.dataDir).fromList(hers, "11");
  return { hers };
}

function readTogetherBook(dataDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, "v2", "music-dropby.json"), "utf8"))?.together ?? null;
  } catch {
    return null;
  }
}

function joinTogether(app, { trackId = "11", progress = 120, frozenTrackId = "999", inviteId = "sess-1" } = {}) {
  return app.request("POST", "/music/playback", {
    json: {
      trackId,
      playing: true,
      progress,
      together: {
        agentId: AGENT, state: "joined", by: "user", since: new Date().toISOString(),
        reply: "", listId: createMusicQueue(app.dataDir).get().source.listId, trackId: frozenTrackId, inviteId,
      },
    },
  });
}

async function tick(app) {
  const res = await app.request("POST", "/music/dropby/tick", { json: {} });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.result;
}

function capture(request) {
  const messages = Array.isArray(request.messages) ? request.messages : [];
  return {
    systemPrompt: String(request.systemPrompt ?? ""),
    prompt: messages.map((row) => JSON.stringify(row?.content ?? "")).join("\n"),
  };
}

/** 合听搭话走的是宿主 utility 通道（askCheap），这里给它一个可控的回复。 */
function stubUtility(app, text) {
  const calls = [];
  app.ctx.models.utility = async (request = {}) => {
    calls.push(capture(request));
    return { requestId: "utility-together", text };
  };
  return calls;
}

/** 先挂着不回，等用例改完播放状态再放。 */
function stubUtilityHold(app, text) {
  const calls = [];
  let release = null;
  const gate = new Promise((resolve) => { release = resolve; });
  app.ctx.models.utility = async (request = {}) => {
    calls.push(capture(request));
    await gate;
    return { requestId: "utility-together", text };
  };
  return { calls, release: () => release() };
}

async function waitFor(predicate, what, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`等待${what}超时`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function promptOf(calls, marker) {
  const call = calls.find((row) => row.systemPrompt.includes(marker));
  assert.ok(call, `没找到那一次模型调用：${marker}`);
  return `${call.systemPrompt}\n${call.prompt}`;
}

const lastProactive = (app) => [...app.store.getThread(AGENT).messages].reverse().find((row) => row.proactive === true) ?? null;
const cleanupOn = (t, app) => t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));

test("合听：就着此刻真在放的那首说一句，候选是 ta 自己歌单里同歌手的", { skip: SKIP_DEV }, async (t) => {
  const app = await bootChahuahui({ seed: (store, ctx) => { seedWorld(store); seedMusic(ctx); } });
  cleanupOn(t, app);
  const calls = stubUtility(app, "夜曲那张我也常翻出来听");

  // 刚点开的不说。
  let res = await joinTogether(app, { progress: 10 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  let result = await tick(app);
  assert.equal(result.reason, "too-soon");
  assert.equal(calls.length, 0, "还没到点就连模型都不该叫");

  // 听进去一点就说；邀请里冻结的是「她的晴天」，此刻真放的是「此刻」。
  res = await joinTogether(app, { progress: 120, frozenTrackId: "12" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  result = await tick(app);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.mode, "together");

  const sent = lastProactive(app);
  assert.ok(sent, "真的发出去一条");
  assert.equal(sent.proactiveKind, "music");
  const prompt = promptOf(calls, "你们现在在一起听歌");
  assert.match(prompt, /此刻/, "给的是此刻真在放的那首");
  assert.match(prompt, /来自她的歌单《我喜欢的》/);
  assert.match(prompt, /夜曲/, "候选是 ta 自己歌单里同歌手的");
  assert.match(prompt, /任何一张歌单/, "挑选范围写明白了");
  assert.doesNotMatch(prompt, /她的晴天/, "邀请里冻结的那首不该拿来当此刻这首");
  assert.doesNotMatch(prompt, /消愁/, "不同歌手的算不上候选");

  // 一场只说一次：紧接着再巡检，不再说。
  const callsAfter = calls.length;
  result = await tick(app);
  assert.equal(result.reason, "session-said");
  assert.equal(calls.length, callsAfter, "说过一次就不再叫模型");
});

test("合听：暂停时不凑上去", { skip: SKIP_DEV }, async (t) => {
  const app = await bootChahuahui({ seed: (store, ctx) => { seedWorld(store); seedMusic(ctx); } });
  cleanupOn(t, app);
  const calls = stubUtility(app, "那我也歇会儿");

  let res = await joinTogether(app, { progress: 120 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  res = await app.request("POST", "/music/playback", {
    json: {
      trackId: "11", playing: false, progress: 120,
      together: { agentId: AGENT, state: "joined", by: "user", since: new Date().toISOString(), reply: "", listId: "", trackId: "999", inviteId: "sess-1" },
    },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const result = await tick(app);
  assert.equal(result.reason, "not-playing");
  assert.equal(lastProactive(app), null, "暂停时一个字都不发");
  assert.equal(calls.length, 0);
});

test("合听：模型跑得久，中途换歌就作废，不记成说过；安静一次有界", { skip: SKIP_DEV }, async (t) => {
  const app = await bootChahuahui({ seed: (store, ctx) => { seedWorld(store); seedMusic(ctx); } });
  cleanupOn(t, app);
  const holder = stubUtilityHold(app, "这是对着旧歌写的一句");
  t.after(() => holder.release());

  let res = await joinTogether(app, { progress: 120, frozenTrackId: "999" });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const pending = app.request("POST", "/music/dropby/tick", { json: {} });
  await waitFor(() => holder.calls.length > 0, "那一次模型调用");
  // 生成途中她切了歌：队列和播放器都换成「她的晴天」。
  const herList = createMusicLists(app.dataDir).of("")[0];
  const queueRes = await app.request("POST", "/music/queue/play", { json: { listId: herList.id, trackId: "12" } });
  assert.equal(queueRes.status, 200, JSON.stringify(queueRes.body));
  res = await app.request("POST", "/music/playback", {
    json: {
      trackId: "12", playing: true, progress: 30,
      together: { agentId: AGENT, state: "joined", by: "user", since: new Date().toISOString(), reply: "", listId: "", trackId: "999", inviteId: "sess-1" },
    },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  holder.release();
  const result = (await pending).body.result;

  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.reason, "stale", "中途换歌，旧稿作废");
  assert.equal(lastProactive(app), null, "作废的稿子不能落库");
  const book = readTogetherBook(app.dataDir);
  assert.equal(book?.sessionId ?? "", "", "没发成不许记成这一场说过");
  assert.equal(book?.quietSessionId, "sess-1", "安静的这一次要记下来");

  // 安静是有界的：同一场同一首立刻再巡检，连模型都不叫。
  const herList2 = createMusicLists(app.dataDir).of("")[0];
  const backQueue = await app.request("POST", "/music/queue/play", { json: { listId: herList2.id, trackId: "11" } });
  assert.equal(backQueue.status, 200, JSON.stringify(backQueue.body));
  res = await app.request("POST", "/music/playback", {
    json: {
      trackId: "11", playing: true, progress: 120,
      together: { agentId: AGENT, state: "joined", by: "user", since: new Date().toISOString(), reply: "", listId: "", trackId: "999", inviteId: "sess-1" },
    },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const callsAfter = holder.calls.length;
  const again = await tick(app);
  assert.equal(again.reason, "quiet");
  assert.equal(holder.calls.length, callsAfter, "安静窗里不许盯着同一首问");
});

test("独听那条照旧：没有合听时还是原来那句「路过搭一句」", { skip: SKIP_DEV }, async (t) => {
  const app = await bootChahuahui({ seed: (store, ctx) => { seedWorld(store); seedMusic(ctx); } });
  cleanupOn(t, app);

  // 不放合听，只报她在放歌（这条也会记进独听那本账）。
  const res = await app.request("POST", "/music/playback", { json: { trackId: "11", playing: true, progress: 120 } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  // 独听那条要求刚点开 20 秒内不说；把账里那首的时间往前挪一分钟再重载，模拟已经听了一会儿。
  const bookFile = path.join(app.dataDir, "v2", "music-dropby.json");
  const book = JSON.parse(fs.readFileSync(bookFile, "utf8"));
  book.seen.at = new Date(Date.now() - 60 * 1000).toISOString();
  fs.writeFileSync(bookFile, JSON.stringify(book), "utf8");
  const app2 = await bootChahuahui({ dataDir: app.dataDir });
  cleanupOn(t, app2);
  const calls = stubUtility(app2, "这首好听吗");

  const result = await tick(app2);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.mode, "chat", "不在合听里，还是独听那条的问法");

  const prompt = promptOf(calls, "听见她那边在放歌");
  assert.match(prompt, /好不好听/, "独听的提示词没被合听那条顶掉");
  assert.equal(readTogetherBook(app2.dataDir)?.sessionId ?? "", "", "独听不写合听账");
});
