import assert from "node:assert/strict";
import test from "node:test";
import { bootChahuahui } from "./helpers/app-harness.js";

const toolName = "chahuahui_history_lookup";
const SEED_TIME = "2026-08-12T11:00:00+08:00";
const OLD_LINE = "那首星夜小调叫《雨后有光》。";

async function boot() {
  return bootChahuahui({
    partners: [{ id: "nova", name: "星星" }, { id: "luna", name: "月月" }],
    seed(store) {
      store.setPartnerSettings("nova", { phone: { holding: true, untilMs: Date.now() + 3600000 }, voice: { enabled: false } });
      store.appendMessage("nova", { role: "user", text: OLD_LINE, at: SEED_TIME });
      store.appendMessage("nova", { role: "assistant", text: "晓得了，那首先留着。", at: SEED_TIME });
      store.appendMessage("nova", { role: "user", text: "星夜小调是撤回秘密。", at: SEED_TIME, recalled: true, recallMode: "hard" });
      store.appendMessage("luna", { role: "user", text: "星夜小调是隔壁私语。", at: SEED_TIME });
      for (let i = 0; i < 24; i += 1) {
        store.appendMessage("nova", { role: "user", text: `普通闲聊第${i}轮。` });
        store.appendMessage("nova", { role: "assistant", text: "嗯，继续说。" });
      }
    },
  });
}

function hasTool(request) {
  return request.tools?.some((tool) => tool.name === toolName);
}

function send(app, text) {
  return app.request("POST", "/turns", { json: { agentId: "nova", text, watching: true } });
}

test("普通回话能查当前伙伴的旧原话，不把近处、撤回或别的伙伴带回来", async () => {
  const app = await boot();
  const text = "帮我查一下上次聊的那首星夜小调，叫什么来着？";
  const sent = await send(app, text);
  assert.equal(sent.status, 200);
  const call = await app.models.waitForCallWhere(hasTool, "旧话回查工具");
  assert.doesNotMatch(JSON.stringify(call.request.messages), /雨后有光/);
  assert.equal(call.request.tools.some((tool) => tool.name === "web_search"), false);
  assert.deepEqual(Object.keys(call.request.tools.find((tool) => tool.name === toolName).parameters.properties), ["query"]);
  call.resolve({ ndjson: [
    JSON.stringify({ type: "tool-call", id: "history_call", name: toolName, arguments: { query: "星夜小调" } }),
    JSON.stringify({ type: "done", requestId: "history_test", stopReason: "toolUse", assistant: { role: "assistant", content: [] } }),
  ].join("\n") + "\n", asEvent: true });
  const follow = await app.models.waitForCallWhere((req) => req.messages?.some((row) => row.role === "toolResult"), "回查结果");
  const quote = JSON.stringify(follow.request.messages.filter((row) => row.role === "toolResult"));
  assert.ok(quote.includes(OLD_LINE));
  assert.doesNotMatch(quote, /撤回秘密|隔壁私语|叫什么来着/);
  app.models.release(follow, "是《雨后有光》哈。");
  assert.equal(app.net.calls.length, 0);
});

test("普通新话题不会挂上旧话回查工具", async () => {
  const app = await boot();
  const text = "我给这只猫起啥子名字嘛？";
  const sent = await send(app, text);
  assert.equal(sent.status, 200);
  const call = await app.models.waitForCallWhere((req) => req.messages?.at(-1)?.content === text, "本轮普通回复");
  assert.ok(!hasTool(call.request));
  app.models.release(call, "叫花卷嘛。");
});
