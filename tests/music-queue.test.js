import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createMusicQueue, normalizeQueue, MAX_QUEUE_TRACKS } from "../lib/music-queue.js";

/**
 * 队列这条腿（2026-12-01）。
 *
 * 以前播放位置就是「歌单第几首」，于是切歌等于在歌单里挪格子。现在把队列
 * 拆出来，这里只测三件事分得清不清：从某首开始、只放一首、排到队尾。
 */

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-queue-"));
}

function track(id, title = `歌 ${id}`) {
  return { id: String(id), title, artists: "某人", durationMs: 200000 };
}

test("从歌单某一首开始：这首排第一，后面的跟上，前面的不进队列", () => {
  const dir = tempDir();
  const queue = createMusicQueue(dir);
  const list = { id: "lst_abcdefgh", name: "我喜欢的", tracks: [track(1), track(2), track(3), track(4)] };

  const result = queue.fromList(list, "3");

  assert.deepEqual(result.tracks.map((one) => one.id), ["3", "4"]);
  assert.equal(result.index, 0);
  assert.equal(result.current.id, "3");
  assert.equal(result.source.listId, "lst_abcdefgh");
  assert.equal(result.source.name, "我喜欢的");
});

test("给的歌不在歌单里就退回从头放，不报死", () => {
  const dir = tempDir();
  const queue = createMusicQueue(dir);
  const list = { id: "lst_abcdefgh", name: "x", tracks: [track(1), track(2)] };

  const result = queue.fromList(list, "999");

  assert.deepEqual(result.tracks.map((one) => one.id), ["1", "2"]);
  assert.equal(result.current.id, "1");
});

test("只放一首：队列被这一首顶掉", () => {
  const dir = tempDir();
  const queue = createMusicQueue(dir);
  queue.fromList({ id: "lst_abcdefgh", name: "x", tracks: [track(1), track(2)] }, "1");

  const result = queue.playOne(track(9, "单曲"));

  assert.equal(result.tracks.length, 1);
  assert.equal(result.current.id, "9");
  assert.equal(result.source.listId, "");
});

test("排到队尾不动当前这首；同一首重复加只留一条", () => {
  const dir = tempDir();
  const queue = createMusicQueue(dir);
  queue.fromList({ id: "lst_abcdefgh", name: "x", tracks: [track(1), track(2)] }, "1");

  const added = queue.add(track(7));
  assert.deepEqual(added.tracks.map((one) => one.id), ["1", "2", "7"]);
  assert.equal(added.current.id, "1", "当前这首不能被顶掉");
  assert.equal(added.added, true);

  const again = queue.add(track(7));
  assert.deepEqual(again.tracks.map((one) => one.id), ["1", "2", "7"]);
  assert.equal(again.added, false);
});

test("上一首下一首绕圈走，不越界", () => {
  const dir = tempDir();
  const queue = createMusicQueue(dir);
  queue.fromList({ id: "lst_abcdefgh", name: "x", tracks: [track(1), track(2), track(3)] }, "1");

  assert.equal(queue.step(1).current.id, "2");
  assert.equal(queue.step(1).current.id, "3");
  assert.equal(queue.step(1).current.id, "1", "到尾了绕回第一首");
  assert.equal(queue.step(-1).current.id, "3", "往回也绕");
});

test("删掉正在放的那首：位置停在原地，后一首顶上来", () => {
  const dir = tempDir();
  const queue = createMusicQueue(dir);
  queue.fromList({ id: "lst_abcdefgh", name: "x", tracks: [track(1), track(2), track(3)] }, "1");
  queue.step(1);
  assert.equal(queue.get().current.id, "2");

  const after = queue.remove("2");

  assert.deepEqual(after.tracks.map((one) => one.id), ["1", "3"]);
  assert.equal(after.current.id, "3");
  assert.equal(after.removed, true);
});

test("删掉当前之前那首，当前位置要跟着前移，不能跳到下一首", () => {
  const dir = tempDir();
  const queue = createMusicQueue(dir);
  queue.fromList({ id: "lst_abcdefgh", name: "x", tracks: [track(1), track(2), track(3)] }, "1");
  queue.step(1);
  queue.step(1);
  assert.equal(queue.get().current.id, "3");
  assert.equal(queue.get().index, 2);

  const after = queue.remove("2");

  assert.equal(after.current.id, "3", "删掉前面的歌不该换掉正在听的这首");
  assert.equal(after.index, 1, "位置数要跟着前移一格");
});

test("队列落盘后能读回来，重启不丢", () => {
  const dir = tempDir();
  const first = createMusicQueue(dir);
  first.fromList({ id: "lst_abcdefgh", name: "我喜欢的", tracks: [track(1), track(2)] }, "1");
  first.step(1);

  const second = createMusicQueue(dir);
  const reloaded = second.get();

  assert.deepEqual(reloaded.tracks.map((one) => one.id), ["1", "2"]);
  assert.equal(reloaded.current.id, "2");
  assert.equal(reloaded.source.name, "我喜欢的");
});

test("脏数据不炸：缺 id、缺标题都丢掉，索引夹回合法范围", () => {
  const normalized = normalizeQueue({
    tracks: [track(1), { id: "x" }, { title: "没 id" }, track(2)],
    index: 99,
    source: { listId: 123 },
  });

  assert.deepEqual(normalized.tracks.map((one) => one.id), ["1", "2"]);
  assert.equal(normalized.index, 1);
  assert.equal(normalized.source.listId, "123");
});

test("队列有上限，不会无限长", () => {
  const dir = tempDir();
  const queue = createMusicQueue(dir);
  const many = Array.from({ length: MAX_QUEUE_TRACKS + 20 }, (_, i) => track(i + 1));
  queue.fromList({ id: "lst_abcdefgh", name: "x", tracks: many }, "1");

  assert.equal(queue.get().tracks.length, MAX_QUEUE_TRACKS);
});

test("空队列不报错，current 是 null", () => {
  const dir = tempDir();
  const queue = createMusicQueue(dir);

  assert.deepEqual(queue.get().tracks, []);
  assert.equal(queue.get().current, null);
  assert.equal(queue.step(1), null);
});