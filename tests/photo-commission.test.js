import test from "node:test";
import assert from "node:assert/strict";
import {
  COMMISSION_CAP,
  commissionCaptionText,
  commissionOpeningText,
  commissionStillValid,
  normalizeCommissions,
  stickerDeliveryText,
  stickerOpeningText,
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

test("自制表情送到时得有一句话，还必须是表情气泡不是附件图", () => {
  // 实机（2026-12-02）：只丢一张图、上面还顶着一条「[图片]」，看着像发错了。
  assert.equal(stickerDeliveryText(""), "我那张弄好了，给你看", "什么都没写也得有一句交代");
  assert.equal(stickerDeliveryText("那我去试试哈\n真弄出来了第一张就甩给你"), "真弄出来了第一张就甩给你", "当初应下的那句就是兜现的话");
  // 2026-12-03：它这一轮写了别的话也照发。以前找不到「弄好了」就一律换成默认句，
  // 一天撞两次，她那边看着像失忆重播。
  assert.equal(stickerDeliveryText("今天天气还行"), "今天天气还行", "它自己写的那句比系统台词好");
  assert.equal(stickerDeliveryText("困死了 眼睛都睁不开\n不过这张捧茶茶的乖得很 我先收一哈"), "困死了 眼睛都睁不开\n不过这张捧茶茶的乖得很 我先收一哈");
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

test("图拍好之后不补字：图自己就是答复（2026-12-03）", () => {
  // 同一句话连发两遍（第二遍还顶着图）实机看过一回：像卡住了重发一次。
  // 「拍好了，给你看看～」也是写死的，反复出现像复读。
  assert.equal(commissionCaptionText({ caption: "今天这杯拿铁好看" }), "");
  assert.equal(commissionCaptionText({ caption: "给你看看" }), "", "承诺过也不补，图到了就是兑现");
  assert.equal(commissionCaptionText({ caption: "" }), "");
});
