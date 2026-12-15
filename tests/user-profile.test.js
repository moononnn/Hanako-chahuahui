import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  normalizeUserProfile,
  parseUserProfileVision,
  userAppearanceVisionHint,
  userPhotoHint,
  userProfileBrief,
  userProfileFilled,
  userProfileVisionPrompt,
} from "../lib/user-profile.js";

test("识图时也告诉她长什么样：认得出画面里是不是她", () => {
  // 2026-11-28：她和伙伴都是动漫风少女，只给伙伴的长相，识图分不清画的是谁。
  const filled = normalizeUserProfile({
    gender: "female", build: "slim", height: "short",
    hairLength: "long", hairStyle: "straight",
    note: "深棕色长发、棕色眼睛。",
  });
  const hint = userAppearanceVisionHint(filled);
  assert.match(hint, /跟这个伙伴聊天的那个人/u);
  assert.match(hint, /女，偏矮，偏瘦，长发直发/u);
  assert.match(hint, /深棕色长发、棕色眼睛/u, "她自己补的那句往往正是认人的依据");
  assert.match(hint, /像是她本人/u);
  assert.match(hint, /看不出来是谁，只描述画面，不下结论/u, "认不准就别硬认");
  assert.equal(userAppearanceVisionHint(normalizeUserProfile({})), "", "没填就不塞空话");
});

test("标志特征与一次性妆造分家：月亮发饰不是「这张图里的」", () => {
  // 2026-11-28：她提的——她的 OC 永远戴一枚月亮发饰，这种才是认人的依据；
  // 而「图里穿浅色古装」换一身就没了，不能当标志。
  const filled = normalizeUserProfile({
    hairLength: "long", hairStyle: "straight",
    signature: "右耳总有一枚月亮发饰，深棕色长发，棕色眼睛",
    note: "图里是浅色古装。",
  });
  assert.equal(filled.signature, "右耳总有一枚月亮发饰，深棕色长发，棕色眼睛");
  assert.match(userProfileBrief(filled), /认她的标志：右耳总有一枚月亮发饰/u);
  assert.match(userAppearanceVisionHint(filled), /认她的标志：右耳总有一枚月亮发饰/u);
  assert.match(userPhotoHint(filled), /画她时必须画上/u, "画她的时候这个不能丢");
  // 只填了标志也算填了档案，不能因为分类项全空就当没设。
  assert.equal(userProfileFilled(normalizeUserProfile({ signature: "眼镜+酒窝" })), true);
});

test("识图交档案时把两件事分清楚：稳定的和这天的", () => {
  const prompt = userProfileVisionPrompt();
  assert.match(prompt, /"signature":"一句标志特征"/u);
  assert.match(prompt, /signature 最多 40 字/u);
  assert.match(prompt, /拿不准是不是常驻的就别写/u, "单张图推不出「永远」就不许编");
  assert.match(prompt, /换身衣服就会变的东西（今天的衣服、临时的道具）只能进 note，不能进 signature/u);
  // 解析也要收 signature
  const patch = parseUserProfileVision('{"hairLength":"long","signature":"右耳月亮发饰","note":"图里是古装"}');
  assert.equal(patch.signature, "右耳月亮发饰");
  assert.equal(patch.note, "图里是古装");
});

test("设置页给她一个自己写标志的地方：机器看不出的「永远」得她来", () => {
  const html = readFileSync(new URL("../ui/settings.html", import.meta.url), "utf8");
  const js = readFileSync(new URL("../ui/assets/user-profile-settings.js", import.meta.url), "utf8");
  assert.match(html, /id="profile-signature"/u);
  assert.match(html, /<label for="profile-signature">标志性特征<\/label>/u);
  assert.match(js, /signature: node\("profile-signature"\)\?\.value \?\? ""/u);
  assert.match(js, /signature\.value = p\.signature \?\? ""/u);
});

test("没填的东西一律是 unset，不拿默认值顶", () => {
  const empty = normalizeUserProfile({});
  assert.equal(empty.gender, "unset");
  assert.equal(empty.build, "unset");
  assert.equal(empty.hairLength, "unset");
  assert.equal(empty.outfits, undefined, "服装分类已经砍了，档案里不再有这一项");
  assert.equal(userProfileFilled(empty), false);
  // 怪值也退成 unset，不让一个不认识的字符串流到提示词里
  assert.equal(normalizeUserProfile({ gender: "女" }).gender, "unset");
  assert.equal(normalizeUserProfile({ gender: ["female"] }).gender, "unset");
});

test("一句设定都不填，就不往聊天里塞空话", () => {
  assert.equal(userProfileBrief(normalizeUserProfile({})), "");
});

test("填了称呼和外形：聊天里拿得到，而且写明不要替她编", () => {
  const profile = normalizeUserProfile({ nickname: "阿澈", gender: "female", build: "slim", hairLength: "shoulder", note: "头发偏棕" });
  const brief = userProfileBrief(profile);
  assert.match(brief, /阿澈/);
  assert.match(brief, /女/);
  assert.match(brief, /齐肩/);
  assert.match(brief, /头发偏棕/);
  assert.match(brief, /不要替她编/);
  // 只有填了照片才提照片，聊天里也不许主动说这张照片
  assert.doesNotMatch(brief, /形象照/);
  assert.match(userProfileBrief(normalizeUserProfile({ ...profile, photo: true })), /不要提这张照片/);
});

test("服装不做分类勾选：存进来的风格标签一律丢掉", () => {
  const profile = normalizeUserProfile({ outfits: ["hoodie"] });
  // 这条路被砍了（2026-11-27）：风格千人千面，列多少都会漏。
  assert.equal(profile.outfits, undefined);
  assert.equal(userProfileFilled(profile), false);
});

test("生图约束：没有参考照就不画正脸，没说要画她就不出现", () => {
  const profile = normalizeUserProfile({ gender: "male", build: "sturdy" });
  const hint = userPhotoHint(profile);
  assert.match(hint, /没有她的形象参考照/);
  assert.match(hint, /不要画正脸/);
  assert.match(hint, /衣服不要从设定里推/, "衣服看场景定，不从档案里推");
  assert.match(hint, /否则画面里不出现她/);
  // 有照片就不再说「不画正脸」
  assert.doesNotMatch(userPhotoHint(normalizeUserProfile({ ...profile, photo: true })), /不要画正脸/);
  // 完全没设定也没照片：一个字都不占
  assert.equal(userPhotoHint(normalizeUserProfile({})), "");
});

test("识图提示词：只认选项，拿不准就 unset", () => {
  const prompt = userProfileVisionPrompt();
  assert.match(prompt, /unset/);
  assert.match(prompt, /不要为了填满而猜/);
  // 衣服不再分类：图里那套只能当「图里是……」，不能当成她日常的穿着
  assert.doesNotMatch(prompt, /outfits/);
  assert.match(prompt, /图里是/);
});

test("识图回包能被收成补丁；包在代码块里也认", () => {
  const parsed = parseUserProfileVision('```json\n{"gender":"female","build":"slim","hairLength":"long","hairStyle":"straight","note":"浅色长发"}\n```');
  assert.equal(parsed.gender, "female");
  assert.equal(parsed.hairLength, "long");
  assert.equal(parsed.note, "浅色长发");
  // 全是 unset 或坏 JSON：当没读到，不覆盖她填过的东西
  assert.equal(parseUserProfileVision('{"gender":"unset","build":"unset"}'), null);
  assert.equal(parseUserProfileVision("嗯，这是一个长发女孩"), null);
  assert.equal(parseUserProfileVision("{坏掉的 json"), null);
  // 不认识的选项也不硬塞进去
  const odd = parseUserProfileVision('{"gender":"外星人","build":"slim"}');
  assert.equal(odd.gender, "unset");
  assert.equal(odd.build, "slim");
});