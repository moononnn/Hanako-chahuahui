import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createMusicCache } from "../lib/music-cache.js";

/**
 * 听过一遍就留在盘上（2026-12-01）。
 *
 * 只缓存**验证过长度对得上的完整版**：试听片段不落盘，半截文件当没有。
 * 之前整层删掉是因为不分质量混存，这次按「完整 / 不完整」分开判。
 */

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-cache-"));
}

function writeTemp(cache, id, bytes) {
  const temp = cache.tempPath(id);
  fs.writeFileSync(temp, bytes);
  return temp;
}

test("整首下完才提交；长度对得上就能查回来", () => {
  const dir = tempDir();
  const cache = createMusicCache(dir);
  const bytes = Buffer.alloc(2048, 7);

  const saved = cache.commit("123", writeTemp(cache, "123", bytes), bytes.length, { via: "music.163.com" });

  assert.equal(saved.size, 2048);
  const hit = cache.lookup("123");
  assert.equal(hit.size, 2048);
  assert.equal(hit.via, "music.163.com");
  assert.ok(fs.existsSync(hit.path));
});

test("长度不符不提交，临时文件也清掉", () => {
  const dir = tempDir();
  const cache = createMusicCache(dir);
  const temp = writeTemp(cache, "456", Buffer.alloc(100));

  const saved = cache.commit("456", temp, 5000);

  assert.equal(saved, null);
  assert.equal(cache.lookup("456"), null);
  assert.equal(fs.existsSync(temp), false);
});

test("盘上文件被截短了，就当没有，不留一个假命中", () => {
  const dir = tempDir();
  const cache = createMusicCache(dir);
  const bytes = Buffer.alloc(1024, 1);
  cache.commit("789", writeTemp(cache, "789", bytes), bytes.length);

  // 模拟写到一半断电：文件比元数据短。
  fs.truncateSync(cache.lookup("789").path, 100);

  assert.equal(cache.lookup("789"), null);
  assert.equal(fs.existsSync(path.join(cache.dirOf(), "789.mp3")), false);
});

test("超过上限按最久没碰过的删", () => {
  const dir = tempDir();
  const cache = createMusicCache(dir, { maxTracks: 2 });
  for (const id of ["1", "2", "3"]) {
    const bytes = Buffer.alloc(64, Number(id));
    cache.commit(id, writeTemp(cache, id, bytes), bytes.length);
    // 编号越靠后越新：st_mtime 的分辨率不一定够，直接用 utimes 拉开。
    const file = path.join(cache.dirOf(), `${id}.mp3`);
    const at = new Date(Date.now() - (10 - Number(id)) * 1000);
    fs.utimesSync(file, at, at);
    cache.prune();
  }

  assert.equal(cache.lookup("1"), null, "最久没碰过的那首要让位");
  assert.ok(cache.lookup("2"));
  assert.ok(cache.lookup("3"));
});

test("拿掉一首：音频和元数据一起清", () => {
  const dir = tempDir();
  const cache = createMusicCache(dir);
  const bytes = Buffer.alloc(256, 3);
  cache.commit("321", writeTemp(cache, "321", bytes), bytes.length);

  cache.discard("321");

  assert.equal(cache.lookup("321"), null);
  assert.equal(fs.existsSync(path.join(cache.dirOf(), "321.json")), false);
});

test("不是纯数字的 id 一律不碰，别让奇怪路径写进缓存目录", () => {
  const dir = tempDir();
  const cache = createMusicCache(dir);
  const bytes = Buffer.alloc(16, 1);

  assert.equal(cache.commit("../evil", writeTemp(cache, "../evil", bytes), bytes.length), null);
  assert.equal(cache.lookup("../evil"), null);
});