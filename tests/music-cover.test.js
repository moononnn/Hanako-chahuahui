/**
 * 原唱还是翻唱（2026-12-04）。
 *
 * 来处：她搜「晴天 周杰伦」，出来一屏 {@link RyaVocal}、Jay 这种山寨号和翻唱版，
 * 界面一句不解释，看着像搜索坏了，或者以为自己点错了。
 *
 * 官方 cloudsearch 其实自带 `originCoverType`：1 原唱、2 翻唱、0 未知（伴奏、
 * 改编、认不出来的号都在 0）。以前解析完就丢，前端自然没法说。
 *
 * 这里钉三件事：字段留下来了、行里说出来、以及「一页都没有原唱」才顶上提示。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { searchSongs } from "../lib/netease.js";

const panel = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../ui/assets/panel.css", import.meta.url), "utf8");

test("搜索保留原唱/翻唱标记：1 原唱、2 翻唱、0 未知", async () => {
  const rows = [
    { id: 1, name: "消愁", ar: [{ name: "毛不易" }], originCoverType: 1 },
    {
      id: 2,
      name: "起风了",
      ar: [{ name: "周深" }],
      originCoverType: 2,
      originSongSimpleData: { artists: [{ name: "买辣椒也用券" }] },
    },
    { id: 3, name: "消愁 (伴奏)", ar: [{ name: "毛不易" }], originCoverType: 0 },
    { id: 4, name: "没有这个字段的歌", ar: [{ name: "某人" }] },
  ];
  const network = {
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ result: { songs: rows, songCount: 4 } }) }),
  };

  const found = await searchSongs(network, { keyword: "消愁" });
  assert.equal(found.songs[0].coverType, 1);
  assert.equal(found.songs[1].coverType, 2);
  assert.equal(found.songs[1].coverOf, "买辣椒也用券");
  assert.equal(found.songs[2].coverType, 0, "伴奏与改编算未知，不硬扣成翻唱");
  assert.equal(found.songs[3].coverType, 0, "字段缺失就当未知，不猜");
  assert.equal(found.songs[0].coverOf, "", "原唱没有这个字段可填");
});

test("翻唱在结果行里直接标出来，不靠她自己去认歌手是谁", () => {
  assert.match(panel, /const coverNote = song\.coverType === 2 \? "翻唱" : "";/u);
  assert.match(panel, /\[coverNote, song\.artists, song\.album\]\.filter\(Boolean\)\.join\(" · "\)/u);
});

test("有翻唱就在顶上解释一句，但不替网易云断言「有没有版权」", () => {
  assert.match(panel, /const coverRows = rows\.filter\(\(one\) => one\.coverType === 2\);/u);
  assert.match(panel, /if \(coverRows\.length >= 3\) \{/u);
  assert.match(panel, /标着「翻唱」的不是本人唱的/u);
  assert.match(panel, /要原版可以切到 B 站搜/u);
  // 实测同一页里既有同名不同歌的「原唱」，也有加料号和真实合唱，
  // 所以不能写成「网易云没有原唱」这种断言。
  assert.doesNotMatch(panel, /网易云这边没有原唱/u);
  assert.doesNotMatch(panel, /rows\.some\(\(one\) => one\.coverType === 1\)/u);
});

test("那句提示有自己的样式，不跟「什么都没搜到」共用居中空状态", () => {
  assert.match(css, /\.music-note \{[^}]*font-size: 11\.5px/u);
  assert.doesNotMatch(panel, /note\.className = "music-empty"/u);
});
