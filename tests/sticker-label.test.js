import test from "node:test";
import assert from "node:assert/strict";

import {
  hasStickerLabel,
  normalizeStickerLabel,
  parseStickerLabel,
  stickerDisplayName,
  stickerLabelPrompt,
} from "../lib/sticker-label.js";

test("标签问法只给图、不给聊天，避免被当时的语境带偏", () => {
  const prompt = stickerLabelPrompt({ partnerName: "小花" });
  assert.match(prompt, /只看这张图本身/);
  assert.match(prompt, /一行 JSON/);
  assert.match(prompt, /"description"/);
  assert.match(prompt, /不影响判断它此刻在做什么/);
  // 不喂聊天这件事要留在出处里：她当时的原话会把标签带歪
  assert.match(prompt, /不猜剧情、不编背景/);
});

test("认得清的回答才收：模型爱在 JSON 前面加一句好的", () => {
  const ok = parseStickerLabel('好的，这是标签：\n{"description":"抱着瓶子喝奶，眼神得意","emotion":["得意","开心"],"scene":["被夸了","道早安"],"keywords":["抱瓶子","喝奶"]}');
  assert.ok(ok);
  assert.equal(ok.description, "抱着瓶子喝奶，眼神得意");
  assert.deepEqual(ok.emotion, ["得意", "开心"]);
  assert.deepEqual(ok.keywords, ["抱瓶子", "喝奶"]);
});

test("认不清就当没打上，别把半截乱码写进库", () => {
  assert.equal(parseStickerLabel(""), null);
  assert.equal(parseStickerLabel("这张图挺好的"), null, "没有 JSON");
  assert.equal(parseStickerLabel('{"description":'), null, "半截 JSON");
  assert.equal(parseStickerLabel('{"emotion":[],"scene":[],"keywords":[]}'), null, "全是空的等于没打");
});

test("字段长度要收着，别把一长串话塞进标签", () => {
  const label = normalizeStickerLabel({
    description: "一".repeat(80),
    emotion: ["a", "b", "c", "d", "e", "f"],
    scene: ["x", "y", "z", "w"],
    keywords: "不是数组",
  });
  assert.equal(label.description.length, 30);
  assert.equal(label.emotion.length, 4);
  assert.equal(label.scene.length, 3);
  assert.deepEqual(label.keywords, []);
  assert.equal(hasStickerLabel(label), true);
});

test("展示名挂伙伴的名字，方便她一眼认出是自己做的", () => {
  assert.equal(stickerDisplayName("小花", { description: "抱着瓶子喝奶" }), "小花·抱着瓶子喝奶");
  assert.equal(stickerDisplayName("小花", null), "小花的表情");
  assert.equal(stickerDisplayName("", { description: "抱瓶子" }), "抱瓶子");
});