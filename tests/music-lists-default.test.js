/**
 * 默认那张歌单（2026-12-03）。
 *
 * 她说的：只有「我喜欢的」是默认列表，不能改名也不能删。
 * 以前谁都能改，改完自己的入口就找不回来了；删掉更惨，放歌的地方直接没了。
 *
 * 老数据里没有这个旗子，所以这里同时钉住「第一张自动算默认」这条兜底。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createMusicLists, withDefaults } from "../lib/music-lists.js";

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-lists-"));
}

test("第一张就是默认那张：老数据没有旗子，也认第一张", () => {
  const lists = createMusicLists(tempDir());
  const first = lists.create({ name: "我喜欢的" });
  const second = lists.create({ name: "夜里听的那些" });

  const mine = lists.of("");
  assert.equal(mine.find((one) => one.id === first.id)?.isDefault, true);
  assert.equal(mine.find((one) => one.id === second.id)?.isDefault, false);
});

test("默认那张不给改名", () => {
  const lists = createMusicLists(tempDir());
  const first = lists.create({ name: "我喜欢的" });

  assert.throws(() => lists.rename(first.id, "随便改"), /不能改名/u);
  assert.equal(lists.get(first.id).name, "我喜欢的");
});

test("默认那张不给删", () => {
  const lists = createMusicLists(tempDir());
  const first = lists.create({ name: "我喜欢的" });

  assert.throws(() => lists.remove(first.id), /不能删/u);
  assert.ok(lists.get(first.id), "还得在");
});

test("自己建的那张随便改、随便删", () => {
  const lists = createMusicLists(tempDir());
  lists.create({ name: "我喜欢的" });
  const second = lists.create({ name: "夜里听的那些" });

  const renamed = lists.rename(second.id, "深夜电台");
  assert.equal(renamed.name, "深夜电台");
  assert.equal(lists.remove(second.id), true);
  assert.equal(lists.get(second.id), null);
});

test("磁盘没变时歌单读取走缓存，不再每次读盘；文件一改就重读", () => {
  const dir = tempDir();
  const lists = createMusicLists(dir);
  const first = lists.create({ name: "我喜欢的" });
  const file = path.join(dir, "v2", "music-lists.json");
  const origRead = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = function patched(f, ...args) {
    if (String(f) === file) reads += 1;
    return origRead.call(this, f, ...args);
  };
  try {
    for (let i = 0; i < 20; i += 1) {
      assert.equal(lists.of("")[0].isDefault, true);
      assert.ok(lists.get(first.id));
      assert.equal(lists.all().length, 1);
    }
    assert.equal(reads, 1, "60 次读取只该读一次盘");
    const raw = JSON.parse(origRead.call(fs, file, "utf8"));
    raw.lists[0].name = "改过名的歌单";
    fs.writeFileSync(file, JSON.stringify(raw));
    assert.equal(lists.get(first.id).name, "改过名的歌单", "文件变了就要重读");
    assert.equal(reads, 2);
  } finally {
    fs.readFileSync = origRead;
  }
});

test("withDefaults 只标一张，不会因为读两次就变成两张", () => {
  const rows = [
    { id: "lst_aaaaaa", agentId: "", name: "A" },
    { id: "lst_bbbbbb", agentId: "", name: "B" },
  ];
  const marked = withDefaults(rows);
  assert.equal(marked.filter((one) => one.isDefault).length, 1);
  assert.equal(withDefaults(marked).filter((one) => one.isDefault).length, 1);
});