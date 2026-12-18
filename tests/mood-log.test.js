import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appendMoodLog, formatMoodReport, readMoodLog, summarizeMoodLog } from "../lib/mood-log.js";
import { createStore } from "../lib/store.js";
import { dayKey } from "../lib/days.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-moodlog-"));

test("流水只追加：写进去的能原样读回来，坏行不抛", () => {
  const dir = tmp();
  appendMoodLog(dir, { agentId: "hanako", kind: "faint", key: "tpl:抱", gain: 0.06, before: -0.91, after: -0.85, moodId: "sad", now: new Date("2026-12-07T10:00:00+08:00") });
  // 手插一行坏的，模拟磁盘上被别的程序动过
  fs.appendFileSync(path.join(dir, "v2", "mood-log.jsonl"), "{坏掉的\n", "utf8");
  appendMoodLog(dir, { agentId: "hanako", kind: "deep", key: "text:我知道你被那件事堵住了", gain: 1.1, before: -0.85, after: 0.25, moodId: "moved", now: new Date("2026-12-07T21:00:00+08:00") });

  const rows = readMoodLog(dir);
  assert.equal(rows.length, 2, "坏行该被跳过，好的两条都在");
  assert.equal(rows[0].kind, "faint");
  assert.equal(rows[1].gain, 1.1);
  assert.equal(rows[1].day, "2026-12-07");
});

test("按伙伴和天数筛，缺目录就当没有", () => {
  const dir = tmp();
  appendMoodLog(dir, { agentId: "hanako", kind: "faint", gain: 0.06, now: new Date() });
  appendMoodLog(dir, { agentId: "partner2", kind: "faint", gain: 0.06, now: new Date() });
  assert.equal(readMoodLog(dir, { agentId: "hanako" }).length, 1);
  assert.equal(readMoodLog(dir, { agentId: "nobody" }).length, 0);
  assert.equal(readMoodLog(path.join(dir, "not-here")).length, 0);
  const old = new Date(Date.now() - 30 * 86400000);
  appendMoodLog(dir, { agentId: "hanako", kind: "deep", gain: 1.1, now: old });
  assert.equal(readMoodLog(dir, { days: 3 }).length, 2, "只回看三天时，三十天前那条不该出现");
  assert.equal(readMoodLog(dir, { days: 60 }).length, 3);
});

test("按天聚合：一天几笔、抬了多少、哪几种话说了几遍", () => {
  const day = "2026-12-07";
  const rows = [
    { day, kind: "faint", key: "tpl:抱", gain: 0.06, moodId: "sad" },
    { day, kind: "faint", key: "tpl:抱", gain: 0.03, moodId: "sad" },
    { day, kind: "faint", key: "tpl:劝", gain: 0.06, moodId: "sad" },
    { day, kind: "deep", key: "text:我知道你被那件事堵住了", gain: 1.1, moodId: "moved" },
    { day, kind: "badge", key: "有点闷" },
    { day: "2026-12-06", kind: "faint", key: "tpl:陪", gain: 0.07, moodId: "calm" },
  ];
  const out = summarizeMoodLog(rows);
  assert.equal(out[0].day, day, "新的排前面");
  assert.equal(out[0].comfort, 4, "徽章不算安慰");
  assert.equal(out[0].gain, 1.25);
  assert.deepEqual(out[0].keys, { "tpl:抱": 2, "tpl:劝": 1, "text:我知道你被那件事堵住了": 1 });
  assert.equal(out[0].moodAtEnd, "moved");
  assert.equal(out[0].badges, 1);
});

test("报告是人话：不出现分数，能看出哪句话重复了、牌子挂了多久", () => {
  const text = formatMoodReport({
    days: [{ day: "2026-12-07", comfort: 3, gain: 0.15, kinds: { faint: 3 }, keys: { "tpl:抱": 2, "tpl:劝": 1 }, moodAtEnd: "sad", badges: 0 }],
    today: {
      moodLabel: "难过",
      valence: -0.76,
      intensity: 0.56,
      repairs: 3,
      deepUsed: 0,
      badge: "有点闷",
      badgeSince: "2026-12-07T09:00:00.000Z",
      keys: { "tpl:抱": 2 },
    },
  });
  assert.match(text, /「难过」/);
  assert.match(text, /记 3 笔安慰/);
  assert.match(text, /戴着的牌子：「有点闷」/);
  assert.match(text, /tpl:抱×2/);
  assert.match(text, /2026-12-07：安慰 3 笔/);
  assert.doesNotMatch(text, /0\.06|1\.1\b/u, "报告里不摆单笔数值，免得看着像打分");
});

test("还没跨天时不硬编走势", () => {
  const text = formatMoodReport({ days: [], today: { moodLabel: "平静", valence: 0, intensity: 0.4, repairs: 0, deepUsed: 0 } });
  assert.match(text, /再聊几天/);
  assert.ok(!text.includes("按天："));
});

test("每天早上的心情底子也进后台流水，按天看得到早上和收尾", () => {
  const dir = tmp();
  appendMoodLog(dir, {
    agentId: "hanako", kind: "daily", moodId: "annoyed", valence: -0.59, baseline: -0.59,
    intensity: 0.42, streak: 1, sleepHours: 5.5, source: "settle", now: new Date(2026, 11, 18, 9, 0, 0),
  });
  const rows = readMoodLog(dir, { agentId: "hanako" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, "daily");
  assert.equal(rows[0].valence, -0.59);
  assert.equal(rows[0].baseline, -0.59);
  assert.equal(rows[0].intensity, 0.42);
  assert.equal(rows[0].streak, 1);
  assert.equal(rows[0].sleepHours, 5.5);
  assert.equal(rows[0].source, "settle");
  const days = summarizeMoodLog(rows);
  assert.equal(days[0].daily.moodId, "annoyed");
  assert.equal(days[0].daily.valence, -0.59);
  assert.equal(days[0].comfort, 0, "daily 不能被算成一笔安慰");
  assert.equal(days[0].moodAtEnd, "annoyed");
  const text = formatMoodReport({ days });
  assert.match(text, /早上「烦躁」/);
  assert.match(text, /没有安慰流水/);
  assert.match(text, /收在「烦躁」/);
});

test("真跨天结算会落一条 daily 流水，同一天不重复记", () => {
  const dir = tmp();
  const store = createStore(dir);
  const yesterday = new Date(2026, 11, 17, 10, 0, 0);
  store.savePartnerMood("hanako", {
    date: dayKey(yesterday), moodId: "calm", intensity: 0.5, valence: 0, baseline: 0, streak: 0,
    settledAt: yesterday.toISOString(), updatedAt: yesterday.toISOString(), events: 0,
  });
  const today = new Date(2026, 11, 18, 10, 0, 0);
  const day = store.getTodayMood("hanako", { now: today, sleepHours: 5.5 });
  const rows = readMoodLog(dir, { agentId: "hanako" }).filter((row) => row.kind === "daily");
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.day, dayKey(today));
  assert.equal(row.moodId, day.moodId);
  assert.equal(row.valence, day.valence);
  assert.equal(row.baseline, day.baseline);
  assert.equal(row.intensity, day.intensity);
  assert.equal(row.streak, day.streak);
  assert.equal(row.sleepHours, 5.5);
  // 同一天再问几次也不重复落账
  store.getTodayMood("hanako", { now: new Date(today.getTime() + 3600000), sleepHours: 5.5 });
  assert.equal(readMoodLog(dir, { agentId: "hanako" }).filter((r) => r.kind === "daily").length, 1);
});
