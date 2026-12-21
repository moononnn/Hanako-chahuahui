// 普通聊天里的气泡换装（2026-12-17）
// 以前只有主动消息那条线有换装口子；现在她聊到气泡时，普通聊天也能按放权规则挑一套新的。
// 这里走真路由 + 真账本，守住「提示词给候选和样子描述」「真换进账本」「标记不进正文」「没放权只剥标记不换」。

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { bootChahuahui } from "./helpers/app-harness.js";
import { dayKey } from "../lib/days.js";
import { CHAT_SCENE } from "../lib/prompt.js";

const AGENT = "nova";

async function waitFor(check, what, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`等不到${what}`);
}

function seed(store, { moodId = "calm", skinMood = "tired" } = {}) {
  const now = new Date();
  store.setPartnerSettings(AGENT, {
    phone: { holding: true, untilMs: now.getTime() + 3600_000 },
    rhythm: { readMinMs: 1, readMaxMs: 2 },
    voice: { enabled: false },
  });
  store.savePartnerMood(AGENT, { moodId, date: dayKey(now), settledAt: now.toISOString() });
  store.savePartnerSkinBook(AGENT, {
    skin: "art-capybara",
    moodId: skinMood,
    dayKey: dayKey(now),
    pickedAt: new Date(now.getTime() - 3 * 24 * 3600_000).toISOString(),
  });
}

test("普通聊天聊到气泡：放权日能挑一套新的，候选带样子描述，标记不进正文", async (t) => {
  const app = await bootChahuahui({ seed(store) { seed(store); } });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  const res = await app.request("POST", "/turns", {
    json: { agentId: AGENT, watching: true, text: "你试试换个新气泡嘛，我想看", clientMessageId: "chat_skin_change_0001" },
  });
  assert.equal(res.status, 200);
  const call = await app.models.waitForCallWhere((request) => String(request.systemPrompt ?? "").includes(CHAT_SCENE), "普通聊天请求");
  const prompt = String(call.request.systemPrompt ?? "");
  assert.match(prompt, /换气泡/, "普通聊天放权时要告诉伙伴可以换");
  assert.ok(prompt.includes("窗台雏菊"), "候选池要列出新气泡");
  assert.ok(prompt.includes("花心暖光"), "候选池要带每款一句样子/动效描述");

  app.models.release(call, "那我换一套清爽点的。\n[换气泡: art-silldaisy]");
  await waitFor(() => app.store.getPartnerSkinBook(AGENT).skin === "art-silldaisy", "伙伴在普通聊天里换上新气泡");

  const reply = app.store.getThread(AGENT).messages.filter((row) => row.role === "assistant").at(-1);
  assert.ok(reply, "回复要落盘");
  assert.doesNotMatch(String(reply.text ?? ""), /换气泡/u, "换气泡标记不能漏进正文");
  assert.match(String(reply.text ?? ""), /清爽/u);
  const change = app.store.getSkinChangeBook(AGENT);
  assert.equal(change.recent.at(-1).to, "art-silldaisy");
  assert.equal(change.recent.at(-1).from, "art-capybara");
});

test("她点名让换且隔天不到 48 小时：仍能挑光效换掉，不再卡在心情候选里", async (t) => {
  const now = new Date();
  // 取昨天中午：既算隔天、又在 48 小时内，晚上 22 点后跑也不会变成「今天已换过」
  const prev = new Date(now);
  prev.setDate(prev.getDate() - 1);
  prev.setHours(12, 0, 0, 0);
  const app = await bootChahuahui({
    seed(store) {
      store.setPartnerSettings(AGENT, {
        phone: { holding: true, untilMs: now.getTime() + 3600_000 },
        rhythm: { readMinMs: 1, readMaxMs: 2 },
        voice: { enabled: false },
      });
      store.savePartnerMood(AGENT, { moodId: "annoyed", date: dayKey(now), settledAt: now.toISOString() });
      store.savePartnerSkinBook(AGENT, { skin: "art-pixelcat", moodId: "annoyed", dayKey: dayKey(now), pickedAt: now.toISOString() });
      store.saveSkinChangeBook(AGENT, {
        lastSelfAt: prev.toISOString(),
        recent: [{ at: prev.toISOString(), from: "ill-croc", to: "art-mintlime", moodId: "calm", valence: 0 }],
        hers: { skin: null, at: null, changedAt: null },
      });
    },
  });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  const res = await app.request("POST", "/turns", {
    json: { agentId: AGENT, watching: true, text: "光效的那几款，你选一个你喜欢的换上吧？", clientMessageId: "chat_skin_request_0001" },
  });
  assert.equal(res.status, 200);
  const call = await app.models.waitForCallWhere((request) => String(request.systemPrompt ?? "").includes(CHAT_SCENE), "普通聊天请求");
  const prompt = String(call.request.systemPrompt ?? "");
  assert.match(prompt, /明确让你自己挑一套喜欢的气泡换上/);
  assert.match(prompt, /liuli（光效·琉璃/);
  assert.match(prompt, /\[换气泡:/);

  app.models.release(call, "那我挑琉璃，干净耐看。\n[换气泡: liuli]");
  await waitFor(() => app.store.getPartnerSkinBook(AGENT).skin === "liuli", "伙伴在点名请求里换到琉璃");
  const reply = app.store.getThread(AGENT).messages.filter((row) => row.role === "assistant").at(-1);
  assert.doesNotMatch(String(reply?.text ?? ""), /换气泡/u, "标记不能漏进正文");
});

test("没聊气泡也没放权：回复里的换气泡标记只会被剥掉，不会真换", async (t) => {
  const app = await bootChahuahui({ seed(store) { seed(store, { moodId: "tired", skinMood: "tired" }); } });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  const res = await app.request("POST", "/turns", {
    json: { agentId: AGENT, watching: true, text: "晚上吃的啥呀", clientMessageId: "chat_skin_change_0002" },
  });
  assert.equal(res.status, 200);
  const call = await app.models.waitForCallWhere((request) => String(request.systemPrompt ?? "").includes(CHAT_SCENE), "普通聊天请求");
  const prompt = String(call.request.systemPrompt ?? "");
  assert.doesNotMatch(prompt, /\[换气泡:/, "没放权时不该把换装标记递给伙伴");

  app.models.release(call, "随便吃了点。\n[换气泡: art-silldaisy] 我换了。");
  await waitFor(() => app.store.getThread(AGENT).messages.some((row) => row.role === "assistant"), "回复落盘");
  assert.equal(app.store.getPartnerSkinBook(AGENT).skin, "art-capybara", "没放权不能换");
  const reply = app.store.getThread(AGENT).messages.filter((row) => row.role === "assistant").at(-1);
  assert.doesNotMatch(String(reply?.text ?? ""), /换气泡/u, "坏标记也要剥干净");
});
