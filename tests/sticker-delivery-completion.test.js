/**
 * 自制表情的完成可见度（2026-12-06）。
 *
 * 她要求：图真的到了就得有一句交代，不能只丢一张图；但也不许复述上一轮那句承诺。
 * 这里钉三件事：
 *   1. 送到时一定有话，且不是把上一轮的话再发一遍；
 *   2. 提示词里能拿到「还在后台做 / 刚送到 / 没做出来」的进度，且「已发送」要能在窗口里找出那个表情泡；
 *   3. 真的落进聊天才算送到：被专注伙伴拦下时记失败，不记已发送。
 */

import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

import { bootChahuahui, reopenThread } from "./helpers/app-harness.js";
import { dateKey } from "../lib/clock.js";
import {
  STICKER_DELIVERY_FALLBACK,
  stickerCommissionStatusText,
  stickerDeliveryText,
} from "../lib/photo-commission.js";

const HAS_DEV_ROUTE = /const DEV_TOOLS = true;/.test(fs.readFileSync(new URL("../index.js", import.meta.url), "utf8"));
const TICK_OPTIONS = { skip: HAS_DEV_ROUTE ? false : "正式包不含手动主动巡检路由" };
const AGENT = "nova";
const HOUR = 3600_000;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhAAAAABJRU5ErkJggg==", "base64");
const STICKER_PREFIX = "\u0001stk:";
const HER_IMAGE = "img_her_morning_1";
const time = (ms) => new Date(Date.now() + ms).toISOString();

function writeHerImage(dataDir) {
  const dir = path.join(dataDir, "v2", "attachments");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${HER_IMAGE}.bin`), PNG);
  fs.writeFileSync(path.join(dir, `${HER_IMAGE}.json`), JSON.stringify({
    id: HER_IMAGE, agentId: AGENT, name: "早安表情", mimeType: "image/png", size: PNG.length,
    at: time(-3 * HOUR), lastSeenAt: time(-3 * HOUR),
  }));
}

function writeFocus(dataDir) {
  const dir = path.join(dataDir, "v2");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "focus-companion.json"), JSON.stringify({
    active: {
      id: "session-focus", phase: "focus", startedAt: time(0), targetAt: time(HOUR),
      plannedMinutes: 30, companionId: "reader", companionName: "搭子", taskTitle: "读书",
    },
    claims: {}, reminderAt: 0, reminderCount: 0,
  }));
}

async function boot(t, { answer = "今天风有点大，窗子吹得响。", delivery = "", focus = false, owed = true } = {}) {
  const mediaCalls = [];
  const app = await bootChahuahui({ seed(store, ctx) {
    writeHerImage(ctx.dataDir);
    if (focus) writeFocus(ctx.dataDir);
    const far = new Date(Date.now() + 7 * HOUR);
    const clock = (hour) => `${String(hour % 24).padStart(2, "0")}:${String(far.getMinutes()).padStart(2, "0")}`;
    store.setGlobalSettings({
      rhythmProactiveEnabled: true, imageTier: "normal",
      quiet: { start: clock(far.getHours()), end: clock(far.getHours() + 1) },
      weatherEnabled: false, workfeedEnabled: false, rhythmEnabled: false,
      videoShareMaxPerDay: 0,
      globalGate: { minGapMinutes: 0, maxPerDay: 24 },
    });
    store.setPartnerSettings(AGENT, {
      proactiveEnabled: true, tier: "often", imageTier: "normal",
      model: { provider: "test-provider", model: "test-model" }, hobbySeedTryAt: time(0),
      sleep: { shape: 2, start: clock(far.getHours()), hours: 7, nap: { start: clock(far.getHours() + 1), minutes: 20 } },
      voice: { enabled: false }, videoSharingEnabled: false,
    });
    const knowing = store.getKnowing(AGENT);
    store.saveKnowing(AGENT, { ...knowing,
      personality: { surface: { tags: ["俏皮"], signals: [] }, inner: { tags: [], signals: [] } },
      relationship: { ...knowing.relationship,
        familiarity: { ...knowing.relationship.familiarity, turns: 120, activeDays: 50 },
        intimacy: { ...knowing.relationship.intimacy, score: 18 } },
      worldInterests: [{ id: "wi_craft", name: "手作", domains: ["手作"], sources: ["B站"], createdAt: time(0), updatedAt: time(0) }] });
    store.setProactiveState(AGENT, {
      nextDueAt: time(-HOUR), lastSentAt: time(-HOUR),
      interestLearning: { curiosity: { startedAt: time(0), thresholdMs: 7 * 24 * HOUR } },
      topicSeeds: { lastGrowAt: time(0), seeds: [] },
      newsBook: { lastFetchAt: time(0), lastDomainId: "", items: [], history: [] },
      photoMoment: { at: time(-8 * HOUR), day: dateKey(new Date()), count: 4 },
      ...(owed ? { selfStickerErrand: { at: time(-2 * HOUR), said: "给自己做一个" } } : {}),
    });
    store.appendMessage(AGENT, { role: "user", text: "[图片]", at: time(-3 * HOUR), attachment: { id: HER_IMAGE, description: "她早上自己做的早安表情" } });
    store.appendMessage(AGENT, { role: "assistant", text: "这张乖得很", at: time(-3 * HOUR + 1000) });
    const request = ctx.bus.request;
    ctx.bus.request = async (type, payload, ...rest) => {
      if (type === "media:generate-image") { mediaCalls.push(payload); return { tasks: [{ taskId: "sticker_fixture" }] }; }
      return request(type, payload, ...rest);
    };
    ctx.media = { getTask: async () => ({ status: "completed" }), getTaskResources: async () => ({ resources: [{ resource: { kind: "resource", resourceId: "sticker_fixture" } }] }) };
    ctx.resources.read = async () => ({ content: PNG.toString("base64") });
  } });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  if (delivery) app.models.answer((req) => req.systemPrompt?.includes("【自制表情交付配文】"), delivery);
  app.models.answer(() => true, answer);
  app.ctx.models.utility = async () => ({ text: "" });
  const uploaded = await app.request("POST", `/image/reference/${AGENT}`, { json: { image: { data: PNG.toString("base64") } } });
  await app.request("PUT", `/image/reference/${AGENT}`, { json: { referenceId: uploaded.body.reference.history[0].id } });
  const diagnostics = () => fs.readFileSync(path.join(app.dataDir, "v2", "diagnostics.jsonl"), "utf8")
    .trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const commissions = () => {
    const file = path.join(app.dataDir, "v2", "partners", AGENT, "photo-commissions.json");
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  };
  const errand = () => JSON.parse(fs.readFileSync(path.join(app.dataDir, "v2", "state.json"), "utf8")).runtime.partners[AGENT].selfStickerErrand ?? null;
  const tick = async (randomValue = 0.99) => {
    const random = Math.random;
    Math.random = () => randomValue;
    try { return await app.request("POST", "/proactive/tick", { json: {} }); }
    finally { Math.random = random; }
  };
  return { ...app, mediaCalls, diagnostics, commissions, errand, tick };
}

async function waitFor(fn, what, deadlineMs = 8000) {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    const hit = fn();
    if (hit) return hit;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`等待${what}超时`);
}

test("送到时一定有话，且不是把上一轮的话再发一遍", () => {
  assert.equal(STICKER_DELIVERY_FALLBACK, "我那张弄好了，给你看");
  // 一个字都没写：这一句就是唯一的交代。
  assert.equal(stickerDeliveryText(""), STICKER_DELIVERY_FALLBACK);
  // 答应过：补一句短而真的，不复述开场白，也不替她断定「跟说的一样」。
  assert.equal(stickerDeliveryText("我这就去弄，弄好了给你看"), "我那张表情做好了，你看看像不像。");
  // 只是闲聊：不硬凑（调用点会补一句最短的）。
  assert.equal(stickerDeliveryText("今天天气还行"), "");
});

test("完成进度：还在后台做 / 没做出来 / 已发送要能在窗口里找出表情泡", () => {
  const rows = [
    { id: "a", status: "pending", sticker: { path: "ref.bin" } },
    { id: "b", status: "failed", sticker: { path: "ref.bin" } },
    { id: "c", status: "sent", attachmentId: "img_1", sticker: { path: "ref.bin" } },
    { id: "d", status: "sent", attachmentId: "img_2", sticker: { path: "ref.bin" } },
  ];
  const text = stickerCommissionStatusText(rows, { visibleStickerIds: new Set(["img_1"]), limit: 4 });
  assert.match(text, /【自制表情的进度】/);
  assert.match(text, /还在后台做/);
  assert.match(text, /没做出来/);
  assert.match(text, /刚送到/);
  assert.match(text, /当前聊天窗口里没找到/);
  // 不是自制表情的单不算；空账本安静。
  assert.equal(stickerCommissionStatusText([{ id: "e", status: "pending", prompt: "普通照片" }]), "");
  assert.equal(stickerCommissionStatusText([], {}), "");
});

test("完成进度只认最近几张，不把整本账都塞进提示词", () => {
  const rows = Array.from({ length: 6 }, (_, index) => ({ id: `s${index}`, status: "pending", sticker: { path: "ref.bin" } }));
  const text = stickerCommissionStatusText(rows, { limit: 3 });
  assert.equal((text.match(/还在后台做/g) || []).length, 3);
});

test("完成进度不把老单子翻出来", () => {
  const old = { id: "old", status: "sent", attachmentId: "img_old", sticker: { path: "ref.bin" }, createdAt: new Date(Date.now() - 3 * 24 * 3600_000).toISOString() };
  assert.equal(stickerCommissionStatusText([old], {}), "");
  const fresh = { ...old, id: "fresh", createdAt: new Date().toISOString() };
  assert.match(stickerCommissionStatusText([fresh], {}), /已发送/);
});

test("闲聊那一轮做出来的表情，送到时也照样有一句交代", TICK_OPTIONS, async (t) => {
  // 模型这轮只说了一句跟表情无关的闲话：交付那一头不能因为没找到承诺就一声不响。
  const app = await boot(t, { answer: "今天天气还行" });
  await app.tick(0.99);
  const delivered = await waitFor(
    () => reopenThread(app.dataDir, AGENT).find((item) => item.role === "assistant"
      && (item.bubbles ?? []).some((piece) => String(piece).startsWith(STICKER_PREFIX))),
    "伙伴那条自制表情",
  );
  assert.equal(delivered.text, STICKER_DELIVERY_FALLBACK, "图到了必须有一句交代");
  assert.doesNotMatch(String(delivered.text), /今天天气还行/, "也不许把上一轮的闲话再发一遍");
  assert.equal(delivered.attachment, undefined, "表情当气泡发，不挂附件");
});

test("图完成后让伙伴另写一句，配文和表情一起发", TICK_OPTIONS, async (t) => {
  const text = "交差咯，给你看看我这版。";
  const app = await boot(t, { answer: "还没做完呢，等我一哈。", delivery: text });
  await app.tick(0.99);
  const delivered = await waitFor(() => reopenThread(app.dataDir, AGENT).find((row) => row.bubbles?.some((piece) => piece.startsWith(STICKER_PREFIX))), "带配文的成品");
  assert.equal(delivered.text, text);
  assert.equal(delivered.bubbles[0], text);
  const drafts = app.models.calls.filter(({ request }) => request.systemPrompt?.includes("【自制表情交付配文】"));
  assert.equal(drafts.length, 1);
  assert.match(drafts[0].request.messages[0].content, /已经生成/);
});

test("提示词里带上自制表情的进度：还在后台做", async (t) => {
  const app = await boot(t, { answer: "嗯" });
  app.store.savePhotoCommissions(AGENT, [{
    id: "commission_test_1", status: "pending", prompt: "照着她那张做个早安表情", self: true,
    caption: "我这就去弄", createdAt: new Date().toISOString(),
    sticker: { path: "ref.bin", title: "早安表情" },
  }]);
  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "你今天干嘛了", watching: true, clientMessageId: "sticker_status_00001" } });
  const call = await app.models.waitForCallWhere(
    (req) => String(req.systemPrompt ?? "").includes("【自制表情的进度】"),
    "带自制表情进度的提示词",
  );
  assert.match(String(call.request.systemPrompt), /还在后台做/);
});

test("被专注伙伴拦下：记失败，不记已发送", async (t) => {
  const app = await boot(t, { focus: true, answer: "我这就去弄，弄好了给你看。" });
  await app.request("POST", "/turns", {
    json: { agentId: AGENT, text: "不忙啦，你弄好了不？那俩表情包？", watching: true, clientMessageId: "sticker_focus_000001" },
  });
  await waitFor(() => app.commissions().find((row) => row.status === "failed"), "委托记成失败");
  const [row] = app.commissions();
  assert.equal(row.status, "failed", "没落进聊天就不算送到");
  assert.equal(row.attachmentId, undefined, "失败的那单不该挂已发送的附件号");
  const errandState = app.errand();
  assert.equal(errandState?.tries, 1, "没送到也算试过一次，别一直挂着");
  assert.equal(
    reopenThread(app.dataDir, AGENT).some((item) => (item.bubbles ?? []).some((piece) => String(piece).startsWith(STICKER_PREFIX))),
    false,
    "被拦下的那条表情不该出现在聊天里",
  );
});
