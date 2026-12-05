import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { bootChahuahui } from "./helpers/app-harness.js";
import { workLifeDay } from "../lib/workfeed.js";
import { CHAT_SCENE } from "../lib/prompt.js";

async function capturePrompt(t, text) {
  const agentId = "nova";
  const app = await bootChahuahui({
    resources: { read: async ({ path: filePath }) => ({ content: ({
      "identity.md": "你是爱讲冷笑话的伙伴。",
      "AGENTS.md": "<!-- dialect:start -->你说四川话。<!-- dialect:end -->",
      "pinned.md": "她喜欢栀子花。",
      "experience.md": "只在工作台用的经验：发布前做校验。",
    })[path.basename(filePath ?? "")] ?? "" }), list: async () => [] },
    seed(store) {
      const now = new Date();
      store.setGlobalSettings({ workfeedEnabled: true, weatherEnabled: false, rhythmEnabled: false });
      store.setPartnerSettings(agentId, { phone: { holding: true, untilMs: now.getTime() + 60_000 }, rhythm: { readMinMs: 1, readMaxMs: 2 }, voice: { enabled: false } });
      for (const [id, owner, body] of [
        ["own-work", agentId, "电脑窗口缩放修好了，原因是倍率换算重复。"],
        ["other-work", "different", "电脑窗口缩放涉及另一位伙伴的记录。"],
      ]) {
        store.appendWorkEvent({ id, agentId: owner, lifeDay: workLifeDay(now), at: now.toISOString(), role: "assistant", text: body, sourceKind: "computer-conversation", conversationId: id });
      }
      store.savePendingShares(agentId, [{ id: "pending-lake", kind: "photo", attachmentId: "img_lake_test", title: "湖边留影", createdAt: now.toISOString() }]);
    },
  });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  const result = await app.request("POST", "/turns", { json: { agentId, watching: true, text, clientMessageId: "m_chat_prompt_load_01" } });
  assert.equal(result.status, 200);
  assert.ok(result.body.turnId);
  const call = await app.models.waitForCallWhere(request => request.systemPrompt.includes(CHAT_SCENE), "普通聊天请求");
  try {
    const prompt = call.request.systemPrompt;
    const fingerprint = { chars: prompt.length, provider: call.request.provider, model: call.request.model };
    t.diagnostic(JSON.stringify(fingerprint));
    return prompt;
  } finally {
    app.models.release(call, "我在听哈");
    for (let tries = 0; tries < 120; tries += 1) {
      const state = await app.request("GET", `/turns/${result.body.turnId}`);
      if (state.body.status === "ready") break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  }
}

test("普通闲聊只留人格、方言和相处记忆，不挂工作流水、备稿与共享梗学习协议", async t => {
  const prompt = await capturePrompt(t, "刚泡好一杯红茶，屋里好香");
  assert.match(prompt, /爱讲冷笑话/);
  assert.match(prompt, /你说四川话/);
  assert.match(prompt, /她喜欢栀子花/);
  assert.doesNotMatch(prompt, /只在工作台用的经验|倍率换算重复|工作对话背景|湖边留影|这一轮能参考的原话|共享小玩法/);
});

test("聊到电脑上的具体共同工作，只给同一伙伴的相关原话，不把操作经验带回来", async t => {
  const prompt = await capturePrompt(t, "刚才在电脑上说的窗口缩放，之前为什么会算错呀？");
  assert.match(prompt, /倍率换算重复/);
  assert.doesNotMatch(prompt, /另一位伙伴的记录|只在工作台用的经验|湖边留影/);
});

test("聊到备稿对应的照片时仍然给伙伴看相关候选", async t => {
  const prompt = await capturePrompt(t, "你上回说有张湖边留影，现在可以看看吗");
  assert.match(prompt, /你之前留的图/);
  assert.match(prompt, /湖边留影/);
  assert.doesNotMatch(prompt, /倍率换算重复|只在工作台用的经验/);
});
