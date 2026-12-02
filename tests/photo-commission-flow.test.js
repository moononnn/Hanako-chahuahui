/**
 * 生图委托（2026-11-27）：这一轮不等图，图在后台拍，拍好了再单独发一条。
 *
 * 这一轮钉住：
 * 1. 模型写了生图标记时，这条回复立刻发出去，不带图、也不带标记。
 * 2. 委托登记在案，后台真的去拍一次（只拍一次，不重复付费）。
 * 3. 拍好之后，另起一条消息把图送到，而不是塞回原来那条。
 * 4. 模型这一轮写了「给你看看」这种空头承诺时，替她换成一句实话。
 */

import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

import { bootChahuahui, reopenThread } from "./helpers/app-harness.js";

const AGENT = "nova";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhAAAAABJRU5ErkJggg==", "base64");

async function boot(t, { answer = '[生图:{"prompt":"窗边的一杯咖啡，不出现人物","self":false}]', always = false } = {}) {
  const mediaCalls = [];
  const app = await bootChahuahui({ seed(store, ctx) {
    store.setGlobalSettings({ imageTier: "more" });
    store.setPartnerSettings(AGENT, { imageTier: "less" });
    const original = ctx.bus.request;
    ctx.bus.request = async (method, payload, ...rest) => {
      if (method === "media:generate-image") { mediaCalls.push(payload); return { tasks: [{ taskId: "task_photo" }] }; }
      return original(method, payload, ...rest);
    };
    ctx.media = {
      getTask: async () => ({ status: "completed" }),
      getTaskResources: async () => ({ resources: [{ resource: { kind: "resource", resourceId: "test_photo" } }] }),
    };
    ctx.resources.read = async () => ({ content: PNG.toString("base64") });
  } });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  app.models.answer(req => (always ? true : /【聊天照片】/.test(String(req.systemPrompt))), answer);
  const diagnostics = () => fs.readFileSync(path.join(app.dataDir, "v2", "diagnostics.jsonl"), "utf8")
    .trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const commissions = () => JSON.parse(fs.readFileSync(path.join(app.dataDir, "v2", "partners", AGENT, "photo-commissions.json"), "utf8"));
  return { ...app, mediaCalls, diagnostics, commissions };
}

async function waitFor(predicate, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = predicate();
    if (hit) return hit;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return null;
}

test("模型写了生图标记：这一轮先回话，图在后台拍完再单独发一条", async t => {
  const app = await boot(t);
  const started = await app.request("POST", "/turns", { json: { agentId: AGENT, text: "给我看看你手边的咖啡", watching: true, clientMessageId: "commission_001" } });
  assert.equal(started.body.ok, true);

  // 第一条回复：不带图。
  const first = await waitFor(() => reopenThread(app.dataDir, AGENT).find((row) => row.role === "assistant"));
  assert.ok(first, "这一轮应当先有回复");
  assert.equal(first.attachment, undefined, "这一轮不等图，消息上不该挂着附件");

  // 后台真的去拍了一次。
  assert.ok(await waitFor(() => app.mediaCalls.length > 0), "后台应当真的提交一次生图");
  assert.equal(app.mediaCalls.length, 1, "只拍一次，不重复付费");

  // 拍好之后，另起一条消息把图送到。
  const withPhoto = await waitFor(() => reopenThread(app.dataDir, AGENT).find((row) => row.role === "assistant" && row.attachment?.id));
  assert.ok(withPhoto, "图应当作为另一条消息送到");
  assert.notEqual(withPhoto.id, first.id, "图不是塞回原来那条里的");
  // 2026-12-02 实机：带图那条下面多挂了一个空气泡，因为把 [图片] 也当一个气泡推进去了。
  // 有配文时图就是这条的附件，不该再占一个气泡。
  assert.deepEqual(withPhoto.bubbles, [String(withPhoto.text ?? "")], "有配文时不该多出一个 [图片] 气泡");
  assert.equal((await app.request("GET", `/attachment/${AGENT}/${withPhoto.attachment.id}`)).status, 200);

  const rows = app.commissions();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "sent");
  assert.equal(rows[0].attachmentId, withPhoto.attachment.id);

  const events = app.diagnostics().map((row) => row.event);
  assert.ok(events.includes("photo.commission.opened"));
  assert.ok(events.includes("photo.commission.delivered"));
});

test("空头承诺不发给用户：换成一句实话，图随后自己来", async t => {
  const app = await boot(t, { answer: '给你看看[生图:{"prompt":"窗边的一杯咖啡","self":false}]' });
  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "给我看看你手边的咖啡", watching: true, clientMessageId: "commission_002" } });
  const first = await waitFor(() => reopenThread(app.dataDir, AGENT).find((row) => row.role === "assistant"));
  assert.ok(first);
  assert.doesNotMatch(String(first.text ?? ""), /给你看看/, "空头承诺不能单独发出去");
  assert.match(String(first.text ?? ""), /我去拍一张|等会儿/);
  const withPhoto = await waitFor(() => reopenThread(app.dataDir, AGENT).find((row) => row.role === "assistant" && row.attachment?.id));
  assert.ok(withPhoto, "图随后自己来");
  assert.match(String(withPhoto.text ?? ""), /拍好了|给你看看/);
});

test("候选式拍图：她只挑编号，画面由系统按候选表补齐", async t => {
  const app = await boot(t, { answer: '[生图:{"pick":1}]' });
  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "我手边这杯咖啡都凉了，你手边呢", watching: true, clientMessageId: "candidate_001" } });
  assert.ok(await waitFor(() => app.mediaCalls.length > 0), "挑了编号就应当真的去拍");
  const prompt = String(app.mediaCalls[0]?.input?.prompt ?? "");
  assert.match(prompt, /咖啡/, "画面应当来自候选表");
  const system = String(app.models.replyCalls()[0]?.request?.systemPrompt ?? "");
  assert.match(system, /此刻能拍/, "候选清单应当出现在提示词里");
  assert.match(system, /"pick":编号/);
});

test("发图窗口：这一轮话题没东西可拍，就整段不给生图机会；她若自己要发，仍照发", async t => {
  const app = await boot(t, { always: true, answer: '哈哈哈[生图:{"prompt":"随手一拍","self":false}]' });
  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "哈哈哈笑死我了", watching: true, clientMessageId: "window_001" } });
  const first = await waitFor(() => reopenThread(app.dataDir, AGENT).find((row) => row.role === "assistant"));
  assert.ok(first, "不开窗的轮次也照常回话");
  const system = String(app.models.replyCalls()[0]?.request?.systemPrompt ?? "");
  assert.doesNotMatch(system, /【聊天照片】/, "不开窗的轮次不给她发图的机会");
  assert.doesNotMatch(system, /此刻能拍/, "不开窗就不摆候选");
  assert.ok(await waitFor(() => app.mediaCalls.length > 0), "她自己要发，就照发（自主性留着）");
});
