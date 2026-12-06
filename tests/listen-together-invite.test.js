/**
 * 一起听邀请的路由级回归（2026-12-04）。
 *
 * 盯住四件事：
 *   · 她邀 ta 时，邀的是「此刻在放的那首」，不是歌单第一首，也不改她的队列；
 *   · 接 ta 的邀请时，放回当初冻结的那首，找不到就如实说接不了、不落 joined；
 *   · 旧卡对不上身份（inviteId / since）就不许接新的一场；
 *   · 全局只有一场：别人正占着时先拦住，明确结束掉再邀才成。
 *
 * 这里用真装载的 App + 假宿主（bootChahuahui），不碰真实播放与生产数据。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { bootChahuahui } from "./helpers/app-harness.js";
import { createMusicLists } from "../lib/music-lists.js";
import { createMusicQueue } from "../lib/music-queue.js";
import { createMusicPlayback } from "../lib/music-playback.js";

const HER_TRACKS = [
  { id: "1", title: "第一首", artists: "某人", durationMs: 200000 },
  { id: "2", title: "第二首", artists: "某人", durationMs: 200000 },
  { id: "3", title: "第三首", artists: "某人", durationMs: 200000 },
];
const PARTNER_TRACKS = [
  { id: "900", title: "ta 的第一首", artists: "某人", durationMs: 200000 },
  { id: "901", title: "ta 的第二首", artists: "某人", durationMs: 200000 },
];

/** 她的歌单 + 队列停在 currentId 那一首（不拿第一首顶）。 */
function seedHerMusic(ctx, { currentId = "2" } = {}) {
  const lists = createMusicLists(ctx.dataDir);
  const list = lists.create({ agentId: "", name: "我喜欢的" });
  for (const track of HER_TRACKS) lists.addTrack(list.id, track);
  const full = lists.get(list.id);
  const queue = createMusicQueue(ctx.dataDir);
  queue.fromList(full, currentId);
  const playback = createMusicPlayback(ctx.dataDir);
  playback.set({
    trackId: currentId,
    playing: true,
    listId: list.id,
    index: 0,
    updatedAt: new Date().toISOString(),
  });
  return { listId: list.id };
}

/** 只建歌单，不放歌（队列空）。 */
function seedHerListOnly(ctx) {
  const lists = createMusicLists(ctx.dataDir);
  const list = lists.create({ agentId: "", name: "我喜欢的" });
  for (const track of HER_TRACKS) lists.addTrack(list.id, track);
  return { listId: list.id };
}

/** 给伙伴建一张歌单，并把「此刻在放的那首」写进 partner-playing。 */
function seedPartnerMusic(ctx, { agentId = "nova", tracks = PARTNER_TRACKS, currentId = "901" } = {}) {
  const lists = createMusicLists(ctx.dataDir);
  const list = lists.create({ agentId, name: "ta 夜里开车的" });
  for (const track of tracks) lists.addTrack(list.id, track);
  const full = lists.get(list.id);
  const track = full.tracks.find((one) => one.id === currentId) ?? full.tracks[0];
  const dir = path.join(ctx.dataDir, "v2");
  fs.mkdirSync(dir, { recursive: true });
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  fs.writeFileSync(path.join(dir, "partner-playing.json"), JSON.stringify({
    agents: {
      [agentId]: {
        mode: "listening",
        track,
        since: new Date().toISOString(),
        endsAt: future,
        sessionEndsAt: future,
        loop: false,
        loopPlays: 0,
      },
    },
  }));
  return { listId: list.id, track };
}

function seedTogether(ctx, patch) {
  createMusicPlayback(ctx.dataDir).set({ together: patch });
}

function post(app, payload) {
  return app.request("POST", "/music/together", { json: payload });
}

test("她邀 ta：邀的是此刻在放的那首（不是第一首），带上身份，队列不动", async () => {
  let listId = "";
  const app = await bootChahuahui({
    seed(store, ctx) { listId = seedHerMusic(ctx, { currentId: "2" }).listId; },
  });
  const before = await app.request("GET", "/music/queue");
  const res = await post(app, { action: "invite", agentId: "nova", trackId: "2" });
  assert.equal(res.status, 200);
  const body = res.body;
  assert.equal(body.ok, true);
  const together = body.playback.together;
  assert.equal(together.by, "user");
  assert.equal(together.trackId, "2", "邀的是此刻在放的那首");
  assert.equal(together.listId, listId);
  assert.ok(together.inviteId, "这一场要有稳定身份");

  const after = await app.request("GET", "/music/queue");
  assert.equal(after.body.queue.current.id, before.body.queue.current.id, "队列不许被动");

  const invite = app.store.getThread("nova").messages.filter((m) => m.kind === "music-invite").at(-1);
  assert.equal(invite.musicInvite.by, "user");
  assert.equal(invite.musicInvite.track.id, "2");
  assert.equal(invite.musicInvite.inviteId, together.inviteId, "消息与状态用同一个身份");
});

test("她邀 ta：单曲直放（没有命名歌单）也邀得出", async () => {
  const app = await bootChahuahui({
    seed(store, ctx) {
      createMusicQueue(ctx.dataDir).playOne({ id: "7", title: "单曲", artists: "某人", durationMs: 200000 });
      createMusicPlayback(ctx.dataDir).set({ trackId: "7", playing: true, updatedAt: new Date().toISOString() });
    },
  });
  const res = await post(app, { action: "invite", agentId: "nova", trackId: "7" });
  assert.equal(res.status, 200);
  assert.equal(res.body.playback.together.listId, "", "单曲直放没有命名歌单");
  assert.equal(res.body.playback.together.trackId, "7");
  const invite = app.store.getThread("nova").messages.filter((m) => m.kind === "music-invite").at(-1);
  assert.equal(invite.musicInvite.track.id, "7");
});

test("邀出去之后她换歌，这一场跟着换（live switches）", async () => {
  const app = await bootChahuahui({
    seed(store, ctx) { seedHerMusic(ctx, { currentId: "2" }); },
  });
  await post(app, { action: "invite", agentId: "nova", trackId: "2" });
  const step = await app.request("POST", "/music/queue/step", { json: { delta: 1 } });
  assert.equal(step.status, 200);
  const queue = await app.request("GET", "/music/queue");
  assert.equal(queue.body.playback.together.trackId, step.body.queue.current.id, "换歌后这一场跟着换");
});

test("她没在放歌：不给邀，也不落状态", async () => {
  const app = await bootChahuahui({ seed(store, ctx) { seedHerListOnly(ctx); } });
  const res = await post(app, { action: "invite", agentId: "nova", trackId: "" });
  assert.equal(res.status, 409);
  assert.equal(res.body.ok, false);
  const queue = await app.request("GET", "/music/queue");
  assert.equal(queue.body.playback.together, null);
});

test("暂停或报了非当前曲，即使歌还在队列里也不发邀", async () => {
  const app = await bootChahuahui({ seed(store, ctx) { seedHerMusic(ctx, { currentId: "2" }); } });
  assert.equal((await post(app, { action: "invite", agentId: "nova", trackId: "1" })).status, 409);
  await app.request("POST", "/music/playback", { json: { trackId: "2", playing: false } });
  assert.equal((await post(app, { action: "invite", agentId: "nova", trackId: "2" })).status, 409);
});

test("已经有一个在场时先拦住；明确结束掉再邀才成", async () => {
  const app = await bootChahuahui({
    seed(store, ctx) {
      seedHerMusic(ctx, { currentId: "2" });
      seedTogether(ctx, {
        agentId: "luna", state: "invited", since: new Date().toISOString(), reply: "",
        by: "partner", listId: "lst_luna", trackId: "900", inviteId: "inv-luna",
      });
    },
  });
  const blocked = await post(app, { action: "invite", agentId: "nova", trackId: "2" });
  assert.equal(blocked.status, 409, "别人那一局还挂着时不许悄悄开新的");
  assert.match(blocked.body.error.message, /先结束/u);

  const end = await post(app, { action: "end" });
  assert.equal(end.status, 200);

  const ok = await post(app, { action: "invite", agentId: "nova", trackId: "2" });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.playback.together.agentId, "nova");
});

test("接 ta 的邀请：精确放回邀的那首（不是歌单第一首）", async () => {
  const app = await bootChahuahui({
    seed(store, ctx) {
      const { listId } = seedPartnerMusic(ctx, { currentId: "901" });
      seedTogether(ctx, {
        agentId: "nova", state: "invited", since: new Date().toISOString(), reply: "",
        by: "partner", listId, trackId: "901", inviteId: "inv-1",
      });
    },
  });
  const res = await post(app, { action: "accept", agentId: "nova", expectInviteId: "inv-1", expectTrackId: "901" });
  assert.equal(res.status, 200);
  assert.equal(res.body.playback.together.state, "joined");
  assert.equal(res.body.queue.current.id, "901", "从邀的那首开始，不是第一首");
  assert.equal(res.body.playback.trackId, "901", "播放器与队列同时切到卡片上的曲目");
});

test("旧卡对不上身份：不给接，也不许拿它接新的一场", async () => {
  const app = await bootChahuahui({
    seed(store, ctx) {
      const { listId } = seedPartnerMusic(ctx, { currentId: "901" });
      seedTogether(ctx, {
        agentId: "nova", state: "invited", since: new Date().toISOString(), reply: "",
        by: "partner", listId, trackId: "901", inviteId: "inv-new",
      });
    },
  });
  // 客户端手里还是旧那张卡（同一个人、同一首，也不是同一场）。
  const res = await post(app, { action: "accept", agentId: "nova", expectInviteId: "inv-old", expectTrackId: "901" });
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /过去了/u);
  assert.equal((await post(app, { action: "accept", agentId: "nova", expectTrackId: "901" })).status, 409, "没有场次编号的旧卡不能接新场");
  const queue = await app.request("GET", "/music/queue");
  assert.equal(queue.body.playback.together.state, "invited", "状态没被旧卡改掉");
});

test("点伙伴的旧卡时，不能把后来她发的邀请当成旧卡那场", async () => {
  const app = await bootChahuahui({ seed(store, ctx) { seedHerMusic(ctx); } });
  const sent = await post(app, { action: "invite", agentId: "nova", trackId: "2" });
  const current = sent.body.playback.together;
  const old = await post(app, { action: "accept", agentId: "nova", expectInviteId: "old-partner-card", expectTrackId: "2" });
  assert.equal(old.status, 409);
  assert.match(old.body.error.message, /邀请已经过去/u);
  const own = await post(app, { action: "accept", agentId: "nova", expectInviteId: current.inviteId, expectTrackId: "2" });
  assert.equal(own.status, 409);
  assert.match(own.body.error.message, /你在邀/u);
  assert.deepEqual((await app.request("GET", "/music/queue")).body.playback.together, current);
});

test("旧数据没有 inviteId：只认 trackId 精确等于当前那场", async () => {
  const app = await bootChahuahui({
    seed(store, ctx) {
      const { listId } = seedPartnerMusic(ctx, { currentId: "901" });
      seedTogether(ctx, {
        agentId: "nova", state: "invited", since: new Date().toISOString(), reply: "",
        by: "partner", listId, trackId: "901",
      });
    },
  });
  const wrong = await post(app, { action: "accept", agentId: "nova", expectTrackId: "900" });
  assert.equal(wrong.status, 409, "旧数据也要核对track，不能乱接");
  const right = await post(app, { action: "accept", agentId: "nova", expectTrackId: "901" });
  assert.equal(right.status, 200);
  assert.equal(right.body.playback.together.state, "joined");
});

test("邀的那首已经从歌单里没了：接不了，不落 joined", async () => {
  const app = await bootChahuahui({
    seed(store, ctx) {
      seedTogether(ctx, {
        agentId: "nova", state: "invited", since: new Date().toISOString(), reply: "",
        by: "partner", listId: "lst_gone", trackId: "999", inviteId: "inv-gone",
      });
    },
  });
  const res = await post(app, { action: "accept", agentId: "nova", expectInviteId: "inv-gone", expectTrackId: "999" });
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /找不到/u);
  const queue = await app.request("GET", "/music/queue");
  assert.equal(queue.body.playback.together.state, "invited");
});

test("已经接过一次：再点也回成功，不重复切队列", async () => {
  const app = await bootChahuahui({
    seed(store, ctx) {
      const { listId } = seedPartnerMusic(ctx, { currentId: "901" });
      seedTogether(ctx, {
        agentId: "nova", state: "invited", since: new Date().toISOString(), reply: "",
        by: "partner", listId, trackId: "901", inviteId: "inv-joined",
      });
    },
  });
  const first = await post(app, { action: "accept", agentId: "nova", expectInviteId: "inv-joined", expectTrackId: "901" });
  assert.equal(first.status, 200);
  const second = await post(app, { action: "accept", agentId: "nova", expectInviteId: "inv-joined", expectTrackId: "901" });
  assert.equal(second.status, 200);
  assert.equal(second.body.already, true);
});

test("ta 邀她：走聊天工具，邀的是 ta 此刻在放的那首", async () => {
  const app = await bootChahuahui({
    seed(store, ctx) {
      seedPartnerMusic(ctx, { currentId: "901" });
      store.setPartnerSettings("nova", { phone: { holding: true, untilMs: Date.now() + 3600000 }, voice: { enabled: false } });
    },
  });
  const text = "你邀我嘛";
  const args = { action: "invite", reply: "来听另一首没在放的歌" };
  const sent = await app.request("POST", "/turns", { json: { agentId: "nova", text, watching: true } });
  assert.equal(sent.status, 200);
  const call = await app.models.waitForCallWhere(
    (req) => Array.isArray(req.tools) && req.tools.some((tool) => tool.name === "chahuahui_listen_together"),
    "带一起听工具的聊天回复",
  );
  call.resolve({
    ndjson: [
      JSON.stringify({ type: "tool-call", requestId: call.request.requestId, id: "call_invite", name: "chahuahui_listen_together", arguments: args }),
      JSON.stringify({ type: "done", requestId: call.request.requestId, stopReason: "toolUse", assistant: { role: "assistant", content: [{ type: "toolCall", id: "call_invite", name: "chahuahui_listen_together", arguments: args }] } }),
    ].join("\n") + "\n",
    asEvent: true,
  });
  const follow = await app.models.waitForCallWhere(
    (req) => (req.messages ?? []).some((row) => row.role === "toolResult" && row.toolName === "chahuahui_listen_together"),
    "邀请结果",
  );
  const result = follow.request.messages.filter((row) => row.role === "toolResult").at(-1);
  assert.equal(result.isError, false, result.content[0].text);
  app.models.release(follow, "来听这个。");

  const queue = await app.request("GET", "/music/queue");
  const together = queue.body.playback.together;
  assert.equal(together.by, "partner");
  assert.equal(together.trackId, "901", "邀的是 ta 此刻在放的那首");
  const invite = app.store.getThread("nova").messages.filter((m) => m.kind === "music-invite").at(-1);
  assert.equal(invite.musicInvite.by, "partner");
  assert.equal(invite.musicInvite.track.id, "901");
  assert.equal(invite.musicInvite.inviteId, together.inviteId);
  assert.equal(invite.musicInvite.note, undefined, "模型随手写的歌名不能挂到实际曲目的邀请卡上");
  const joined = await post(app, { action: "accept", agentId: "nova", expectInviteId: invite.musicInvite.inviteId });
  assert.equal(joined.body.playback.together.state, "joined");
  assert.equal(joined.body.queue.current.id, "901");
});

test("她点邀请后不用另发文字：ta 接到邀请并用工具接受同一场", async (t) => {
  t.mock.method(Math, "random", () => 0.02);
  const app = await bootChahuahui({ seed(store, ctx) {
    seedHerMusic(ctx, { currentId: "2" });
    const hour = new Date().getHours();
    const clock = (offset) => `${String((hour + offset) % 24).padStart(2, "0")}:00`;
    store.setPartnerSettings("nova", { phone: { holding: true, untilMs: Date.now() + 3_600_000 },
      sleep: { shape: 2, start: clock(9), hours: 7, nap: { start: clock(6), minutes: 20 } }, voice: { enabled: false } });
  } });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  const sent = await post(app, { action: "invite", agentId: "nova", trackId: "2" });
  assert.equal(sent.status, 200);
  const invite = app.store.getThread("nova").messages.at(-1);
  const call = await app.models.waitForCallWhere(
    (req) => req.tools?.some(({ name }) => name === "chahuahui_listen_together")
      && JSON.stringify(req.messages).includes("邀请一起听《第二首》"), "邀请后的自动回复", 10_000);
  const { requestId } = call.request;
  const args = { action: "accept" };
  call.resolve({ ndjson: [
    JSON.stringify({ type: "tool-call", requestId, id: "accept_user_invite", name: "chahuahui_listen_together", arguments: args }),
    JSON.stringify({ type: "done", requestId, stopReason: "toolUse", assistant: { role: "assistant", content: [{ type: "toolCall", id: "accept_user_invite", name: "chahuahui_listen_together", arguments: args }] } }),
  ].join("\n") + "\n", asEvent: true });
  const follow = await app.models.waitForCallWhere((req) => req.messages?.some((row) => row.role === "toolResult"
    && row.toolName === "chahuahui_listen_together"), "接下邀请的结果");
  assert.equal(follow.request.messages.find((row) => row.role === "toolResult").isError, false);
  const live = (await app.request("GET", "/music/queue")).body;
  assert.equal(live.playback.together.inviteId, invite.musicInvite.inviteId);
  assert.equal(live.playback.together.state, "joined");
  assert.equal(live.queue.current.id, "2");
  app.models.release(follow, "来咯，听着呢。");
});

test("自主那条路也走同一个后端规则：只带当前在放的那首，不挑歌", () => {
  const app = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");
  assert.match(app, /currentPlaying: currentPartnerTrack/, "聊天与宿主两条路都注入官方当前在放");
  assert.match(app, /arguments: \{ action: "invite", reply: wanted\.note \}/, "自主那条不再挑 trackId");
  assert.doesNotMatch(app, /arguments: \{ action: "invite", trackId:/);
});

test("开机：joined 清掉，有效的 invited 留着，过期的作掉", async () => {
  const kept = await bootChahuahui({
    seed(store, ctx) {
      const { listId } = seedPartnerMusic(ctx, { currentId: "901" });
      createMusicPlayback(ctx.dataDir).set({ together: {
        agentId: "nova", state: "invited", since: new Date().toISOString(), reply: "",
        by: "partner", listId, trackId: "901", inviteId: "inv-keep",
      } });
    },
  });
  const keptQueue = await kept.request("GET", "/music/queue");
  assert.equal(keptQueue.body.playback.together?.inviteId, "inv-keep", "有效的待回邀请要留着");

  const joined = await bootChahuahui({
    seed(store, ctx) {
      const { listId } = seedPartnerMusic(ctx, { currentId: "901" });
      createMusicPlayback(ctx.dataDir).set({ together: {
        agentId: "nova", state: "joined", since: new Date().toISOString(), reply: "",
        by: "partner", listId, trackId: "901",
      } });
    },
  });
  const joinedQueue = await joined.request("GET", "/music/queue");
  assert.equal(joinedQueue.body.playback.together, null, "joined 开机清掉");

  const expired = await bootChahuahui({
    seed(store, ctx) {
      const { listId } = seedPartnerMusic(ctx, { currentId: "901" });
      createMusicPlayback(ctx.dataDir).set({ together: {
        agentId: "nova", state: "invited", since: new Date(Date.now() - 13 * 60 * 60 * 1000).toISOString(), reply: "",
        by: "partner", listId, trackId: "901", inviteId: "inv-old",
      } });
    },
  });
  const expiredQueue = await expired.request("GET", "/music/queue");
  assert.equal(expiredQueue.body.playback.together?.state, "declined", "过期的邀请开机作掉，不留着也不复活");
});

test("两个方向共用系统条与卡片，接受按钮只给收信的一方", () => {
  const panel = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../ui/assets/panel.css", import.meta.url), "utf8");
  assert.match(panel, /function musicInviteNoteText\(m\)/, "系统条文案从结构化数据生成");
  assert.match(panel, /const row = noticeBubble\(musicInviteNoteText\(m\)\)/, "两个方向直接走系统条，不套气泡");
  assert.match(panel, /const byUser = m\.musicInvite\.by === "user";/);
  assert.match(panel, /if \(byUser\) \{/, "她邀 ta 只摆状态");
  assert.doesNotMatch(panel, /m\.musicInvite\.note/, "旧卡的自由附言也不能再盖过实际曲目信息");
  assert.match(css, /\.row\.notice\.invite-row \{[^}]+align-items: center/u, "两个方向共用居中样式");
});
