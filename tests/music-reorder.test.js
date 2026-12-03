/**
 * 歌单里拖动排序（2026-12-03）。
 *
 * 她要的：自己拖着把歌单里的歌排成想要的顺序。
 * 这里钉两件事：后端 reorder 认得“没提到的那几首”（别弄丢），
 * 以及前端真的挂了拖动事件、拖完会存。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createMusicLists } from "../lib/music-lists.js";

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-order-"));
}

const tracks = [
  { id: "1001", title: "一" },
  { id: "1002", title: "二" },
  { id: "1003", title: "三" },
];

test("整张歌单按传进来的顺序重排", () => {
  const lists = createMusicLists(tempDir());
  const list = lists.create({ name: "我喜欢的" });
  for (const track of tracks) lists.addTrack(list.id, track);

  const next = lists.reorder(list.id, ["1003", "1001", "1002"]);

  assert.deepEqual(next.tracks.map((one) => one.id), ["1003", "1001", "1002"]);
  assert.deepEqual(lists.get(list.id).tracks.map((one) => one.id), ["1003", "1001", "1002"]);
});

test("没提到的歌不丢：照原样接在后面", () => {
  const lists = createMusicLists(tempDir());
  const list = lists.create({ name: "我喜欢的" });
  for (const track of tracks) lists.addTrack(list.id, track);

  // 只把 1003 提到最前，1001/1002 没提
  const next = lists.reorder(list.id, ["1003"]);

  assert.deepEqual(next.tracks.map((one) => one.id), ["1003", "1002", "1001"]);
});

test("传空数组不乱动，也不报错", () => {
  const lists = createMusicLists(tempDir());
  const list = lists.create({ name: "我喜欢的" });
  for (const track of tracks) lists.addTrack(list.id, track);
  const before = lists.get(list.id).tracks.map((one) => one.id);

  lists.reorder(list.id, []);

  assert.deepEqual(lists.get(list.id).tracks.map((one) => one.id), before);
});

test("歌单不存在就说没有，不静默失败", () => {
  const lists = createMusicLists(tempDir());
  assert.equal(lists.reorder("lst_zzzzzz", ["1"]), null);
});

test("面板真的挂了拖动，也存了顺序", () => {
  const panel = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../ui/assets/panel.css", import.meta.url), "utf8");

  assert.match(panel, /row\.draggable = true/);
  assert.match(panel, /addEventListener\("dragstart"/);
  assert.match(panel, /addEventListener\("drop"/);
  assert.match(panel, /function reorderLocally\(list, fromId, toId, after\)/);
  assert.match(panel, /music\/lists\/\$\{encodeURIComponent\(listId\)\}\/reorder/);
  assert.match(app, /app\.post\("\/music\/lists\/:id\/reorder"/);
  assert.match(css, /\.music-row\.is-drop-before/);
});

test("搜索结果那颗三角画完就在，不用等下一次播放上报", () => {
  const panel = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");
  assert.match(panel, /play\.textContent = "▶";/);
  assert.match(panel, /armMarquees\(box\);[\s\S]{0,120}paintSearchPlayMarks\(\);/);
});