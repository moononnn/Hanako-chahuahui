import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { parseChatImage, normalizeImageTier, chatImagePrompt, pickPhotoShare, photoSharePrompt, shouldDegradePhotoShare, hasImagePromise, stripImagePromises, hasStickerPromise, pickSelfSticker } from "../lib/chat-image.js";
import { createImageQuota } from "../lib/image-quota.js";
function setup(t, global = "more", partner = "less") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-image-quota-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let date = new Date(2026, 10, 10, 23, 59);
  const settings = { imageTier: global };
  const partners = { one: { imageTier: partner }, two: { imageTier: partner } };
  const options = { getGlobal: () => settings, getPartner: id => partners[id], now: () => date };
  return { dir, settings, partners, options, quota: createImageQuota(dir, options), nextDay() { date = new Date(2026, 10, 11, 0, 1); } };
}
test("生图档位缺失、旧值、对象均关闭，不自动启用", () => {
  for (const value of [undefined, null, true, 1, "sometimes", {}, "OFF"]) assert.equal(normalizeImageTier(value), "off");
  assert.equal(normalizeImageTier("normal"), "normal");
  assert.equal(chatImagePrompt({ enabled: false }), "");
  assert.match(chatImagePrompt({ enabled: true }), /只能self=false/);
});
test("伙伴档位区分主动发图意愿，不设发满指标；参考照和单图协议仍生效", () => {
  const labels = { less: "少一些", normal: "适中", more: "多一些" };
  const prompts = Object.entries(labels).map(([tier, label]) => {
    const prompt = chatImagePrompt({ enabled: true, hasReference: true, tier });
    assert.ok(prompt.includes(`【发图意愿：${label}】`));
    assert.match(prompt, /不必等对方明确索要/);
    assert.match(prompt, /生图能力已接通/);
    assert.match(prompt, /回复前先考虑一下/);
    assert.match(prompt, /主动把发照片作为一种表达选择/);
    assert.match(prompt, /决定分享时要实际输出生图标记/);
    assert.match(prompt, /都不会生成图片/);
    assert.match(prompt, /不要为了用完额度凑图/);
    assert.match(prompt, /不按固定轮数或随机抽签塞图/);
    assert.match(prompt, /避免重复/);
    assert.match(prompt, /必须self=true/); assert.match(prompt, /一次最多一张/);
    assert.match(prompt, /配文只随成功的图片一起发|照片随后会自己来/);
    // 2026-11-27：生图改委托制，这一轮不等图，照片随后单独发来。
    assert.match(prompt, /这一轮不会等你出图/);
    return prompt;
  });
  assert.equal(new Set(prompts).size, 3);
  assert.match(prompts[0], /普通闲聊优先文字/);
  assert.match(prompts[1], /自己的穿搭、吃喝、出门或小发现/);
  assert.match(prompts[2], /积极考虑主动拍/);
  for (const tier of ["off", "bad", null, 5, {}]) assert.equal(chatImagePrompt({ enabled: true, tier }), "");
  for (const tier of Object.keys(labels)) assert.equal(chatImagePrompt({ enabled: false, tier }), "");
  assert.match(chatImagePrompt({ enabled: true, hasReference: false, tier: "more" }), /只能self=false/);
});
test("生活照片候选按伙伴档位增加机会，关门、无依据或刚发图时不选", () => {
  const base = { enabled: true, hasContext: true, tier: "more", random: () => 0 };
  assert.equal(pickPhotoShare(base), true);
  for (const patch of [{ enabled: false }, { hasContext: false }, { blocked: true }, { recentPhoto: true }, { tier: "off" }]) {
    assert.equal(pickPhotoShare({ ...base, ...patch }), false);
  }
  assert.equal(pickPhotoShare({ ...base, tier: "less", random: () => 0.3 }), false);
  assert.equal(pickPhotoShare({ ...base, tier: "normal", random: () => 0.3 }), true);
  assert.equal(pickPhotoShare({ ...base, tier: "normal", random: () => 0.5 }), false);
  assert.equal(pickPhotoShare({ ...base, tier: "more", random: () => 0.5 }), true);
  for (const tier of ["less", "normal", "more"]) assert.equal(pickPhotoShare({ ...base, tier, random: () => 0.99 }), false);
  assert.match(photoSharePrompt(), /这一轮专门考虑/);
  assert.match(photoSharePrompt(), /最近真实聊天和已有角色状态/);
  // 2026-12-04：允许真实生活照，也允许你刻意创作的一张（涂鸦/插画/视觉笑话）；
  // 不再强制“必须实际写出一个生图标记”——没值得给的画面就只说话。
  assert.match(photoSharePrompt(), /涂鸦、插画、视觉笑话/u);
  assert.match(photoSharePrompt(), /不是非出图不可/u);
  assert.doesNotMatch(photoSharePrompt(), /必须实际写出一个生图标记/);
});
test("抽中生活照但这轮生图不可用时退回文字，不把整条主动消息丢掉", () => {
  assert.equal(shouldDegradePhotoShare({ photoShare: true, imageEnabled: false }), true);
  assert.equal(shouldDegradePhotoShare({ photoShare: true }), true);
  assert.equal(shouldDegradePhotoShare({ photoShare: true, imageEnabled: true }), false);
  assert.equal(shouldDegradePhotoShare({ photoShare: false, imageEnabled: false }), false);
  assert.equal(shouldDegradePhotoShare(), false);
});

test("专门照片候选的提示不再要求回退文字，出镜邀请取决于参考照", () => {
  const prompt = chatImagePrompt({ enabled: true, tier: "less", shareOnly: true });
  assert.match(prompt, /输出\[不回\]/);
  assert.doesNotMatch(prompt, /只聊文字|没有合适画面就继续聊天|普通闲聊优先文字|也别硬凑/);
  assert.match(prompt, /这一轮不许空手/);
  assert.match(prompt, /\[生图:/);
  assert.match(photoSharePrompt({ hasReference: true }), /可以自己出镜/);
  assert.doesNotMatch(photoSharePrompt({ hasReference: false }), /可以自己出镜/);
  assert.match(photoSharePrompt({ hasReference: false }), /可以用 self=false.*涂鸦/u);
  const optional = chatImagePrompt({ enabled: true, tier: "less", shareOnly: true, optionalShare: true });
  assert.match(optional, /可以只聊文字/u);
  assert.doesNotMatch(optional, /不许空手|这轮就是要给她一张图/u);
});
test("伙伴可选择露脸、背影或局部，也可以不出镜；self取决于是否本人出现", () => {
  const withReference = chatImagePrompt({ enabled: true, hasReference: true, tier: "more" });
  assert.match(withReference, /出镜与否由你选择/);
  assert.match(withReference, /露脸、拍背影、侧影或只拍自己的手部/);
  assert.match(withReference, /包括不露脸的背影和局部/);
  assert.match(withReference, /参考照不代表必须露脸/);
  assert.match(withReference, /不出镜时用self=false/);
  const withoutReference = chatImagePrompt({ enabled: true, hasReference: false });
  assert.match(withoutReference, /只能self=false/);
  assert.match(withoutReference, /不用陌生人的脸、背影或手部冒充自己/);
});
test("照片协议带括号与转义仍正确，正文不含内部JSON", () => {
  const request = { prompt: '窗外的雨[夜色]和一张写着"晴"的纸', self: false };
  const parsed = parseChatImage(`瞅一眼\n[生图:${JSON.stringify(request)}]`);
  assert.equal(parsed.text, "瞅一眼");
  assert.deepEqual(parsed.request, request);
});
test("坏协议、半截、未知字段及多次标记不触发生图", () => {
  for (const raw of ['[生图:{bad}]', '[生图:{"prompt":"猫"', '[生图:{"prompt":"猫","self":"false"}]', '[生图:{"prompt":"猫","self":false,"path":"x"}]']) {
    const parsed = parseChatImage(`正文\n${raw}`);
    assert.equal(parsed.request, null);
    assert.equal(parsed.text.includes("生图"), false);
  }
  const multiline = parseChatImage('正文\n[生图:{\n"prompt":"猫",\n"self":false}');
  assert.equal(multiline.text, "正文");
  assert.equal(multiline.request, null);
  const marker = '[生图:{"prompt":"猫","self":false}]';
  assert.equal(parseChatImage(marker + marker).request, null);
});
test("解析诊断区分未请求、有效与无效协议，不暴露内容", () => {
  assert.equal(parseChatImage("今天聊聊天").status, "none");
  const marker = '[生图:{"prompt":"窗边咖啡","self":false}]';
  assert.equal(parseChatImage(marker).status, "valid");
  for (const text of ['[生图:{坏json}]', '[生图:{"prompt":"猫"}]', marker + marker, '[生图:{"prompt":"猫"', '[生图:{坏json}]' + marker]) {
    assert.equal(parseChatImage(text).status, "invalid");
  }
});
test("两层默认关闭不预占；全局关闭保留伙伴设置", t => {
  const { quota, settings, partners } = setup(t, "off");
  assert.equal(quota.reserve("one"), null);
  assert.equal(partners.one.imageTier, "less");
  settings.imageTier = "more";
  assert.ok(quota.reserve("one"));
  assert.equal(quota.reserve("one"), null);
});
test("跨伙伴共用总额度，预占在await前同步生效", t => {
  const { quota, partners } = setup(t, "less", "more");
  assert.ok(quota.reserve("one")); assert.ok(quota.reserve("one"));
  assert.ok(quota.reserve("two")); assert.ok(quota.reserve("two"));
  assert.equal(quota.reserve("one"), null);
  assert.equal(quota.usage("two").globalPending, 4);
  partners.two.imageTier = "off";
  assert.equal(quota.available("two"), false);
});
test("多一些档每位伙伴 8 次，所有伙伴合计 32 次", t => {
  const { quota, partners } = setup(t, "more", "more");
  for (const id of ["one", "two", "three", "four", "five"]) partners[id] = { imageTier: "more" };
  for (const id of ["one", "two", "three", "four"]) {
    for (let i = 0; i < 8; i++) {
      const reservation = quota.reserve(id);
      assert.ok(reservation);
      quota.settle(reservation, "success");
    }
    assert.equal(quota.reserve(id), null);
  }
  assert.equal(quota.usage("five").globalUsed, 32);
  assert.equal(quota.reserve("five"), null);
});
test("明确失败释放，成功和未知不能重试绕过限额，重启仍占位", t => {
  const { quota, dir, options } = setup(t);
  const first = quota.reserve("one"); quota.settle(first, "failed");
  const second = quota.reserve("one"); quota.settle(second, "unknown");
  assert.equal(quota.reserve("one"), null);
  assert.equal(createImageQuota(dir, options).available("one"), false);
  quota.settle(second, "success"); quota.settle(second, "failed");
  assert.equal(quota.usage("one").partnerUsed, 1);
});
test("未知结果次日恢复，跨日仍运行的生成占新日额度", t => {
  const s = setup(t);
  const first = s.quota.reserve("one"); s.quota.settle(first, "unknown");
  const running = s.quota.reserve("two");
  s.nextDay();
  assert.equal(s.quota.available("one"), true);
  assert.equal(s.quota.available("two"), false);
  s.quota.settle(running, "success");
  assert.equal(s.quota.usage("two").partnerUsed, 1);
});
test("坏次数账本停止而不重置额度", t => {
  const { quota, dir, options } = setup(t);
  quota.reserve("one");
  const file = path.join(dir, "v2", "image-quota.json");
  fs.writeFileSync(file, "{");
  assert.throws(() => createImageQuota(dir, options), /停止聊天生图/);
  assert.equal(fs.readFileSync(file, "utf8"), "{");
});

test("空头承诺要认全：说了要弄一张也算，但不能把表情当成照片", () => {
  // 2026-12-02 实机：它回「我这就去弄一张来 你等着」，旧正则一个都没认出来，
  // 系统以为它什么都没说，也就没人去追那一张。
  assert.equal(hasImagePromise("我这就去弄一张来 你等着"), true);
  assert.equal(hasImagePromise("等我做一张给你"), true);
  assert.equal(hasImagePromise("待会儿给你看看"), true);
  assert.equal(hasImagePromise("好主意 我真该有一张自己的"), false, "说自己想要，不是承诺发图");
  assert.equal(hasStickerPromise("我这就去做个表情包"), true);
  assert.equal(hasStickerPromise("我这就去弄一张来 你等着"), false, "没提表情就不算表情");
});

test("这一轮出不了图：不再告诉它「生图能力已接通」，让它当面就说拍不成（2026-12-07）", () => {
  // 实机 09:22：她一句「你拍张照嘛」，它先答了「要得 我拍」，后台一张也画不出来，
  // 兜底又抽了一张完全不相干的旧图。答应在前、本钱在后，就成了说假话。
  const blocked = chatImagePrompt({ enabled: true, tier: "normal", canDeliver: false });
  assert.match(blocked, /拍不成/u);
  assert.doesNotMatch(blocked, /生图能力已接通/u);
  assert.doesNotMatch(blocked, /\[生图:/u, "没本钱的时候不许再教它写标记");
  const normal = chatImagePrompt({ enabled: true, tier: "normal", canDeliver: true });
  assert.match(normal, /生图能力已接通/u);
  assert.match(normal, /\[生图:/u);
});

test("承诺句话摘得掉，没承诺的行一个字不动（2026-12-07）", () => {
  assert.equal(stripImagePromises("雾大得很 楼都泡在里头了"), "雾大得很 楼都泡在里头了");
  assert.equal(stripImagePromises("雾大得很 楼都泡在里头了\n要得 我拍\n先说好 雾里拍出来白糊糊一片"), "雾大得很 楼都泡在里头了");
  assert.equal(stripImagePromises("要得 我拍"), "");
  assert.match(stripImagePromises("我这就去弄一张来 你等着"), /^$|^(?![\s\S]*弄一张)/u);
});

test("自主做表情：小概率、一天五张、隔两小时，不连着跟", () => {
  const base = { enabled: true, tier: "normal", hasSource: true, day: "2026-12-02" };
  assert.equal(pickSelfSticker({ ...base, random: () => 0.1 }), true, "概率内就做");
  assert.equal(pickSelfSticker({ ...base, random: () => 0.9 }), false, "概率外不做");
  assert.equal(pickSelfSticker({ ...base, hasSource: false, random: () => 0.1 }), false, "她没发图就无从跟");
  assert.equal(pickSelfSticker({ ...base, tier: "off", random: () => 0.1 }), false, "档位关着不做");
  assert.equal(pickSelfSticker({ ...base, random: () => 0.1, last: { day: "2026-12-02", count: 5, at: new Date().toISOString() } }), false, "一天五张封顶");
  assert.equal(pickSelfSticker({ ...base, random: () => 0.1, last: { day: "2026-12-02", count: 4, at: new Date(Date.now() - 3 * 3600_000).toISOString() } }), true, "没到顶、隔够了就能再来一张");
  assert.equal(pickSelfSticker({ ...base, random: () => 0.1, last: { day: "2026-12-01", count: 1, at: new Date(Date.now() - 3600_000).toISOString() } }), false, "两小时内不连做");
  assert.equal(pickSelfSticker({ ...base, random: () => 0.1, last: { day: "2026-12-01", count: 1, at: new Date(Date.now() - 3 * 3600_000).toISOString() } }), true, "隔够两小时、又跨天了，就该轮到");
});
