import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createMusicPlayback } from "../lib/music-playback.js";
import { registerListenTogetherTool } from "../lib/listen-together-tool.js";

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
function makeTool(playback) {
  let captured = null;
  const ctx = { tools: { register: (definition) => { captured = definition; } } };
  registerListenTogetherTool(ctx, { playback });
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