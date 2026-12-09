import test from "node:test";
import assert from "node:assert/strict";
import {
  COMMISSION_CAP,
  PHOTO_DELIVERY_FALLBACKS,
  commissionOpeningText,
  commissionStillValid,
  normalizeCommissions,
  photoDeliveryFallback,
  stickerDeliveryText,
  stickerOpeningText,
  usablePhotoDeliveryLine,
} from "../lib/photo-commission.js";
import { stickerDraftPrompt } from "../lib/pending-shares.js";
import { hasImagePromise, hasStickerPromise } from "../lib/chat-image.js";

function row(id, extra = {}) {
  return {
    id,
    status: "pending",
    prompt: "桌上的咖啡杯",
    self: false,
    caption: "",
    createdAt: new Date().toISOString(),
    ...extra,
  };
}

test("自制表情送到时得有一句话，且不再复述上一轮的承诺", () => {
  // 实机（2026-12-02）：只丢一张图、上面还顶着一条「[图片]」，看着像发错了。
  assert.equal(stickerDeliveryText(""), "我那张弄好了，给你看", "什么都没写也得有一句交代");
  // 2026-12-06：图到了必须有交代，但不再把上一轮那句承诺原样再发一遍（她听过了）。
  assert.equal(stickerDeliveryText("那我去试试哈\n真弄出来了第一张就甩给你"), "我那张表情做好了，你看看像不像。", "不复述开场白，只说一句短而真的");
  // 只是闲聊几句的别硬凑（调用点会补一句最短的交代）。
  assert.equal(stickerDeliveryText("今天天气还行"), "", "没有答应过就不硬凑");
  assert.equal(stickerDeliveryText("困死了 眼睛都睁不开\n不过这张捧茶茶的乖得很 我先收一哈"), "", "整段也不再重发");
});

test("自制表情那一轮不开照片单：说「去弄」不算拍照承诺", () => {
  // 实机（2026-12-02 13:10）：表情单那轮回「我去拍一张」，下一轮这句话又被当成拍照承诺，
  // 两条线路各开一单，先来一张表情再来一张窗外。
  const stickerLine = stickerOpeningText("");
  assert.equal(hasStickerPromise(stickerLine), true, "这句话是表情承诺，要能被表情那一路认出来，不能拐去拍照");
  assert.match(stickerLine, /表情/);
  assert.equal(stickerOpeningText("好好好 我这就去弄 弄好就丢给你看"), "好好好 我这就去弄 弄好就丢给你看", "有正文就用正文");
});

test("自制表情的提示词用她验证过的那一句，不堆否定句", () => {
  const prompt = stickerDraftPrompt();
  assert.match(prompt, /参考图1/, "图一是动作神态画风");
  assert.match(prompt, /图2|图二/, "图二是要画的人物");
  assert.match(prompt, /画风/);
  // 她自己的对照（2026-12-02）：这堆话反而让模型把画风当成不能用的东西
  assert.doesNotMatch(prompt, /不照搬/, "旧口径里「不照搬画风」是画风跑偏的直接原因");
  assert.doesNotMatch(prompt, /不许换/, "否定句堆多了会让模型两头不靠");
});

test("自制表情的委托不能把动作参考丢在归一化这一步", () => {
  // 实机（2026-12-02）：归一化只留了 scene/meta，sticker 被吃了，
  // 后台只能拿角色参考照画，做出来的是普通照片，不是照她那版。
  const [kept] = normalizeCommissions([row("a", {
    self: true,
    sticker: { path: "C:/data/v2/attachments/img_her.bin", title: "早安表情", sourceAttachmentId: "img_her" },
  })]);
  assert.equal(kept.sticker?.path, "C:/data/v2/attachments/img_her.bin");
  assert.equal(kept.sticker?.title, "早安表情");
  assert.equal(kept.sticker?.sourceAttachmentId, "img_her");
  const [broken] = normalizeCommissions([row("b", { sticker: { path: "" } })]);
  assert.equal(broken.sticker, undefined, "没路径的不算动作参考");
});

test("委托账本只认自己那几种状态，坏的丢掉", () => {
  const rows = normalizeCommissions([
    row("a"),
    { id: "b", status: "weird", prompt: "x" },
    { id: "c", status: "pending", prompt: "" },
    { status: "pending", prompt: "没有编号" },
    row("d", { status: "sent", attachmentId: "img_1" }),
  ]);
  const ids = rows.map((entry) => entry.id);
  assert.ok(ids.includes("a"));
  assert.ok(ids.includes("d"));
  assert.ok(!ids.includes("b"));
  assert.ok(!ids.includes("c"));
  assert.equal(rows.filter((entry) => entry.id === "d")[0].attachmentId, "img_1");
});

test("在挂的委托不超过上限，超了丢最旧的", () => {
  const many = Array.from({ length: COMMISSION_CAP + 3 }, (_, index) => row(`c${index}`));
  const rows = normalizeCommissions(many);
  assert.equal(rows.filter((entry) => entry.status === "pending").length, COMMISSION_CAP);
  assert.ok(!rows.some((entry) => entry.id === "c0"));
  assert.ok(rows.some((entry) => entry.id === `c${COMMISSION_CAP + 2}`));
});

test("委托过期、档位关掉、换了参考照，都不再拍", () => {
  const now = Date.now();
  const fresh = row("a", { createdAt: new Date(now - 1000).toISOString(), referenceId: "ref_1" });
  assert.equal(commissionStillValid(fresh, { referenceId: "ref_1", tier: "normal", now }), true);
  assert.equal(commissionStillValid(fresh, { referenceId: "ref_1", tier: "off", now }), false);
  // 不出镜的图不受参考照影响；出镜的换了参考照就作废。
  assert.equal(commissionStillValid(fresh, { referenceId: "ref_2", tier: "normal", now }), true);
  const selfie = row("c", { self: true, referenceId: "ref_1", createdAt: new Date(now - 1000).toISOString() });
  assert.equal(commissionStillValid(selfie, { referenceId: "ref_2", tier: "normal", now }), false);
  const old = row("b", { createdAt: new Date(now - 60 * 60_000).toISOString() });
  assert.equal(commissionStillValid(old, { tier: "normal", now }), false);
  assert.equal(commissionStillValid({ ...fresh, status: "sent" }, { referenceId: "ref_1", tier: "normal", now }), false);
});

test("这一轮先发的话：它写了什么就发什么，一个字不改（2026-12-03）", () => {
  // 以前会把「给你看看」整句换掉，换成写死的「我去拍一张，等会儿发你哈～」，
  // 她连着好几轮看到一模一样的句子，模型自己想说的话从来没露过面。
  assert.equal(commissionOpeningText({ caption: "今天这杯拿铁好看" }), "今天这杯拿铁好看");
  assert.equal(commissionOpeningText({ caption: "给你看看" }), "给你看看", "正文原样发，不再替换");
  assert.equal(commissionOpeningText({ caption: "" }), "", "没写正文就不替它开口");
});

test("图送到时得有一句话，但不许是套话、也不许把上一轮原话再发一遍（2026-12-09）", () => {
  // 来处：她翻聊天记录——先说「不太好意思拿给你看」，图到了却一个字都没有。
  // 写死台词该拆（2026-12-03），但一声不响丢张图更加不行。
  assert.equal(usablePhotoDeliveryLine("就这个样子，阴沉沉的", { said: "不太好意思拿给你看" }), "就这个样子，阴沉沉的");
  // 交代流程的套话：以前反复撞车的就是这两种。
  assert.equal(usablePhotoDeliveryLine("拍好了，给你看看～"), "");
  assert.equal(usablePhotoDeliveryLine("这就发你"), "");
  // 同一句话再发一遍：后面那条还顶着图，看着像卡住重发（2026-11-28）。
  assert.equal(usablePhotoDeliveryLine("窗外的银杏叶落了一地", { said: "窗外的银杏叶落了一地" }), "");
  // 太长、带标记、带链接的都当没说出来。
  assert.equal(usablePhotoDeliveryLine("这一大片阴沉沉的天压得很低，远处的楼顶都模糊成一片灰了，成都的冬天就是这样子", {}), "");
  assert.equal(usablePhotoDeliveryLine("[图片]你看"), "");
  assert.equal(usablePhotoDeliveryLine(""), "");
});

test("配文没生成出来时的兑底：挑一句最近没说过的", () => {
  assert.equal(photoDeliveryFallback({}), PHOTO_DELIVERY_FALLBACKS[0]);
  assert.equal(photoDeliveryFallback({ recent: [{ text: "喏，你看嘛" }] }), PHOTO_DELIVERY_FALLBACKS[1], "刚说过就换一句");
  const allSaid = PHOTO_DELIVERY_FALLBACKS.map((text) => ({ text }));
  assert.equal(photoDeliveryFallback({ recent: allSaid }), PHOTO_DELIVERY_FALLBACKS[0], "全说过也不能交白卷");
});
