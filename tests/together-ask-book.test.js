/**
 * 她放歌时「我也能一起听吗」那本账（2026-12-14 晚落盘）。
 * 原来在内存 Map 里，重启清零；现在跟邀歌那本一样落盘。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createTogetherAskBook } from "../lib/together-ask-book.js";

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "together-ask-book-"));

test("账本：记下的时间和次数重启（新建一本）还在", () => {
  const dir = tmpDir();
  const first = createTogetherAskBook(dir);
  assert.deepEqual(first.get("nova"), { at: 0, day: "", count: 0 });
  first.stamp("nova", { at: 1700000000000, day: "2026-12-14", count: 1 });
  const second = createTogetherAskBook(dir);
  assert.deepEqual(second.get("nova"), { at: 1700000000000, day: "2026-12-14", count: 1 });
  // 没记过的伙伴不串账
  assert.deepEqual(second.get("other"), { at: 0, day: "", count: 0 });
});

test("账本：坏文件不炸，退回空账；再记一笔能写回", () => {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, "v2"), { recursive: true });
  fs.writeFileSync(path.join(dir, "v2", "together-ask.json"), "{oops", "utf8");
  const book = createTogetherAskBook(dir);
  assert.deepEqual(book.get("nova"), { at: 0, day: "", count: 0 });
  book.stamp("nova", { at: 5, day: "2026-12-14", count: 1 });
  assert.equal(createTogetherAskBook(dir).get("nova").count, 1);
});
