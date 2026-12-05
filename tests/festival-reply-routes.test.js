import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { bootChahuahui, reopenThread } from "./helpers/app-harness.js";

async function scenario(t, { enabled = true, priorGreeting = "", festiveDraft = "" } = {}) {
  // 元旦来自茶话会自己的日历；不装拾光记也要成立。
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 0, 1, 13, 30) });
  const app = await bootChahuahui({ seed(store) {
    store.setGlobalSettings({ rhythmProactiveEnabled: false, weatherEnabled: false, festivalGreetingEnabled: enabled, daybookEnabled: false });
    store.setPartnerSettings("nova", { phone: { holding: true, untilMs: Date.now() + 3_600_000 },
      rhythm: { readMinMs: 5, readMaxMs: 10, typingMinMs: 1, gapMinMs: 1, speed: 1 }, voice: { enabled: false }, sleep: [] });
    if (priorGreeting) {
      store.appendMessage("nova", { role: "assistant", text: "元旦快乐呀。", proactive: priorGreeting === "proactive" });
      if (priorGreeting === "proactive") {
        store.setGlobalRuntime({ publicEvents: { festival: { day: "2026-01-01", festival: "元旦", sent: ["nova"] } } });
      }
    }
  } });
  t.after(() => rmSync(app.dataDir, { recursive: true, force: true }));
  for (const [index, message] of ["测试这一轮：茶泡好了", "测试这一轮：换杯乌龙"].entries()) {
    const answer = festiveDraft && index === 0 ? `茶泡好了就趁热喝，${festiveDraft}呀。` : "那就趁热喝一口。";
    app.models.answer((req) => req.messages?.at(-1)?.content?.includes(message), answer);
    const posted = await app.request("POST", "/turns", { json: {
      agentId: "nova", text: message, watching: true, clientMessageId: `festival_reply_0${index}`,
    } });
    assert.equal(posted.body.ok, true);
    let reply;
    const deadline = performance.now() + 6000;
    while (!(reply = reopenThread(app.dataDir, "nova").find((row) => row.repliedTo === posted.body.messageId))) {
      if (performance.now() >= deadline) assert.fail(`正常回复未落盘：${JSON.stringify(posted.body)}\n${readFileSync(path.join(app.dataDir, "v2", "diagnostics.jsonl"), "utf8").split("\n").slice(-10).join("\n")}`);
      t.mock.timers.setTime(Date.now() + 20);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (enabled && !priorGreeting && index === 0) {
      const expected = festiveDraft || "元旦";
      assert.match(reply.text, new RegExp(`趁热[\\s\\S]*${expected}`));
      assert.equal(reply.text.split(expected).length, 2);
      if (expected === "新年快乐") assert.doesNotMatch(reply.text, /元旦/);
    } else assert.doesNotMatch(reply.text, /元旦/);
  }
}

test("节日当天：主动联系关闭，仍接住正题并补一次节日问候", (t) => scenario(t));
test("模型已自然说出节日，不重复补句，后续也不重提", (t) => scenario(t, { festiveDraft: "元旦快乐" }));
test("元旦当天说新年快乐已经是问候，不再补一次元旦", (t) => scenario(t, { festiveDraft: "新年快乐" }));
test("节日当天已主动祝过，普通回复不重复", (t) => scenario(t, { priorGreeting: "proactive" }));
test("旧版本聊天里说过但没记账，升级当天也不重复", (t) => scenario(t, { priorGreeting: "legacy-reply" }));
test("关闭节日祝福，不在普通回复硬塞祝福", (t) => scenario(t, { enabled: false }));
