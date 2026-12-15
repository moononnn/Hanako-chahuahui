/**
 * 聊天里按需查歌的只读工具（2026-12-15）。
 *
 * 盯四件事：
 *   · 只查自己的歌单，看不到她的、也看不到别的伙伴的；
 *   · 合听队列只在「这一场属于自己且已经 joined」时才给；
 *   · 结果分页、限量，关键词太长的拒绝；
 *   · 真接进聊天工具表：按状态发放，执行前再复核一次。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createMusicLists } from "../lib/music-lists.js";
import { createMusicPlayback } from "../lib/music-playback.js";
import { createMusicQueue } from "../lib/music-queue.js";
import {
  MUSIC_LOOKUP_TOOL,
  MUSIC_LOOKUP_TOOL_NAME,
  DEFAULT_MUSIC_PAGE_SIZE,
  MAX_MUSIC_PAGE_SIZE,
  MAX_MUSIC_QUERY,
  lookupMusic,
  musicLookupAvailable,
  createMusicLookupTool,
} from "../lib/music-lookup-tool.js";
import { bootChahuahui } from "./helpers/app-harness.js";

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-music-lookup-"));
}

const track = (id, title, artists = "周杰伦", extra = {}) => ({
  id: String(id),
  title,
  artists,
  album: "测试专辑",
  durationMs: 180000,
  ...extra,
});

/** 她的、nova 的、别的伙伴的各自一张歌单，外加一条合听用的队列。 */
function seedWorld() {
  const dir = tempDir();
  const lists = createMusicLists(dir);
  const hers = lists.createWithTracks({
    agentId: "",
    name: "她的私房歌",
    tracks: [
      track(11, "只有她能听", "她的歌手"),
      track(12, "她藏的周杰伦", "周杰伦"),
    ],
  });
  const own = lists.createWithTracks({
    agentId: "nova",
    name: "夜里开车",
    tracks: [
      track(21, "夜曲", "周杰伦"),
      track(22, "晴天", "周杰伦"),
      track(23, "稻香", "周杰伦"),
      track(24, "七里香", "周杰伦"),
      track(25, "给我一首歌的时间", "周杰伦"),
      track(26, "说好的幸福呢", "周杰伦"),
      track(27, "花海", "周杰伦"),
      track(28, "倒带", "周杰伦"),
      track(29, "安静", "周杰伦"),
      track(30, "蒲公英的约定", "周杰伦"),
    ],
  });
  const calm = lists.createWithTracks({
    agentId: "nova",
    name: "安静听",
    tracks: [
      track(31, "普通朋友", "陶喆"),
      track(32, "一起听的海", "别的歌手"),
    ],
  });
  const other = lists.createWithTracks({
    agentId: "xiaohua",
    name: "别人的秘密歌单",
    tracks: [track(41, "别人的秘密曲目", "别人的歌手")],
  });
  const playback = createMusicPlayback(dir);
  const queue = createMusicQueue(dir);
  return { dir, lists, hers, own, calm, other, playback, queue };
}

const toolNames = (request) => (request?.tools ?? []).map((tool) => tool?.name);

function ndjson(...rows) {
  return rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
}

test("工具声明短、只读、只列自己的参数，没有 agentId 参数", () => {
  assert.equal(MUSIC_LOOKUP_TOOL.name, MUSIC_LOOKUP_TOOL_NAME);
  assert.deepEqual(MUSIC_LOOKUP_TOOL.parameters.properties.scope.enum, ["lists", "mine", "together"]);
  assert.equal(Object.hasOwn(MUSIC_LOOKUP_TOOL.parameters.properties, "agentId"), false);
  assert.equal(MUSIC_LOOKUP_TOOL.parameters.additionalProperties, false);
  assert.equal(MUSIC_LOOKUP_TOOL.parameters.properties.limit.maximum, MAX_MUSIC_PAGE_SIZE);
  assert.equal(MUSIC_LOOKUP_TOOL.parameters.properties.query.maxLength, MAX_MUSIC_QUERY);
  assert.ok(MUSIC_LOOKUP_TOOL.description.length < 200, "描述要短，别把整张歌单塞进去");
  assert.match(MUSIC_LOOKUP_TOOL.description, /只读/u);
  assert.match(MUSIC_LOOKUP_TOOL.description, /看不到别人的歌单/u);
});

test("列歌单只给自己的，她的和别的伙伴的都不出现", () => {
  const { lists } = seedWorld();
  const result = lookupMusic({ agentId: "nova", musicLists: lists, scope: "lists" });
  assert.equal(result.ok, true);
  assert.equal(result.total, 2);
  assert.match(result.text, /夜里开车/u);
  assert.match(result.text, /安静听/u);
  assert.doesNotMatch(result.text, /她的私房歌/u);
  assert.doesNotMatch(result.text, /只有她能听/u);
  assert.doesNotMatch(result.text, /别人的秘密/u);
  assert.equal(result.items.every((one) => one.agentId === "nova"), true);

  const filtered = lookupMusic({ agentId: "nova", musicLists: lists, scope: "lists", query: "夜里" });
  assert.equal(filtered.total, 1);
  assert.match(filtered.text, /夜里开车/u);
  assert.doesNotMatch(filtered.text, /安静听/u);
});

test("按歌名和歌手查自己的歌：分页、限量、翻过头有提示", () => {
  const { lists } = seedWorld();
  const byArtist = lookupMusic({ agentId: "nova", musicLists: lists, scope: "mine", query: "周杰伦" });
  assert.equal(byArtist.ok, true);
  assert.equal(byArtist.total, 10);
  assert.equal(byArtist.items.length, DEFAULT_MUSIC_PAGE_SIZE);
  assert.equal(byArtist.pages, 2);
  assert.equal(byArtist.hasMore, true);
  assert.match(byArtist.text, /第 1\/2 页/u);
  assert.match(byArtist.text, /page=2/u);

  const page2 = lookupMusic({ agentId: "nova", musicLists: lists, scope: "mine", query: "周杰伦", page: 2 });
  assert.equal(page2.items.length, 2);
  assert.equal(page2.hasMore, false);
  assert.match(page2.text, /蒲公英的约定/u);
  assert.doesNotMatch(page2.text, /夜曲/u);

  const byTitle = lookupMusic({ agentId: "nova", musicLists: lists, scope: "mine", query: "稻香" });
  assert.equal(byTitle.total, 1);
  assert.match(byTitle.text, /稻香/u);
  assert.doesNotMatch(byTitle.text, /夜曲/u);

  const capped = lookupMusic({ agentId: "nova", musicLists: lists, scope: "mine", query: "周杰伦", limit: 999 });
  assert.equal(capped.limit, MAX_MUSIC_PAGE_SIZE);
  assert.equal(capped.items.length, 10, "超过上限按上限算，但不会凭空变出更多歌");
  assert.equal(capped.hasMore, false);

  const over = lookupMusic({ agentId: "nova", musicLists: lists, scope: "mine", query: "周杰伦", page: 9 });
  assert.equal(over.reason, "page-out-of-range");
  assert.match(over.text, /翻过头/u);
  assert.equal(over.items, undefined);

  const tooLong = lookupMusic({ agentId: "nova", musicLists: lists, scope: "mine", query: "长".repeat(MAX_MUSIC_QUERY + 1) });
  assert.equal(tooLong.isError, true);
  assert.match(tooLong.text, /关键词太长/u);

  const badScope = lookupMusic({ agentId: "nova", musicLists: lists, scope: "all" });
  assert.equal(badScope.isError, true);
});

test("限定某张歌单只认自己的；拿别人的 listId 来查不给内容", () => {
  const { lists, calm, other, hers } = seedWorld();
  const mine = lookupMusic({ agentId: "nova", musicLists: lists, scope: "mine", listId: calm.id });
  assert.equal(mine.ok, true);
  assert.equal(mine.total, 2);
  assert.match(mine.text, /普通朋友/u);
  assert.doesNotMatch(mine.text, /夜曲/u);

  for (const foreign of [other.id, hers.id]) {
    const denied = lookupMusic({ agentId: "nova", musicLists: lists, scope: "mine", listId: foreign });
    assert.equal(denied.isError, true, "别的归属的歌单不能查");
    assert.doesNotMatch(denied.text, /别人的秘密曲目|只有她能听/u);
  }
});

test("合听队列只在属于自己且已经 joined 时才给，分页标出当前那首", () => {
  const { lists, hers, own, playback, queue } = seedWorld();
  // 没在一起听：不给。
  const idle = lookupMusic({ agentId: "nova", musicLists: lists, musicPlayback: playback, musicQueue: queue, scope: "together" });
  assert.equal(idle.isError, true);
  assert.doesNotMatch(idle.text, /只有她能听|夜曲/u);

  // 挂着邀请还没答应：不给。
  playback.set({ together: { agentId: "nova", state: "invited", by: "user", listId: hers.id, trackId: "11", since: new Date().toISOString() } });
  const invited = lookupMusic({ agentId: "nova", musicLists: lists, musicPlayback: playback, musicQueue: queue, scope: "together" });
  assert.equal(invited.isError, true);

  // 是别的伙伴的那一场：不给。
  playback.set({ together: { agentId: "xiaohua", state: "joined", by: "user", listId: hers.id, trackId: "11", since: new Date().toISOString() } });
  const others = lookupMusic({ agentId: "nova", musicLists: lists, musicPlayback: playback, musicQueue: queue, scope: "together" });
  assert.equal(others.isError, true);
  assert.doesNotMatch(others.text, /只有她能听/u);

  // 她发起的、已经 joined：这一场的队列能翻，但一次只给一页。
  queue.fromList(hers, "11");
  playback.set({ together: { agentId: "nova", state: "joined", by: "user", listId: hers.id, trackId: "11", since: new Date().toISOString() } });
  const first = lookupMusic({ agentId: "nova", musicLists: lists, musicPlayback: playback, musicQueue: queue, scope: "together", limit: 1 });
  assert.equal(first.ok, true);
  assert.equal(first.total, 2);
  assert.equal(first.items.length, 1);
  assert.equal(first.hasMore, true);
  assert.match(first.text, /她发起的/u);
  assert.match(first.text, /\[当前\]/u);
  assert.match(first.text, /只有她能听/u);
  assert.match(first.text, /第 1\/2 页/u);
  const second = lookupMusic({ agentId: "nova", musicLists: lists, musicPlayback: playback, musicQueue: queue, scope: "together", limit: 1, page: 2 });
  assert.equal(second.items.length, 1);
  assert.match(second.text, /她藏的周杰伦/u);
  assert.doesNotMatch(second.text, /\[当前\]/u);

  const query = lookupMusic({ agentId: "nova", musicLists: lists, musicPlayback: playback, musicQueue: queue, scope: "together", query: "周杰伦" });
  assert.equal(query.total, 1);
  assert.match(query.text, /她藏的周杰伦/u);

  // ta 发起的：队列是自己那份，同样能查。
  queue.fromList(own, "22");
  playback.set({ together: { agentId: "nova", state: "joined", by: "partner", listId: own.id, trackId: "22", since: new Date().toISOString() } });
  const mineSession = lookupMusic({ agentId: "nova", musicLists: lists, musicPlayback: playback, musicQueue: queue, scope: "together", query: "晴天" });
  assert.equal(mineSession.total, 1);
  assert.match(mineSession.text, /你发起的/u);
  assert.match(mineSession.text, /晴天/u);

  // 外部把队列切到无关歌单（queue.source.listId 跟这一场对不上）：不可读。
  queue.fromList(hers, "11");
  const unrelated = lookupMusic({ agentId: "nova", musicLists: lists, musicPlayback: playback, musicQueue: queue, scope: "together" });
  assert.equal(unrelated.isError, true);
  assert.doesNotMatch(unrelated.text, /只有她能听/u);
  assert.match(unrelated.text, /不是这一场/u);

  // fromAsk：她放歌时 ta 请求加入，队列是她的、绑定的是她那张歌单，归类别说成 ta 发起的。
  queue.fromList(hers, "12");
  playback.set({ together: { agentId: "nova", state: "joined", by: "partner", fromAsk: true, listId: hers.id, trackId: "12", since: new Date().toISOString() } });
  const asked = lookupMusic({ agentId: "nova", musicLists: lists, musicPlayback: playback, musicQueue: queue, scope: "together", limit: 1 });
  assert.equal(asked.ok, true);
  assert.match(asked.text, /你请求加入的/u);
  assert.doesNotMatch(asked.text, /你发起的/u);
  assert.match(asked.text, /她藏的周杰伦/u);
  // 这一场同样不跟外部切走的队列：fromAsk 的 together.listId 不会被无关歌单顶掉。
  queue.fromList(own, "21");
  const askedAway = lookupMusic({ agentId: "nova", musicLists: lists, musicPlayback: playback, musicQueue: queue, scope: "together" });
  assert.equal(askedAway.isError, true);
  assert.doesNotMatch(askedAway.text, /夜曲/u);
});

test("可查判断只看自己的东西；执行时绑定调用方并再复核一次", async () => {
  const { lists, playback, queue } = seedWorld();
  assert.equal(musicLookupAvailable({ agentId: "", musicLists: lists, musicPlayback: playback }), false);
  assert.equal(musicLookupAvailable({ agentId: "xiaohua", musicLists: lists, musicPlayback: playback }), true);
  assert.equal(musicLookupAvailable({ agentId: "nobody", musicLists: lists, musicPlayback: playback }), false, "她有歌单不等于别人有");

  // 一开始没有歌单也没合听：不发放、真调也不执行。
  let own = [];
  const stubLists = { of: (who) => (who === "nova" ? own : []) };
  const tool = createMusicLookupTool({ agentId: "nova", musicLists: stubLists, musicPlayback: playback, musicQueue: queue });
  assert.equal(tool.available(), false);
  const blocked = await tool.execute({ arguments: { scope: "lists" } });
  assert.equal(blocked.isError, true);

  // 有歌单之后再查：即使参数里塞了别的人，也只按绑定的 nova 查。
  own = [{
    id: "lst_stub0001", agentId: "nova", name: "我自己的", isDefault: true,
    tracks: [track(51, "只能看自己的", "自己歌手")],
  }];
  assert.equal(tool.available(), true);
  const ok = await tool.execute({ arguments: { scope: "mine", agentId: "xiaohua", query: "自己" } });
  assert.equal(ok.isError, false);
  assert.match(ok.text, /只能看自己的/u);
});

test("接进聊天工具表：有自己歌单就发放，且系统提示里不常驻整张歌单", async () => {
  const app = await bootChahuahui({
    seed(store, ctx) {
      const lists = createMusicLists(ctx.dataDir);
      lists.createWithTracks({
        agentId: "nova",
        name: "夜里开车",
        tracks: [track(21, "夜曲", "周杰伦"), track(22, "晴天", "周杰伦"), track(23, "稻香", "周杰伦")],
      });
      lists.createWithTracks({
        agentId: "",
        name: "她的花絮",
        tracks: [track(11, "不该泄漏的她的歌", "她的歌手")],
      });
    },
  });
  const text = "你歌单里周杰伦的有哪几首？";
  const mentions = (req, needle) => JSON.stringify(req.messages ?? []).includes(needle);
  const sent = await app.request("POST", "/turns", { json: { agentId: "nova", text, watching: true } });
  assert.equal(sent.status, 200);
  const first = await app.models.waitForCallWhere((req) => mentions(req, text) && Array.isArray(req.tools), "本轮回复");
  assert.equal(toolNames(first.request).includes(MUSIC_LOOKUP_TOOL_NAME), true, "有自己歌单就该按需可查");
  // 提示词里最多只有「桌边此刻放的那一首」（既有行为），不能把整张歌单常驻进去。
  const promptText = String(first.request.systemPrompt ?? "");
  const leaked = ["夜曲", "晴天", "稻香"].filter((title) => promptText.includes(title));
  assert.ok(leaked.length <= 1, `别把整张歌单常驻进提示词（出现了 ${leaked.join("、")}）`);
  const schemaText = JSON.stringify(first.request.tools.find((tool) => tool.name === MUSIC_LOOKUP_TOOL_NAME));
  assert.equal(["夜曲", "晴天", "稻香"].some((title) => schemaText.includes(title)), false, "工具描述里也不列曲目");

  first.resolve({
    ndjson: ndjson(
      {
        type: "tool-call", requestId: first.request.requestId, id: "lookup_1", name: MUSIC_LOOKUP_TOOL_NAME,
        arguments: { scope: "mine", query: "周杰伦", limit: 2 },
      },
      {
        type: "done", requestId: first.request.requestId, stopReason: "toolUse",
        assistant: {
          role: "assistant",
          content: [{ type: "toolCall", id: "lookup_1", name: MUSIC_LOOKUP_TOOL_NAME, arguments: { scope: "mine", query: "周杰伦", limit: 2 } }],
        },
      },
    ),
    asEvent: true,
  });
  const second = await app.models.waitForCallWhere(
    (req) => req.requestId !== first.request.requestId && req.messages?.some((row) => row.role === "toolResult" && row.toolCallId === "lookup_1"),
    "查歌回执",
  );
  const receipt = second.request.messages.find((row) => row.role === "toolResult" && row.toolCallId === "lookup_1");
  assert.equal(receipt.isError, false, receipt.content[0].text);
  assert.match(receipt.content[0].text, /夜曲/u);
  assert.match(receipt.content[0].text, /晴天/u);
  assert.match(receipt.content[0].text, /第 1\/2 页/u);
  assert.doesNotMatch(receipt.content[0].text, /不该泄漏的她的歌/u);
  app.models.release(second, "有《夜曲》和《晴天》，后面还有。");
});

test("没歌单也没合听时不发查歌工具；发放后歌单被清空，执行前复核会拦下", async () => {
  const empty = await bootChahuahui();
  const text1 = "随便聊聊";
  const mentions = (req, needle) => JSON.stringify(req.messages ?? []).includes(needle);
  await empty.request("POST", "/turns", { json: { agentId: "nova", text: text1, watching: true } });
  const firstEmpty = await empty.models.waitForCallWhere((req) => mentions(req, text1) && Array.isArray(req.tools), "空歌单回复");
  assert.equal(toolNames(firstEmpty.request).includes(MUSIC_LOOKUP_TOOL_NAME), false);
  empty.models.release(firstEmpty, "聊着。");

  const app = await bootChahuahui({
    seed(store, ctx) {
      const lists = createMusicLists(ctx.dataDir);
      lists.createWithTracks({ agentId: "nova", name: "夜里开车", tracks: [track(21, "夜曲", "周杰伦")] });
    },
  });
  const text2 = "有啥歌";
  await app.request("POST", "/turns", { json: { agentId: "nova", text: text2, watching: true } });
  const first = await app.models.waitForCallWhere((req) => mentions(req, text2) && Array.isArray(req.tools), "发放查歌工具");
  assert.equal(toolNames(first.request).includes(MUSIC_LOOKUP_TOOL_NAME), true);

  // 模型准备调工具前，歌单没了：执行前的 available 复核必须把它拦下。
  fs.writeFileSync(path.join(app.dataDir, "v2", "music-lists.json"), JSON.stringify({ lists: [] }), "utf8");
  first.resolve({
    ndjson: ndjson(
      { type: "tool-call", requestId: first.request.requestId, id: "lookup_gone", name: MUSIC_LOOKUP_TOOL_NAME, arguments: { scope: "mine" } },
      {
        type: "done", requestId: first.request.requestId, stopReason: "toolUse",
        assistant: {
          role: "assistant",
          content: [{ type: "toolCall", id: "lookup_gone", name: MUSIC_LOOKUP_TOOL_NAME, arguments: { scope: "mine" } }],
        },
      },
    ),
    asEvent: true,
  });
  const second = await app.models.waitForCallWhere(
    (req) => req.requestId !== first.request.requestId && req.messages?.some((row) => row.role === "toolResult" && row.toolCallId === "lookup_gone"),
    "拦截回执",
  );
  const receipt = second.request.messages.find((row) => row.role === "toolResult" && row.toolCallId === "lookup_gone");
  assert.equal(receipt.isError, true, "状态变了就不再执行");
  assert.match(receipt.content[0].text, /工具不存在|没什么可查/u);
  assert.doesNotMatch(receipt.content[0].text, /夜曲/u);
  app.models.release(second, "这会儿翻不到了。");
});
