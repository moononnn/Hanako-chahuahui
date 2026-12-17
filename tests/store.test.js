import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createStore } from "../lib/store.js";
import { applyPersonalityPreset, hasPersonality } from "../lib/knowing.js";
import { createRelationship } from "../lib/relationship.js";
import { applyStickerPolicy, resolveStickerPolicy } from "../lib/stickers.js";
import { canonicalGuide } from "./helpers/adaptation.js";

const storeSource = fs.readFileSync(new URL("../lib/store.js", import.meta.url), "utf8");

function freshStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-store-"));
  return { store: createStore(dir), dir };
}

/** 直接铺一本已有的账：超过上限的淘汰路径不能靠一条条追 2000 次来测。 */
function seededStore(agentId, messages, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-store-"));
  const file = path.join(dir, "v2", "threads", `${agentId}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({
    agentId,
    messages,
    nextSeq: messages.length + 1,
    rolledThroughId: null,
    rolledThroughSeq: null,
    readThroughId: null,
    readThroughAt: null,
    pendingReply: null,
    ...extra,
  }), "utf8");
  return { store: createStore(dir), dir };
}

const threadRows = (count, startSeq = 1) => Array.from({ length: count }, (_, i) => ({
  id: `m${startSeq + i}`,
  role: i % 2 ? "assistant" : "user",
  text: String(startSeq + i),
  seq: startSeq + i,
}));

test("「和小花聊聊」的存档：会话没了，原话还在，按回倒着排", () => {
  const { store, dir } = freshStore();
  store.appendReviewLog("alan", {
    change: "多了 1 条行为",
    applied: [{ label: "给掌控加一条行为" }],
    skipped: [{ label: "改自画像", reason: "落不上" }],
    messages: [
      { role: "user", text: "ta 占有欲有点重", at: "2026-10-10T07:50:00.000Z" },
      { role: "hua", text: "这条我想跟你对一对", at: "2026-10-10T07:50:20.000Z" },
      { role: "乱来", text: "不该存", at: "2026-10-10T07:50:30.000Z" },
    ],
  });
  store.appendReviewLog("alan", { change: "场景多了 1 条", applied: [{ label: "加一条边界场景" }], messages: [] });
  const reopened = createStore(dir);
  const rows = reopened.getReviewLog("alan");
  assert.equal(rows.length, 2, "重开还在");
  assert.equal(rows[0].change, "场景多了 1 条", "最近的一回排在最前面");
  assert.equal(rows[1].messages.length, 2, "只留 user 和 hua 两种角色");
  assert.equal(rows[1].skipped[0].reason, "落不上");
  assert.equal(reopened.getReviewLog("nobody").length, 0);
});

test("收藏能保存文字和语音快照，重启后可翻看并独立取消", () => {
  const { store, dir } = freshStore();
  const text = store.saveFavorite({ agentId: "nova", partnerName: "小花", messageId: "m-text", kind: "text", text: "先把这句留下", at: "2026-09-23T05:00:00.000Z" });
  const voice = store.saveFavorite({ agentId: "nova", partnerName: "小花", messageId: "m-voice", kind: "voice", text: "一小段语音", at: "2026-09-23T05:01:00.000Z", voice: { format: "wav", status: "ready" } });
  const reopened = createStore(dir);
  assert.deepEqual(reopened.listFavorites().map((row) => row.messageId), ["m-voice", "m-text"]);
  assert.equal(reopened.getFavorite(voice.id).voice.format, "wav");
  assert.equal(reopened.removeFavorite(text.id), true);
  assert.equal(createStore(dir).getFavorite(text.id), null);
});

test("旧档位 id 存的音色会跟到迁移后的朗读模型条目上", () => {
  const { store } = freshStore();
  store.setPartnerSettings("hanako", { voice: { enabled: true, voiceId: "female-shaonv", voiceByProfile: { minimax: "Chinese (Mandarin)_Warm_Girl" } } });
  assert.equal(store.getPartnerSettings("hanako").voice.voiceByProfile["custom-minimax"], "Chinese (Mandarin)_Warm_Girl");
  // 新键已经有值时不跟着旧键走
  store.setPartnerSettings("mimo-fan", { voice: { enabled: true, voiceByProfile: { "custom-minimax": "Chinese (Mandarin)_Soft_Girl", minimax: "Chinese (Mandarin)_Warm_Girl" } } });
  assert.equal(store.getPartnerSettings("mimo-fan").voice.voiceByProfile["custom-minimax"], "Chinese (Mandarin)_Soft_Girl");
});

test("茶话会本地角色只存自己的账本，重开仍能读到", () => {
  const { store, dir } = freshStore();
  const partner = store.createLocalPartner({ name: "小院里的猫", description: "只在茶话会里出现的角色" });
  assert.equal(partner.isLocal, true);
  assert.equal(store.listLocalPartners()[0].name, "小院里的猫");
  const reopened = createStore(dir);
  assert.equal(reopened.localPartner(partner.id).description, "只在茶话会里出现的角色");
});

test("鲜花酿酒馆角色按来源卡片幂等更新，聊天和记忆账本不动，头像独立存文件", () => {
  const { store, dir } = freshStore();
  const avatarBytes = fs.readFileSync(new URL("../assets/icon.png", import.meta.url));
  const source = { appId: "hanabrew-v2-dev", cardId: "阿岚.png", format: "png", creator: "作者", tags: ["侦探"] };
  const first = store.importTavernPartner({
    source,
    character: { name: "阿岚", description: "原卡设定", personality: "嘴硬", scenario: "小岛", exampleDialogue: "别误会", firstMessage: "来自酒馆的初见" },
    avatar: { bytes: avatarBytes, extension: "png", mimeType: "image/png" },
  });
  assert.equal(first.created, true);
  assert.equal(first.openingPending, true);
  const id = first.partner.id;
  store.appendMessage(id, { role: "assistant", kind: "tavern-opening", sourceCardId: source.cardId, text: "来自酒馆的初见" });
  store.markTavernOpeningSeeded(id);
  store.appendMessage(id, { role: "user", text: "我们已经聊过" });
  store.writeMemory(id, { profile: { text: "相处记忆保留", updatedAt: null }, ledger: [], archive: [] });
  const second = store.importTavernPartner({
    source,
    character: { name: "阿岚", description: "更新后的设定", personality: "仍然嘴硬", scenario: "还是小岛", exampleDialogue: "我才没担心", firstMessage: "新的开场不能覆盖已经发生的初见" },
    avatar: null,
  });
  assert.equal(second.created, false);
  assert.equal(second.openingPending, false);
  assert.equal(second.partner.id, id);
  const third = store.importTavernPartner({
    source,
    character: { name: "阿岚", description: "更新后的设定", personality: "仍然嘴硬", scenario: "还是小岛", exampleDialogue: "我才没担心" },
    avatar: { bytes: avatarBytes, extension: "png", mimeType: "image/png" },
  });
  assert.equal(third.created, false);
  const sameNameOtherCard = store.importTavernPartner({
    source: { ...source, cardId: "另一个阿岚.png" },
    character: { name: "阿岚", description: "另一个来源的同名角色" },
    avatar: null,
  });
  assert.equal(sameNameOtherCard.created, true);
  assert.notEqual(sameNameOtherCard.partner.id, id, "不同来源卡片不能靠同名合并");
  const reopened = createStore(dir);
  assert.equal(reopened.localPartner(id).tavernCard.description, "更新后的设定");
  assert.equal(reopened.getThread(id).messages[0].text, "来自酒馆的初见");
  assert.equal(reopened.getThread(id).messages[1].text, "我们已经聊过");
  assert.equal(reopened.readMemory(id).profile.text, "相处记忆保留");
  assert.deepEqual(reopened.getLocalPartnerAvatar(id).bytes, avatarBytes);
  assert.equal(reopened.getLocalPartnerAvatar(id).contentType, "image/png");
  const listed = reopened.listLocalPartners().find((row) => row.id === id);
  assert.equal(listed.importedFromTavern, true);
  assert.equal("tavernCard" in listed, false, "完整角色资料不随好友列表传给前端");
});

test("伙伴手动排序会落盘，重开后仍按原顺序读回", () => {
  const { store, dir } = freshStore();
  assert.deepEqual(store.partnerOrder(), []);
  assert.deepEqual(store.setPartnerOrder(["nova", "hanako", "nova", ""]), ["nova", "hanako"]);
  const reopened = createStore(dir);
  assert.deepEqual(reopened.partnerOrder(), ["nova", "hanako"]);
});

test("追加消息能读回来，且带 id 和时间", () => {
  const { store } = freshStore();
  const entry = store.appendMessage("nova", { role: "user", text: "在吗" });
  assert.match(entry.id, /^m_/);
  assert.ok(entry.at);
  const thread = store.getThread("nova");
  assert.equal(thread.messages.length, 1);
  assert.equal(thread.messages[0].text, "在吗");
});

test("生活记录可以单条删除，不影响其他记录", () => {
  const { store } = freshStore();
  store.appendWorkEvent({ id: "keep", agentId: "nova", lifeDay: "2026-09-20", at: "2026-09-20T10:00:00.000Z", role: "user", text: "保留" });
  store.appendWorkEvent({ id: "drop", agentId: "nova", lifeDay: "2026-09-20", at: "2026-09-20T10:01:00.000Z", role: "assistant", text: "删除" });
  assert.equal(store.removeWorkEvent("drop").events.map((row) => row.id).join(","), "keep");
  assert.equal(store.removeWorkEvent("missing").events.map((row) => row.id).join(","), "keep");
});

test("撤回未读消息会从聊天流移除，且不会误删其他消息", () => {
  const { store } = freshStore();
  const first = store.appendMessage("nova", { role: "user", text: "打错了" });
  const second = store.appendMessage("nova", { role: "user", text: "这句保留" });
  const removed = store.removeMessage("nova", first.id);
  assert.equal(removed.text, "打错了");
  assert.deepEqual(store.getThread("nova").messages.map((row) => row.id), [second.id]);
});

test("删除伙伴回复会硬删整轮内容；最后一条关联回复删掉后只把原用户消息恢复未读", () => {
  const { store, dir } = freshStore();
  const source = store.appendMessage("nova", { role: "user", text: "我不懂这个梗", at: "2026-09-30T14:00:00.000Z", readAt: "2026-09-30T14:00:30.000Z" });
  const other = store.appendMessage("nova", { role: "user", text: "另一条消息", at: "2026-09-30T14:01:00.000Z", readAt: "2026-09-30T14:01:30.000Z" });
  const first = store.appendMessage("nova", { role: "assistant", at: "2026-09-30T14:02:00.000Z", repliedTo: source.id, text: "第一条", bubbles: ["第一条", "第二条"] });
  const second = store.appendMessage("nova", { role: "assistant", at: "2026-09-30T14:03:00.000Z", repliedTo: source.id, text: "补充回复" });
  const otherReply = store.appendMessage("nova", { role: "assistant", at: "2026-09-30T14:04:00.000Z", repliedTo: other.id, text: "另一条回复" });
  store.writeMemory("nova", {
    profile: { text: "包含被删回复的档案", updatedAt: "2026-09-30T14:05:00.000Z" },
    facts: [{ fact: "回复中的事实", source: first.id }],
    ledger: [{ day: "2026-09-30", text: "当天摘要" }, { day: "2026-09-29", text: "保留的旧日账" }],
    archive: [
      { id: "affected", from: first.at, to: second.at, count: 2, text: "包含回复的摘要" },
      { id: "later", from: second.at, to: otherReply.at, count: 2, text: "后续摘要" },
    ],
  });
  const favorite = store.saveFavorite({ agentId: "nova", messageId: first.id, kind: "text", text: first.text });
  const exceptionId = `reply.advice-style|${first.id}`;
  store.savePartnerAdaptation("nova", {
    exceptions: [{ id: exceptionId, behavior: "reply.advice-style", resultMessageId: first.id, outcome: "committed", committedAt: first.at }],
    feedbackEvents: [{ id: "feedback-for-deleted-reply", exceptionId, sourceMessageId: other.id, lifeDay: "2026-09-30", polarity: "positive" }],
    habitChanges: [{ key: "reply.advice-style", description: "测试习惯", state: "emerging", exceptionIds: [exceptionId] }],
  });

  const firstDelete = store.removeAssistantReply("nova", first.id, { at: "2026-09-30T14:02:30.000Z" });
  assert.equal(firstDelete.message.id, first.id);
  assert.equal(firstDelete.restoredUnread, false, "同一用户消息还留着一条回复时不提前恢复未读");
  assert.equal(store.getThread("nova").messages.some((row) => row.id === first.id), false, "整条记录连同所有分条气泡一并移除");
  assert.equal(store.getThread("nova").messages.find((row) => row.id === source.id).readAt, "2026-09-30T14:00:30.000Z");
  assert.equal(firstDelete.memoryCleanup.archiveEntries, 2, "含回复的摘要与后续待重建摘要一并清出，避免重复或残留");
  assert.deepEqual(store.readMemory("nova").archive, []);
  assert.deepEqual(store.readMemory("nova").ledger.map((row) => row.day), ["2026-09-29"], "对应生活日的合并摘要清除，其他日期保留");
  assert.equal(store.readMemory("nova").profile.text, "", "无法按单条定位的关系档案先清空，稍后从剩余消息重建");
  assert.equal(store.readMemory("nova").facts.length, 0, "回复直接来源的事实一并清掉");
  const adaptation = store.getPartnerAdaptation("nova");
  assert.equal(adaptation.exceptions.some((row) => row.resultMessageId === first.id), false, "异常行为账不再引用被删回复");
  assert.equal(adaptation.feedbackEvents.length, 0, "只归属于被删回复的反馈记录一并清掉");
  assert.equal(adaptation.habitChanges[0].state, "reverted", "没有其他支撑事件的习惯退回");
  assert.equal(store.removeFavoritesByMessage("nova", first.id), 1);
  assert.equal(store.getFavorite(favorite.id), null);

  const lastDelete = store.removeAssistantReply("nova", second.id, { at: "2026-09-30T14:03:30.000Z" });
  assert.equal(lastDelete.restoredUnread, true);
  const thread = createStore(dir).getThread("nova");
  const keptSource = thread.messages.find((row) => row.id === source.id);
  assert.equal(keptSource.text, "我不懂这个梗", "用户原消息保留");
  assert.equal(keptSource.readAt, null, "伙伴回复都删除后清掉已读时间");
  assert.equal(keptSource.unreadResetAt, "2026-09-30T14:03:30.000Z", "保留明确的未读状态，避免旧助手气泡误盖回已读");
  assert.equal(thread.messages.some((row) => row.id === second.id), false);
  assert.equal(thread.messages.some((row) => row.id === otherReply.id), true, "其他用户消息的回复不受影响");
  assert.equal(thread.messages.find((row) => row.id === other.id).readAt, "2026-09-30T14:01:30.000Z");
  assert.equal(store.removeAssistantReply("nova", source.id), null, "不能用这个入口删除用户消息");
});

test("删除回复对应的适应支撑事件后，习惯状态按剩余证据重新核算", () => {
  const { store } = freshStore();
  const source = store.appendMessage("nova", { role: "user", text: "希望先听安慰", at: "2026-09-30T10:00:00.000Z" });
  const reply = store.appendMessage("nova", { role: "assistant", repliedTo: source.id, text: "安慰回复", at: "2026-09-30T10:01:00.000Z" });
  const behavior = "reply.advice-style";
  const removedId = `${behavior}|${reply.id}`;
  const exceptions = [
    { id: "reply.advice-style|old-1", behavior, guideIds: ["guide"], resultMessageId: "old-result-1", outcome: "committed", committedAt: "2026-09-20T10:00:00.000Z", lifeDay: "2026-09-20" },
    { id: "reply.advice-style|old-2", behavior, guideIds: ["guide"], resultMessageId: "old-result-2", outcome: "committed", committedAt: "2026-09-21T10:00:00.000Z", lifeDay: "2026-09-21" },
    { id: removedId, behavior, guideIds: ["guide"], resultMessageId: reply.id, outcome: "committed", committedAt: reply.at, lifeDay: "2026-09-30" },
  ];
  store.saveUserAdaptation({
    guides: [{ id: "guide", meaning: "先安慰再建议", kind: "preference", scope: "user-wide", origin: "explicit", status: "active", claims: [{ target: behavior, effect: "prefer", value: "comfort-first" }] }],
  });
  store.savePartnerAdaptation("nova", {
    exceptions,
    feedbackEvents: [
      { id: "feedback-1", exceptionId: exceptions[0].id, type: "explicit-like", polarity: "positive", sourceMessageId: "feedback-source-1", lifeDay: "2026-09-20", at: "2026-09-20T12:00:00.000Z" },
      { id: "feedback-2", exceptionId: exceptions[1].id, type: "explicit-like", polarity: "positive", sourceMessageId: "feedback-source-2", lifeDay: "2026-09-21", at: "2026-09-21T12:00:00.000Z" },
      { id: "feedback-3", exceptionId: removedId, type: "explicit-like", polarity: "positive", sourceMessageId: "feedback-source-3", lifeDay: "2026-09-30", at: "2026-09-30T12:00:00.000Z" },
    ],
    habitChanges: [{ key: behavior, description: "先安慰再建议", state: "emerging", guideIds: ["guide"], exceptionIds: exceptions.map((row) => row.id) }],
  });

  store.removeAssistantReply("nova", reply.id);
  assert.equal(store.getPartnerAdaptation("nova").habitChanges.some((row) => row.key === behavior), false, "剩余两次不够支撑习惯，不能继承删除前的 emerging 状态");
  assert.equal(store.getUserAdaptation().guides[0].status, "active", "用户原话来源的全局 guide 保留，只重算行为聚合状态");
});

test("删除伙伴回复正好落在已读水位时，水位退回原消息且清空已读时间", () => {
  const { store } = freshStore();
  const source = store.appendMessage("nova", { role: "user", text: "原消息", at: "2026-09-30T14:00:00.000Z" });
  const reply = store.appendMessage("nova", { role: "assistant", repliedTo: source.id, text: "伙伴回复", at: "2026-09-30T14:01:00.000Z" });
  store.markRead("nova", { throughId: reply.id, at: "2026-09-30T14:02:00.000Z" });

  store.removeAssistantReply("nova", reply.id);
  const thread = store.getThread("nova");
  assert.equal(thread.readThroughId, source.id);
  assert.equal(thread.readThroughAt, null);
});

test("删除时间戳损坏的回复时清空无法定位来源的日账", () => {
  const { store } = freshStore();
  const source = store.appendMessage("nova", { role: "user", text: "那天说过的话", at: "2026-09-29T10:00:00.000Z" });
  const reply = store.appendMessage("nova", { role: "assistant", repliedTo: source.id, text: "需要删除的回复", at: "not-a-date" });
  store.writeMemory("nova", {
    ...store.readMemory("nova"),
    ledger: [{ day: "2026-09-29", text: "可能包含该回复的日账" }, { day: "2026-09-28", text: "另一天的日账" }],
  });

  store.removeAssistantReply("nova", reply.id);
  assert.deepEqual(store.readMemory("nova").ledger, [], "时间坏掉时不能证明哪一天的日账安全，保守清空而不留泄漏");
});

test("删除遇到缺少时间范围的旧摘要时整份失效，原始聊天仍可重新整理", () => {
  const { store } = freshStore();
  const source = store.appendMessage("nova", { role: "user", text: "原话保留", at: "2026-09-30T14:00:00.000Z" });
  const reply = store.appendMessage("nova", { role: "assistant", repliedTo: source.id, text: "旧摘要里会提到的回复", at: "2026-09-30T14:01:00.000Z" });
  store.markRolledThrough("nova", reply.id);
  store.writeMemory("nova", { archive: [{ id: "legacy", text: "可能含有被删回复的旧摘要" }] });

  const removed = store.removeAssistantReply("nova", reply.id);
  const thread = store.getThread("nova");
  assert.equal(removed.memoryCleanup.archiveEntries, 1);
  assert.deepEqual(store.readMemory("nova").archive, [], "无法证明安全的旧摘要不能继续带进提示词");
  assert.equal(thread.rolledThroughId, null);
  assert.equal(thread.rolledThroughSeq, null);
  assert.deepEqual(store.pendingMessages("nova").map((row) => row.id), [source.id], "用户原话仍在原始记录中，可按原规则重新整理");
});

test("删除伙伴主动消息不会误把前面的用户原话当成回复对象", () => {
  const { store } = freshStore();
  const source = store.appendMessage("nova", { role: "user", text: "我还没收到回应", readAt: "2026-09-30T14:00:30.000Z" });
  const proactive = store.appendMessage("nova", { role: "assistant", proactive: true, repliedTo: source.id, text: "我刚想起一个话题" });
  const removed = store.removeAssistantReply("nova", proactive.id);
  assert.equal(removed.repliedTo, null);
  assert.equal(removed.restoredUnread, false);
  assert.equal(store.getThread("nova").messages.find((row) => row.id === source.id).readAt, "2026-09-30T14:00:30.000Z");
});

test("删掉一条戳一戳只动聊天账，不碰记忆", () => {
  const { store } = freshStore();
  const source = store.appendMessage("nova", { role: "user", text: "在吗", at: "2026-10-01T10:00:00.000Z" });
  store.writeMemory("nova", {
    ...store.readMemory("nova"),
    ledger: [{ day: "2026-10-01", text: "这天的日账" }],
    archive: [{ id: "a1", from: "2026-10-01T00:00:00.000Z", to: "2026-10-01T23:59:59.000Z", text: "摘要" }],
  });
  const poke = store.appendMessage("nova", { role: "assistant", kind: "poke", text: "戳了戳你", at: "2026-10-01T10:01:00.000Z" });
  store.markRead("nova", { throughId: poke.id, at: "2026-10-01T10:02:00.000Z" });

  const removed = store.removeActionMessage("nova", poke.id);
  assert.equal(removed.id, poke.id);
  const thread = store.getThread("nova");
  assert.equal(thread.messages.some((row) => row.id === poke.id), false);
  assert.equal(thread.readThroughId, source.id, "水位退回前一条");
  assert.equal(thread.readThroughAt, null);
  assert.equal(store.readMemory("nova").ledger.length, 1, "日账不该被一条戳牵连");
  assert.equal(store.readMemory("nova").archive.length, 1, "摘要不该被一条戳牵连");
});

test("删戳不认非动作消息，也不要求是最后一条", () => {
  const { store } = freshStore();
  const user = store.appendMessage("nova", { role: "user", text: "在吗" });
  const poke = store.appendMessage("nova", { role: "assistant", kind: "poke", text: "戳" });
  const reply = store.appendMessage("nova", { role: "assistant", text: "在呢" });
  assert.equal(store.removeActionMessage("nova", user.id), null, "用户消息不走这条路");
  assert.equal(store.removeActionMessage("nova", reply.id), null, "普通回复不走这条路");
  const removed = store.removeActionMessage("nova", poke.id);
  assert.equal(removed.id, poke.id, "夹在中间的戳也能删（它不进上下文）");
  assert.equal(store.getThread("nova").messages.some((row) => row.id === reply.id), true);
  assert.equal(store.removeActionMessage("nova", poke.id), null, "删过的再删返回 null");
});

test("清聊天不清记忆", () => {
  const { store } = freshStore();
  store.appendMessage("nova", { role: "user", text: "在吗" });
  store.upsertLedger("nova", "2026-09-12", "聊了两句");
  store.clearThread("nova");
  assert.equal(store.getThread("nova").messages.length, 0);
  assert.equal(store.readMemory("nova").ledger.length, 1);
});

test("重新开始只保留性格，不保留聊天与相处记忆", () => {
  const { store } = freshStore();
  const personality = applyPersonalityPreset("clear");
  store.saveKnowing("nova", {
    ...store.getKnowing("nova"),
    personality,
    relationship: {
      ...createRelationship(),
      familiarity: { turns: 8, activeDays: 3, firstSeenAt: "2026-09-20T10:00:00.000Z", lastInteractionAt: "2026-09-22T10:00:00.000Z", lastActiveDay: "2026-09-22" },
    },
    hobbies: [{ name: "旧爱好", origin: "grown", sourceIds: ["m1"] }],
  });
  store.appendMessage("nova", { role: "user", text: "旧聊天" });
  store.writeMemory("nova", { profile: { text: "旧档案" }, facts: [{ fact: "旧事实", source: "m1" }], ledger: [{ day: "2026-09-22", text: "旧日账" }], archive: [{ id: "a1", text: "旧摘要" }] });
  store.saveTopicBook("nova", { topics: [{ id: "t1", title: "旧话题" }] });
  store.savePartnerAdaptation("nova", { guides: [{ id: "g1", meaning: "旧理解" }] });
  store.saveSelfWatch("nova", { notes: [{ reason: "no-topic" }] });
  store.setPendingReply("nova", { messageId: "old" });
  store.setProactiveState("nova", { lastSentAt: "2026-09-22T10:00:00.000Z", staged: [{ topicId: "t1" }] });

  store.resetPartnerMemory("nova");

  const knowing = store.getKnowing("nova");
  assert.deepEqual(knowing.personality.surface.tags, ["清醒"]);
  assert.equal(knowing.relationship.familiarity.turns, 0);
  assert.equal(knowing.hobbies.length, 0);
  assert.equal(store.getThread("nova").messages.length, 0);
  assert.equal(store.getPendingReply("nova"), null);
  assert.deepEqual(store.readMemory("nova"), { longterm: [], sharedPlay: [], stickerCorrections: [], videoSharing: { pending: [], shares: [] }, profile: { text: "", updatedAt: null, source: null, quarantine: null }, facts: [], ledger: [], archive: [] });
  assert.equal(store.getTopicBook("nova").topics.length, 0);
  assert.equal(store.getPartnerAdaptation("nova").guides.length, 0);
  assert.equal(store.getSelfWatch("nova").notes.length, 0);
  assert.equal(store.getProactiveState("nova").staged.length, 0);
});

test("重要事实带来源和时间落盘，重复事实不重复写", () => {
  const { store, dir } = freshStore();
  store.appendMessage("nova", { id: "m1", role: "user", text: "我喜欢像素艺术", at: "2026-09-16T10:00:00.000Z" });
  const fact = { fact: "喜欢像素艺术", kind: "interest", source: "m1", at: "2026-09-16T10:00:00.000Z" };
  store.appendFacts("nova", [fact, { ...fact, fact: "喜欢像素艺术！" }]);
  const reopened = createStore(dir);
  const facts = reopened.readMemory("nova").facts;
  assert.equal(facts.length, 1);
  assert.equal(facts[0].source, "m1");
  assert.equal(facts[0].at, "2026-09-16T10:00:00.000Z");
});

test("待回复排期落盘，重开账本仍能恢复", () => {
  const { store, dir } = freshStore();
  const pending = { dueAt: "2026-09-15T02:00:00.000Z", mode: "away" };
  store.setPendingReply("nova", pending);
  const reopened = createStore(dir);
  assert.deepEqual(reopened.getPendingReply("nova"), pending);
  reopened.clearPendingReply("nova");
  assert.equal(reopened.getPendingReply("nova"), null);
});

test("待回复可以按消息归属幂等清除，不会误清新回合", () => {
  const { store } = freshStore();
  store.setPendingReply("nova", { dueAt: "2026-09-16T10:00:00.000Z", messageId: "m1" });
  assert.equal(store.clearPendingReplyIf("nova", "m2"), false);
  assert.ok(store.getPendingReply("nova"));
  assert.equal(store.clearPendingReplyIf("nova", "m1"), true);
  assert.equal(store.getPendingReply("nova"), null);
});

test("未读只数伙伴发的，她读一次就归零", () => {
  const { store } = freshStore();
  store.appendMessage("nova", { role: "user", text: "在吗" });
  assert.equal(store.unreadCount("nova"), 0);
  store.appendMessage("nova", { role: "assistant", text: "在呢" });
  store.appendMessage("nova", { role: "assistant", text: "咋啦" });
  assert.equal(store.unreadCount("nova"), 2);
  store.markRead("nova");
  assert.equal(store.unreadCount("nova"), 0);
});

test("读完之后新来的又算未读", () => {
  const { store } = freshStore();
  store.appendMessage("nova", { role: "assistant", text: "第一条" });
  store.markRead("nova");
  store.appendMessage("nova", { role: "assistant", text: "第二条" });
  assert.equal(store.unreadCount("nova"), 1);
});

test("已读水位可以由前端指定，而且只往前挪", () => {
  const { store } = freshStore();
  const a1 = store.appendMessage("nova", { role: "assistant", text: "第一条" });
  const a2 = store.appendMessage("nova", { role: "assistant", text: "第二条" });
  const a3 = store.appendMessage("nova", { role: "assistant", text: "第三条" });

  // 她只看到第二条：水位就停在第二条，第三条仍算未读
  const first = store.markRead("nova", { throughId: a2.id, at: "2026-09-19T02:00:00.000Z" });
  assert.equal(first.changed, true);
  assert.equal(store.getThread("nova").readThroughId, a2.id);
  assert.equal(store.getThread("nova").readThroughAt, "2026-09-19T02:00:00.000Z", "读到哪儿的时间和位置一起落盘");
  assert.equal(store.unreadCount("nova"), 1, "第三条她还没看到");

  // 迟到的旧回包上报更早的水位，不能把已读往回拖
  const stale = store.markRead("nova", { throughId: a1.id, at: "2026-09-19T01:00:00.000Z" });
  assert.equal(stale.changed, false);
  assert.equal(store.getThread("nova").readThroughId, a2.id);
  assert.equal(store.getThread("nova").readThroughAt, "2026-09-19T02:00:00.000Z");

  // 往后挪才作数
  const later = store.markRead("nova", { throughId: a3.id, at: "2026-09-19T03:00:00.000Z" });
  assert.equal(later.changed, true);
  assert.equal(store.unreadCount("nova"), 0);
});

test("认不出来的水位不写账，空聊天也不出错", () => {
  const { store } = freshStore();
  store.appendMessage("nova", { role: "assistant", text: "第一条" });
  // 前端报了一条这个窗里不存在的 id：不能顺手把水位推到最后一条
  const bogus = store.markRead("nova", { throughId: "m_不存在" });
  assert.equal(bogus.changed, false);
  assert.equal(store.unreadCount("nova"), 1);

  const { store: empty } = freshStore();
  const none = empty.markRead("nova");
  assert.equal(none.changed, false);
  assert.equal(none.readThroughId, null);
  assert.equal(none.readThroughAt, null);
});

test("撤回她正读到的那条时，水位和读到的时间一起回退", () => {
  const { store } = freshStore();
  store.appendMessage("nova", { role: "assistant", text: "第一条" });
  const second = store.appendMessage("nova", { role: "assistant", text: "第二条" });
  store.markRead("nova", { throughId: second.id, at: "2026-09-19T02:00:00.000Z" });
  store.removeMessage("nova", second.id);
  const thread = store.getThread("nova");
  assert.notEqual(thread.readThroughId, second.id);
  assert.equal(thread.readThroughAt, null, "读到的那条没了，时间也别留着当凭据");
});

test("压过的消息不再进待压队列", () => {
  const { store } = freshStore();
  const a = store.appendMessage("nova", { role: "user", text: "1" });
  store.appendMessage("nova", { role: "assistant", text: "2" });
  const c = store.appendMessage("nova", { role: "user", text: "3" });
  assert.equal(store.pendingMessages("nova").length, 3);
  store.markRolledThrough("nova", a.id);
  assert.equal(store.pendingMessages("nova").length, 2);
  assert.equal(store.pendingMessages("nova")[0].id !== a.id, true);
  store.markRolledThrough("nova", c.id);
  assert.equal(store.pendingMessages("nova").length, 0);
});

test("聊天超过上限后，滚动水位仍按序号过滤，不重复整理旧消息", () => {
  const rows = threadRows(2000);
  const { store } = seededStore("nova", rows, { rolledThroughId: rows[1990].id, rolledThroughSeq: 1990 });
  for (let i = 0; i < 5; i += 1) store.appendMessage("nova", { role: "user", text: `新${i}` });
  const pending = store.pendingMessages("nova");
  assert.equal(store.getThread("nova").messages.length, 2000);
  assert.ok(pending.every((row) => row.seq > 1990));
  assert.equal(pending[0].seq, 1991);
});

test("滚动整理没跟上时，上限不吞没整理过的原话", () => {
  const rows = threadRows(2000);
  const { store } = seededStore("nova", rows);
  for (let i = 0; i < 12; i += 1) {
    store.appendMessage("nova", { role: "user", text: `新${i}` });
  }
  // 一条都没整理过：宁可让文件超一点，也不能静默丢掉没记过的原话
  assert.equal(store.getThread("nova").messages.length, 2012);
  // 整理追上来之后，下一次追加才把水位线以下的一起挤掉
  store.markRolledThrough("nova", store.getThread("nova").messages.at(-1).id);
  store.appendMessage("nova", { role: "user", text: "下一句" });
  assert.equal(store.getThread("nova").messages.length, 2000);
});

test("同一个摘要批次重复提交只保留一份", () => {
  const { store } = freshStore();
  const entry = { id: "a_m1_m2", text: "同一批" };
  store.appendArchive("nova", entry);
  store.appendArchive("nova", entry);
  assert.equal(store.readMemory("nova").archive.length, 1);
});

test("同一天的日账是覆盖，不是追加", () => {
  const { store } = freshStore();
  store.upsertLedger("nova", "2026-09-12", "第一版");
  store.upsertLedger("nova", "2026-09-12", "重写过的版本");
  store.upsertLedger("nova", "2026-09-11", "前一天");
  const ledger = store.readMemory("nova").ledger;
  assert.equal(ledger.length, 2);
  assert.equal(ledger.find((r) => r.day === "2026-09-12").text, "重写过的版本");
  assert.deepEqual(ledger.map((r) => r.day), ["2026-09-11", "2026-09-12"]);
});

test("日账可以单天删掉（她手动修正的一种）", () => {
  const { store } = freshStore();
  store.upsertLedger("nova", "2026-09-12", "记错了");
  store.removeLedger("nova", "2026-09-12");
  assert.equal(store.readMemory("nova").ledger.length, 0);
});

test("关系档案可写可读，带更新时间", () => {
  const { store } = freshStore();
  store.setProfile("nova", "她叫我阿凉，喜欢薄荷绿。");
  const profile = store.readMemory("nova").profile;
  assert.equal(profile.text, "她叫我阿凉，喜欢薄荷绿。");
  assert.ok(profile.updatedAt);
});

test("档案候选和来源分开落盘，成功写入会清掉隔离候选", () => {
  const { store } = freshStore();
  store.quarantineProfile("carol", "我叫小花。", "identity-mismatch", {
    partnerName: "小七",
    recentMessageCount: 2,
  });
  let profile = store.readMemory("carol").profile;
  assert.equal(profile.text, "");
  assert.deepEqual(profile.quarantine, {
    text: "我叫小花。",
    reason: "identity-mismatch",
    at: profile.quarantine.at,
    partnerName: "小七",
    recentMessageCount: 2,
  });
  store.setProfile("carol", "她叫我小花。", new Date("2026-09-16T00:00:00.000Z"), {
    kind: "profile-refresh",
    partnerName: "小七",
    recentMessageCount: 2,
  });
  profile = store.readMemory("carol").profile;
  assert.equal(profile.quarantine, null);
  assert.deepEqual(profile.source, {
    kind: "profile-refresh",
    partnerName: "小七",
    recentMessageCount: 2,
  });
});

test("摘要段数有上限，超出丢最老的（长尾交给关系档案）", () => {
  const { store } = freshStore();
  for (let i = 0; i < 220; i += 1) {
    store.appendArchive("nova", { id: `a${i}`, text: `第${i}段` });
  }
  const archive = store.readMemory("nova").archive;
  assert.equal(archive.length, 200);
  assert.equal(archive[0].text, "第20段");
  assert.equal(archive.at(-1).text, "第219段", "留得住两百段，老日子才有东西可检索");
});

test("新伙伴默认不主动，已经聊过的老伙伴维持原样", () => {
  const fresh = freshStore();
  assert.equal(fresh.store.getPartnerSettings("hanako").proactiveEnabled, false, "没聊过的新伙伴默认不主动");
  assert.equal(fresh.store.getGlobalSettings().rhythmProactiveEnabled, false, "全新安装的总闸默认关");

  // 造一个「住过这间屋子」的账本：这位 ta 已经有聊天记录
  fs.writeFileSync(path.join(fresh.dir, "v2", "threads", "hanako.json"), JSON.stringify({ messages: [] }), "utf8");
  const reopened = createStore(fresh.dir);
  assert.equal(reopened.getPartnerSettings("hanako").proactiveEnabled, true, "一直在聊的 ta 不该被改默认值悄悄关掉");
  assert.equal(reopened.getGlobalSettings().rhythmProactiveEnabled, true, "老账本的总闸维持原样");
  assert.equal(reopened.getPartnerSettings("ta-new").proactiveEnabled, false, "老账本里新邀请的 ta 仍然默认不主动");

  // 显式关过或开过的一律听她的，不再按住处推断
  reopened.setPartnerSettings("hanako", { proactiveEnabled: false });
  reopened.setGlobalSettings({ rhythmProactiveEnabled: false });
  assert.equal(createStore(fresh.dir).getPartnerSettings("hanako").proactiveEnabled, false);
  assert.equal(createStore(fresh.dir).getGlobalSettings().rhythmProactiveEnabled, false);
});

test("每位伙伴的设置互不干扰，且有默认值", () => {
  const { store } = freshStore();
  assert.equal(store.getPartnerSettings("hanako").tier, "sometimes");
  assert.equal(store.getPartnerSettings("hanako").proactiveEnabled, false, "新伙伴默认不主动，要不要 ta 来找她由她定");
  assert.equal(store.getPartnerSettings("hanako").sleep, null, "作息没定过就是 null，不由她设");
  store.setPartnerSettings("hanako", { tier: "clingy" });
  assert.equal(store.getPartnerSettings("hanako").tier, "clingy");
  store.setPartnerSettings("hanako", { proactiveEnabled: true });
  assert.equal(store.getPartnerSettings("hanako").proactiveEnabled, true, "她手动打开后就一直开着");
  assert.equal(store.getPartnerSettings("erin").tier, "sometimes");
});

test("伙伴的设置里能存ta自己写的戳文案和作息", () => {
  const { store } = freshStore();
  store.setPartnerSettings("erin", {
    pokeTemplate: "{name}戳了戳我的帽檐，帽檐歪了。",
    sleep: { start: "01:00", end: "09:00", why: "夜里才清醒", source: "partner" },
  });
  const settings = store.getPartnerSettings("erin");
  assert.match(settings.pokeTemplate, /帽檐/);
  assert.equal(settings.sleep.end, "09:00");
  assert.equal(settings.sleep.source, "partner");
});

test("全局设置有默认的静默时段和总闸", () => {
  const { store } = freshStore();
  const settings = store.getGlobalSettings();
  assert.equal(settings.quiet.start, "23:00");
  assert.ok(settings.globalGate.minGapMinutes > 0);
  store.setGlobalSettings({ quiet: { start: "22:30", end: "07:30" } });
  assert.equal(store.getGlobalSettings().quiet.start, "22:30");
});

test("认识伙伴用哪条模型：设了记得住，不设就跟默认", () => {
  const { store, dir } = freshStore();
  assert.equal(store.getGlobalSettings().recognitionModel, null);
  store.setGlobalSettings({ recognitionModel: { provider: "openai-codex", model: "gpt-5.6-luna" } });
  assert.deepEqual(store.getGlobalSettings().recognitionModel, { provider: "openai-codex", model: "gpt-5.6-luna" });
  assert.deepEqual(
    createStore(dir).getGlobalSettings().recognitionModel,
    { provider: "openai-codex", model: "gpt-5.6-luna" },
    "重启也不丢",
  );
  store.setGlobalSettings({ recognitionModel: { provider: "", model: "" } });
  assert.equal(store.getGlobalSettings().recognitionModel, null, "形状不对就当没设过");
});

test("茶话会用户名称覆盖：有值就用，清空就回到跟随 Hana", () => {
  const { store } = freshStore();
  assert.equal(store.getGlobalSettings().userNameOverride, null);
  store.setGlobalSettings({ userNameOverride: "  小禾  " });
  assert.equal(store.getGlobalSettings().userNameOverride, "小禾");
  store.setGlobalSettings({ userNameOverride: "" });
  assert.equal(store.getGlobalSettings().userNameOverride, null);
});

test("聊天窗头像开关默认是关的，开了之后记得住（重启也不丢）", () => {
  const { store, dir } = freshStore();
  assert.equal(store.getGlobalSettings().messageAvatars, false);
  store.setGlobalSettings({ messageAvatars: true });
  assert.equal(store.getGlobalSettings().messageAvatars, true);

  const again = createStore(dir);
  assert.equal(again.getGlobalSettings().messageAvatars, true);
});

test("等待动效默认还是三个点；改成杯子记得住，也能改回去", () => {
  const { store, dir } = freshStore();
  // 默认必须还是三个点：新动效得她自己点了才算，不能开场就把老手感换掉
  assert.equal(store.getGlobalSettings().typingIndicator, "dots");

  store.setGlobalSettings({ typingIndicator: "cup" });
  assert.equal(store.getGlobalSettings().typingIndicator, "cup");

  const again = createStore(dir);
  assert.equal(again.getGlobalSettings().typingIndicator, "cup", "重启后还是杯子");

  // 退回原来那套
  again.setGlobalSettings({ typingIndicator: "dots" });
  assert.equal(again.getGlobalSettings().typingIndicator, "dots");
});

test("等待动效读到不认识的值得退回三个点，不能让聊天窗空着", () => {
  const { store } = freshStore();
  store.setGlobalSettings({ typingIndicator: "某种以后才有的动效" });
  assert.equal(store.getGlobalSettings().typingIndicator, "dots");
  store.setGlobalSettings({ typingIndicator: null });
  assert.equal(store.getGlobalSettings().typingIndicator, "dots");
});

test("移出伙伴只隐藏清单，聊天、记忆和设置都保留；放回后重启也记得", () => {
  const { store, dir } = freshStore();
  store.appendMessage("probe", { role: "assistant", text: "别把这句弄丢" });
  store.upsertLedger("probe", "2026-09-12", "聊过一天");
  store.setPartnerSettings("probe", { tier: "rare" });

  assert.deepEqual(store.hidePartner("probe"), ["probe"]);
  assert.deepEqual(store.hidePartner("probe"), ["probe"], "重复移出不产生重复项");
  assert.equal(store.isPartnerHidden("probe"), true);
  assert.equal(store.getThread("probe").messages.length, 1);
  assert.equal(store.readMemory("probe").ledger.length, 1);
  assert.equal(store.getPartnerSettings("probe").tier, "rare");

  const hiddenAfterRestart = createStore(dir);
  assert.equal(hiddenAfterRestart.isPartnerHidden("probe"), true);
  assert.deepEqual(hiddenAfterRestart.unhidePartner("probe"), []);
  assert.deepEqual(hiddenAfterRestart.unhidePartner("probe"), [], "重复放回不报错");
  assert.equal(createStore(dir).isPartnerHidden("probe"), false);
});

test("彻底删除：茶话会这边翻不出任何痕迹，本地角色资料也不留", () => {
  const { store, dir } = freshStore();
  store.appendMessage("probe", { role: "assistant", text: "别把这句弄丢" });
  store.upsertLedger("probe", "2026-09-12", "聊过一天");
  store.setPartnerSettings("probe", { tier: "rare" });
  store.saveFavorite({ agentId: "probe", partnerName: "探针", messageId: "m-1", kind: "text", text: "留着这句", at: "2026-09-12T05:00:00.000Z" });
  store.hidePartner("probe");
  store.setLastPartner("probe");
  // 本地角色（酒馆邀请进来的）本体也要一起没。
  store.importTavernPartner({
    source: { appId: "hanabrew-v2-dev", cardId: "探针.png", format: "png" },
    character: { name: "探针", description: "测试角色", personaNotes: [{ label: "性格", text: "话少" }] },
  });
  const localId = store.listLocalPartners()[0].id;
  assert.ok(localId, "本地角色应已导入");
  store.appendMessage(localId, { role: "assistant", text: "酒馆来的那句" });

  const result = store.purgePartner("probe");
  assert.equal(result.favorites, 1, "收藏里属于这位的也要删");
  const reopened = createStore(dir);
  assert.equal(fs.existsSync(path.join(dir, "v2", "partners", "probe")), false, "记忆目录不留");
  assert.equal(fs.existsSync(path.join(dir, "v2", "threads", "probe.json")), false, "聊天文件不留");
  assert.equal(reopened.isPartnerHidden("probe"), false, "不该继续挂在隐藏名单里");
  assert.equal(reopened.getLastPartner(), null, "刚刚在看的那位不能悬空");
  assert.equal(reopened.listFavorites().some((row) => row.agentId === "probe"), false);

  store.purgePartner(localId);
  const afterLocal = createStore(dir);
  assert.equal(afterLocal.listLocalPartners().length, 0, "酒馆角色资料本体不留");
  assert.equal(fs.existsSync(path.join(dir, "v2", "threads", `${localId}.json`)), false);
  assert.equal(afterLocal.getPersonaCache(localId), null);
  assert.throws(() => store.purgePartner("../外面"), /伙伴|编号|不合法/);
});

test("重开一次 store，之前写的东西还在（重启不丢）", () => {
  const { store, dir } = freshStore();
  store.appendMessage("nova", { role: "assistant", text: "在呢" });
  store.upsertLedger("nova", "2026-09-12", "聊了两句");
  store.setPartnerSettings("nova", { tier: "rare" });
  store.setGlobalSettings({ myPokeTemplate: "{name}戳了戳我的肚皮" });

  const again = createStore(dir);
  assert.equal(again.getThread("nova").messages.length, 1);
  assert.equal(again.readMemory("nova").ledger.length, 1);
  assert.equal(again.getPartnerSettings("nova").tier, "rare");
  assert.match(again.getGlobalSettings().myPokeTemplate, /肚皮/);
});

test("主动那层的运行状态跟设置一起过关：重启不重掷、也不丢暂存的话", () => {
  const { store, dir } = freshStore();
  store.setProactiveState("nova", {
    nextDueAt: "2026-09-15T12:00:00.000Z",
    lastSentAt: "2026-09-15T10:00:00.000Z",
    sentToday: { day: "2026-09-15", count: 3 },
    staged: [{ topicId: "tp_1", at: "2026-09-15T11:00:00.000Z" }],
  });
  store.setGlobalRuntime({ lastAnySentAt: "2026-09-15T11:00:00.000Z", sentToday: { day: "2026-09-15", count: 5 } });

  // 重启后先改一个别的东西，再重启一次
  const again = createStore(dir);
  again.setPartnerSettings("nova", { tier: "often" });

  const third = createStore(dir);
  const state = third.getProactiveState("nova");
  assert.equal(state.nextDueAt, "2026-09-15T12:00:00.000Z", "到点时间不被重掷");
  assert.equal(state.sentToday.count, 3, "今天说过几条还在");
  assert.equal(state.staged.length, 1, "想找你说的那句还在");
  assert.equal(third.getGlobalRuntime().sentToday.count, 5, "全局那本也跟着过关");
});

test("伙伴 id 里有奇怪字符直接拒绝，不会生成替代账本", () => {
  const { store } = freshStore();
  assert.throws(() => store.appendMessage("../../evil", { role: "user", text: "x" }), { code: "INVALID_PARTNER_ID" });

});

test("关系适应账独立于 knowing，重启后仍保留并隔离伙伴", () => {
  const { store, dir } = freshStore();
  const guide = {
    id: "g-voice",
    meaning: "我喜欢你多发一点语音",
    kind: "preference",
    scope: "relationship",
    duration: "persistent",
    origin: "explicit",
    sourceMessageIds: ["m-pref"],
    claims: [{ target: "voice.frequency", effect: "prefer", value: "more" }],
    createdAt: "2026-09-22T00:00:00.000Z",
  };
  const firstSaved = store.savePartnerAdaptation("nova", { guides: [guide], exceptions: [{ id: "ex-1", behavior: "voice.frequency", resultMessageId: "m-reply" }], migration: { factsV1CompletedAt: "2026-09-22T12:00:00.000Z", sourceIds: ["m-pref"] } });
  const secondSaved = store.updatePartnerAdaptation("nova", (book) => book);
  store.saveUserAdaptation({ guides: [{ ...guide, id: "g-wide", scope: "user-wide" }] });
  const reopened = createStore(dir);
  assert.equal(firstSaved.revision, 1);
  assert.equal(secondSaved.revision, 2, "每次关系账写入都要推进 revision，旧建议才能被识别");
  assert.equal(reopened.getPartnerAdaptation("nova").guides[0].id, "g-voice");
  assert.equal(reopened.getPartnerAdaptation("nova").migration.factsV1CompletedAt, "2026-09-22T12:00:00.000Z");
  assert.deepEqual(reopened.getPartnerAdaptation("nova").migration.sourceIds, ["m-pref"]);
  assert.equal(reopened.getUserAdaptation().guides[0].scope, "user-wide");
  assert.equal(reopened.getPartnerAdaptation("other").guides.length, 0);
  assert.equal(reopened.getKnowing("nova").relationship.familiarity.turns, 0);
});

test("伙伴目录枚举失败时保留 user-wide 恢复账，不能把扫描失败冒充零伙伴", () => {
  assert.match(storeSource, /catch \{ return null; \}[\s\S]*?if \(!partnerIds\) return false;/);
});

test("user-wide guide 忘掉或被取代时，会回退所有伙伴账本里的派生 habit", () => {
  const { store } = freshStore();
  const guide = {
    id: "g-wide",
    meaning: "所有伙伴都先给建议",
    kind: "preference",
    scope: "user-wide",
    duration: "persistent",
    origin: "explicit",
    sourceMessageIds: ["m-wide"],
    claims: [{ target: "reply.advice-style", effect: "prefer", value: "advice-first" }],
    status: "active",
    createdAt: "2026-09-20T00:00:00.000Z",
  };
  store.saveUserAdaptation({ guides: [guide] });
  for (const agentId of ["nova", "luna"]) {
    store.savePartnerAdaptation(agentId, {
      exceptions: [{ id: `ex-${agentId}`, behavior: "reply.advice-style", guideIds: ["g-wide"], outcome: "committed" }],
      habitChanges: [{ key: "reply.advice-style", guideIds: ["g-wide"], state: "settled" }],
    });
  }
  store.savePartnerAdaptation("terra", {
    guides: [{ ...guide, scope: "relationship" }],
    exceptions: [{ id: "ex-terra", behavior: "reply.advice-style", guideIds: ["g-wide"], outcome: "committed" }],
    habitChanges: [{ key: "reply.advice-style", guideIds: ["g-wide"], state: "settled" }],
  });
  const repaired = store.saveUserAdaptation({ guides: [{ ...guide, status: "revoked", revokedAt: "2026-09-22T12:00:00.000Z" }], pendingInvalidationGuideIds: ["g-wide"] });
  assert.deepEqual(repaired.pendingInvalidationGuideIds, [], "跨账本回退完成后才清恢复账；若中断，下次启动会重试");
  for (const agentId of ["nova", "luna"]) {
    const book = store.getPartnerAdaptation(agentId);
    assert.equal(book.exceptions[0].sourceGuideRevoked, true);
    assert.equal(book.habitChanges[0].state, "reverted");
  }
  assert.equal(store.getPartnerAdaptation("terra").habitChanges[0].state, "settled", "极旧数据跨 scope 撞 ID 时不能误伤仍 active 的伙伴级 guide");
});

test("统一 exception 入口按稳定 id 幂等提交，近同时写入不同破例不会互相覆盖", () => {
  const { store } = freshStore();
  store.commitException("nova", { id: "voice.frequency|m-v", behavior: "voice.frequency", resultMessageId: "m-v", outcome: "committed" });
  store.commitException("nova", { id: "sticker.permission|m-s", behavior: "sticker.permission", resultMessageId: "m-s", outcome: "committed" });
  store.commitException("nova", { id: "voice.frequency|m-v", behavior: "voice.frequency", resultMessageId: "m-v", description: "补齐描述", outcome: "committed" });
  const rows = store.getPartnerAdaptation("nova").exceptions;
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row.id === "voice.frequency|m-v").description, "补齐描述");
  const finalized = store.finalizeException("nova", "sticker.permission|m-s", { consolidated: true });
  assert.equal(finalized.exceptions.find((row) => row.id === "sticker.permission|m-s").consolidated, true);
});

test("表情包 stable subject 经 store 往返后仍能进入正式策略过滤", () => {
  const { store } = freshStore();
  store.savePartnerAdaptation("nova", {
    guides: [canonicalGuide({
      id: "allow-one-sticker",
      meaning: "这张可以用",
      kind: "permission",
      claims: [{ target: "sticker.permission", effect: "allow", value: "specific", subject: "source:stk-2" }],
    })],
  });
  const policy = resolveStickerPolicy({ guides: store.getPartnerAdaptation("nova").guides });
  const catalog = {
    stickers: [{ id: "stk-1" }, { id: "stk-2" }],
    byId: new Map([["stk-1", { id: "stk-1" }], ["stk-2", { id: "stk-2" }]]),
    preferred: new Set(["stk-1", "stk-2"]),
  };
  assert.deepEqual(applyStickerPolicy(catalog, policy).stickers.map((row) => row.id), ["stk-2"]);
});

test("关系适应账撤回来源会同时撤伙伴级与 user-wide guide，并回退引用习惯", () => {
  const { store } = freshStore();
  const book = {
    guides: [{ id: "g-1", meaning: "先陪我", origin: "explicit", sourceMessageIds: ["m-1"] }],
    exceptions: [{ id: "ex-1", behavior: "reply.advice-style", outcome: "committed", guideIds: ["g-1"], committedAt: "2026-09-22T00:30:00.000Z", lifeDay: "2026-09-22" }],
    feedbackEvents: [{ id: "fb-1", exceptionId: "ex-1", type: "explicit-like", polarity: "positive", sourceMessageId: "m-1", lifeDay: "2026-09-22", at: "2026-09-22T00:35:00.000Z" }],
    habitChanges: [{ key: "reply.advice-style", description: "先陪再分析", state: "emerging", guideIds: ["g-1"] }],
  };
  store.savePartnerAdaptation("nova", book);
  store.saveUserAdaptation({
    ...book,
    guides: [{ ...book.guides[0], id: "g-wide", scope: "user-wide" }],
    habitChanges: [{ ...book.habitChanges[0], guideIds: ["g-wide"] }],
  });
  const at = new Date("2026-09-22T08:35:00+08:00");
  const next = store.revokePartnerGuidesBySource("nova", "m-1", at);
  const wide = store.revokeUserGuidesBySource("m-1", at);
  assert.equal(next.guides[0].status, "revoked");
  assert.equal(next.habitChanges[0].state, "reverted");
  assert.equal(next.exceptions[0].sourceGuideRevoked, true);
  assert.equal(next.feedbackEvents.length, 0);
  assert.equal(wide.guides[0].status, "revoked");
  assert.equal(wide.habitChanges[0].state, "reverted");
});

test("关系账、性格和爱好各存一本，重启还在", () => {
  const { store, dir } = freshStore();
  const fresh = store.getKnowing("nova");
  assert.equal(fresh.relationship.familiarity.turns, 0);
  assert.equal(fresh.relationship.stage, 0);
  assert.deepEqual(fresh.hobbies, []);
  assert.equal(hasPersonality(fresh.personality), false);

  store.saveKnowing("nova", {
    relationship: {
      ...fresh.relationship,
      familiarity: { ...fresh.relationship.familiarity, turns: 7, activeDays: 3 },
    },
    personality: applyPersonalityPreset("quiet"),
    hobbies: [{ name: "拼图", reason: "喜欢慢慢来", origin: "born" }],
  });

  const again = createStore(dir).getKnowing("nova");
  assert.equal(again.relationship.familiarity.turns, 7);
  assert.equal(again.relationship.familiarity.activeDays, 3);
  assert.deepEqual(again.personality.surface.tags, ["安静"]);
  assert.equal(again.hobbies.length, 1);
  assert.equal(again.hobbies[0].origin, "born");
});

test("自动那份和ta的来历各自存一份，没存过就是 null", () => {
  const { store, dir } = freshStore();
  const fresh = store.getKnowing("nova");
  assert.equal(fresh.personalityAuto, null, "没判过就是空，不是一份空性格");
  assert.equal(fresh.personalityFrom, null, "来历不详就不编");

  const auto = applyPersonalityPreset("gentle");
  store.saveKnowing("nova", { ...fresh, personality: auto, personalityAuto: auto, personalityFrom: "auto" });
  const mine = { ...applyPersonalityPreset("lively"), updatedAt: auto.updatedAt };
  store.saveKnowing("nova", { ...store.getKnowing("nova"), personality: mine, personalityFrom: "user" });

  const again = createStore(dir).getKnowing("nova");
  assert.deepEqual(again.personality.surface.tags, ["俏皮"], "现在用的是她调的那份");
  assert.deepEqual(again.personalityAuto.surface.tags, ["温柔"], "自动那份原样放着，没被盖掉");
  assert.equal(again.personalityFrom, "user");
});

test("起跑线单独躺一格，跟账本分开", () => {
  const { store, dir } = freshStore();
  assert.equal(store.getKnowing("nova").relationSeed, null, "没量过就是空");

  const seed = { turns: 80, activeDays: 30, label: "很熟了", trace: 22983, source: "auto", measuredAt: "2026-09-12T00:00:00.000Z" };
  const fresh = store.getKnowing("nova");
  store.saveKnowing("nova", { ...fresh, relationSeed: seed });

  const again = createStore(dir).getKnowing("nova");
  assert.equal(again.relationSeed.turns, 80);
  assert.equal(again.relationSeed.source, "auto");
  assert.equal(again.relationship.familiarity.turns, 0, "账本还是零：起跑线不算她聊过的");

  // 撤掉起跑线：账本不受影响
  store.saveKnowing("nova", { ...store.getKnowing("nova"), relationSeed: null });
  assert.equal(createStore(dir).getKnowing("nova").relationSeed, null);
});

test("knowing 文件坏了就当没调过，不炸", () => {
  const { store, dir } = freshStore();
  const file = path.join(dir, "v2", "partners", "nova", "knowing.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "{不是 json", "utf8");
  const knowing = store.getKnowing("nova");
  assert.equal(knowing.relationship.familiarity.turns, 0);
  assert.deepEqual(knowing.hobbies, []);
});

test("清聊天不清这一层账", () => {
  const { store } = freshStore();
  store.saveKnowing("nova", {
    relationship: createRelationship(),
    personality: applyPersonalityPreset("clear"),
    hobbies: [],
  });
  store.clearThread("nova");
  assert.deepEqual(store.getKnowing("nova").personality.surface.tags, ["清醒"]);
});

test("ta看到她的话要盖个 readAt：刷新还在，没看到就是没看到", () => {
  const { store } = freshStore();
  const one = store.appendMessage("nova", { role: "user", text: "在吗" });
  store.appendMessage("nova", { role: "assistant", text: "在呢" });
  const two = store.appendMessage("nova", { role: "user", text: "刚才那事" });
  store.appendMessage("nova", { role: "user", text: "还在吗" });

  assert.equal(store.getThread("nova").messages.every((m) => !m.readAt), true, "刚发出去都还是未读");

  const at = "2026-09-13T01:00:00.000Z";
  assert.deepEqual(store.markUserMessagesRead("nova", at).length, 3, "三条她的话都算看到过了");
  assert.deepEqual(store.markUserMessagesRead("nova", at), [], "再盖一遍不该重复计");

  const thread = store.getThread("nova");
  for (const row of thread.messages.filter((m) => m.role === "user")) assert.equal(row.readAt, at);
  for (const row of thread.messages.filter((m) => m.role === "assistant")) {
    assert.equal(row.readAt, undefined, "她读ta的话是另一本账（readThroughId），别混");
  }
  assert.equal(thread.messages.find((m) => m.id === one.id).readAt, at);
  assert.equal(thread.messages.find((m) => m.id === two.id).readAt, at);
});

test("模型不可用时那条不算 ta 看到过：未读得一直挂着", () => {
  const { store } = freshStore();
  store.appendMessage("nova", { role: "user", text: "看这个", notice: { code: "MODEL_UNAVAILABLE", kind: "quota", text: "接不上话" } });
  store.appendMessage("nova", { role: "user", text: "还在吗" });

  const at = "2026-10-02T12:00:00.000Z";
  const touched = store.markUserMessagesRead("nova", at);
  assert.deepEqual(touched.length, 1, "只盖了后一条");
  const thread = store.getThread("nova");
  const first = thread.messages[0];
  assert.equal(first.readAt, undefined, "ta 压根没收到这条，盖已读就是假收据");
  assert.equal(thread.messages[1].readAt, at);
});

test("今日情境默认关：没打开就不往提示词里塞拾光记的日子", () => {
  const { store, dir } = freshStore();
  assert.equal(store.getGlobalSettings().daybookEnabled, false);
  store.setGlobalSettings({ daybookEnabled: true });
  assert.equal(store.getGlobalSettings().daybookEnabled, true);
  assert.equal(createStore(dir).getGlobalSettings().daybookEnabled, true);
});

test("今日情境从关到开：清掉「今天露过」的记账，打开就能看到效果", () => {
  const { store } = freshStore();
  store.setPartnerSettings("nova", { daybook: { lifeDay: "2026-09-19", hash: "abc" } });
  assert.ok(store.getPartnerSettings("nova").daybook);
  store.clearDaybookMarks();
  assert.equal(store.getPartnerSettings("nova").daybook, null);
});

test("只读视图 peekThread 不深拷贝，getThread 仍给独立副本", () => {
  const { store, dir } = freshStore();
  store.appendMessage("nova", { role: "user", text: "在吗" });
  const view = store.peekThread("nova");
  assert.equal(view.messages[0].text, "在吗");
  assert.equal(store.peekThread("nova"), view, "缓存命中时只读视图不再复制一遍");
  const copy = store.getThread("nova");
  assert.notEqual(copy, view);
  copy.messages[0].text = "改坏了";
  assert.equal(store.peekThread("nova").messages[0].text, "在吗", "getThread 的副本改动不污染缓存");
  assert.equal(createStore(dir).getThread("nova").messages[0].text, "在吗");
});
