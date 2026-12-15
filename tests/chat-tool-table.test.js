/**
 * 聊天侧工具表（2026-12-04）。
 *
 * 以前七件工具在 index.js 里手写 if 链：给不给、怎么执行分散在两处，
 * 模型幻觉出一个没给过的名字也照样能执行。现在改成一件工具一行
 * （schema + 这一轮给不给 + 真调时怎么做），并且：
 *   - 每回合重新问给哪些（open_page 开了测试页，下一回合才有 submit_test）；
 *   - 只能开她最近发过的链接，旧链接不算；
 *   - 没给过的工具一律不执行。
 *
 * 这里盯的是「给不给」和「接线」，真正的开页/交答案在 web-page.test.js。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { createMusicLists } from "../lib/music-lists.js";
import { createMusicPlayback } from "../lib/music-playback.js";
import { bootChahuahui, reopenThread } from "./helpers/app-harness.js";

const toolNames = (request) => (request?.tools ?? []).map((tool) => tool?.name);

function ndjson(...rows) {
  return rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
}

test("她上一条刚贴链接，这轮只说「看看嘛」也给开页工具", async () => {
  const app = await bootChahuahui({
    seed(store) {
      store.appendMessage("nova", { role: "user", text: "你看 https://example.com/old 这个", at: new Date().toISOString() });
      store.appendMessage("nova", { role: "assistant", text: "嗯，看到了。" });
    },
  });
  const text = "看看嘛";
  const sent = await app.request("POST", "/turns", { json: { agentId: "nova", text, watching: true } });
  assert.equal(sent.status, 200);
  const call = await app.models.waitForCallWhere((req) => req.messages?.at(-1)?.content === text, "本轮回复");
  assert.equal(toolNames(call.request).includes("open_page"), true, "刚贴过的链接不用再贴一次");
  assert.equal(toolNames(call.request).includes("submit_test"), false);
  app.models.release(call, "在看呢。");
});

test("她这轮贴了测试链接：第一回合只给 open_page，不给 submit_test", async () => {
  const app = await bootChahuahui();
  const url = "https://www.bilibili.com/toy/CuTi/index.html";
  const text = `帮我做一下 ${url}`;
  const sent = await app.request("POST", "/turns", { json: { agentId: "nova", text, watching: true } });
  assert.equal(sent.status, 200);
  const call = await app.models.waitForCallWhere(
    (req) => Array.isArray(req.tools) && req.tools.some((tool) => tool.name === "open_page"),
    "带 open_page 的回复",
  );
  const names = toolNames(call.request);
  assert.equal(names.includes("open_page"), true, "她贴了链接，开页工具要到手");
  assert.equal(names.includes("submit_test"), false, "还没打开过，交答案的工具不该先给");
  app.models.release(call, "我去做。");
});

test("链接白名单只限最近十分钟：更早的那条不再能开", async () => {
  const app = await bootChahuahui({
    seed(store) {
      store.appendMessage("nova", { role: "user", text: "旧链接 https://example.com/old", at: new Date(Date.now() - 11 * 60_000).toISOString() });
    },
  });
  const text = "看这个 https://example.com/fresh";
  const sent = await app.request("POST", "/turns", { json: { agentId: "nova", text, watching: true } });
  assert.equal(sent.status, 200);
  const first = await app.models.waitForCallWhere(
    (req) => Array.isArray(req.tools) && req.tools.some((tool) => tool.name === "open_page"),
    "带 open_page 的回复",
  );
  // 模型偏偏去开 11 分钟前那条旧链接。
  first.resolve({
    ndjson: ndjson(
      { type: "tool-call", requestId: first.request.requestId, id: "call_old", name: "open_page", arguments: { url: "https://example.com/old" } },
      { type: "done", requestId: first.request.requestId, stopReason: "toolUse", assistant: { role: "assistant", content: [{ type: "toolCall", id: "call_old", name: "open_page", arguments: { url: "https://example.com/old" } }] } },
    ),
    asEvent: true,
  });
  const second = await app.models.waitForCallWhere(
    (req) => req.requestId !== first.request.requestId && req.messages?.some((row) => row.role === "toolResult" && row.toolCallId === "call_old"),
    "旧链接的回执",
  );
  const result = second.request.messages.find((row) => row.role === "toolResult" && row.toolCallId === "call_old");
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /不是你发给我的链接/u);
  app.models.release(second, "那条太旧了，我不开。");
});

for (const repair of [false, true, "resend"]) test((repair ? "先口头邀请后纠偏：" : "") + "她说「你邀请我嘛」能送达一条邀请，下一回合收起工具", async () => {
  const app = await bootChahuahui({
    seed(store, ctx) {
      store.appendMessage("nova", { role: "assistant", text: "要不找一首一起听？" });
      createMusicLists(ctx.dataDir).createWithTracks({
        agentId: "nova", name: "晚上听", tracks: [{ id: "12345", title: "晚风", artists: "歌手" }],
      });
    },
  });
  const name = "chahuahui_listen_together";
  const text = repair === "resend" ? "你再邀请我一次？" : "你邀请我嘛";
  const sent = await app.request("POST", "/turns", { json: { agentId: "nova", text, watching: true } });
  assert.equal(sent.status, 200);
  const first = await app.models.waitForCallWhere((req) => req.messages?.at(-1)?.content === text, "本轮回复");
  assert.ok(toolNames(first.request).includes(name));
  let turn = first;
  if (repair) {
    if (repair === "resend") assert.ok(!toolNames(first.request).includes("chahuahui_music_lookup"));
    app.models.release(first, repair === "resend" ? "要得 我再点一次\n怪了 我这边点了没反应 卡起的 你那边有没有冒出来嘛" : "我正式请你一起听这首《晚风》");
    turn = await app.models.waitForCallWhere(req => req.requestId !== first.request.requestId && req.messages?.at(-1)?.content === text, "补邀");
    assert.deepEqual(toolNames(turn.request), [name]);
  }
  turn.resolve({
    ndjson: ndjson(
      { type: "tool-call", requestId: turn.request.requestId, id: "invite_once", name, arguments: { action: "invite" } },
      { type: "done", requestId: turn.request.requestId, stopReason: "toolUse", assistant: { role: "assistant", content: [{ type: "toolCall", id: "invite_once", name, arguments: { action: "invite" } }] } },
    ),
    asEvent: true,
  });
  const second = await app.models.waitForCallWhere(
    (req) => req.requestId !== turn.request.requestId && req.messages?.some((row) => row.role === "toolResult" && row.toolCallId === "invite_once"),
    "邀请回执",
  );
  const receipt = second.request.messages.find((row) => row.role === "toolResult" && row.toolCallId === "invite_once");
  assert.equal(receipt.isError, false, receipt.content[0].text);
  assert.match(receipt.content[0].text, /邀出去了/u);
  const together = createMusicPlayback(app.dataDir).get().together;
  assert.equal(together?.by, "partner", JSON.stringify(together));
  assert.equal(together?.agentId, "nova");
  assert.equal(toolNames(second.request).includes(name), false, JSON.stringify(together));
  const invites = reopenThread(app.dataDir, "nova").filter((row) => row.kind === "music-invite");
  assert.equal(invites.length, 1);
  assert.equal(invites[0].musicInvite.track.title, "晚风");
  app.models.release(second, "邀出去了。");
});

for (const repeat of [false, true]) test('明确请邀歌且连续两次都答应却漏工具，仍只发一张约定曲目的卡：' + repeat, async () => {
  const app = await bootChahuahui({ seed(store, ctx) {
    if (repeat) store.appendMessage('nova', { role: 'assistant', text: '我也点起《晚风》了 邀请发出去了 你那边有了没' });
    createMusicLists(ctx.dataDir).createWithTracks({ agentId: 'nova', name: '晚上听', tracks: [{ id: '98765', title: '晚风', artists: '歌手' }] });
  }});
  const text = repeat ? '你再邀请我一次？' : '你再邀请我一起听《晚风》吧';
  app.models.answer(req => String(req.messages?.at(-1)?.content).endsWith(text), repeat ? '要得 我再点一次\n怪了 我这边点了没反应 卡起的 你那边有没有冒出来嘛' : '要得，我这就邀请你一起听《晚风》。');
  await app.request('POST', '/turns', { json: { agentId: 'nova', text, watching: true } });
  const cards = () => reopenThread(app.dataDir, 'nova').filter(row => row.kind === 'music-invite');
  for (let i = 0; i < 80 && !cards().length; i++) await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(cards().length, 1);
  assert.equal(cards()[0].musicInvite.track.title, '晚风');
});

test("工具表：九件工具各自带 schema/可用判断/执行，没给的不执行", () => {
  const source = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");
  assert.match(source, /const chatToolTable = \[/);
  for (const schema of [
    "schema: historyLookup?.tool ?? null",
    "schema: SEARCH_TOOL",
    "schema: OPEN_PAGE_TOOL",
    "schema: SUBMIT_TEST_TOOL",
    "schema: READ_VIDEO_TOOL",
    "schema: IMAGE_TOOL",
    "schema: TOGETHER_TOOL",
    "schema: MUSIC_LOOKUP_TOOL",
    "schema: CALL_TOOL",
  ]) {
    assert.ok(source.includes(schema), `表里要有 ${schema}`);
  }
  // submit_test 只在真有一份在做的测试时才给。
  assert.match(source, /const canSubmitTest = \(\) => linkOpenEnabled\(\) && hasPendingTest\(agentId\)/);
  assert.match(source, /available: \(\) => Boolean\(pageTools\) && canSubmitTest\(\)/);
  // 执行前认名字，再查一次状态：没给过、或这会儿状态变了，一律不执行。
  assert.match(source, /row\.schema\?\.name === payload\?\.name/);
  assert.match(source, /if \(!entry \|\| !entry\.available\(\)\)/);
  // 每回合重新问给哪些，且真的把它交给模型循环。
  assert.match(source, /getToolsForRound: chatToolsForRound/);
  // 链接白名单只限最近十分钟，且她最新那句里的链接一定算。
  assert.match(source, /allowedUrls: allowedPageUrls/);
  assert.match(source, /age >= 0 && age <= 10 \* 60_000/);
});
