import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { bootChahuahui } from "./helpers/app-harness.js";
import { PROFILE_SYSTEM, SEGMENT_SYSTEM } from "../lib/summarize.js";
import { createStore } from "../lib/store.js";
import { AsyncLocalStorage } from "node:async_hooks";

const PROFILE = "你喜欢在院子里种薄荷，我们约好一起照看它。";
const entryUrl = process.env.CHAHUHUI_TEST_ENTRY ? pathToFileURL(process.env.CHAHUHUI_TEST_ENTRY) : undefined;
async function setup(t, seedExtra = () => {}) {
  let utilityCalls = 0;
  const app = await bootChahuahui({ entryUrl, seed(store, ctx) {
    store.setGlobalSettings({ proactiveEnabled: false });
    // 记忆整理只认「伙伴指定 / 全局 / 伙伴在Hana里的默认」，默认给这位伙伴指定一条。
    store.setPartnerSettings("nova", { model: { provider: "test-provider", model: "test-model" } });
    store.appendMessage("nova", { id: "u", role: "user", text: "我们一起照看院子里的薄荷吧" });
    store.appendMessage("nova", { id: "a", role: "assistant", text: "好，记得浇水", repliedTo: "u" });
    ctx.models.utility = async () => { utilityCalls++; throw new Error("shared utility must not be used"); };
    seedExtra(store, ctx);
  } });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  return { ...app, utilityCalls: () => utilityCalls };
}
function answerNormally(app) {
  app.models.answer((request) => request.systemPrompt === PROFILE_SYSTEM, PROFILE);
  app.models.answer(() => true, "[]");
}
const tidy = (app) => app.request("POST", "/memory/nova/tidy", { json: {} });
/** 清掉伙伴单独指定的模型（记忆整理改看全局和伙伴在Hana里的默认）。 */
function clearPartnerModel(store) {
  store.setPartnerSettings("nova", { model: null });
}

test("记忆整理跟随伙伴显式聊天模型，画像和话题均不调用共享工具模型", async (t) => {
  const app = await setup(t, (store, ctx) => {
    store.setPartnerSettings("nova", { model: { provider: "partner-provider", model: "partner-model" } });
    store.setGlobalSettings({ model: { provider: "global-provider", model: "global-model" } });
    ctx.models.list = async () => ({ models: [
      { provider: "test-provider", model: "test-model", isCurrent: true },
      { provider: "global-provider", model: "global-model" },
      { provider: "partner-provider", model: "partner-model" },
    ] });
  });
  answerNormally(app);
  const response = await tidy(app);
  assert.equal(response.body.profile.updated, true);
  assert.equal(response.body.topics.extracted, true);
  assert.equal(app.store.readMemory("nova").profile.text, PROFILE);
  assert.equal(app.utilityCalls(), 0);
  assert.equal(app.models.calls.length, 2);
  for (const { request } of app.models.calls) {
    assert.equal(request.provider, "partner-provider");
    assert.equal(request.model, "partner-model");
    assert.ok(request.maxTokens >= 8192, "短正文也要给思考和正文留足总预算");
  }
});

test("未单独选模时，记忆沿用同一伙伴的Hana默认模型", async (t) => {
  const app = await setup(t, (_store, ctx) => {
    clearPartnerModel(_store);    const original = ctx.bus.request;
    ctx.bus.request = async (type, payload) => type === "agent:profile"
      ? { agent: { id: "nova", name: "小花" }, profile: { models: { chat: { provider: "agent-provider", model: "agent-model" } } } }
      : original(type, payload);
    ctx.models.list = async () => ({ models: [
      { provider: "test-provider", model: "test-model", isCurrent: true },
      { provider: "agent-provider", model: "agent-model" },
    ] });
  });
  answerNormally(app);
  const response = await tidy(app);
  assert.equal(response.body.profile.updated, true);
  assert.equal(app.models.calls[0].request.provider, "agent-provider");
  assert.equal(app.models.calls[0].request.model, "agent-model");
  assert.equal(app.utilityCalls(), 0);
});

test("延后任务继承的旧工具凭证不进入记忆模型服务", async (t) => {
  const invocation = new AsyncLocalStorage();
  const app = await setup(t);
  const original = app.ctx.models.stream;
  app.ctx.models.stream = async (request) => {
    if (invocation.getStore()?.expired) {
      const error = new Error("App invocation expired or belongs to another App");
      error.code = "APP_CALL_TOKEN_INVALID";
      throw error;
    }
    return original(request);
  };
  answerNormally(app);
  const token = { expired: false };
  const pending = new Promise((resolve, reject) => invocation.run(token, () => {
    setTimeout(() => tidy(app).then(resolve, reject), 0);
  }));
  token.expired = true;
  const response = await pending;
  assert.equal(response.body.profile.updated, true);
  assert.equal(response.body.topics.extracted, true);
  assert.equal(app.utilityCalls(), 0);
  assert.equal(app.serviceCalls.length, 2);
  assert.ok(app.serviceCalls.every((call) => call.type === "app:chahuahui/memory-generate" && call.options.timeout === 180_000));
});

test("记忆生成服务拒绝外部调用身份，不发模型请求", async (t) => {
  const app = await setup(t);
  const service = app.serviceHandlers.get("memory-generate");
  assert.equal(typeof service, "function");
  await assert.rejects(service({}, { callerAppId: "other-app", signal: new AbortController().signal }), /仅供本应用/);
  assert.equal(app.models.calls.length, 0);
  assert.equal(app.utilityCalls(), 0);
});

for (const kind of ["error", "unfinished"]) {
  test(`记忆流${kind}时拒绝非空半截，画像和话题水位不推进`, async (t) => {
    const app = await setup(t, (store, ctx) => {
      store.setProfile("nova", "你喜欢薄荷，这是已有的稳定档案。");
      ctx.models.stream = async () => new Response([
        JSON.stringify({ type: "text-delta", delta: PROFILE }),
        ...(kind === "error" ? [JSON.stringify({ type: "error", code: "APP_MODEL_PROVIDER_ERROR", message: "test failure" })] : []),
      ].join("\n"));
    });
    const before = app.store.readMemory("nova").profile;
    const response = await tidy(app);
    assert.equal(response.body.profile.updated, false);
    assert.equal(response.body.topics.extracted, false);
    assert.deepEqual(app.store.readMemory("nova").profile, before);
    assert.equal(createStore(app.dataDir).getPartnerSettings("nova").profileRefreshedAt ?? null, null);
    assert.equal(app.store.getTopicBook("nova").extractedThroughId ?? null, null);
    assert.equal(app.utilityCalls(), 0);
  });
}

test("画像等待期间来源变化，旧结果不落盘且不推进刷新时间", async (t) => {
  const app = await setup(t);
  app.models.answer((request) => request.systemPrompt !== PROFILE_SYSTEM, "[]");
  const pending = tidy(app);
  const call = await app.models.waitForCallWhere((request) => request.systemPrompt === PROFILE_SYSTEM, "画像");
  app.store.patchMessage("nova", "u", { text: "这条材料已经被修订" });
  app.models.release(call, PROFILE);
  const response = await pending;
  assert.equal(response.body.profile.updated, false);
  assert.equal(response.body.profile.reason, "source-changed");
  assert.equal(app.store.readMemory("nova").profile.text, "");
  assert.equal(createStore(app.dataDir).getPartnerSettings("nova").profileRefreshedAt ?? null, null);
});

test("没有可用聊天模型时保留空画像，不回退共享工具模型", async (t) => {
  const app = await setup(t, (_store, ctx) => { ctx.models.list = async () => ({ models: [] }); });
  const response = await tidy(app);
  assert.equal(response.body.profile.updated, false);
  assert.equal(response.body.topics.extracted, false);
  assert.equal(app.store.readMemory("nova").profile.text, "");
  assert.equal(app.models.calls.length, 0);
  assert.equal(app.utilityCalls(), 0);
});

test("目录里只有宿主当前焦点模型时，记忆整理不落到它身上", async (t) => {
  const app = await setup(t, (store, ctx) => {
    clearPartnerModel(store);
    ctx.models.list = async () => ({ models: [
      { provider: "host-provider", model: "host-focus-model", isCurrent: true },
    ] });
  });
  answerNormally(app);
  const response = await tidy(app);
  assert.equal(response.body.profile.updated, false);
  assert.equal(response.body.profile.reason, "no-model");
  assert.equal(response.body.topics.extracted, false);
  assert.equal(app.models.calls.length, 0, "一个字都不该发给焦点模型");
  assert.equal(app.utilityCalls(), 0);
  assert.equal(app.store.readMemory("nova").profile.text, "");
  assert.equal(createStore(app.dataDir).getPartnerSettings("nova").profileRefreshedAt ?? null, null);
  assert.equal(app.store.getTopicBook("nova").extractedThroughId ?? null, null);
});

test("缺模型只停着这位伙伴的后台，不动别的伙伴的正常回复", async (t) => {
  const app = await setup(t, (store, ctx) => {
    clearPartnerModel(store);
    ctx.models.list = async () => ({ models: [
      { provider: "host-provider", model: "host-focus-model", isCurrent: true },
    ] });
  });
  answerNormally(app);
  const response = await tidy(app);
  assert.equal(response.body.profile.updated, false);
  assert.equal(app.models.calls.length, 0);
  assert.equal(app.utilityCalls(), 0);
  assert.equal(app.serviceCalls.length, 0, "没有模型就不该往记忆服务发请求");
});

test("摘要超上限时不落库、不推水位，旧稿留着", async (t) => {  const app = await setup(t, (store) => {
    store.setProfile("nova", "旧档案里的一句话，别被顶掉。");
  });
  app.models.answer((request) => request.systemPrompt === PROFILE_SYSTEM, "长".repeat(1200));
  app.models.answer(() => true, "[]");
  const response = await tidy(app);
  assert.equal(response.body.profile.updated, false);
  assert.equal(response.body.profile.reason, "too-long");
  assert.equal(app.store.readMemory("nova").profile.text, "旧档案里的一句话，别被顶掉。");
  assert.equal(createStore(app.dataDir).getPartnerSettings("nova").profileRefreshedAt ?? null, null);
  assert.equal(response.body.topics.extracted, true, "画像这一趟失败不连累话题本");
  assert.equal(app.utilityCalls(), 0);
});

test("取证请求不会因为一条超长的话变成无限大", async (t) => {
  const app = await setup(t, (store) => {
    store.setPref("nova", { context: { keepMessages: 2, keepChars: 400, rollupMinMessages: 3, keepTurns: 1, rollupEveryTurns: 1, rollupBatchMax: 80 } });
    store.appendMessage("nova", { id: "huge", role: "user", text: "长".repeat(300000) });
    store.appendMessage("nova", { id: "u2", role: "user", text: "第二条" });
    store.appendMessage("nova", { id: "a2", role: "assistant", text: "回一句" });
    store.appendMessage("nova", { id: "u3", role: "user", text: "第三条" });
  });
  app.models.answer((request) => request.systemPrompt === SEGMENT_SYSTEM, "她们聊了薄荷。");
  app.models.answer((request) => request.systemPrompt === PROFILE_SYSTEM, PROFILE);
  app.models.answer(() => true, '{"facts":[],"entries":[]}');
  await tidy(app);
  const factCall = app.serviceCalls.find((call) => String(call.payload?.systemPrompt ?? "").includes("长期条目"));
  assert.ok(factCall, "取证请求该发出去");
  assert.ok(factCall.payload.userText.length < 20000, `取证请求 ${factCall.payload.userText.length} 太大`);
  const segmentCall = app.serviceCalls.find((call) => String(call.payload?.systemPrompt ?? "").includes("滚出最近的上下文"));
  assert.ok(segmentCall, "段落请求该发出去");
  assert.ok(segmentCall.payload.userText.length < 20000, `段落请求 ${segmentCall.payload.userText.length} 太大`);
  assert.equal(app.utilityCalls(), 0);
});

/** 把 keepMessages / rollupMinMessages 压小，几条消息就能凑出一批溢出。 */
const ROLLUP_CONTEXT = {
  keepMessages: 2,
  keepChars: 400,
  rollupMinMessages: 3,
  keepTurns: 1,
  rollupEveryTurns: 1,
  rollupBatchMax: 80,
};

test("旧稿超上限：摘要不落库，水位不动", async (t) => {
  const app = await setup(t, (store) => {
    store.setPref("nova", { context: ROLLUP_CONTEXT });
    store.appendMessage("nova", { id: "m1", role: "user", text: "第一条" });
    store.appendMessage("nova", { id: "m2", role: "assistant", text: "回一句" });
    store.appendMessage("nova", { id: "m3", role: "user", text: "第三条" });
    store.appendMessage("nova", { id: "m4", role: "assistant", text: "再回一句" });
  });
  app.models.answer((request) => request.systemPrompt === SEGMENT_SYSTEM, "长".repeat(400));
  app.models.answer((request) => request.systemPrompt === PROFILE_SYSTEM, PROFILE);
  app.models.answer(() => true, '{"facts":[],"entries":[]}');
  const response = await tidy(app);
  assert.equal(response.body.rolled.rolled, false);
  assert.equal(response.body.rolled.reason, "too-long");
  assert.equal(app.store.getThread("nova").rolledThroughId ?? null, null, "水位不动");
  assert.equal(app.store.readMemory("nova").archive.length, 0, "摘要不落库");
  assert.equal(app.utilityCalls(), 0);
});

test("只覆盖一段前缀：水位只推到真正覆盖的那一条，没覆盖的还留在队里", async (t) => {
  const app = await setup(t, (store) => {
    store.setPref("nova", { context: ROLLUP_CONTEXT });
    for (const id of ["m1", "m2", "m3", "m4", "m5", "m6"]) {
      store.appendMessage("nova", {
        id,
        role: ["m1", "m3", "m5"].includes(id) ? "user" : "assistant",
        text: `${id}${id}${id}`.repeat(500),
      });
    }
  });
  app.models.answer((request) => request.systemPrompt === SEGMENT_SYSTEM, "她们聊了一些事。");
  app.models.answer((request) => request.systemPrompt === PROFILE_SYSTEM, PROFILE);
  app.models.answer(() => true, '{"facts":[],"entries":[]}');
  const response = await tidy(app);
  assert.equal(response.body.rolled.rolled, true, JSON.stringify(response.body.rolled));
  const watermark = app.store.getThread("nova").rolledThroughId ?? null;
  assert.ok(watermark, "水位得往前走");
  assert.notEqual(watermark, "m6", "没被覆盖的消息不许被水位带过去");
  const pendingIds = app.store.pendingMessages("nova").map((row) => row.id);
  assert.ok(pendingIds.includes("m6"), "没覆盖的那条还得留在队里等下一趟");
  const archive = app.store.readMemory("nova").archive;
  assert.equal(archive.length, 1);
  assert.ok(archive[0].count < 6, "摘要只声称覆盖到它真正看到的那几条");
  // 取证请求用的是同一批（被覆盖的）材料。
  const factCall = app.serviceCalls.find((call) => String(call.payload?.systemPrompt ?? "").includes("长期条目"));
  assert.ok(factCall, "取证请求该发出去");
  const material = JSON.parse(factCall.payload.userText).material ?? [];
  assert.equal(material.length, archive[0].count, "取证材料与摘要覆盖的是同一批");
});
