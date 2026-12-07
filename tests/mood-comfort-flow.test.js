// 她哄到了没有：走真路由，看真账本（2026-12-07）。
//
// 这一组用来说明一件事：安慰不是靠界面演的，是落进 mood.json 的。
// 以前那条线压根没接（bumpPartnerMood 写好了没人调，所有伙伴 events 都是 0），
// 所以她在聊天里哄一晚上，账本一动不动。这里守住它别再断。

import test from "node:test";
import assert from "node:assert/strict";
import { bootChahuahui } from "./helpers/app-harness.js";
import { dayKey } from "../lib/days.js";
import { readMoodLog } from "../lib/mood-log.js";

const AGENT = "nova";

async function waitFor(check, what, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`等不到${what}`);
}

function seedMood(store, { moodId = "sad", valence = -0.91 } = {}) {
  const at = new Date().toISOString();
  store.savePartnerMood(AGENT, {
    date: dayKey(new Date()),
    moodId,
    intensity: 0.45,
    valence,
    baseline: valence,
    streak: 0,
    settledAt: at,
    updatedAt: at,
    events: 0,
    repairs: 0,
    deepUsed: 0,
    lastRepairId: null,
  });
}

function bootWithMood(mood) {
  return bootChahuahui({
    seed(store) {
      store.setPartnerSettings(AGENT, { phone: { holding: true, untilMs: Date.now() + 3600000 }, voice: { enabled: false } });
      seedMood(store, mood);
    },
  });
}

test("真说到了心上：伙伴记的那一笔落进账本，心情当场抬起来，标记不进正文", async () => {
  const app = await bootWithMood();
  await app.request("POST", "/turns", {
    json: { agentId: AGENT, watching: true, text: "我听着呢。不是要你赶紧好起来，是今天那件事确实压得人闷" },
  });
  await app.models.waitForCall(0);
  app.models.release(0, "……你这么说，我心里松了点。\n[心情:松了|她说出了我在烦什么]");

  await waitFor(() => app.store.getPartnerMood(AGENT).valence > -0.5, "心情账被抬起来");
  const mood = app.store.getPartnerMood(AGENT);
  assert.equal(mood.deepUsed, 1, "一天里的大跳记了一次");
  assert.equal(mood.repairs, 1);
  assert.ok(["moved", "calm", "happy"].includes(mood.moodId), `落到了 ${mood.moodId}`);

  await waitFor(() => app.store.getThread(AGENT).messages.some((row) => row.role === "assistant"), "伙伴的回复落盘");
  const replies = app.store.getThread(AGENT).messages.filter((row) => row.role === "assistant");
  const text = replies.map((row) => String(row.text ?? "")).join("\n");
  assert.doesNotMatch(text, /\[心情:/u, "控制标记不能漏进正文");
  assert.match(text, /松了点/u);

  // 流水也得跟着落：日盘会被跨天盖掉，以后看走势靠的是这一行。
  const log = readMoodLog(app.dataDir, { agentId: AGENT });
  assert.equal(log.length, 1);
  assert.equal(log[0].kind, "deep");
  assert.equal(log[0].gain, 1.1);
  assert.equal(log[0].after, mood.valence);
});

test("敷衍的一句也算数：没写标记，账上也记一小笔正分", async () => {
  const app = await bootWithMood({ valence: -0.91 });
  await app.request("POST", "/turns", { json: { agentId: AGENT, watching: true, text: "别难过了，抱抱" } });
  await app.models.waitForCall(0);
  app.models.release(0, "嗯，我晓得了。");

  await waitFor(() => app.store.getPartnerMood(AGENT).repairs === 1, "记了小小一笔");
  const mood = app.store.getPartnerMood(AGENT);
  assert.ok(mood.valence > -0.91, `没抬起来：${mood.valence}`);
  assert.ok(mood.valence < -0.5, `敷衍的不该一下抬太多：${mood.valence}`);
  // 「别难过了」是套话，起价 0.06；这也证她说的那句原话真的传到了账本里
  assert.ok(Math.abs(mood.valence - (-0.85)) < 0.005, `该是 0.06 那一档，实际抬了 ${(mood.valence + 0.91).toFixed(3)}`);
  assert.equal(Object.keys(mood.repairKeys)[0], "tpl:劝");
  assert.equal(mood.deepUsed, 0);
});

test("普通聊天不会莫名其妙地给她加分", async () => {
  const app = await bootWithMood({ valence: -0.91 });
  await app.request("POST", "/turns", { json: { agentId: AGENT, watching: true, text: "今天试了长截图，整页都撑开了" } });
  await app.models.waitForCall(0);
  app.models.release(0, "哦，那挺好。");

  await waitFor(() => app.store.getThread(AGENT).messages.some((row) => row.role === "assistant"), "回复落盘");
  const mood = app.store.getPartnerMood(AGENT);
  assert.equal(mood.repairs, 0);
  assert.equal(mood.valence, -0.91);
});

test("同一条消息重来一遍不会记两次账", async () => {
  const app = await bootWithMood({ valence: -0.91 });
  await app.request("POST", "/turns", {
    json: { agentId: AGENT, watching: true, text: "我陪着你，不用急着说话", clientMessageId: "comfort_dedupe_0001" },
  });
  await app.models.waitForCall(0);
  app.models.release(0, "好。[心情:缓了]");
  await waitFor(() => app.store.getPartnerMood(AGENT).repairs === 1, "第一笔记上了");

  const before = app.store.getPartnerMood(AGENT);
  // 同一条消息（同一个编号）再来一次：路由层面就该幂等，账也不该多一笔
  await app.request("POST", "/turns", {
    json: { agentId: AGENT, watching: true, text: "我陪着你，不用急着说话", clientMessageId: "comfort_dedupe_0001" },
  });
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(app.store.getPartnerMood(AGENT).repairs, before.repairs);
});

test("提示词里要看得见「安慰记一笔」和「牌子跟今天对不上」这两件事", async () => {
  const app = await bootChahuahui({
    seed(store) {
      store.setPartnerSettings(AGENT, {
        phone: { holding: true, untilMs: Date.now() + 3600000 },
        voice: { enabled: false },
        badge: { type: "custom", title: "有点闷", description: "不想多说话" },
      });
      seedMood(store, { moodId: "calm", valence: 0 });
    },
  });
  await app.request("POST", "/turns", { json: { agentId: AGENT, watching: true, text: "在吗" } });
  const call = await app.models.waitForCall(0);
  const prompt = String(call.request?.systemPrompt ?? "");
  assert.match(prompt, /\[心情:松了/u, "要教 ta 怎么记那一笔");
  assert.match(prompt, /已经不是你那个样子|已经不是那个样子/u, "自定义的「有点闷」也得被认出来");
  assert.match(prompt, /摘不摘你自己看/u);
});
