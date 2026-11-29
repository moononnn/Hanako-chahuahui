/**
 * 认得出自己（2026-11-28）。
 *
 * 实机：她发了一张给自己做的猫耳帽插画，伙伴只夸衣服、把它当成「又来一只小猫咪」，
 * 一句没提那是自己；她只好主动问「看出来这个是你了不」。
 *
 * 缺的不是推理，是材料：识图只被要求「描述画面」，没人告诉它这个伙伴长什么样；
 * 聊天提示词里也只有人设、没有长相，识图说了「棕发少女」它也接不上。
 * Hana 那边其实早有一份外观摘要（agents/<id>/appearance-summary.json），茶话会没读。
 */

import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

import {
  SELF_APPEARANCE_FILE,
  SELF_APPEARANCE_MAX_CHARS,
  normalizeAppearance,
  selfAppearancePrompt,
  selfAppearanceVisionHint,
} from "../lib/self-appearance.js";

const SUMMARY = "现代动漫风格的少女，齐肩的棕绿色短发，翠绿眼瞳，右侧编着一小股辫子，系一枚玫红色缎带结，脖子上一条细黑choker。";

test("读得懂外观摘要，坏形状一律当没有", () => {
  assert.equal(normalizeAppearance({ summary: SUMMARY }), SUMMARY);
  assert.equal(normalizeAppearance(JSON.stringify({ summary: SUMMARY })), SUMMARY, "文件内容是字符串也能读");
  assert.equal(normalizeAppearance({}), "");
  assert.equal(normalizeAppearance(null), "");
  assert.equal(normalizeAppearance("不是 JSON"), "");
  assert.equal(normalizeAppearance({ summary: "   " }), "");
  assert.equal(normalizeAppearance({ summary: "字".repeat(SELF_APPEARANCE_MAX_CHARS + 50) }).length, SELF_APPEARANCE_MAX_CHARS);
});

test("聊天里那一段：认得出是她给做的图，不用她提醒", () => {
  const text = selfAppearancePrompt(SUMMARY);
  assert.match(text, /【你自己的样子】/u);
  assert.ok(text.includes(SUMMARY));
  assert.match(text, /那就是你：认出来就大方认，不用等她提醒/u);
  assert.match(text, /不像的地方也不用客气否认/u, "别为了迎合硬认");
  assert.match(text, /不是这轮要聊的话题/u, "长相不该被当成话题展开");
  assert.equal(selfAppearancePrompt(""), "");
});

test("识图时补一句：对得上才写「像伙伴本人」，对不上不许硬认", () => {
  const hint = selfAppearanceVisionHint(SUMMARY);
  assert.ok(hint.includes(SUMMARY));
  assert.match(hint, /写明「像是伙伴本人」/u);
  assert.match(hint, /关键特征对不上，就别硬认/u);
  assert.equal(selfAppearanceVisionHint(""), "");
});

test("接进了两条路：识图带外观，聊天提示词带外观", () => {
  const source = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");
  assert.match(source, new RegExp(`path\\.join\\(agentsRoot, id, SELF_APPEARANCE_FILE\\)`, "u"));
  assert.match(source, /selfAppearanceText: selfAppearancePrompt\(await selfAppearanceOf\(agentId\)\)/u);
  assert.equal((source.match(/appearance: await visionIdentityHint\(agentId\)/gu) ?? []).length >= 3, true, "识图的每条路都要带");
  assert.match(source, /selfAppearanceVisionHint\(selfText\), userAppearanceVisionHint\(herProfile\)/u, "伙伴和她两边都要给");
  assert.match(source, /\+ appearance \+ saidLine \+ formatLine/u);
  // 茶话会自己导入的角色没有 Hana 目录，不能因为读不到就报错或卡住。
  assert.match(source, /if \(!store\.localPartner\(id\)\) \{/u);
});

test("外观文件就叫这个名字，别改错", () => {
  assert.equal(SELF_APPEARANCE_FILE, "appearance-summary.json");
});