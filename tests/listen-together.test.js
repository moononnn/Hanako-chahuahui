import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createMusicPlayback } from "../lib/music-playback.js";
import { registerListenTogetherTool } from "../lib/listen-together-tool.js";
import { TOGETHER_TOOL, TOGETHER_TOOL_NAME, createTogetherChatTool } from "../lib/listen-together-chat.js";

/**
 * 一起听的回应口（2026-12-01）。
 *
 * 以前这条链是断的：她把邀请点下去，状态写了，伙伴那边什么都没收到。
 * 这里只测「ta 能不能答、答了状态对不对、别人的邀请能不能被顶掉」。
 */

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-listen-"));
}

/** 建一个最小 ctx，把注册到的工具抓出来。 */
function makeTool(playback, extra = {}) {
  let captured = null;
  const ctx = { tools: { register: (definition) => { captured = definition; } } };
  registerListenTogetherTool(ctx, { playback, ...extra });
  assert.ok(captured, "工具应该注册上");
  return {
    definition: captured,
    call: async (args, context) => {
      const response = await captured.execute({ ...args, context });
      const payload = JSON.parse(response.content[0].text);
      return { isError: response.isError === true, ...payload };
    },
  };
}

function invite(playback, agentId = "hana") {
  return playback.set({ together: { agentId, state: "invited", since: new Date().toISOString(), reply: "" } });
}

test("她发了邀请，ta 答应后状态变 joined，并留一句回话", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback);
  invite(playback);

  const result = await tool.call({ action: "accept", reply: "那我听着" }, { agentId: "hana" });

  assert.equal(result.ok, true);
  assert.equal(result.state, "joined");
  assert.equal(playback.get().together.state, "joined");
  assert.equal(playback.get().together.reply, "那我听着");
});

test("婉拒也是有效回应，状态变 declined，不删这条记录", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback);
  invite(playback);

  const result = await tool.call({ action: "decline", reply: "这会儿想安静会儿" }, { agentId: "hana" });

  assert.equal(result.ok, true);
  assert.equal(playback.get().together.state, "declined");
  assert.equal(playback.get().together.reply, "这会儿想安静会儿");
});

test("加入之后能退出", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback);
  invite(playback);
  await tool.call({ action: "accept" }, { agentId: "hana" });

  const result = await tool.call({ action: "leave" }, { agentId: "hana" });

  assert.equal(result.ok, true);
  assert.equal(result.state, "left");
  assert.notEqual(playback.get().together.state, "joined");
});

test("没有邀请时调用不报错，只如实说没有", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback);

  const result = await tool.call({ action: "accept" }, { agentId: "hana" });

  assert.equal(result.ok, false);
  assert.match(result.error, /没有给你的邀请/u);
});

test("别人的邀请不能被冒领", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback);
  invite(playback, "xuenai");

  const result = await tool.call({ action: "accept" }, { agentId: "hana" });

  assert.equal(result.ok, false);
  assert.equal(playback.get().together.state, "invited", "状态不能被别的伙伴改掉");
});

test("同一条邀请不能回两次", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback);
  invite(playback);
  await tool.call({ action: "accept" }, { agentId: "hana" });

  const again = await tool.call({ action: "accept" }, { agentId: "hana" });

  assert.equal(again.ok, false);
  assert.match(again.error, /已经/u);
});

test("认不出调用方就拒绝，不瞎猜是哪位伙伴", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback);
  invite(playback);

  const result = await tool.call({ action: "accept" }, {});

  assert.equal(result.ok, false);
  assert.match(result.error, /认不出/u);
});

test("参数里的 agentId 可以兜底（宿主上下文没给的时候）", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback);
  invite(playback, "hana");

  const result = await tool.call({ action: "accept", agentId: "hana" });

  assert.equal(result.ok, true);
});

/* ── 反过来：ta 主动邀她（2026-12-02）─────────────────────── */

/** 一个最小歌单仓库，只要 of() 够用。 */
function fakeLists(agentId, tracks) {
  return {
    of: (who) => (who === agentId ? [{ id: "lst_ta", agentId, name: "夜里开车的", tracks }] : []),
  };
}

const taTracks = [
  { id: "900", title: "第一首", artists: "某人", cover: "https://x/a.jpg", durationMs: 1000 },
  { id: "901", title: "第二首", artists: "某人" },
];

test("ta 没有自己的歌单就不该邀：邀过去她点开也没东西放", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback, { musicLists: { of: () => [] } });

  const result = await tool.call({ action: "invite" }, { agentId: "hana" });

  assert.equal(result.ok, false);
  assert.match(result.error, /歌单/u);
  assert.equal(playback.get().together, null);
});

test("ta 邀她：记下是谁发起的、听哪份歌单、从哪首开始，并发出一条消息", async () => {
  const playback = createMusicPlayback(tempDir());
  const sent = [];
  const tool = makeTool(playback, {
    musicLists: fakeLists("hana", taTracks),
    sendInvite: async (payload) => { sent.push(payload); return true; },
  });

  const result = await tool.call({ action: "invite", reply: "这首你听听" }, { agentId: "hana" });

  assert.equal(result.ok, true);
  assert.equal(result.delivered, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].track.id, "900", "不指定就取歌单第一首");
  assert.equal(sent[0].note, "这首你听听");

  const together = playback.get().together;
  assert.equal(together.by, "partner");
  assert.equal(together.state, "invited");
  assert.equal(together.listId, "lst_ta");
  assert.equal(together.trackId, "900");
});

test("ta 可以指定自己歌单里的某一首", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback, {
    musicLists: fakeLists("hana", taTracks),
    sendInvite: async () => true,
  });

  const result = await tool.call({ action: "invite", trackId: "901" }, { agentId: "hana" });

  assert.equal(result.ok, true);
  assert.equal(playback.get().together.trackId, "901");
});

test("ta 不能自己答自己发的那场邀请，回话的是她", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback, {
    musicLists: fakeLists("hana", taTracks),
    sendInvite: async () => true,
  });
  await tool.call({ action: "invite" }, { agentId: "hana" });

  const result = await tool.call({ action: "accept" }, { agentId: "hana" });

  assert.equal(result.ok, false);
  assert.match(result.error, /你邀的她/u);
  assert.equal(playback.get().together.state, "invited");
});

test("同一场邀请不能反复发", async () => {
  const playback = createMusicPlayback(tempDir());
  let count = 0;
  const tool = makeTool(playback, {
    musicLists: fakeLists("hana", taTracks),
    sendInvite: async () => { count += 1; return true; },
  });
  await tool.call({ action: "invite" }, { agentId: "hana" });

  const again = await tool.call({ action: "invite" }, { agentId: "hana" });

  assert.equal(again.ok, false);
  assert.equal(count, 1, "只该发出去一条消息");
});

test("发消息失败也要留下状态：ta 知道自己邀过，不会当成没发生", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback, {
    musicLists: fakeLists("hana", taTracks),
    sendInvite: async () => { throw new Error("写不进去"); },
  });

  const result = await tool.call({ action: "invite" }, { agentId: "hana" });

  assert.equal(result.ok, true);
  assert.equal(result.delivered, false);
  assert.equal(playback.get().together.state, "invited");
});

/* ── 聊天内那件工具（2026-12-03）────────────────────────────
 *
 * 出事的现场：她点了邀请，那边的伙伴回「走嘛 我跟着听」，卡片却一直写「等 ta 回话」。
 * 根因是这件工具只注册在宿主那边，茶话会自己的模型调用根本没有它。
 * 这一组测的就是它在聊天里能不能真的把状态改过去。
 */

function chatTool(playback, extra = {}) {
  return createTogetherChatTool({ playback, agentId: "hana", ...extra });
}

/** 她发起的待回邀请（by=user）。 */
function herInvite(playback, agentId = "hana") {
  return playback.set({
    together: { agentId, state: "invited", since: new Date().toISOString(), reply: "", by: "user", trackId: "167850" },
  });
}

test("聊天里的伙伴能真的答应：状态变 joined，回话是人话不是一段 JSON", async () => {
  const playback = createMusicPlayback(tempDir());
  herInvite(playback);
  const call = chatTool(playback);

  const result = await call({ name: TOGETHER_TOOL_NAME, arguments: { action: "accept" } });

  assert.equal(result.isError, false);
  assert.equal(playback.get().together.state, "joined");
  assert.match(result.text, /答应/u);
  assert.doesNotMatch(result.text, /\{/u, "别把 JSON 丢给它自己猜");
});

test("聊天里的婉拒也真的落状态，不是只嘴上说一句", async () => {
  const playback = createMusicPlayback(tempDir());
  herInvite(playback);

  const result = await chatTool(playback)({ arguments: { action: "decline" } });

  assert.equal(result.isError, false);
  assert.equal(playback.get().together.state, "declined");
});

test("已经在一起听时能退", async () => {
  const playback = createMusicPlayback(tempDir());
  herInvite(playback);
  const call = chatTool(playback);
  await call({ arguments: { action: "accept" } });

  const result = await call({ arguments: { action: "leave" } });

  assert.equal(result.isError, false);
  assert.equal(playback.get().together.state, "declined");
});

test("没有邀请时胡说也不会改状态，只如实说没有", async () => {
  const playback = createMusicPlayback(tempDir());

  const result = await chatTool(playback)({ arguments: { action: "accept" } });

  assert.equal(result.isError, true);
  assert.equal(playback.get().together, null);
});

test("聊天里邀她：发进聊天，没发进去也要如实说", async () => {
  const playback = createMusicPlayback(tempDir());
  const lists = fakeLists("hana", taTracks);

  const ok = await createTogetherChatTool({
    playback, agentId: "hana", musicLists: lists, sendInvite: async () => true,
  })({ arguments: { action: "invite" } });

  assert.equal(ok.isError, false);
  assert.match(ok.text, /邀出去了/u);

  const next = createMusicPlayback(tempDir());
  const failed = await createTogetherChatTool({
    playback: next, agentId: "hana", musicLists: lists, sendInvite: async () => false,
  })({ arguments: { action: "invite" } });

  assert.equal(failed.isError, false);
  assert.match(failed.text, /没发进聊天/u, "没送到就不能让它当成已经邀到了");
  assert.equal(next.get().together.state, "invited");
});

test("聊天内这件的名字和参数跟宿主那份对得上，别各叫各的", () => {
  assert.equal(TOGETHER_TOOL.name, "chahuahui_listen_together");
  assert.deepEqual(TOGETHER_TOOL.parameters.properties.action.enum, ["accept", "decline", "leave", "invite"]);
  assert.deepEqual(TOGETHER_TOOL.parameters.required, ["action"]);
});