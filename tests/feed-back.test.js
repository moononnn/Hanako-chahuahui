import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { bootChahuahui } from "./helpers/app-harness.js";
import { createStore } from "../lib/store.js";
import {
  buildFeedHint,
  feedBackSpec,
  normalizeFeedBackPending,
  normalizeFeedMomentum,
  noteFeedMomentum,
  parseFeedMarker,
  planFeedBack,
} from "../lib/partner-feed.js";

// 发布副本会把 DEV_TOOLS 关掉，内测路由 /feed-back/tick 不会挂载；这一条只在带内测开关的源码形态下跑。
const SKIP_DEV = /const DEV_TOOLS = true;/.test(
  fs.readFileSync(new URL("../index.js", import.meta.url), "utf8"),
) ? false : "公开发布版不含内测 /feed-back/tick 路由";

test("被踩后的反应由气质 + 熟悉度定：质问 / 阴阳怪气 / 憋着（2026-12-17）", () => {
  // 直脾气够熟：当面问
  assert.equal(planFeedBack({ tags: ["热情", "认真"], stage: 1 }), "ask");
  assert.equal(planFeedBack({ tags: ["清醒", "认真"], stage: 2 }), "ask");
  // 初识：直脾气敢问，别的先憋着
  assert.equal(planFeedBack({ tags: ["热情", "认真"], stage: 0 }), "ask");
  assert.equal(planFeedBack({ tags: ["俏皮", "热情"], stage: 0 }), "hold");
  // 俏皮够熟：阴阳怪气
  assert.equal(planFeedBack({ tags: ["俏皮", "热情"], stage: 1 }), "sass");
  // 安静 / 有分寸 / 温柔：憋着，下次回踩
  assert.equal(planFeedBack({ tags: ["安静", "有分寸"], stage: 2 }), "hold");
  assert.equal(planFeedBack({ tags: ["温柔", "敏感"], stage: 1 }), "hold");
  // 没调过性格不猜性子
  assert.equal(planFeedBack({ tags: [], stage: 2 }), "hold");
});

test("一轮能写多个轻踩标记，也能一个标记里写好几个", () => {
  const multi = parseFeedMarker("哼\n[投喂:🙄][投喂:😒]");
  assert.deepEqual(multi.emojis, ["🙄", "😒"]);
  assert.equal(multi.emoji, "🙄");
  assert.equal(multi.text, "哼");
  const packed = parseFeedMarker("你行 [投喂:🙄😒] [投喂:💔]");
  assert.deepEqual(packed.emojis, ["🙄", "😒", "💔"]);
  assert.doesNotMatch(packed.text, /投喂/);
  const none = parseFeedMarker("普通一句话");
  assert.equal(none.found, false);
  assert.equal(none.emoji, undefined);
});

test("憋着那股劲会记下 stack，提示词教它多贴几个不一样的轻踩", () => {
  const momentum = noteFeedMomentum("🙄", new Date("2026-12-17T20:00:00+08:00"), { stack: true });
  assert.equal(momentum.tilt, "spiky");
  assert.equal(momentum.stack, true);
  assert.equal(normalizeFeedMomentum(momentum).stack, true);
  assert.equal(noteFeedMomentum("🙄").stack, undefined);
  const hint = buildFeedHint({ tilt: "spiky", stack: true });
  assert.match(hint, /两三个|多贴/);
  assert.match(hint, /\[回应:🙄\]\[回应:😒\]/);
  assert.doesNotMatch(buildFeedHint({ tilt: "spiky" }), /两三个/);
});

test("当场开口的底稿分清质问和阴阳怪气", () => {
  const ask = feedBackSpec({ kind: "ask", emoji: "🙄", label: "翻白眼", messageText: "今天早点睡" });
  assert.match(ask.system, /直接问她/);
  assert.match(ask.user, /今天早点睡/);
  assert.match(ask.user, /翻白眼/);
  const sass = feedBackSpec({ kind: "sass", emoji: "🙄", label: "翻白眼", messageText: "今天早点睡" });
  assert.match(sass.system, /阴阳怪气/);
  assert.equal(normalizeFeedBackPending({ kind: "hold", at: new Date().toISOString() }), null);
  assert.equal(normalizeFeedBackPending({ kind: "ask", at: new Date().toISOString() }).kind, "ask");
});

test("轻踩后按性子排上当场开口，巡检发出那句话（2026-12-17）", { skip: SKIP_DEV }, async (t) => {
  const AGENT = "nova";
  let messageId = "";
  const app = await bootChahuahui({ seed(store) {
    store.setGlobalSettings({ quiet: { start: "00:00", end: "00:00" }, weatherEnabled: false, rhythmProactiveEnabled: false });
    store.saveKnowing(AGENT, { ...store.getKnowing(AGENT), personality: {
      surface: { tags: ["热情"], signals: [] }, inner: { tags: ["认真"], signals: [] },
    } });
    const row = store.appendMessage(AGENT, { role: "assistant", text: "今天早点睡吧", at: new Date().toISOString() });
    messageId = row.id;
  } });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  app.models.answer((req) => /她刚轻踩了你/u.test(String(req?.systemPrompt ?? "")), "？我哪句惹你了");

  const fed = await app.request("POST", `/thread/${AGENT}/feed/${messageId}`, { json: { emoji: "🙄" } });
  assert.equal(fed.body.ok, true, JSON.stringify(fed.body));
  const pending = createStore(app.dataDir).getProactiveState(AGENT).feedBackPending;
  assert.equal(pending?.kind, "ask");
  assert.equal(pending?.emoji, "🙄");

  const ticked = await app.request("POST", "/feed-back/tick", { json: {} });
  assert.equal(ticked.body.ok, true, JSON.stringify(ticked.body));
  const after = createStore(app.dataDir);
  const rows = after.getThread(AGENT).messages;
  const sent = rows.at(-1);
  assert.equal(sent.role, "assistant");
  assert.equal(sent.text, "？我哪句惹你了");
  assert.equal(sent.proactive, true);
  assert.equal(after.getProactiveState(AGENT).feedBackPending, null);
  assert.ok(after.getProactiveState(AGENT).feedBackSent?.count >= 1);
});

test("憋着那种不排当场消息，留下下次多贴几个踩的劲", async (t) => {
  const AGENT = "nova";
  let messageId = "";
  const app = await bootChahuahui({ seed(store) {
    store.setGlobalSettings({ quiet: { start: "00:00", end: "00:00" }, weatherEnabled: false, rhythmProactiveEnabled: false });
    store.saveKnowing(AGENT, { ...store.getKnowing(AGENT), personality: {
      surface: { tags: ["安静"], signals: [] }, inner: { tags: ["有分寸"], signals: [] },
    } });
    const row = store.appendMessage(AGENT, { role: "assistant", text: "今天早点睡吧", at: new Date().toISOString() });
    messageId = row.id;
  } });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));

  const fed = await app.request("POST", `/thread/${AGENT}/feed/${messageId}`, { json: { emoji: "🙄" } });
  assert.equal(fed.body.ok, true);
  const state = createStore(app.dataDir).getProactiveState(AGENT);
  assert.equal(state.feedBackPending ?? null, null);
  assert.equal(state.partnerFeedMomentum?.tilt, "spiky");
  assert.equal(state.partnerFeedMomentum?.stack, true);
});

test("憋着那股劲：下一轮回复能一口气回敬多个轻踩（2026-12-17）", async (t) => {
  const AGENT = "nova";
  let messageId = "";
  const app = await bootChahuahui({ seed(store) {
    store.setGlobalSettings({ quiet: { start: "00:00", end: "00:00" }, weatherEnabled: false, rhythmProactiveEnabled: false, daybookEnabled: false, workfeedEnabled: false, rhythmEnabled: false });
    store.saveKnowing(AGENT, { ...store.getKnowing(AGENT), personality: {
      surface: { tags: ["安静"], signals: [] }, inner: { tags: ["有分寸"], signals: [] },
    } });
    const row = store.appendMessage(AGENT, { role: "assistant", text: "今天早点睡吧", at: new Date().toISOString() });
    messageId = row.id;
  } });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));

  const fed = await app.request("POST", `/thread/${AGENT}/feed/${messageId}`, { json: { emoji: "🙄" } });
  assert.equal(fed.body.ok, true);
  assert.equal(createStore(app.dataDir).getProactiveState(AGENT).partnerFeedMomentum?.stack, true);

  app.models.answer(
    (req) => String(req?.messages?.at?.(-1)?.content ?? "").includes("测试这一轮：正好"),
    "哼，你才该早睡 [投喂:🙄][投喂:😒]",
  );
  const posted = await app.request("POST", "/turns", { json: {
    agentId: AGENT, text: "测试这一轮：正好", watching: true, clientMessageId: "feed_back_stack_01",
  } });
  assert.equal(posted.body.ok, true, JSON.stringify(posted.body));
  let target = null;
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    const row = createStore(app.dataDir).getThread(AGENT).messages.find((m) => m.id === posted.body.messageId);
    if (row?.partnerFeed?.items?.length) { target = row; break; }
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  assert.ok(target, "回复应该已经落到她那条消息上了");
  const emojis = target.partnerFeed.items.map((row) => row.emoji);
  assert.deepEqual(emojis, ["🙄", "😒"], "憋着那股劲可以一次贴回两个轻踩");
});
