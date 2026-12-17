/**
 * 回话时顺手点一下（2026-11-29）。
 *
 * 走真的 bootChahuahui：真的 /turns、真的回复落盘、真的 patchMessage。
 * 假的只有模型那一头——由测试自己决定它回什么。
 *
 * 钉四件事：
 * 1. 今天还有额度时，提示词里有这一段；
 * 2. 模型写了 [投喂]，她那条消息上真的挂上了东西，kind 记成 liked；
 * 3. [投喂] 不进正文（协议残片不能发到气泡里）；
 * 4. 模型没写就不贴；额度用完时提示词里也不提这件事。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { bootChahuahui } from "./helpers/app-harness.js";
import { createStore } from "../lib/store.js";
import { CHAT_SCENE } from "../lib/prompt.js";
import { PARTNER_FEED_LIKE_MAX_PER_DAY, lifeDay } from "../lib/partner-feed.js";
import { FEED_EMOJIS, FEED_MOODS } from "../lib/reactions.js";

const AGENT = "nova";

async function boot(t, { liked = null } = {}) {
  const app = await bootChahuahui({
    resources: {
      read: async ({ path: filePath }) => ({
        content: ({
          "identity.md": "你是爱讲冷笑话的伙伴。",
          "AGENTS.md": "",
          "pinned.md": "",
          "experience.md": "",
        })[path.basename(filePath ?? "")] ?? "",
      }),
      list: async () => [],
    },
    seed(store) {
      store.setGlobalSettings({ workfeedEnabled: false, weatherEnabled: false, rhythmEnabled: false });
      store.setPartnerSettings(AGENT, { voice: { enabled: false } });
      if (liked) store.setProactiveState(AGENT, { partnerFeedLiked: liked });
    },
  });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  return app;
}

async function sayAndReply(t, app, { text, reply }) {
  const beforeCalls = app.models.replyCalls().length;
  const result = await app.request("POST", "/turns", { json: { agentId: AGENT, watching: true, text, clientMessageId: `m_${Date.now()}_${Math.random().toString(36).slice(2, 8)}` } });
  assert.equal(result.status, 200);
  let call = null;
  for (let tries = 0; tries < 400; tries += 1) {
    call = app.models.replyCalls().slice(beforeCalls).find((entry) => String(entry.request?.systemPrompt ?? "").includes(CHAT_SCENE));
    if (call) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  if (!call) throw new Error("没等到普通聊天请求");
  const prompt = call.request.systemPrompt;
  app.models.release(call, reply);
  for (let tries = 0; tries < 200; tries += 1) {
    const state = await app.request("GET", `/turns/${result.body.turnId}`);
    if (state.body.status === "ready") break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  t.diagnostic(JSON.stringify({ promptChars: prompt.length }));
  const messages = createStore(app.dataDir).getThread(AGENT).messages;
  const userRow = messages.find((row) => row.role === "user" && row.text === text);
  return { prompt, messages, userRow };
}

test("她说的话里有点东西：回话时顺手点一下，模型挑的轻踩也照落", async t => {
  const app = await boot(t);
  const { prompt, messages, userRow } = await sayAndReply(t, app, {
    text: "我把那个拖了三个月的插件终于发出去了",
    reply: "发出去就轻松了吧\n[投喂:🙄]",
  });
  assert.match(prompt, /【顺手点一下】/, "今天还有额度，这段该给她");
  assert.match(prompt, /轻踩：.*🙄/, "提示词里要把轻踩给出来");
  assert.ok(userRow, "她那句话该在记录里");
  const items = userRow.partnerFeed?.items ?? [];
  assert.equal(items.length, 1, "她那条上该挂一样东西");
  assert.equal(items[0].kind, "liked");
  assert.equal(items[0].emoji, "🙄", "模型挑的轻踩要照落，不是强塞回投喂/夸");
  // 协议残片不能发到气泡里
  const replyRow = messages.filter((row) => row.role === "assistant").at(-1);
  assert.doesNotMatch(String(replyRow?.text ?? ""), /投喂/);
  assert.match(String(replyRow?.text ?? ""), /发出去就轻松了吧/);
});

test("模型没写 emoji 或写了菜单外的，就本地兜底投喂/夸，不乱踩", async t => {
  const app = await boot(t);
  const { userRow } = await sayAndReply(t, app, {
    text: "今天路过一家新开的烘焙店",
    reply: "记得带一块回来\n[投喂:🍕]",
  });
  const items = userRow.partnerFeed?.items ?? [];
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "liked");
  assert.ok([...FEED_EMOJIS].includes(items[0].emoji), "兜底也只能用菜单里的");
  assert.notEqual(FEED_MOODS.find((row) => row.emoji === items[0].emoji)?.tone, "negative", "兜底不挑轻踩");
});

test("模型没写标记就不贴，正文照说是干净的", async t => {
  const app = await boot(t);
  const { messages, userRow } = await sayAndReply(t, app, {
    text: "今天下雨了，哪儿都没去",
    reply: "那就在家瘫着呗",
  });
  assert.equal(userRow.partnerFeed ?? null, null, "没写标记就不该凭空多一个挂件");
  const replyRow = messages.filter((row) => row.role === "assistant").at(-1);
  assert.match(String(replyRow?.text ?? ""), /在家瘫着/);
});

test("今天这份额度用完了：提示词里不再提，模型写了也不落", async t => {
  const app = await boot(t, { liked: { day: new Date().toLocaleDateString("en-CA"), count: PARTNER_FEED_LIKE_MAX_PER_DAY, lastAt: new Date().toISOString() } });
  const { prompt, userRow } = await sayAndReply(t, app, {
    text: "我又把那段代码重写了一遍",
    reply: "行啊你\n[投喂]",
  });
  assert.doesNotMatch(prompt, /【顺手点一下】/, "额度用完了就不要再挂着一条做不了的动作");
  assert.equal(userRow.partnerFeed ?? null, null, "门禁挡着，标记只摘不点");
});

test("她夸完 ta，接下来几轮更来劲：间隔放宽到八分钟内的贴也落得下", async t => {
  const recent = new Date(Date.now() - 12 * 60_000).toISOString();
  const app = await boot(t, { liked: { day: lifeDay(new Date()), count: 1, lastAt: recent } });
  const first = await sayAndReply(t, app, { text: "今天有点累", reply: "那先歇一会儿" });
  assert.doesNotMatch(first.prompt, /【顺手点一下】/, "平常半小时间隔还没到，先不贴");
  const target = first.messages.filter((row) => row.role === "assistant").at(-1);
  const fed = await app.request("POST", `/thread/${AGENT}/feed/${target.id}`, { json: { emoji: "🍰" } });
  assert.equal(fed.status, 200);
  assert.equal(fed.body.action, "added");
  const after = await sayAndReply(t, app, { text: "你看我新买的杯子", reply: "这只挺乖\n[投喂:😆]" });
  assert.match(after.prompt, /【顺手点一下】/, "来劲时十二分钟前点过也放行");
  assert.match(after.prompt, /来劲/);
  assert.match(after.prompt, /至少挑一条合适的话顺手给她点一下/);
  const items = after.userRow.partnerFeed?.items ?? [];
  assert.equal(items.length, 1);
  assert.equal(items[0].emoji, "😆");
});

test("她轻踩完 ta，没调过性格的 ta 先憋着：接下来几轮多贴几个轻踩回去", async t => {
  const recent = new Date(Date.now() - 12 * 60_000).toISOString();
  const app = await boot(t, { liked: { day: lifeDay(new Date()), count: 1, lastAt: recent } });
  const first = await sayAndReply(t, app, { text: "今天有点累", reply: "那先歇一会儿" });
  const target = first.messages.filter((row) => row.role === "assistant").at(-1);
  const fed = await app.request("POST", `/thread/${AGENT}/feed/${target.id}`, { json: { emoji: "🙄" } });
  assert.equal(fed.status, 200);
  assert.equal(fed.body.action, "added");
  const after = await sayAndReply(t, app, { text: "哼，我就吹牛怎么了", reply: "你可真行\n[投喂:🙄]" });
  assert.match(after.prompt, /你心里还憋着/);
  assert.match(after.prompt, /多贴几个不一样的轻踩/);
  const items = after.userRow.partnerFeed?.items ?? [];
  assert.equal(items.length, 1);
  assert.equal(items[0].emoji, "🙄");
});

test("她夸完 ta，模型没写标记也会在下一轮补一个正面回应，且只补一次", async t => {
  const app = await boot(t);
  const first = await sayAndReply(t, app, { text: "今天做了件小事", reply: "说来听听" });
  const target = first.messages.filter((row) => row.role === "assistant").at(-1);
  const fed = await app.request("POST", `/thread/${AGENT}/feed/${target.id}`, { json: { emoji: "🍰" } });
  assert.equal(fed.status, 200);
  const after = await sayAndReply(t, app, { text: "嘿嘿，好可爱哇我家宝宝！", reply: "你家宝宝 这两个字听着就舒坦" });
  assert.match(after.prompt, /来劲/);
  const items = after.userRow.partnerFeed?.items ?? [];
  assert.equal(items.length, 1, "模型忘了写标记也要自动回一个");
  assert.equal(items[0].kind, "liked");
  const negative = FEED_MOODS.filter((row) => row.tone === "negative").map((row) => row.emoji);
  assert.ok(FEED_EMOJIS.includes(items[0].emoji) && !negative.includes(items[0].emoji), "暖回礼只能挑投喂或正面心情");
  const after2 = await sayAndReply(t, app, { text: "那我再夸你一句", reply: "别夸了别夸了" });
  assert.equal(after2.userRow.partnerFeed ?? null, null, "同一股劲不自动贴第二次");
});

test("她轻踩完 ta，模型没写标记也会自动轻轻踩回去；她真难受时不乱贴", async t => {
  const app = await boot(t);
  const first = await sayAndReply(t, app, { text: "今天做了件小事", reply: "说来听听" });
  const target = first.messages.filter((row) => row.role === "assistant").at(-1);
  await app.request("POST", `/thread/${AGENT}/feed/${target.id}`, { json: { emoji: "🙄" } });
  const after = await sayAndReply(t, app, { text: "哼，我就吹牛怎么了", reply: "你可真行" });
  assert.match(after.prompt, /你心里还憋着/);
  const items = after.userRow.partnerFeed?.items ?? [];
  assert.equal(items.length, 1, "较劲时模型没写标记也补一下轻踩");
  const negative = FEED_MOODS.filter((row) => row.tone === "negative").map((row) => row.emoji);
  assert.ok(negative.includes(items[0].emoji), "较劲自动回礼只能挑轻踩");

  // 换一股新的劲，但她紧接着说难受：自动回礼收住。
  const secondApp = await boot(t);
  const first2 = await sayAndReply(t, secondApp, { text: "今天做了件小事", reply: "说来听听" });
  const target2 = first2.messages.filter((row) => row.role === "assistant").at(-1);
  await secondApp.request("POST", `/thread/${AGENT}/feed/${target2.id}`, { json: { emoji: "🍰" } });
  const heavy = await sayAndReply(t, secondApp, { text: "我今天真的好难受，想哭", reply: "先别硬撑，我在" });
  assert.equal(heavy.userRow.partnerFeed ?? null, null, "她难受时不往她的话上自动贴");
});