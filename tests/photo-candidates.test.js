import test from "node:test";
import assert from "node:assert/strict";

import {
  buildCreativeCandidates,
  buildPhotoCandidates,
  buildProactiveCandidates,
  formatPhotoCandidates,
  hasExplicitPhotoAsk,
  isPhotoFollowup,
  resolvePhotoPick,
  shouldOfferPhotoWindow,
} from "../lib/photo-candidates.js";
import { parseChatImage } from "../lib/chat-image.js";

test("发图窗口：话题里真有该有图的东西才开窗", () => {
  const base = { enabled: true, tier: "normal" };
  assert.equal(shouldOfferPhotoWindow({ ...base, userText: "我今天喝了杯咖啡" }), true);
  assert.equal(shouldOfferPhotoWindow({ ...base, userText: "哈哈哈笑死我了" }), false);
  assert.equal(shouldOfferPhotoWindow({ ...base, userText: "今天好累" }), true);
  assert.equal(shouldOfferPhotoWindow({ ...base, userText: "随便聊聊" }), false, "不相关的话题不开窗");
});

test("发图窗口：档位关着不窗口，刚发过图不窗口，她明确要图一定开窗", () => {
  assert.equal(shouldOfferPhotoWindow({ enabled: true, tier: "off", userText: "喝咖啡" }), false);
  assert.equal(shouldOfferPhotoWindow({ enabled: false, tier: "normal", userText: "喝咖啡" }), false);
  assert.equal(shouldOfferPhotoWindow({ enabled: true, tier: "normal", userText: "喝咖啡", recentPhoto: true }), false);
  assert.equal(shouldOfferPhotoWindow({ enabled: true, tier: "normal", userText: "给我发张照片", explicitAsk: true }), true);
  assert.equal(hasExplicitPhotoAsk("给我发张照片看看"), true);
  assert.equal(hasExplicitPhotoAsk("哈哈哈笑死"), false);
  assert.equal(hasExplicitPhotoAsk("给我看看你手边的咖啡"), false, "没明说要图；这类靠话题关键词开窗");
  // 催图（2026-12-06 实机：「还是没收到哦，你这这次再发一下》」）：一句里没有「图」字，
  // 却是最直白的一次要图。以前认不得，窗口关着，那边只能回一句「我发不出去」。
  assert.equal(hasExplicitPhotoAsk("还是没收到哦，你这这次再发一下》"), true);
  assert.equal(hasExplicitPhotoAsk("再发一下嘛"), true);
  assert.equal(hasExplicitPhotoAsk("我咋没看到"), true);
  assert.equal(hasExplicitPhotoAsk("图嘞"), true);
  assert.equal(hasExplicitPhotoAsk("今天加班到九点"), false);
  assert.equal(hasExplicitPhotoAsk("再发一下那首歌的链接"), true, "宁可多开一次窗，也让模型自己决定发不发");
});

test("催图看上下文：换气泡式「再试试」不算，真在等图时换种说法也认", () => {
  const beforeBubble = [{ role: "assistant", text: "套上了我再看看对不对" }];
  assert.equal(isPhotoFollowup({ latestText: "气泡样式只能你自己换哦…你再试试自己换嘛", recentMessages: beforeBubble }), false);
  assert.equal(isPhotoFollowup({ latestText: "气泡换好了没", recentMessages: [{ role: "assistant", text: "我给你套上气泡了 你再看看" }] }), false);
  assert.equal(isPhotoFollowup({ latestText: "再试试", recentMessages: [{ role: "assistant", text: "今天好累" }] }), false);
  // 真在等图：前面有图/拍/发不出的上下文，后面换种催法也认
  assert.equal(isPhotoFollowup({
    latestText: "再试试？",
    recentMessages: [{ role: "user", text: "你那个图我咋还没看到" }, { role: "assistant", text: "图一直在后台没发出去" }],
  }), true);
  assert.equal(isPhotoFollowup({ latestText: "好了没", recentMessages: [{ role: "assistant", text: "我这就去拍一张" }] }), true);
  assert.equal(isPhotoFollowup({ latestText: "还没好吗", recentMessages: [{ role: "assistant", text: "照片还在生成" }] }), true);
});

test("候选画面：只从聊天里真的出现过的东西里挑", () => {
  const rows = buildPhotoCandidates({ userText: "我手边这杯咖啡都凉了", assistantText: "" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 1);
  assert.equal(rows[0].self, false);
  assert.match(rows[0].title, /咖啡/);
  assert.match(rows[0].prompt, /咖啡/);
  assert.deepEqual(buildPhotoCandidates({ userText: "哈哈哈笑死", assistantText: "" }), [], "没有具体东西就不摆假画面");
});

test("候选画面：名字里的物件字不算她手边真有那件东西", () => {
  // 2026-11-28 实机：一句「有点想你了嘛」配了一张桌上抽花，因为「小花」里有个「花」。
  assert.deepEqual(
    buildPhotoCandidates({ userText: "小花，有点想你了嘛", assistantText: "", maskNames: ["小花"] }),
    [],
    "叫名字不算提到花",
  );
  const real = buildPhotoCandidates({ userText: "小花，我桌上那瓶花开了", assistantText: "", maskNames: ["小花"] });
  assert.equal(real.length, 1, "正文真提到花还是要认");
  assert.match(real[0].title, /花/);
  assert.deepEqual(
    buildPhotoCandidates({ userText: "茶茶，那本书我看完了", maskNames: ["茶茶"] }).filter((row) => /茶/.test(row.title)),
    [],
    "名字里的茶不算手边有杯茶",
  );
});

test("候选画面：想你了只给能出本人的画面", () => {
  // 2026-11-28：想你了配一张静物空景，图跟话不是一件事。
  const rows = buildPhotoCandidates({
    userText: "桌上那杯咖啡和那本书", hasReference: true, todayLook: "白衬衫配牛仔裤", selfOnly: true,
  });
  assert.ok(rows.length >= 1, "有参考照就能给出本人那张");
  assert.ok(rows.every((row) => row.self), "静物一张都不留");
  assert.deepEqual(
    buildPhotoCandidates({ userText: "桌上那杯咖啡", hasReference: false, selfOnly: true }),
    [],
    "没有参考照就出不了本人，宁可无画面也不发静物",
  );
});

test("候选画面：有参考照时才有她自己的那一张", () => {
  const none = buildPhotoCandidates({ userText: "喝咖啡", hasReference: false, todayLook: "米色针织衫配牛仔裤" });
  assert.equal(none.filter((row) => row.self).length, 0);
  const withRef = buildPhotoCandidates({ userText: "喝咖啡", hasReference: true, todayLook: "米色针织衫配牛仔裤" });
  const selfie = withRef.find((row) => row.self);
  assert.ok(selfie, "有参考照才给得出她自己的那张");
  assert.match(selfie.title, /米色针织衫/);
  assert.equal(selfie.outfit, "米色针织衫配牛仔裤");
});

test("候选清单：从 1 开始编号，说清怎么挑", () => {
  const rows = buildPhotoCandidates({ userText: "咖啡和书", hasReference: true, todayLook: "白衬衫" });
  const text = formatPhotoCandidates(rows);
  assert.match(text, /\[生图:\{"pick":编号\}\]/);
  assert.match(text, /· 1 /);
  assert.equal(formatPhotoCandidates([]), "");
});

test("挑编号：编号对得上才有画面，对不上就当没挑", () => {
  const rows = buildPhotoCandidates({ userText: "咖啡", hasReference: false });
  const hit = resolvePhotoPick({ pick: 1 }, rows);
  assert.ok(hit?.prompt);
  assert.equal(hit.self, false);
  assert.equal(resolvePhotoPick({ pick: 9 }, rows), null);
  assert.equal(resolvePhotoPick({ pick: 0 }, rows), null);
  assert.equal(resolvePhotoPick({}, rows), null);
});

test("标记协议认得候选编号，坏编号一律不算数", () => {
  const ok = parseChatImage('给你看[生图:{"pick":2}]');
  assert.equal(ok.status, "valid");
  assert.deepEqual(ok.request, { pick: 2 });
  assert.equal(parseChatImage('[生图:{"pick":0}]').request, null);
  assert.equal(parseChatImage('[生图:{"pick":"2"}]').request, null);
  // 又挑编号又自己写了画面：以编号为准，画面按候选表补齐。
  const both = parseChatImage('[生图:{"pick":2,"prompt":"x","self":false}]');
  assert.equal(both.status, "valid");
  assert.deepEqual(both.request, { pick: 2 });
  // 旧写法照旧认。
  const old = parseChatImage('话[生图:{"prompt":"一杯咖啡","self":false}]');
  assert.equal(old.status, "valid");
  assert.equal(old.request.prompt, "一杯咖啡");
});

test("主动候选：聊天里凑不出具体东西时不再硬凑通用画面", () => {
  // 2026-12-04：不再拿「窗外 / 手边那个杯子 / 台灯」这种通用兜底——
  // 没东西可给就是没东西可给，这一轮只说话。
  const rows = buildProactiveCandidates({
    userText: "哈哈哈", assistantText: "", city: "成都市", hasReference: true,
    now: new Date(2026, 11, 2, 9, 0, 0),
  });
  assert.deepEqual(rows, []);
});

test("主动候选：聊天里真提到的东西，除了生活照还能出一张你画的一张", () => {
  const rows = buildProactiveCandidates({
    userText: "我手边这杯咖啡都凉了", assistantText: "", city: "成都市", hasReference: false,
    now: new Date(2026, 11, 2, 9, 0, 0),
  });
  assert.ok(rows.some((row) => /咖啡/.test(row.title)), "生活照那张还在");
  const creative = rows.find((row) => row.creative);
  assert.ok(creative, "有创作的一张");
  assert.match(creative.prompt, /涂鸦\/插画/u);
  assert.match(creative.prompt, /不是照片/u);
});

test("主动候选：想你了不拿静物凑，也不拿画凑", () => {
  const selfOnly = buildProactiveCandidates({
    userText: "有点想你了", hasReference: false, todayLook: "", selfOnly: true, city: "成都市",
    now: new Date(2026, 11, 2, 23, 0, 0),
  });
  assert.deepEqual(selfOnly, [], "没有穿搭就没有可出镜的人，宁可这一轮不出图");
  const withLook = buildProactiveCandidates({
    userText: "有点想你了", hasReference: true, todayLook: "白衬衫", selfOnly: true, city: "成都市",
    now: new Date(2026, 11, 2, 23, 0, 0),
  });
  assert.ok(withLook.length >= 1 && withLook.every((row) => row.self), "有穿搭就只给本人那张");
});

test("创作候选：只从聊天里真出现过的东西取题，没提到就不编", () => {
  assert.deepEqual(buildCreativeCandidates({ userText: "哈哈哈", assistantText: "" }), []);
  const rows = buildCreativeCandidates({ userText: "我手边这杯咖啡都凉了", assistantText: "" });
  assert.equal(rows.length, 1);
  assert.match(rows[0].title, /咖啡/u);
  assert.equal(rows[0].creative, true);
});
