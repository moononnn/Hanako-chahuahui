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

async function boot(t, { answer = '刚冲了杯咖啡[生图:{"prompt":"窗边的一杯咖啡，不出现人物","self":false}]', caption = "就这个样子，阴沉沉的", always = false, failMedia = false } = {}) {
  const mediaCalls = [];
  const app = await bootChahuahui({ seed(store, ctx) {
    store.setGlobalSettings({ imageTier: "more" });
    store.setPartnerSettings(AGENT, { imageTier: "less" });
    const original = ctx.bus.request;
    ctx.bus.request = async (method, payload, ...rest) => {
      if (method === "media:generate-image") {
        mediaCalls.push(payload);
        // 额度打满时宿主就是这个反应：提交即失败，一张都拿不到（2026-12-06 实机 429）。
        if (failMedia) throw new Error("API error 429: The usage limit has been reached");
        return { tasks: [{ taskId: "task_photo" }] };
      }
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
  // 图送到时要它自己配一句（2026-12-09）。不配这一条，它就干等超时走兜底，每个用例白等六秒。
  app.models.answer(req => /【照片配文】/.test(String(req.systemPrompt)), caption);
  const diagnostics = () => fs.readFileSync(path.join(app.dataDir, "v2", "diagnostics.jsonl"), "utf8")
    .trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const commissions = () => JSON.parse(fs.readFileSync(path.join(app.dataDir, "v2", "partners", AGENT, "photo-commissions.json"), "utf8"));
  return { ...app, mediaCalls, diagnostics, commissions };
}

async function waitFor(predicate, timeoutMs = 8000) {  const deadline = Date.now() + timeoutMs;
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
  // 一条消息只该有一个气泡：有配文时图就是它的附件，没配文才用 [图片] 占位。
  // 2026-12-09：图到了得有话（她嫌只丢一张图没礼貌），所以这里轮到该有配文。
  assert.equal(String(withPhoto.text ?? ""), "就这个样子，阴沉沉的", "图到了得接一句自己的话");
  assert.doesNotMatch(String(withPhoto.text ?? ""), /拍好了|给你看看/, "不是写死的交代台词");
  assert.deepEqual(withPhoto.bubbles, ["就这个样子，阴沉沉的"], "配文和图合成一条，不多出一个空泡");
  assert.equal((await app.request("GET", `/attachment/${AGENT}/${withPhoto.attachment.id}`)).status, 200);

  const rows = app.commissions();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "sent");
  assert.equal(rows[0].attachmentId, withPhoto.attachment.id);

  const events = app.diagnostics().map((row) => row.event);
  assert.ok(events.includes("photo.commission.opened"));
  assert.ok(events.includes("photo.commission.delivered"));
});

test("它说的话不再被换掉：写了什么就发什么，图随后自己来（2026-12-03）", async t => {
  // 以前这一步会把「给你看看」整句替成写死的「我去拍一张，等会儿发你哈～」，
  // 图到了又是写死的「拍好了，给你看看～」。她连着几轮撞见一模一样的两句，点出来了。
  const app = await boot(t, { answer: '给你看看[生图:{"prompt":"窗边的一杯咖啡","self":false}]' });
  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "给我看看你手边的咖啡", watching: true, clientMessageId: "commission_002" } });
  const first = await waitFor(() => reopenThread(app.dataDir, AGENT).find((row) => row.role === "assistant"));
  assert.ok(first);
  assert.match(String(first.text ?? ""), /给你看看/, "原话照发，不再替换成系统台词");
  assert.doesNotMatch(String(first.text ?? ""), /我去拍一张/, "不许再冒出那句写死的");
  const withPhoto = await waitFor(() => reopenThread(app.dataDir, AGENT).find((row) => row.role === "assistant" && row.attachment?.id));
  assert.ok(withPhoto, "图随后自己来");
  assert.doesNotMatch(String(withPhoto.text ?? ""), /拍好了|给你看看/, "不补「拍好了」那种写死的话");
  assert.equal(String(withPhoto.text ?? ""), "就这个样子，阴沉沉的", "但图到了得有自己的话（2026-12-09）");
});

test("只写了标记、一个字没写：不硬塞台词，图随后单独到（2026-12-03）", async t => {
  const app = await boot(t, { answer: '[生图:{"prompt":"窗边的一杯咖啡","self":false}]' });
  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "给我看看你手边的咖啡", watching: true, clientMessageId: "commission_003" } });
  const withPhoto = await waitFor(() => reopenThread(app.dataDir, AGENT).find((row) => row.role === "assistant" && row.attachment?.id));
  assert.ok(withPhoto, "图还是要送到");
  const words = reopenThread(app.dataDir, AGENT).filter((row) => row.role === "assistant" && !row.attachment?.id);
  assert.equal(words.length, 0, "这一轮没有别的话，就不该冒出一句台词");
  assert.ok(app.diagnostics().some((row) => row.event === "chat.image.only"), "要说清这一轮是只发图");
});

test("她想看图，池里有对得上话题的照片：直接发那张，不再花额度（2026-12-06）", async t => {
  const app = await boot(t, { answer: '咖啡我这儿也有一张[生图:{"prompt":"窗边的一杯咖啡，不出现人物","self":false}]' });
  const stockId = "img_stock_coffee";
  const dir = path.join(app.dataDir, "v2", "attachments");
  fs.mkdirSync(dir, { recursive: true });
  const at = new Date(Date.now() - 2 * 3600_000).toISOString();
  fs.writeFileSync(path.join(dir, `${stockId}.bin`), PNG);
  fs.writeFileSync(path.join(dir, `${stockId}.json`), JSON.stringify({
    id: stockId, agentId: AGENT, name: "聊天照片", mimeType: "image/png", size: PNG.length,
    at, hash: "hash_stock_coffee", lastSeenAt: at, occurrences: 1, pendingDraft: true,
    title: "伙伴分享的照片", description: "窗边一杯热黄汤的咖啡，杯口带点嬭",
  }));
  app.store.savePendingShares(AGENT, [{
    id: "pending_coffee", kind: "photo", attachmentId: stockId, title: "窗边刷手机",
    description: "窗边一杯热黄汤的咖啡", visual: "窗边一杯热黄汤的咖啡",
    sourceKind: "cited", city: "成都", createdAt: at,
  }]);

  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "你手边那杯咖啡还在不", watching: true, clientMessageId: "stock_003" } });
  const withPhoto = await waitFor(() => reopenThread(app.dataDir, AGENT).find((row) => row.role === "assistant" && row.attachment?.id));
  assert.ok(withPhoto, "图得给出来 | " + app.diagnostics().map((row) => `${row.event}${row.reason ? ":" + row.reason : ""}`).join(", ") + ` | media=${app.mediaCalls.length} pool=${app.store.getPendingShares(AGENT).length}`);
  assert.equal(withPhoto.attachment?.id, stockId, "发的是池里那张");
  assert.equal(app.mediaCalls.length, 0, "池里有对的就不花额度重画");
  assert.deepEqual(app.store.getPendingShares(AGENT), [], "发出去就出池子");
  assert.equal(app.diagnostics().some((row) => row.event === "chat.image.stock.used"), true);
});

test("她要看图，但池里没有对得上话题的：照旧去拍，不拿不相干的顶（2026-12-06）", async t => {
  const app = await boot(t, { answer: '咖啡我这儿也有一张[生图:{"prompt":"窗边的一杯咖啡","self":false}]' });
  const stockId = "img_stock_offtopic";
  const dir = path.join(app.dataDir, "v2", "attachments");
  fs.mkdirSync(dir, { recursive: true });
  const at = new Date(Date.now() - 2 * 3600_000).toISOString();
  fs.writeFileSync(path.join(dir, `${stockId}.bin`), PNG);
  fs.writeFileSync(path.join(dir, `${stockId}.json`), JSON.stringify({
    id: stockId, agentId: AGENT, name: "图片", mimeType: "image/png", size: PNG.length,
    at, hash: "hash_stock_offtopic", lastSeenAt: at, occurrences: 1, pendingDraft: true, description: "片场里一张宣传海报",
  }));
  app.store.savePendingShares(AGENT, [{
    id: "pending_offtopic", kind: "photo", attachmentId: stockId, title: "冯绍峰新电影口碑崩了",
    description: "片场里张宣传海报", sourceKind: "cited", city: "成都", createdAt: at,
  }]);

  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "你手边那杯咖啡还在不", watching: true, clientMessageId: "stock_004" } });
  assert.ok(await waitFor(() => app.mediaCalls.length > 0), "对不上题就照旧去拍");
  assert.equal(app.store.getPendingShares(AGENT).length, 1, "不相干的那张不准动");
  assert.equal(app.diagnostics().some((row) => row.event === "chat.image.stock.used"), false);
});

test("生图这条路断了：手里备着照片就先垫一张，不让她干等（2026-12-06）", async t => {
  // 实机连着两晚：那条写着「给你看一眼」，后台一张都拍不出来，那边就一直等。
  const app = await boot(t, { failMedia: true, answer: '刚翻到一张成都的街景[生图:{"prompt":"成都雨后的老街，青石板反着光","self":false}]' });
  // 池里早上就备了一张（同城、城市插画）。
  const stockId = "img_stock_chengdu";
  const dir = path.join(app.dataDir, "v2", "attachments");
  fs.mkdirSync(dir, { recursive: true });
  const at = new Date(Date.now() - 3 * 3600_000).toISOString();
  fs.writeFileSync(path.join(dir, `${stockId}.bin`), PNG);
  fs.writeFileSync(path.join(dir, `${stockId}.json`), JSON.stringify({
    id: stockId, agentId: AGENT, name: "城市插画", mimeType: "image/png", size: PNG.length,
    at, hash: "hash_stock_fixture", lastSeenAt: at, occurrences: 1, pendingDraft: true,
    title: "伙伴分享的照片", description: "成都雨后的老街，青石板反着光",
  }));
  app.store.savePendingShares(AGENT, [{
    id: "pending_fixture", kind: "photo", attachmentId: stockId, title: "街道动态", description: "成都雨后的老街，青石板反着光",
    sourceKind: "city-illustration", city: "成都市", cityCode: "510104", createdAt: at,
  }]);

  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "给我看看你手边那张街景", watching: true, clientMessageId: "stock_001" } });
  assert.ok(await waitFor(() => app.mediaCalls.length > 0), "先照旧去拍一次 | " + app.diagnostics().map((row) => `${row.event}${row.reason ? ":" + row.reason : ""}`).join(", "));
  const withPhoto = await waitFor(() => reopenThread(app.dataDir, AGENT).find((row) => row.role === "assistant" && row.attachment?.id));
  assert.ok(withPhoto, "拍不出来也得把图给出去");
  assert.equal(withPhoto.attachment?.id, stockId, "挂的是池里那张");
  assert.match(String(withPhoto.attachment?.description ?? ""), /青石板/, "描述用那张图自己的，不拿拍摄意图充数");
  assert.deepEqual(app.store.getPendingShares(AGENT), [], "发出去就出池子");
  assert.equal(app.diagnostics().some((row) => row.event === "photo.commission.stock.used"), true);
  assert.equal(app.diagnostics().some((row) => row.event === "photo.commission.stock.sent"), true);
  const rows = app.commissions();
  assert.equal(rows[0]?.status, "sent", "委托算送到了，不再挂失败");
});

test("她催图、模型没写标记：系统自己从池里拿一张发，不让她跑第四趟（2026-12-06）", async t => {
  // 实机：她连问三次「还是没收到」，模型干脆不提图了，只剩一句「我发不出去」。
  const app = await boot(t, { always: true, answer: "再试一次嘛 还是空着回来了\n要不你给个话头 我形容给你听" });
  const stockId = "img_stock_asked";
  const dir = path.join(app.dataDir, "v2", "attachments");
  fs.mkdirSync(dir, { recursive: true });
  const at = new Date(Date.now() - 3600_000).toISOString();
  fs.writeFileSync(path.join(dir, `${stockId}.bin`), PNG);
  fs.writeFileSync(path.join(dir, `${stockId}.json`), JSON.stringify({
    id: stockId, agentId: AGENT, name: "城市插画", mimeType: "image/png", size: PNG.length,
    at, hash: "hash_stock_asked", lastSeenAt: at, occurrences: 1, pendingDraft: true,
    description: "成都雨后的老街，青石板反着光",
  }));
  app.store.savePendingShares(AGENT, [{
    id: "pending_asked", kind: "photo", attachmentId: stockId, title: "街道动态",
    description: "成都雨后的老街", sourceKind: "city-illustration", city: "成都市", createdAt: at,
  }]);

  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "还是没收到哦，你这这次再发一下》", watching: true, clientMessageId: "stock_005" } });
  const withPhoto = await waitFor(() => reopenThread(app.dataDir, AGENT).find((row) => row.role === "assistant" && row.attachment?.id));
  assert.ok(withPhoto, "她已经在催了，池里还有图，就该给出去 | " + JSON.stringify(app.diagnostics().filter((row) => row.event === "chat.image.stock.check")) + " | " + app.diagnostics().map((row) => `${row.event}${row.reason ? ":" + row.reason : ""}`).join(", "));
  // 图已经垫上了，正文就不能还挂着「发不出去」：那几句得划掉，其余原样留下。
  assert.doesNotMatch(String(withPhoto.text ?? ""), /空着回来|发不出去/u, "不能图文打架");
  assert.match(String(withPhoto.text ?? ""), /给个话头/u, "别的话不动");
  assert.equal(withPhoto.attachment?.id, stockId);
  assert.equal(app.mediaCalls.length, 0, "没写标记也不该自己偷偷去拍");
  assert.deepEqual(app.store.getPendingShares(AGENT), [], "发出去就出池子");
});

test("她催图、模型照旧写了生图标记：也先取存货，话和图不拆两条（2026-12-06）", async t => {
  // 实机：回「再试试」，模型写了生图标记，照旧去拍，3 秒后 429，兜底又另发一条纯图。
  const app = await boot(t, { always: true, answer: '再试一回 这回挂上了[生图:{"prompt":"成都的老街","self":false}]' });
  // 前几轮就在说图：这样「再试试」才算催图。
  app.store.appendMessage(AGENT, { role: "user", text: "你那个图我咋还没看到", at: (new Date(Date.now() - 6 * 60_000)).toISOString() });
  app.store.appendMessage(AGENT, { role: "assistant", text: "图一直在后台没发出去", at: (new Date(Date.now() - 5 * 60_000)).toISOString() });
  const stockId = "img_stock_followup";
  const dir = path.join(app.dataDir, "v2", "attachments");
  fs.mkdirSync(dir, { recursive: true });
  const at = new Date(Date.now() - 4 * 3600_000).toISOString();
  fs.writeFileSync(path.join(dir, `${stockId}.bin`), PNG);
  fs.writeFileSync(path.join(dir, `${stockId}.json`), JSON.stringify({
    id: stockId, agentId: AGENT, name: "城市插画", mimeType: "image/png", size: PNG.length,
    at, hash: "hash_stock_followup", lastSeenAt: at, occurrences: 1, pendingDraft: true,
    description: "成都雨后的老街，青石板反着光",
  }));
  app.store.savePendingShares(AGENT, [{
    id: "pending_followup", kind: "photo", attachmentId: stockId, title: "街道动态",
    description: "成都雨后的老街", sourceKind: "city-illustration", city: "成都市", createdAt: at,
  }]);

  const beforeId = reopenThread(app.dataDir, AGENT).filter((row) => row.role === "assistant").at(-1)?.id;
  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "再试试？", watching: true, clientMessageId: "stock_006" } });
  const first = await waitFor(() => reopenThread(app.dataDir, AGENT).filter((row) => row.role === "assistant" && row.id !== beforeId).at(-1));
  assert.ok(first, "这一轮要有回复");
  assert.equal(first.attachment?.id, stockId, "图就该挂在这条话上，不另起一条 | " + app.diagnostics().map((row) => `${row.event}${row.reason ? ":" + row.reason : ""}${row.tried ? ":" + JSON.stringify(row.tried) : ""}`).join(", "));
  assert.equal(app.mediaCalls.length, 0, "池里有货就不该再去拍");
});

test("换气泡时「你再试试」不误当催图：不许顺手挂池子里的旧照", async t => {
  const app = await boot(t, { always: true, answer: "好嘛好嘛 我再动手试一回" });
  const now = Date.now();
  app.store.appendMessage(AGENT, { role: "user", text: "我把气泡换成琉璃了", at: new Date(now - 5 * 60_000).toISOString() });
  app.store.appendMessage(AGENT, { role: "assistant", text: "换好了噻 套上了我再看看对不对", at: new Date(now - 4 * 60_000).toISOString() });
  const stockId = "img_stock_not_photo_ask";
  const dir = path.join(app.dataDir, "v2", "attachments");
  fs.mkdirSync(dir, { recursive: true });
  const at = new Date(now - 3 * 3600_000).toISOString();
  fs.writeFileSync(path.join(dir, `${stockId}.bin`), PNG);
  fs.writeFileSync(path.join(dir, `${stockId}.json`), JSON.stringify({
    id: stockId, agentId: AGENT, name: "聊天照片", mimeType: "image/png", size: PNG.length,
    at, hash: "hash_stock_not_photo_ask", lastSeenAt: at, occurrences: 1, pendingDraft: true,
    description: "窗边的一杯咖啡，不出现人物",
  }));
  app.store.savePendingShares(AGENT, [{
    id: "pending_not_photo_ask", kind: "photo", attachmentId: stockId, title: "窗边",
    description: "窗边的一杯咖啡，不出现人物", sourceKind: "city-illustration", city: "成都市", createdAt: at,
  }]);
  const beforeId = reopenThread(app.dataDir, AGENT).filter((row) => row.role === "assistant").at(-1)?.id;
  const res = await app.request("POST", "/turns", { json: { agentId: AGENT, text: "气泡样式只能你自己换哦…你再试试自己换嘛", watching: true, clientMessageId: "not_photo_ask_001" } });
  assert.equal(res.status, 200);
  const first = await waitFor(() => reopenThread(app.dataDir, AGENT).filter((row) => row.role === "assistant" && row.id !== beforeId).at(-1));
  assert.ok(first, "这一轮要有回复");
  assert.equal(first.attachment, undefined, "换气泡不是催图，不能顺手带一张旧照");
  assert.equal(app.store.getPendingShares(AGENT).length, 1, "池子里的图不该被无故消耗");
});

test("池里也没货：不硬凑，就认栽（不自作主张发不相干的一张）", async t => {
  const app = await boot(t, { failMedia: true });
  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "给我看看你手边的咖啡", watching: true, clientMessageId: "stock_002" } });
  assert.ok(await waitFor(() => app.mediaCalls.length > 0));
  const withPhoto = await waitFor(() => reopenThread(app.dataDir, AGENT).find((row) => row.role === "assistant" && row.attachment?.id), 1500);
  assert.equal(withPhoto, null, "没存货就别充数");
  await waitFor(() => app.commissions()[0]?.status === "failed");
  assert.equal(app.commissions()[0]?.status, "failed");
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

test("池里有货但一张都对不上这一轮：不拿不相干的顶上，就认栽（2026-12-07）", async t => {
  // 实机 09:22：她要一张窗外的雾，生图撞上限额，兜底按时间取了最新一张，
  // 结果挂上去的是一张《惊蛰无声》影评改画的城市画面，配文却写着「雾里拍出来白糊糊一片」。
  const app = await boot(t, { failMedia: true, answer: '要得 我拍\n先说好 雾里拍出来多半白糊糊一片[生图:{"prompt":"清晨的成都大雾，窗台一角，灰白色调","self":false}]' });
  const stockId = "img_stock_ofilm";
  const dir = path.join(app.dataDir, "v2", "attachments");
  fs.mkdirSync(dir, { recursive: true });
  const at = new Date(Date.now() - 3 * 3600_000).toISOString();
  fs.writeFileSync(path.join(dir, `${stockId}.bin`), PNG);
  fs.writeFileSync(path.join(dir, `${stockId}.json`), JSON.stringify({
    id: stockId, agentId: AGENT, name: "聊天照片", mimeType: "image/png", size: PNG.length,
    at, hash: "hash_stock_ofilm", lastSeenAt: at, occurrences: 1, pendingDraft: true,
    description: "【日常照】照着一条有出处的公开消息画的一张日常画面。来源摘要：《惊蛰无声》的城市选择。",
  }));
  app.store.savePendingShares(AGENT, [{
    id: "pending_ofilm", kind: "photo", attachmentId: stockId, title: "《惊蛰无声》为何无声",
    description: "深圳不是背景板，而是叙事装置", sourceKind: "cited", city: "成都市", createdAt: at,
  }]);

  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "那感觉很好看哇？！仙境！你拍张照嘛！", watching: true, clientMessageId: "stock_007" } });
  assert.ok(await waitFor(() => app.diagnostics().some((row) => row.event === "photo.commission.stock.none")), "要说清是没一张对得上");
  const withPhoto = reopenThread(app.dataDir, AGENT).filter((row) => row.role === "assistant" && row.attachment?.id);
  assert.equal(withPhoto.length, 0, "一张都对不上就不该挂图");
  assert.equal(app.store.getPendingShares(AGENT).length, 1, "不相干的那张不该被抽走");
  await waitFor(() => app.commissions()[0]?.status === "failed");
  assert.equal(app.commissions()[0]?.status, "failed", "拍不成就是拍不成，不记成送到");
});

test("顶上来的那张发出去之后，私藏稿标记要解除：图读得出来（2026-12-07）", async t => {
  // 实机：图上屏了，却显示成「这张图已经清掉了」，还把描述里的原文掠在屏上。
  // 因为它是私藏稿，读取接口看到 pendingDraft 就当「还没发出去的稿」回了 404。
  const app = await boot(t, { failMedia: true, answer: '成都雨后的老街，青石板反着光[生图:{"prompt":"成都雨后的老街，青石板反着光","self":false}]' });
  const stockId = "img_stock_draft";
  const dir = path.join(app.dataDir, "v2", "attachments");
  fs.mkdirSync(dir, { recursive: true });
  const at = new Date(Date.now() - 3 * 3600_000).toISOString();
  fs.writeFileSync(path.join(dir, `${stockId}.bin`), PNG);
  fs.writeFileSync(path.join(dir, `${stockId}.json`), JSON.stringify({
    id: stockId, agentId: AGENT, name: "城市插画", mimeType: "image/png", size: PNG.length,
    at, hash: "hash_stock_draft", lastSeenAt: at, occurrences: 1, pendingDraft: true,
    description: "成都雨后的老街，青石板反着光",
  }));
  app.store.savePendingShares(AGENT, [{
    id: "pending_draft", kind: "photo", attachmentId: stockId, title: "街道动态",
    description: "成都雨后的老街，青石板反着光", sourceKind: "city-illustration", city: "成都市", createdAt: at,
  }]);

  await app.request("POST", "/turns", { json: { agentId: AGENT, text: "下雨天配这张正好", watching: true, clientMessageId: "stock_008" } });
  const withPhoto = await waitFor(() => reopenThread(app.dataDir, AGENT).find((row) => row.role === "assistant" && row.attachment?.id));
  assert.ok(withPhoto, "图得送到 | " + app.diagnostics().map((row) => `${row.event}${row.reason ? ":" + row.reason : ""}`).join(", "));
  assert.equal(withPhoto.attachment?.id, stockId);
  assert.equal((await app.request("GET", `/attachment/${AGENT}/${stockId}`)).status, 200, "发出去就是聊天里的图，不该被当没发的稿子拦住");
  const meta = JSON.parse(fs.readFileSync(path.join(dir, `${stockId}.json`), "utf8"));
  assert.equal(meta.pendingDraft, false, "草稿标记得一起解除");
});

