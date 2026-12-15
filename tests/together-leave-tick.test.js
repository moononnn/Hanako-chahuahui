/**
 * 后台掂量「ta 要不要先退出一起听」的路由级回归（2026-12-15）。
 *
 * 跑真路由与真账本：
 *   · 一起听满一会儿后才问 ta，刚开一场、暂停、没在放歌都不问；
 *   · ta 说想走：真散场（leftBy: partner）、在聊天里留一句她自己说的话；
 *   · ta 说想继续：这一场不再反复问；
 *   · 模型还在想的时候歌变了：那份旧决定作废，不拿它去退新场。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { bootChahuahui } from "./helpers/app-harness.js";
import { createMusicLists } from "../lib/music-lists.js";
import { createMusicQueue } from "../lib/music-queue.js";

const SKIP_DEV = /const DEV_TOOLS = true;/.test(
  fs.readFileSync(new URL("../index.js", import.meta.url), "utf8"),
) ? false : "公开发布版不含内测巡检路由";

const AGENT = "nova";
const HOUR = 3600_000;
const MIN = 60_000;
const pad = (n) => String(n).padStart(2, "0");
const clockAt = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();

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
    sleep: windows.sleep,
    voice: { enabled: false },
  });
  const knowing = store.getKnowing(AGENT);
  store.saveKnowing(AGENT, {
    ...knowing,
    relationship: {
      ...knowing.relationship,
      familiarity: { ...knowing.familiarity, turns: 120, activeDays: 50 },
      intimacy: { ...knowing.intimacy, score: 18 },
    },
    personality: { surface: { tags: ["俏皮"], signals: [] }, inner: { tags: [], signals: [] } },
  });
  store.setProactiveState(AGENT, { lastSentAt: clockAt(-2 * HOUR), nextDueAt: clockAt(-HOUR) });
}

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
  createMusicQueue(ctx.dataDir).fromList(hers, "11");
  return { hers };
}

function capture(request) {
  const messages = Array.isArray(request.messages) ? request.messages : [];
  return {
    systemPrompt: String(request.systemPrompt ?? ""),
    prompt: messages.map((row) => JSON.stringify(row?.content ?? "")).join("\n"),
  };
}

function stubUtility(app, text) {
  const calls = [];
  app.ctx.models.utility = async (request = {}) => {
    calls.push(capture(request));
    return { requestId: "utility-leave", text };
  };
  return calls;
}

function stubUtilityHold(app, text) {
  const calls = [];
  let release = null;
  const gate = new Promise((resolve) => { release = resolve; });
  app.ctx.models.utility = async (request = {}) => {
    calls.push(capture(request));
    await gate;
    return { requestId: "utility-leave", text };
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

async function joinTogether(app, { listId, trackId = "11", playing = true, joinedMinutesAgo = 10, inviteId = "sess-1" } = {}) {
  const joinedAt = new Date(Date.now() - joinedMinutesAgo * MIN).toISOString();
  return app.request("POST", "/music/playback", {
    json: {
      trackId,
      playing,
      progress: 120,
      together: {
        agentId: AGENT, state: "joined", by: "user", since: joinedAt, joinedAt,
        reply: "", listId, trackId, inviteId,
      },
    },
  });
}

async function tick(app) {
  const res = await app.request("POST", "/music/together/leave-tick", { json: {} });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.result;
}

const lastProactive = (app) => [...app.store.getThread(AGENT).messages].reverse().find((row) => row.proactive === true) ?? null;
const cleanupOn = (t, app) => t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));

test("ta 自己掂量后想走：真散场，leftBy 记 partner，并在聊天里留一句", { skip: SKIP_DEV }, async (t) => {
  const app = await bootChahuahui({ seed: (store, ctx) => { seedWorld(store); seedMusic(ctx); } });
  cleanupOn(t, app);
  const calls = stubUtility(app, '{"leave":true,"note":"这首我不想听了，先走啦，你慢慢听"}');
  const listId = createMusicLists(app.dataDir).of("")[0].id;
  const joined = await joinTogether(app, { listId, joinedMinutesAgo: 10 });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));

  const result = await tick(app);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.left, true, JSON.stringify(result));

  const queue = await app.request("GET", "/music/queue");
  assert.equal(queue.body.playback.together.state, "declined");
  assert.equal(queue.body.playback.together.leftBy, "partner", "要记下是 ta 主动退的");
  assert.equal(queue.body.playback.together.reply, "这首我不想听了，先走啦，你慢慢听");
  assert.ok(queue.body.playback.together.leftAt);
  const said = lastProactive(app);
  assert.ok(said, "聊天里要留一句她自己说的话");
  assert.equal(said.text, "这首我不想听了，先走啦，你慢慢听");
  assert.match(calls[0].systemPrompt, /不用她批准/u, "问她的时候给了自主权");
  assert.match(calls[0].prompt, /此刻/u, "给的是此刻真在放的那首");

  // 同一场退过之后不再问，也不再发消息。
  const again = await tick(app);
  assert.equal(again.reason, "none");
  assert.equal(calls.length, 1);
});

test("ta 说还想继续：这一场记下留下，不反复问", { skip: SKIP_DEV }, async (t) => {
  const app = await bootChahuahui({ seed: (store, ctx) => { seedWorld(store); seedMusic(ctx); } });
  cleanupOn(t, app);
  const calls = stubUtility(app, '{"leave":false,"note":""}');
  const listId = createMusicLists(app.dataDir).of("")[0].id;
  await joinTogether(app, { listId, joinedMinutesAgo: 10 });

  const result = await tick(app);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.reason, "stay");
  const queue = await app.request("GET", "/music/queue");
  assert.equal(queue.body.playback.together.state, "joined");
  assert.equal(lastProactive(app), null, "留下就不该在聊天里发消息");

  const again = await tick(app);
  assert.equal(again.reason, "considered");
  assert.equal(calls.length, 1, "同一场不再问第二遍");
});

test("刚开一场、没在放歌时不去问 ta 要不要走", { skip: SKIP_DEV }, async (t) => {
  const app = await bootChahuahui({ seed: (store, ctx) => { seedWorld(store); seedMusic(ctx); } });
  cleanupOn(t, app);
  const calls = stubUtility(app, '{"leave":true,"note":"我先走啦"}');
  const listId = createMusicLists(app.dataDir).of("")[0].id;

  await joinTogether(app, { listId, joinedMinutesAgo: 0 });
  let result = await tick(app);
  assert.equal(result.reason, "too-soon");
  assert.equal(calls.length, 0, "刚开一场连模型都不该叫");

  await joinTogether(app, { listId, joinedMinutesAgo: 10, playing: false });
  result = await tick(app);
  assert.equal(result.reason, "not-playing");
  assert.equal(calls.length, 0, "暂停时不该自言自语");
});

test("模型还在想的时候换了歌：那份旧决定作废，不拿它去退新场", { skip: SKIP_DEV }, async (t) => {
  const app = await bootChahuahui({ seed: (store, ctx) => { seedWorld(store); seedMusic(ctx); } });
  cleanupOn(t, app);
  const holder = stubUtilityHold(app, '{"leave":true,"note":"这首我不想听了"}');
  t.after(() => holder.release());
  const listId = createMusicLists(app.dataDir).of("")[0].id;
  await joinTogether(app, { listId, joinedMinutesAgo: 10, trackId: "11" });

  const pending = tick(app);
  await waitFor(() => holder.calls.length > 0, "那一次模型调用");
  const queueRes = await app.request("POST", "/music/queue/play", { json: { listId, trackId: "12" } });
  assert.equal(queueRes.status, 200, JSON.stringify(queueRes.body));
  const switched = await joinTogether(app, { listId, joinedMinutesAgo: 10, trackId: "12" });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  holder.release();
  const result = await pending;

  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.reason, "stale");
  const queue = await app.request("GET", "/music/queue");
  assert.equal(queue.body.playback.together.state, "joined", "新歌那一场不能被旧决定退掉");
  assert.equal(lastProactive(app), null, "作废的决定不能留成消息");
});
