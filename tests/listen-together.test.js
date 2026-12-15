import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createMusicPlayback } from "../lib/music-playback.js";
import { performTogetherAction } from "../lib/listen-together-core.js";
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
  return playback.set({ together: { agentId, state: "invited", since: new Date().toISOString(), reply: "", by: "user", trackId: "167850" } });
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
  // 2026-12-03 起退场有门槛：这里直接给一个成立的依据（这场已经听了很久），
  // 门槛本身的行为在下面单独测。
  playback.set({ together: { ...playback.get().together, since: new Date(Date.now() - 20 * 60 * 1000).toISOString() } });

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

/** 模拟官方 partnerPlayingFor + 所属歌单（2026-12-04）。 */
function currentPlaying(track = taTracks[0], listId = "lst_ta", listName = "夜里开车的") {
  return () => ({ track, listId, listName });
}

test("没在放歌也能邀：从自己的歌单里拿一首，不碰她的歌单", async () => {
  const playback = createMusicPlayback(tempDir());
  const sent = [];
  const tool = makeTool(playback, {
    musicLists: fakeLists("hana", taTracks),
    currentPlaying: () => null,
    sendInvite: async (payload) => { sent.push(payload); return true; },
  });

  const result = await tool.call({ action: "invite" }, { agentId: "hana" });

  assert.equal(result.ok, true);
  assert.equal(result.state, "invited");
  assert.equal(sent.length, 1);
  const together = playback.get().together;
  assert.equal(together.by, "partner");
  assert.equal(together.listId, "lst_ta");
  assert.ok(taTracks.some((track) => track.id === together.trackId), "邀的歌来自自己的歌单");
});

test("没在放歌、歌单里也没歌：如实说没歌可邀，也不落状态", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback, { currentPlaying: () => null });

  const result = await tool.call({ action: "invite" }, { agentId: "hana" });

  assert.equal(result.ok, false);
  assert.match(result.error, /没在放歌/u);
  assert.equal(playback.get().together, null);
});

test("ta 邀她：邀的是此刻在放的那首，并发出一条消息", async () => {
  const playback = createMusicPlayback(tempDir());
  const sent = [];
  const tool = makeTool(playback, {
    musicLists: fakeLists("hana", taTracks),
    currentPlaying: currentPlaying(taTracks[1]),
    sendInvite: async (payload) => { sent.push(payload); return true; },
  });

  const result = await tool.call({ action: "invite", reply: "这首你听听" }, { agentId: "hana" });

  assert.equal(result.ok, true);
  assert.equal(result.delivered, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].track.id, "901", "邀的是此刻在放的那首，不是歌单第一首");
  assert.equal(sent[0].note, "这首你听听");
  assert.ok(sent[0].inviteId, "邀请要带稳定身份");

  const together = playback.get().together;
  assert.equal(together.by, "partner");
  assert.equal(together.state, "invited");
  assert.equal(together.listId, "lst_ta");
  assert.equal(together.trackId, "901");
  assert.equal(together.inviteId, sent[0].inviteId, "state 与消息用同一个身份");
});

test("invite 可以指定曲目：给了 trackId 就邀那首，哪怕此刻在放别的", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback, {
    musicLists: fakeLists("hana", taTracks),
    currentPlaying: currentPlaying(taTracks[1]),
    sendInvite: async () => true,
  });

  const result = await tool.call({ action: "invite", trackId: "900" }, { agentId: "hana" });

  assert.equal(result.ok, true);
  assert.equal(playback.get().together.trackId, "900");
});

test("invite 可以按歌名指定：只在自己的歌单里找，找不到就报错不拿别的顶", async () => {
  const playback = createMusicPlayback(tempDir());
  const musicLists = {
    of: (who) => (who === "hana" ? [{
      id: "lst_ta", agentId: "hana", name: "夜里开车的",
      tracks: [
        { id: "900", title: "【Official MV】晚风 - 某人", artists: "某人" },
        { id: "901", title: "夜曲", artists: "周杰伦" },
      ],
    }] : []),
  };
  const tool = makeTool(playback, {
    musicLists,
    currentPlaying: currentPlaying({ id: "901", title: "夜曲" }),
    sendInvite: async () => true,
  });
  const hit = await tool.call({ action: "invite", title: "晚风" }, { agentId: "hana" });
  assert.equal(hit.ok, true, JSON.stringify(hit));
  assert.equal(playback.get().together.trackId, "900", "她想邀的那首就是邀出去的那首");
  assert.equal(playback.get().together.listId, "lst_ta");

  const other = createMusicPlayback(tempDir());
  const tool2 = makeTool(other, {
    musicLists,
    currentPlaying: currentPlaying({ id: "901", title: "夜曲" }),
    sendInvite: async () => true,
  });
  const miss = await tool2.call({ action: "invite", title: "不在歌单里的歌" }, { agentId: "hana" });
  assert.equal(miss.ok, false);
  assert.match(miss.error, /没能唯一确定/u);
  assert.equal(other.get().together, null, "找不到就不发，也不拿正在放的顶替");

  const wrongId = await tool2.call({ action: "invite", trackId: "999" }, { agentId: "hana" });
  assert.equal(wrongId.ok, false);
  assert.match(wrongId.error, /不在自己的歌单/u);
  assert.equal(other.get().together, null);
});

test("已经和别人在一起听时，不悄悄顶掉别人那一局", async () => {
  const playback = createMusicPlayback(tempDir());
  playback.set({ together: { agentId: "xuenai", state: "invited", since: new Date().toISOString(), reply: "", by: "partner", listId: "lst_x", trackId: "1" } });
  const tool = makeTool(playback, { currentPlaying: currentPlaying() });

  const result = await tool.call({ action: "invite" }, { agentId: "hana" });

  assert.equal(result.ok, false);
  assert.match(result.error, /别人/u);
  assert.equal(playback.get().together.agentId, "xuenai", "别人那一局不能被改掉");
});

test("ta 不能自己答自己发的那场邀请，回话的是她", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback, {
    musicLists: fakeLists("hana", taTracks),
    currentPlaying: currentPlaying(),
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
    currentPlaying: currentPlaying(),
    sendInvite: async () => { count += 1; return true; },
  });
  await tool.call({ action: "invite" }, { agentId: "hana" });

  const again = await tool.call({ action: "invite" }, { agentId: "hana" });

  assert.equal(again.ok, false);
  assert.equal(count, 1, "只该发出去一条消息");
});

test("发消息失败：如实回没发出去、可重试，且回滚本次还在等的状态", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback, {
    musicLists: fakeLists("hana", taTracks),
    currentPlaying: currentPlaying(),
    sendInvite: async () => { throw new Error("写不进去"); },
  });

  const result = await tool.call({ action: "invite" }, { agentId: "hana" });

  assert.equal(result.ok, false);
  assert.equal(result.delivered, false);
  assert.match(result.error, /没发出去/u);
  assert.match(result.error, /再试/u);
  assert.equal(playback.get().together, null, "没发出去就不能留下等回话的状态");
});

test("投递失败后可重试：下一场用新 inviteId 正常发出去", async () => {
  const playback = createMusicPlayback(tempDir());
  let fail = true;
  const sent = [];
  const tool = makeTool(playback, {
    musicLists: fakeLists("hana", taTracks),
    currentPlaying: currentPlaying(),
    sendInvite: async (payload) => {
      if (fail) { fail = false; return false; }
      sent.push(payload);
      return true;
    },
  });

  const failed = await tool.call({ action: "invite" }, { agentId: "hana" });
  assert.equal(failed.ok, false);
  assert.equal(failed.delivered, false);
  assert.equal(playback.get().together, null);

  const retry = await tool.call({ action: "invite" }, { agentId: "hana" });
  assert.equal(retry.ok, true, retry.error);
  assert.equal(retry.delivered, true);
  assert.equal(sent.length, 1);
  assert.equal(retry.together.inviteId, sent[0].inviteId);
  assert.equal(playback.get().together.state, "invited");
});

test("投递失败不覆盖期间已经改掉的同一场状态", async () => {
  const playback = createMusicPlayback(tempDir());
  let mine = null;
  const tool = makeTool(playback, {
    musicLists: fakeLists("hana", taTracks),
    currentPlaying: currentPlaying(),
    sendInvite: async () => {
      mine = playback.get().together;
      playback.set({ together: { ...mine, state: "joined" } });
      return false;
    },
  });

  const result = await tool.call({ action: "invite" }, { agentId: "hana" });

  assert.equal(result.ok, false);
  assert.equal(result.delivered, false);
  assert.equal(playback.get().together.state, "joined", "并发变化不能被回滚");
  assert.equal(playback.get().together.inviteId, mine.inviteId);
});

test("投递失败不覆盖期间换上的另一场邀请", async () => {
  const playback = createMusicPlayback(tempDir());
  const tool = makeTool(playback, {
    musicLists: fakeLists("hana", taTracks),
    currentPlaying: currentPlaying(),
    sendInvite: async () => {
      const mine = playback.get().together;
      playback.set({ together: { ...mine, agentId: "xuenai", inviteId: "inv-replaced" } });
      return false;
    },
  });

  const result = await tool.call({ action: "invite" }, { agentId: "hana" });

  assert.equal(result.ok, false);
  assert.equal(result.delivered, false);
  assert.equal(playback.get().together.agentId, "xuenai", "只回滚同一个 inviteId 的本次状态");
  assert.equal(playback.get().together.inviteId, "inv-replaced");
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
  // 退场要有门槛，这里给它一个成立的依据。
  playback.set({ together: { ...playback.get().together, since: new Date(Date.now() - 20 * 60 * 1000).toISOString() } });

  const result = await call({ arguments: { action: "leave" } });

  assert.equal(result.isError, false, result.text);
  assert.equal(playback.get().together.state, "declined");
});

test("没有邀请时胡说也不会改状态，只如实说没有", async () => {
  const playback = createMusicPlayback(tempDir());

  const result = await chatTool(playback)({ arguments: { action: "accept" } });

  assert.equal(result.isError, true);
  assert.equal(playback.get().together, null);
});

test("聊天里邀她：邀此刻在放的那首，发进聊天；没发进去就回失败、可重试", async () => {
  const playback = createMusicPlayback(tempDir());
  const lists = fakeLists("hana", taTracks);

  const ok = await createTogetherChatTool({
    playback, agentId: "hana", musicLists: lists, currentPlaying: currentPlaying(taTracks[1]), sendInvite: async () => true,
  })({ arguments: { action: "invite" } });

  assert.equal(ok.isError, false);
  assert.match(ok.text, /邀出去了/u);
  assert.equal(playback.get().together.trackId, "901");

  const next = createMusicPlayback(tempDir());
  const failed = await createTogetherChatTool({
    playback: next, agentId: "hana", musicLists: lists, currentPlaying: currentPlaying(), sendInvite: async () => false,
  })({ arguments: { action: "invite" } });

  assert.equal(failed.isError, true);
  assert.match(failed.text, /没发出去/u, "没送到就不能让它当成已经邀到了");
  assert.match(failed.text, /没发进聊天/u);
  assert.equal(next.get().together, null, "没发出去不留下等回话的状态");
});

test("过期邀请不接受，也不许复活", async () => {
  const playback = createMusicPlayback(tempDir());
  herInvite(playback);
  playback.set({ together: { ...playback.get().together, since: new Date(Date.now() - 13 * 60 * 60 * 1000).toISOString() } });

  const result = await chatTool(playback)({ arguments: { action: "accept" } });

  assert.equal(result.isError, true);
  assert.match(result.text, /过去了/u);
  assert.notEqual(playback.get().together.state, "joined");
});

test("当初邀的那首找不到了：接不了，不落 joined", async () => {
  const playback = createMusicPlayback(tempDir());
  herInvite(playback);
  playback.set({ together: { ...playback.get().together, listId: "lst_gone" } });

  const result = await chatTool(playback, { musicLists: { get: () => null } })({ arguments: { action: "accept" } });

  assert.equal(result.isError, true);
  assert.match(result.text, /找不到/u);
  assert.equal(playback.get().together.state, "invited");
});

test("聊天内这件的名字和参数跟宿主那份对得上，别各叫各的", () => {
  assert.equal(TOGETHER_TOOL.name, "chahuahui_listen_together");
  assert.deepEqual(TOGETHER_TOOL.parameters.properties.action.enum, ["accept", "decline", "leave", "invite", "next", "pick"]);
  assert.deepEqual(TOGETHER_TOOL.parameters.required, ["action"]);
});

test("聊天内这件的描述把允许的动作列全，也分得清真邀你和聊歌词", () => {
  const description = TOGETHER_TOOL.description;
  for (const action of ["accept", "decline", "leave", "invite", "next", "pick"]) {
    assert.ok(description.includes(action), `描述里要列出 ${action}`);
  }
  // next/pick 真会切歌，描述里不能再写「不放歌、不切歌」那种反话。
  assert.doesNotMatch(description, /不放歌、不切歌/u);
  // 主动邀你 vs 聊歌词：前者该用，后者别掏工具。
  assert.match(description, /你邀我/u);
  assert.match(description, /只聊歌词时不用/u);
  // invite 没指定就邀此刻在放的那首；trackId/title 可以指定自己歌单里的那首。
  assert.match(description, /此刻正在放的那首/u);
  assert.match(TOGETHER_TOOL.parameters.properties.trackId.description, /pick/u);
  assert.match(TOGETHER_TOOL.parameters.properties.trackId.description, /invite/u);
  assert.match(TOGETHER_TOOL.parameters.properties.title.description, /只给 invite/u);
  assert.match(TOGETHER_TOOL.parameters.properties.title.description, /自己的歌单/u);
});

/* ── 它自己切歌（2026-12-03）──────────────────────────────
 *
 * 她定的规矩：双方都有权切，切别人的歌单也是从那份歌单里挑下一首；
 * 一看就不对味的允许开头就切，其余先放够一分钟；一场最多连切三首。
 */

function fakeQueue(tracks, index = 0) {
  let state = { tracks, index, source: { listId: "lst_her", name: "我喜欢的" } };
  return {
    get: () => ({ ...state, current: state.tracks[state.index] ?? null }),
    setIndex: (value) => {
      const i = Math.max(0, Math.min(state.tracks.length - 1, Number(value) || 0));
      state = { ...state, index: i };
      return { ...state, current: state.tracks[i] };
    },
    fromList: (list, id) => {
      const at = Math.max(0, (list?.tracks ?? []).findIndex((one) => one.id === id));
      state = { tracks: [...(list?.tracks ?? [])], index: at, source: { listId: list?.id ?? "", name: list?.name ?? "" } };
      return { ...state, current: state.tracks[at] };
    },
  };
}

const herTracks = [
  { id: "1001", title: "消愁" },
  { id: "1002", title: "南方姑娘" },
  { id: "1003", title: "庐州月" },
];

/** 已经在一起听（她发起，听她的歌单）。 */
function joinedTogether(playback, extra = {}) {
  playback.set({
    progress: 120,
    together: { agentId: "hana", state: "joined", by: "user", since: new Date().toISOString(), reply: "", listId: "lst_her", trackId: "1001", ...extra },
  });
}

function cutTool(playback, { queue = fakeQueue(herTracks), judge = null, plays = null, now = () => new Date() } = {}) {
  return createTogetherChatTool({
    playback,
    agentId: "hana",
    musicQueue: queue,
    musicLists: { get: () => ({ id: "lst_her", name: "我喜欢的", tracks: herTracks }) },
    judge,
    plays,
    now,
    day: "2026-12-03",
  });
}

test("放够一分钟就能切：换的是这一场歌单里的下一首，并留下换歌凭证", async () => {
  const playback = createMusicPlayback(tempDir());
  joinedTogether(playback);
  const queue = fakeQueue(herTracks);

  const result = await cutTool(playback, { queue })({ arguments: { action: "next" } });

  assert.equal(result.isError, false, result.text);
  assert.equal(playback.get().trackId, "1002");
  assert.equal(playback.get().together.cuts, 1);
  assert.equal(playback.get().steer.by, "partner", "面板靠这个凭证知道自己该跟着换");
  assert.equal(playback.get().steer.trackId, "1002");
});

test("一看就是改编舞曲的，开头就能切，不用等那一分钟", async () => {
  const playback = createMusicPlayback(tempDir());
  joinedTogether(playback, { trackId: "1001" });
  playback.set({ progress: 8 });
  const queue = fakeQueue([{ id: "1001", title: "梦的翅膀受了伤 (DJ阿智版)" }, { id: "1002", title: "南方姑娘" }]);

  const result = await cutTool(playback, {
    queue,
    judge: { byTitle: () => ({ verdict: "dirty", hits: ["DJ 改编版"] }) },
  })({ arguments: { action: "next" } });

  assert.equal(result.isError, false, result.text);
  assert.match(result.text, /没听完就掐了/u);
});

test("普通歌才放几秒就想切：拦住，让它先听一会儿或者直接说难听", async () => {
  const playback = createMusicPlayback(tempDir());
  joinedTogether(playback);
  playback.set({ progress: 12 });

  const result = await cutTool(playback)({ arguments: { action: "next" } });

  assert.equal(result.isError, true);
  assert.match(result.text, /才放了 12 秒/u);
  assert.equal(playback.get().together.cuts, 0);
});

test("一场最多连切三首：再切就拦住，得让歌活一会儿", async () => {
  const playback = createMusicPlayback(tempDir());
  joinedTogether(playback, { cuts: 3 });

  const result = await cutTool(playback)({ arguments: { action: "next" } });

  assert.equal(result.isError, true);
  assert.match(result.text, /切了 3 首/u);
});

test("退场有门槛：刚听两分钟、一首没切，走不了", async () => {
  const playback = createMusicPlayback(tempDir());
  joinedTogether(playback);

  const result = await cutTool(playback)({ arguments: { action: "leave" } });

  assert.equal(result.isError, true);
  assert.match(result.text, /还不能走/u);
  assert.equal(playback.get().together.state, "joined");
});

test("切过三首就准走：它已经忍过了", async () => {
  const playback = createMusicPlayback(tempDir());
  joinedTogether(playback, { cuts: 3 });

  const result = await cutTool(playback)({ arguments: { action: "leave" } });

  assert.equal(result.isError, false, result.text);
  assert.equal(playback.get().together.state, "declined");
});

test("同一首今天第四遍，也准走", async () => {
  const playback = createMusicPlayback(tempDir());
  joinedTogether(playback);

  const result = await cutTool(playback, {
    plays: { countOf: () => 4 },
  })({ arguments: { action: "leave" } });

  assert.equal(result.isError, false, result.text);
});

test("听够十五分钟就能走", async () => {
  const playback = createMusicPlayback(tempDir());
  const long = new Date(Date.now() - 16 * 60 * 1000).toISOString();
  joinedTogether(playback, { since: long });

  const result = await cutTool(playback)({ arguments: { action: "leave" } });

  assert.equal(result.isError, false, result.text);
});

/**
 * ta 问「我也能一起听吗」（2026-12-14）。
 *
 * 她放歌的时候最想有人一起听，但 ta 不能把自己的歌推过去——
 * 那头会打到她的播放上。所以只能递一句请求，等她点头。
 */
test("她在放歌：ta 只能问一句，不动她的播放", async () => {
  const playback = createMusicPlayback(tempDir());
  playback.set({ playing: true, trackId: "167850", updatedAt: new Date().toISOString() });
  const queue = () => ({
    current: { id: "167850", title: "雨水一盒", artists: "陈绮贞" },
    source: { listId: "lst_hers" },
    tracks: [{ id: "167850", title: "雨水一盒", artists: "陈绮贞" }],
  });

  const result = await performTogetherAction(
    { playback, musicQueue: { get: queue } },
    { agentId: "hana", action: "ask", reply: "这首我也喜欢" },
  );

  assert.equal(result.ok, true, result.error);
  assert.equal(result.state, "asked");
  const after = playback.get();
  assert.equal(after.together.state, "asked");
  assert.equal(after.together.by, "partner");
  assert.equal(after.together.trackId, "167850");
  assert.equal(after.playing, true, "她的播放不能被碰");
  assert.equal(after.trackId, "167850");
});

test("她没在放歌：不许问，免得凭空开一场", async () => {
  const playback = createMusicPlayback(tempDir());
  playback.set({ playing: false, trackId: "167850" });
  const result = await performTogetherAction(
    { playback, musicQueue: { get: () => null } },
    { agentId: "hana", action: "ask" },
  );
  assert.equal(result.ok, false);
  assert.match(String(result.error), /没在放歌/u);
  assert.equal(playback.get().together ?? null, null);
});

test("已经有一场挂着：不再问第二句", async () => {
  const playback = createMusicPlayback(tempDir());
  playback.set({ playing: true, trackId: "167850", updatedAt: new Date().toISOString() });
  await performTogetherAction(
    { playback, musicQueue: { get: () => ({ current: { id: "167850", title: "雨水一盒" }, source: { listId: "l" } }) } },
    { agentId: "hana", action: "ask" },
  );
  const second = await performTogetherAction(
    { playback, musicQueue: { get: () => ({ current: { id: "167850", title: "雨水一盒" }, source: { listId: "l" } }) } },
    { agentId: "hana", action: "ask" },
  );
  assert.equal(second.ok, false);
  assert.match(String(second.error), /已经有一场/u);
});