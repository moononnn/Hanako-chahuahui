import test from "node:test";
import assert from "node:assert/strict";
import {
  registerExtraImageTier, normalizeImageTier, photoShareChance, chatImagePrompt, pickPhotoShare,
  GLOBAL_IMAGE_LIMITS, PARTNER_IMAGE_LIMITS, IMAGE_TIERS,
} from "../lib/chat-image.js";

/**
 * 2026-11-26 实机排障：测试档只配了额度，没配发图概率和意愿文案，
 * 结果档位显示「开」，日志里却全是 tier-off，一张图都出不来。
 * 这组用例锁住「三样必须一起给」，以后少给一样就当场红。
 */
test("开发档位只给额度不算生效：概率和意愿缺一就整档退回", () => {
  assert.equal(registerExtraImageTier({ id: "probe_only_limits", global: 50, partner: 50 }), false, "没有概率和意愿不能注册");
  assert.equal(normalizeImageTier("probe_only_limits"), "off", "注册失败就不该被当成有效档位");
  assert.equal(IMAGE_TIERS.includes("probe_only_limits"), false, "失败的注册不能留下档位名");
  assert.equal(GLOBAL_IMAGE_LIMITS.probe_only_limits, undefined);

  assert.equal(registerExtraImageTier({ id: "probe_no_willing", global: 50, partner: 50, chance: 0.5 }), false, "有概率没意愿也不行");
  assert.equal(registerExtraImageTier({ id: "probe_bad_chance", global: 50, partner: 50, chance: 0, willingness: "x" }), false, "概率为 0 等于关着");
});

test("三样给齐：档位、额度、发图概率、提示词意愿都到位", () => {
  const ok = registerExtraImageTier({
    id: "probe_full", global: 50, partner: 50, chance: 0.7,
    willingness: "【发图意愿：测试档】这一档愿意主动发图。",
  });
  assert.equal(ok, true);
  assert.equal(normalizeImageTier("probe_full"), "probe_full");
  assert.equal(GLOBAL_IMAGE_LIMITS.probe_full, 50);
  assert.equal(PARTNER_IMAGE_LIMITS.probe_full, 50);
  assert.equal(photoShareChance("probe_full"), 0.7);

  // 主动照片那一路：概率真的大于 0，才可能被抽中。
  assert.equal(pickPhotoShare({ enabled: true, tier: "probe_full", hasContext: true, random: () => 0.1 }), true);
  assert.equal(pickPhotoShare({ enabled: true, tier: "probe_full", hasContext: true, random: () => 0.9 }), false);

  // 聊天那一路：意愿文案必须进提示词，否则模型不知道自己能发图。
  const prompt = chatImagePrompt({ enabled: true, hasReference: true, tier: "probe_full" });
  assert.match(prompt, /发图意愿：测试档/);
  assert.match(prompt, /生图能力已接通/);
});

test("公开四档不受开发档位影响", () => {
  for (const [tier, chance] of [["less", 0.25], ["normal", 0.5], ["more", 0.8]]) {
    assert.equal(photoShareChance(tier), chance);
  }
  assert.equal(photoShareChance("off"), 0);
  assert.equal(chatImagePrompt({ enabled: true, hasReference: true, tier: "off" }), "");
});