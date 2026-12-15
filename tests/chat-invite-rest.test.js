/**
 * 她说「邀请我听歌」时，伙伴正好没在放歌（休息空档）。
 *
 * 邀请不必以「正在听歌」为前提（2026-12-15 她定的）：伙伴直接从自己的歌单里拿一首邀她，
 * 不把 ta 的听歌状态硬改掉，也不回一句「我没在放歌」。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { createMusicLists } from "../lib/music-lists.js";
import { createPartnerPlaying } from "../lib/partner-playing.js";
import { bootChahuahui, reopenThread } from "./helpers/app-harness.js";

function ndjson(...rows) {
  return rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
}

function seedRestingPartner(ctx) {
  const list = createMusicLists(ctx.dataDir).createWithTracks({
    agentId: "nova", name: "晚上听", tracks: [{ id: "12345", title: "晚风", artists: "歌手" }],
  });
  const dir = path.join(ctx.dataDir, "v2");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "partner-playing.json"), JSON.stringify({
    agents: {
      nova: { mode: "off", nextOpenAt: new Date(Date.now() + 30 * 60_000).toISOString() },
    },
  }));
  return { list };
}

test("她请邀时伙伴没在放歌：直接从自己歌单里邀一首，不把 ta 变成正在听", async () => {
  const app = await bootChahuahui({ seed(store, ctx) { seedRestingPartner(ctx); } });
  const name = "chahuahui_listen_together";
  const text = "邀请我听歌";
  const sent = await app.request("POST", "/turns", { json: { agentId: "nova", text, watching: true } });
  assert.equal(sent.status, 200);
  const first = await app.models.waitForCallWhere((req) => String(req.messages?.at(-1)?.content ?? '').endsWith(text), "本轮回复");
  assert.ok((first.request.tools ?? []).some((tool) => tool.name === name));
  first.resolve({
    ndjson: ndjson(
      { type: "tool-call", requestId: first.request.requestId, id: "invite_rest", name, arguments: { action: "invite" } },
      { type: "done", requestId: first.request.requestId, stopReason: "toolUse", assistant: { role: "assistant", content: [{ type: "toolCall", id: "invite_rest", name, arguments: { action: "invite" } }] } },
    ),
    asEvent: true,
  });
  const second = await app.models.waitForCallWhere(
    (req) => req.requestId !== first.request.requestId && req.messages?.some((row) => row.role === "toolResult" && row.toolCallId === "invite_rest"),
    "邀请回执",
  );
  const receipt = second.request.messages.find((row) => row.role === "toolResult" && row.toolCallId === "invite_rest");
  assert.equal(receipt.isError, false, receipt.content[0].text);
  assert.match(receipt.content[0].text, /邀出去了/u);
  const invites = reopenThread(app.dataDir, "nova").filter((row) => row.kind === "music-invite");
  assert.equal(invites.length, 1);
  assert.equal(invites[0].musicInvite.track.title, "晚风");
  const raw = JSON.parse(fs.readFileSync(path.join(app.dataDir, "v2", "partner-playing.json"), "utf8"));
  assert.equal(raw.agents.nova.mode, "off", "邀请不靠改听歌状态来完成");
  assert.equal(createPartnerPlaying(app.dataDir).get("nova"), null);
  app.models.release(second, "邀出去了。");
});

test("伙伴正在放歌时照旧邀目前放的那首，不换歌", async () => {
  const app = await bootChahuahui({
    seed(store, ctx) {
      const list = createMusicLists(ctx.dataDir).createWithTracks({
        agentId: "nova", name: "晚上听", tracks: [
          { id: "12345", title: "晚风", artists: "歌手" },
          { id: "67890", title: "阳台", artists: "郑兴" },
        ],
      });
      const current = list.tracks.find((track) => track.id === "67890");
      const dir = path.join(ctx.dataDir, "v2");
      fs.mkdirSync(dir, { recursive: true });
      const future = new Date(Date.now() + 60 * 60_000).toISOString();
      fs.writeFileSync(path.join(dir, "partner-playing.json"), JSON.stringify({
        agents: {
          nova: {
            mode: "listening", track: current, since: new Date().toISOString(),
            endsAt: future, sessionEndsAt: future, loop: false, loopPlays: 0,
          },
        },
      }));
    },
  });
  const name = "chahuahui_listen_together";
  const text = "邀请我听歌";
  await app.request("POST", "/turns", { json: { agentId: "nova", text, watching: true } });
  const first = await app.models.waitForCallWhere((req) => String(req.messages?.at(-1)?.content ?? '').endsWith(text), "本轮回复");
  first.resolve({
    ndjson: ndjson(
      { type: "tool-call", requestId: first.request.requestId, id: "invite_on", name, arguments: { action: "invite" } },
      { type: "done", requestId: first.request.requestId, stopReason: "toolUse", assistant: { role: "assistant", content: [{ type: "toolCall", id: "invite_on", name, arguments: { action: "invite" } }] } },
    ),
    asEvent: true,
  });
  const second = await app.models.waitForCallWhere(
    (req) => req.requestId !== first.request.requestId && req.messages?.some((row) => row.role === "toolResult" && row.toolCallId === "invite_on"),
    "邀请回执",
  );
  const invites = reopenThread(app.dataDir, "nova").filter((row) => row.kind === "music-invite");
  assert.equal(invites.length, 1);
  assert.equal(invites[0].musicInvite.track.title, "阳台");
  app.models.release(second, "邀出去了。");
});

test("伙伴想邀哪首就真的邀哪首：正在放《雨水一盒》，用 title 指定《阳台》", async () => {
  const app = await bootChahuahui({
    seed(store, ctx) {
      const list = createMusicLists(ctx.dataDir).createWithTracks({
        agentId: "nova", name: "弹唱录的那些", tracks: [
          { id: "27965451", title: "雨水一盒", artists: "陈绮贞" },
          { id: "196134919", title: "【Official MV】阳台 - 郑兴  Feat.HUSH", artists: "郑兴" },
        ],
      });
      const current = list.tracks.find((track) => track.id === "27965451");
      const dir = path.join(ctx.dataDir, "v2");
      fs.mkdirSync(dir, { recursive: true });
      const future = new Date(Date.now() + 60 * 60_000).toISOString();
      fs.writeFileSync(path.join(dir, "partner-playing.json"), JSON.stringify({
        agents: {
          nova: {
            mode: "listening", track: current, since: new Date().toISOString(),
            endsAt: future, sessionEndsAt: future, loop: false, loopPlays: 0,
          },
        },
      }));
    },
  });
  const name = "chahuahui_listen_together";
  const text = "你邀请我嘛";
  await app.request("POST", "/turns", { json: { agentId: "nova", text, watching: true } });
  const first = await app.models.waitForCallWhere((req) => String(req.messages?.at(-1)?.content ?? '').endsWith(text), "本轮回复");
  assert.ok((first.request.tools ?? []).some((tool) => tool.name === name));
  first.resolve({
    ndjson: ndjson(
      { type: "tool-call", requestId: first.request.requestId, id: "invite_pick", name, arguments: { action: "invite", title: "阳台" } },
      { type: "done", requestId: first.request.requestId, stopReason: "toolUse", assistant: { role: "assistant", content: [{ type: "toolCall", id: "invite_pick", name, arguments: { action: "invite", title: "阳台" } }] } },
    ),
    asEvent: true,
  });
  const second = await app.models.waitForCallWhere(
    (req) => req.requestId !== first.request.requestId && req.messages?.some((row) => row.role === "toolResult" && row.toolCallId === "invite_pick"),
    "邀请回执",
  );
  const receipt = second.request.messages.find((row) => row.role === "toolResult" && row.toolCallId === "invite_pick");
  assert.equal(receipt.isError, false, receipt.content[0].text);
  const invites = reopenThread(app.dataDir, "nova").filter((row) => row.kind === "music-invite");
  assert.equal(invites.length, 1);
  assert.equal(invites[0].musicInvite.track.title, "【Official MV】阳台 - 郑兴  Feat.HUSH", "邀出去的就是指定的那首");
  assert.equal(invites[0].musicInvite.track.id, "196134919");
  app.models.release(second, "邀出去了。");
});
