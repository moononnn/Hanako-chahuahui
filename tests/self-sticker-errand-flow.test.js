/**
 * 欠她一张自制表情（2026-12-02）实机链路。
 *
 * 纯逻辑在 self-sticker-errand.test.js；这里要钉的是接线：
 * 她说过「给自己做一个」之后，下一轮主动真的会带着她那张当动作参考去生成，
 * 生成完作为表情发到她那儿，欠条才算还完。
 */

import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

import { bootChahuahui, reopenThread } from "./helpers/app-harness.js";
import { dateKey } from "../lib/clock.js";

const HAS_DEV_ROUTE = /const DEV_TOOLS = true;/.test(fs.readFileSync(new URL("../index.js", import.meta.url), "utf8"));
const OPTIONS = { skip: HAS_DEV_ROUTE ? false : "正式包不含手动主动巡检路由" };
const AGENT = "nova", HOUR = 3600_000;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhAAAAABJRU5ErkJggg==", "base64");
const STICKER_PREFIX = "\u0001stk:";
const PHOTO_SELF = '[生图:{"prompt":"照着她那张早安表情，做个我自己的早安表情","self":true}]';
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

async function boot(t, { owed = true, reference = true, answer = "今天风有点大，窗子吹得响。" } = {}) {
  const mediaCalls = [];
  const app = await bootChahuahui({ seed(store, ctx) {
    writeHerImage(ctx.dataDir);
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
      // 照片主动今天已经满了：这几条用例只看欠条那一路，不让普通生活照掺进来。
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
  app.models.answer(() => true, answer);
  app.ctx.models.utility = async () => ({ text: String("").includes("x") ? "" : '{"decision":"send"}' });
  if (reference) {
    const uploaded = await app.request("POST", `/image/reference/${AGENT}`, { json: { image: { data: PNG.toString("base64") } } });
    await app.request("PUT", `/image/reference/${AGENT}`, { json: { referenceId: uploaded.body.reference.history[0].id } });
  }
  const diagnostics = () => fs.readFileSync(path.join(app.dataDir, "v2", "diagnostics.jsonl"), "utf8")
    .trim().split("\n").map((line) => JSON.parse(line));
  const commissions = () => JSON.parse(fs.readFileSync(path.join(app.dataDir, "v2", "partners", AGENT, "photo-commissions.json"), "utf8"));
  const errandState = () => JSON.parse(fs.readFileSync(path.join(app.dataDir, "v2", "state.json"), "utf8")).runtime.partners[AGENT].selfStickerErrand ?? null;
  const tick = async (randomValue = 0.99) => {
    const random = Math.random;
    Math.random = () => randomValue;
    try { return await app.request("POST", "/proactive/tick", { json: {} }); }
    finally { Math.random = random; }
  };
  return { ...app, mediaCalls, diagnostics, commissions, errand: errandState, tick };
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

test("她说过「给自己做一个」：下一轮主动就带着她那张当动作参考去画", OPTIONS, async (t) => {
  // 模型这轮只说话、不写任何图标记：实机 12:59 就是这样，一张图都没做出去。
  // 她点的这张不该靠模型想起来写标记，系统要自己开工。
  const app = await boot(t, { answer: "我这就去弄，弄好了给你看。" });
  await app.tick(0.99);
  const rows = app.diagnostics();
  assert.ok(rows.some((row) => row.event === "proactive.sticker.errand.ready"), JSON.stringify(rows.slice(-8)));
  // 两张参考：她那张管动作，角色参考照管长相。
  assert.equal(app.mediaCalls.length, 1, "真的调了一次生图");
  const refs = app.mediaCalls[0].input.referenceImages ?? [];
  assert.equal(refs.length, 2, "动作参考 + 角色参考，两张都在");
  const [row] = app.commissions();
  assert.equal(row.sticker.path.endsWith(`${HER_IMAGE}.bin`), true, "动作参考用的就是她那张");
  // 图送到了她那儿：表情气泡，不挂附件。
  const delivered = await waitFor(
    () => reopenThread(app.dataDir, AGENT).find((item) => item.role === "assistant"
      && (item.bubbles ?? []).some((piece) => String(piece).startsWith(STICKER_PREFIX))),
    "伙伴那条自制表情",
  );
  assert.equal(delivered.attachment, undefined, "表情当气泡发，不挂附件");
  assert.equal((delivered.bubbles ?? []).includes("[图片]"), false, "表情不该再挂一个「[图片]」占位");
  assert.ok(String(delivered.text ?? "").trim(), "只发一张图不说话，看着像发错了");
  // 还完了：欠条留做成时间，不再重做。
  const done = app.errand();
  assert.ok(done?.doneAt, "送到才算还完");
});

test("她问一句「弄好了不」：当场就该开工，不再回一句「还没得」", OPTIONS, async (t) => {
  const app = await boot(t);
  const sent = await app.request("POST", "/turns", {
    json: { agentId: AGENT, text: "不忙啦，你弄好了不？那俩表情包？", watching: true, clientMessageId: "errand_000001" },
  });
  assert.equal(sent.status, 200);
  const rows = await waitFor(() => app.diagnostics().filter((row) => row.event === "chat.sticker.self" && row.errand === true), "当场开工的诊断");
  assert.ok(rows, "欠条在、她又来问，就该直接动手");
  await waitFor(() => (app.mediaCalls.length ? app.mediaCalls : null), "生图调用");
  assert.equal(app.mediaCalls.length, 1, "真的调了一次生图");
  const refs = app.mediaCalls[0].input.referenceImages ?? [];
  assert.equal(refs.length, 2, "动作参考 + 角色参考");
  const [row] = app.commissions();
  assert.equal(row.sticker.path.endsWith(`${HER_IMAGE}.bin`), true);
  await waitFor(() => reopenThread(app.dataDir, AGENT).find((item) => item.role === "assistant"
    && (item.bubbles ?? []).some((piece) => String(piece).startsWith(STICKER_PREFIX))), "伙伴那条自制表情");
  await waitFor(() => app.errand()?.doneAt, "欠条还完");
});

test("交给生图服务的最终提示词包含伙伴刚承诺的造型，细节优先于参考图", OPTIONS, async (t) => {
  const app = await boot(t, { answer: "那就定了 歪着戴 帽檐往一边压\n眼睛也别全睁着 就半睁\n我再想想别的" });
  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "那个表情包弄好了不？", watching: true, clientMessageId: "errand_design" } });
  const media = await waitFor(() => app.mediaCalls[0], "带设计的生图调用");
  assert.match(media.input.prompt, /帽檐往一边压/);
  assert.match(media.input.prompt, /半睁/);
  assert.match(media.input.prompt, /优先于两张参考图/);
  assert.doesNotMatch(media.input.prompt, /我再想想别的/);
  assert.equal(media.input.referenceImages.length, 2);
  await waitFor(() => app.errand()?.doneAt, "设计委托确实完成");
});

test("表情设计标记只交给这张表情，画面细节不漏进聊天", OPTIONS, async (t) => {
  const app = await boot(t, { answer: '来，我给它换个感觉。\n[生图:{"prompt":"双手比心，脸颊加两个浅蓝星点","self":true}]' });
  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "表情包做出来了嘛？", watching: true, clientMessageId: "errand_design_tag" } });
  const media = await waitFor(() => app.mediaCalls[0], "接收设计标记的生图调用");
  assert.match(media.input.prompt, /双手比心，脸颊加两个浅蓝星点/);
  assert.equal(media.input.referenceImages.length, 2);
  await waitFor(() => app.errand()?.doneAt, "设计委托完成");
  assert.equal(app.mediaCalls.length, 1);
  assert.ok(reopenThread(app.dataDir, AGENT).every((row) => !String(row.text).includes("[生图:")));
});

test("聊过去很多句之后，欠条仍能找回当初那张参考", OPTIONS, async (t) => {
  const app = await boot(t);
  // 把她的图挤出「最近 12 条」：实机 20:18 就是撞在这里——图还在盘上，窗口早滑过去了。
  for (let i = 0; i < 20; i += 1) {
    app.store.appendMessage(AGENT, { role: i % 2 === 0 ? "user" : "assistant", text: `闲聊第${i}句`, at: time(-60_000 * (20 - i)) });
  }
  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "你现在再试试作图？", watching: true, clientMessageId: "errand_000002" } });
  await waitFor(() => (app.mediaCalls.length ? app.mediaCalls : null), "生图调用");
  assert.equal(app.mediaCalls.length, 1);
  const refs = app.mediaCalls[0].input.referenceImages ?? [];
  assert.equal(refs.length, 2, "动作参考还是她那张，不是后来聊出来的别的东西");
  assert.equal(String(refs[0]?.path ?? "").endsWith(`${HER_IMAGE}.bin`), true);
});

test("没记欠条就不该凭空做表情", OPTIONS, async (t) => {
  const app = await boot(t, { owed: false });
  await app.tick(0.99);
  assert.equal(app.mediaCalls.length, 0, "她没要过，这一轮不该生出表情");
  assert.equal(app.diagnostics().some((row) => row.event === "proactive.sticker.errand.ready"), false);
});

test("手上没有动作参考就不硬画：欠条留着，不扣额度", OPTIONS, async (t) => {
  const app = await boot(t);
  // 把她那张图从盘上拿掉：参考没了。
  fs.rmSync(path.join(app.dataDir, "v2", "attachments", `${HER_IMAGE}.bin`), { force: true });
  await app.tick(0.99);
  assert.equal(app.mediaCalls.length, 0, "没有动作参考就不生成");
  assert.equal(app.diagnostics().some((row) => row.event === "proactive.sticker.errand.ready"), false);
  assert.equal(app.errand()?.doneAt ?? "", "", "欠条还欠着，等下次");
});