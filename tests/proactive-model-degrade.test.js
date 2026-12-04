import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { bootChahuahui } from "./helpers/app-harness.js";

/**
 * 主动那一轮也得能降级（2026-12-04）。
 *
 * 实机：她给伙伴指定的是 DeepSeek，那天上游 429；主动巡检抽中了照片机会，
 * 结果整轮 `proactive.failed`，连「要不要发图」都没走到，机会还白扣了一次。
 * 主聊天早就有降级链（2026-11-02），主动这一路当时只取了链上第一档。
 */

const SKIP_DEV = /const DEV_TOOLS = true;/.test(
  fs.readFileSync(new URL("../index.js", import.meta.url), "utf8"),
) ? false : "公开发布版不含内测巡检路由";

const AGENT = "nova";
const HOUR = 3600_000;

const clockAt = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();
const pad = (n) => String(n).padStart(2, "0");

function farWindows(now) {
  const base = new Date(now.getTime() + 7 * HOUR);
  const start = `${pad(base.getHours())}:${pad(base.getMinutes())}`;
  const end = `${pad((base.getHours() + 1) % 24)}:${pad(base.getMinutes())}`;
  return {
    quiet: { start, end },
    sleep: { shape: 2, start, hours: 7, nap: { start: end, minutes: 20 } },
  };
}

/** 默认世界：熟悉、开着主动、有种子，出站那步才走「word」而不是戳一下或跳过。 */
function seedWorld(store) {
  const windows = farWindows(new Date());
  store.setGlobalSettings({ rhythmProactiveEnabled: true, quiet: windows.quiet, publicEventsEnabled: false });
  store.setPartnerSettings(AGENT, {
    proactiveEnabled: true,
    tier: "often",
    model: { provider: "test-provider", model: "test-model" },
    hobbySeedTryAt: clockAt(0),
    sleep: windows.sleep,
    voice: { enabled: false },
  });
  const knowing = store.getKnowing(AGENT);
  store.saveKnowing(AGENT, {
    ...knowing,
    relationship: {
      ...knowing.relationship,
      familiarity: { ...knowing.relationship.familiarity, turns: 120, activeDays: 50 },
      intimacy: { ...knowing.relationship.intimacy, score: 18 },
    },
    personality: { surface: { tags: ["俏皮"], signals: [] }, inner: { tags: [], signals: [] } },
  });
  store.setProactiveState(AGENT, {
    nextDueAt: clockAt(-HOUR),
    lastSentAt: clockAt(-0.2 * HOUR),
    interestLearning: { curiosity: { startedAt: clockAt(0), thresholdMs: 7 * 24 * HOUR } },
    topicSeeds: {
      lastGrowAt: clockAt(0),
      seeds: [{
        id: "seed_degrade_1", motifId: "m1", motifName: "旧物", kind: "curio",
        hook: "那盏旧台灯", angle: "还没想明白它到底该放哪",
        createdAt: clockAt(-HOUR), expiresAt: clockAt(3 * 24 * HOUR), usedAt: null,
      }],
    },
    newsBook: { lastFetchAt: clockAt(0), lastDomainId: "", items: [], history: [] },
  });
  return windows;
}

/** 整轮跑完才恢复 Math.random：后台活也在这一轮里。 */
async function withRandom(value, run) {
  const real = Math.random;
  Math.random = () => value;
  try {
    return await run();
  } finally {
    Math.random = real;
  }
}

const lastProactive = (messages) => [...messages].reverse().find((row) => row.proactive === true) ?? null;

test("主动那一轮第一档挂了：换下一档照样开口", { skip: SKIP_DEV }, async (t) => {
  const app = await bootChahuahui({
    seed(store) {
      seedWorld(store);
      store.setGlobalSettings({ model: { provider: "test-provider", model: "backup-model" } });
    },
  });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  app.models.setCatalog([
    { provider: "test-provider", model: "test-model" },
    { provider: "test-provider", model: "backup-model" },
  ]);
  // 主动开口之后还有一道语义核查走 utility，固定回 send。
  app.ctx.models.utility = async () => ({ requestId: "utility_degrade", text: '{"decision":"send"}' });
  // 巡检里还夹着「世界领域」这类后台生成，它们不归这条用例管，直接给点什么收掉；
  // 伙伴本人开口的那次不在此列，留给用例自己控成败。
  app.models.answer((request) => !String(request?.systemPrompt ?? "").includes("你就是「小花」本人"), "好");

  await withRandom(0.4, async () => {
    const running = app.request("POST", "/proactive/tick", { json: {} });
    const first = await app.models.waitForCallWhere((request) => request?.model === "test-model", "伙伴指定那档");
    app.models.releaseError(first, "APP_MODEL_PROVIDER_ERROR", "The model provider could not complete the request.");
    // 第一档还会给自己一次快重试，这一次也挂。
    const retried = await app.models.waitForCallWhere(
      (request) => request?.model === "test-model" && request.requestId !== first.request.requestId,
      "第一档的重试",
    );
    app.models.releaseError(retried, "APP_MODEL_PROVIDER_ERROR", "The model provider could not complete the request.");
    const backup = await app.models.waitForCallWhere((request) => request?.model === "backup-model" && String(request.systemPrompt ?? "").includes("你就是「小花」本人"), "全局那一档");
    app.models.release(backup, "我在呢，刚打了个喷嚏，你那边今天冷不冷。");
    await running;
  });

  const row = lastProactive(app.store.getThread(AGENT).messages);
  assert.ok(row, "降下来之后这一轮还是要开口，不能整轮哑掉");
  assert.match(String(row.text ?? ""), /刚打了个喷嚏/);
  assert.equal(row.proactive, true);
});