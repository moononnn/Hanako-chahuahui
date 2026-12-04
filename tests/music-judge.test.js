/**
 * 「看名字就切」这条判据（2026-12-03）。
 *
 * 她加了一首 DJ 阿智版进来让我试。听音结果证明能听出指纹，但名字更直接：
 * 《梦的翅膀受了伤 (DJ阿智版)》一眼就是改编舞曲，根本不用花那笔钱。
 *
 * 这里钉三件事：名字命中要怎么判、听音指纹要怎么判、判据不许漂。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { judgeByTitle, judgeByNote, judgeTrack } from "../lib/music-judge.js";

const app = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");
// 听音材料样本放在 tests/fixtures 里（2026-12-04）：以前借 .tmp 存，
// 而 .tmp 是本地目录，发布验证与别人拉仓库都跑不起这条测试。
const djNote = fs.readFileSync(new URL("./fixtures/audio-note-dj.txt", import.meta.url), "utf8");

test("中文歌名挂 DJ 就是改编版：她加的那首第一眼就该判出来", () => {
  const got = judgeByTitle({ title: "梦的翅膀受了伤 (DJ阿智版)", artists: "DJ阿布" });
  assert.equal(got.verdict, "dirty");
  assert.ok(got.hits.includes("DJ 改编版"));
});

test("咚鼓串烧广场舞这类更直接，一个词就够", () => {
  for (const title of ["最炫民族风 咚鼓版", "中文慢摇串烧 40 分钟", "广场舞金曲 合集"]) {
    assert.equal(judgeByTitle({ title }).verdict, "dirty", title);
  }
});

test("纯英文的 DJ 只是歌手自报家门，降一档，别把人家欧美歌一刀切", () => {
  const got = judgeByTitle({ title: "DJ Got Us Fallin' In Love", artists: "Usher" });
  assert.equal(got.verdict, "suspicious");
});

test("她歌单里那些没有这种字眼，判干净", () => {
  for (const title of ["消愁", "我们的时光", "庐州月", "天龙八部之宿敌", "南方姑娘"]) {
    assert.equal(judgeByTitle({ title }).verdict, "clean", title);
  }
});

test("名字干净但编曲是那套：靠听音指纹兜住", () => {
  // 用真的分析结果，不是编的：四四拍、底鼓贯穿、合成器主音、强弱平
  const got = judgeByNote(djNote);
  assert.equal(got.verdict, "dirty");
  assert.ok(got.hits.length >= 3, `命中 ${got.hits.join("、")}`);
});

test("安静的民谣不会被指纹误伤", () => {
  const note = "【是什么】民谣，男声。\n【听感】节奏舒缓，前半段无鼓，情绪层层递进，结尾伴奏抽离。";
  assert.equal(judgeByNote(note).verdict, "clean");
});

test("两路合起来：名字先判，名字没结论再看耳朵", () => {
  assert.equal(judgeTrack({ title: "梦的翅膀受了伤 (DJ阿智版)" }, "").by, "title");
  assert.equal(judgeTrack({ title: "梦的翅膀受了伤" }, djNote).by, "note");
  assert.equal(judgeTrack({ title: "消愁" }, "").verdict, "clean");
});

test("判据是写死的常量，不交给模型即兴：今天讨厌 DJ 明天又爱，那才出戏", () => {
  const src = fs.readFileSync(new URL("../lib/music-judge.js", import.meta.url), "utf8");
  assert.match(src, /export const DIRT_WORDS = Object\.freeze/u);
  assert.match(src, /export const DIRT_FEATURES = Object\.freeze/u);
  assert.doesNotMatch(src, /import .*model/u, "判据不许回头去问模型");
});

test("一起听的时候，判出来的线索要真的说给它听", () => {
  assert.match(app, /judgeTrack\(/u);
  assert.match(app, /一眼你听不下去的那种/u);
});