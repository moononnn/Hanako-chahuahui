/**
 * 别名这条线（2026-12-03）。
 *
 * 来处：她问网易云能不能给歌打标签，想靠标签让伙伴「看名字就秒切」那句俗气的歌。
 * 本地实测：官方 song/detail 不给曲风，专辑那边也拿不到可用标签。
 * 于是退回到唯一免费又靠谱的线索：歌名和别名。DJ 版、慢摇、remix、Live 都写在这里。
 *
 * 以前解析完就把它丢了，所以这里既要钉住解析，也要钉住它在上下文里真的被说出来。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { normalizeTrack } from "../lib/music-lists.js";
import { searchSongs } from "../lib/netease.js";

const app = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");

test("曲目别名能存下来：以前解析完就丢，伙伴手里没有可看的线索", () => {
  const track = normalizeTrack({ id: "202373", title: "南方姑娘", artists: "赵雷", alias: "DJ 版" });
  assert.equal(track.alias, "DJ 版");
  // 没有别名也不能多出个空字段来占位置
  assert.equal(normalizeTrack({ id: "202373", title: "南方姑娘" }).alias, "");
});

test("搜索回来的别名两种写法都认：cloudsearch 叫 alia，song/detail 叫 alias", async () => {
  const rows = [
    { id: 1, name: "最炫民族风", ar: [{ name: "凤凰传奇" }], alia: ["广场舞"] },
    { id: 2, name: "某首歌", ar: [{ name: "某人" }], alias: ["慢摇 / 车载"] },
  ];
  const network = {
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ result: { songs: rows, songCount: 2 } }) }),
  };
  const found = await searchSongs(network, { keyword: "某首歌" });
  assert.equal(found.songs[0].alias, "广场舞");
  assert.equal(found.songs[1].alias, "慢摇 / 车载");
});

test("一起听的时候，别名要真的写进它看得到的那几句话里", () => {
  assert.match(app, /track\.alias \? `这首歌的别名写着「\$\{track\.alias\}」。`/u);
});