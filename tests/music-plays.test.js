/**
 * 「这首今天第几遍」这本账（2026-12-03）。
 *
 * 退场要有门槛，门槛得说得出口：同一首今天已经第四遍，谁都该烦了。
 * 这本账就是那句话的依据，不靠当天心情。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createMusicPlays } from "../lib/music-plays.js";

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-plays-"));
}

test("放一遍记一次，同一天累加", () => {
  const plays = createMusicPlays(tempDir());
  plays.note("1001", "2026-12-03");
  plays.note("1001", "2026-12-03");
  plays.note("1002", "2026-12-03");
  assert.equal(plays.countOf("1001", "2026-12-03"), 2);
  assert.equal(plays.countOf("1002", "2026-12-03"), 1);
});

test("换天就清零：昨天的账不算在今天头上", () => {
  const plays = createMusicPlays(tempDir());
  plays.note("1001", "2026-12-03");
  plays.note("1001", "2026-12-03");
  assert.equal(plays.countOf("1001", "2026-12-04"), 0);
  plays.note("1001", "2026-12-04");
  assert.equal(plays.countOf("1001", "2026-12-04"), 1, "新的一天从一遍重新数");
});

test("没记过的歌是 0，不报错", () => {
  const plays = createMusicPlays(tempDir());
  assert.equal(plays.countOf("9999", "2026-12-03"), 0);
});

test("重启后还认得：账落在盘上", () => {
  const dir = tempDir();
  const first = createMusicPlays(dir);
  first.note("1001", "2026-12-03");
  const second = createMusicPlays(dir);
  assert.equal(second.countOf("1001", "2026-12-03"), 1);
});

test("面板会跟着别人换的歌走，不跟它抢方向盘", () => {
  const panel = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");
  assert.match(panel, /function followExternalTrack\(queue\)/);
  assert.match(panel, /if \(data\?\.stale && data\?\.queue && followStale\) followExternalTrack\(data\.queue\)/);
  assert.match(panel, /data\.queue\.current\.id !== musicTrack\.id[\s\S]{0,80}followExternalTrack\(data\.queue\)/);
});

test("后端以队列为准：面板报的旧那首不许把切歌盖回去", () => {
  const app = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");
  assert.match(app, /if \(said && nowPlaying && said !== nowPlaying\) \{[\s\S]{0,140}stale: true/);
  assert.match(app, /musicPlays\.note\(nextId, dayKey\(new Date\(\)\)\)/);
});