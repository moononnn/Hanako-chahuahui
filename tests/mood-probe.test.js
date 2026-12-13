import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildMoodProbe } from "../lib/mood-probe.js";
import { dayKey } from "../lib/days.js";

const now = new Date("2026-12-07T22:00:00+08:00");
const today = dayKey(now);

const moodOf = (extra = {}) => ({
  date: today, moodId: "sad", valence: -0.76, intensity: 0.56, repairs: 2, deepUsed: 0,
  repairKeys: { "tpl:抱": { n: 2, at: now.toISOString() } },
  ...extra,
});

test("探针只读：把今天的账和这些天的流水拼成一页，不额外造数据", () => {
  const { text, perPartner } = buildMoodProbe({
    partners: [{ id: "hanako", name: "小花" }],
    ids: ["hanako"],
    rows: [
      { agentId: "hanako", day: today, kind: "faint", key: "tpl:抱", gain: 0.06, moodId: "sad" },
      { agentId: "hanako", day: today, kind: "faint", key: "tpl:抱", gain: 0.027, moodId: "sad" },
      { agentId: "partner2", day: today, kind: "deep", key: "text:别的伙伴", gain: 1.1, moodId: "moved" },
    ],
    readMood: () => moodOf(),
    readSettings: () => ({ badge: { type: "custom", title: "有点闷" }, badgeSince: "2026-12-07T09:00:00.000Z" }),
    now,
  });
  assert.equal(perPartner.length, 1);
  assert.ok(text.includes("【小花（hanako）】"));
  assert.match(text, /「难过」/);
  assert.match(text, /记 2 笔安慰/);
  assert.match(text, /戴着的牌子：「有点闷」/);
  assert.match(text, /tpl:抱×2/);
  // 别的伙伴的流水不能串进来
  assert.doesNotMatch(text, /别的伙伴/);
});

test("账还没结算到今天：如实说上次是哪天，不假装是今天", () => {
  const { text } = buildMoodProbe({
    partners: [{ id: "hanako", name: "小花" }],
    ids: ["hanako"],
    rows: [],
    readMood: () => moodOf({ date: "2026-12-06" }),
    readSettings: () => ({ badge: null, badgeSince: null }),
    now,
  });
  assert.match(text, /上次结算（2026-12-06）/);
  assert.match(text, /现在没挂牌子/);
  assert.match(text, /再聊几天/);
});

test("多个伙伴各成一段；没数据的也不空白一片", () => {
  const { perPartner } = buildMoodProbe({
    partners: [{ id: "hanako", name: "小花" }, { id: "partner2", name: "阿岚" }],
    ids: ["hanako", "partner2"],
    rows: [],
    readMood: () => moodOf(),
    readSettings: () => ({ badge: null }),
    now,
  });
  assert.deepEqual(perPartner.map((row) => row.name), ["小花", "阿岚"]);
  assert.equal(perPartner[1].days, 0);
});

test("没传读取函数也不炸：给空账，不给假数", () => {
  const { text, perPartner } = buildMoodProbe({ partners: [], ids: ["x"], rows: [], now });
  assert.equal(perPartner[0].repairs, 0);
  assert.match(text, /未结算/);
});

test("真注册进 app 的那个探针：从今日账和真实流水里取数，不改任何东西", async (t) => {
  // 发布包里这个探针整块被哨兵剥掉（2026-12-13 发布副本测试踩到）：
  // 先看源码里还有没有它，没有就如实 skip；有就必须真的注册上。
  const source = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");
  if (!source.includes("chahuahui_mood_probe")) {
    t.skip("发布形态：内测探针被哨兵整块剥离");
    return;
  }
  const { bootChahuahui } = await import("./helpers/app-harness.js");
  const { readMoodLog } = await import("../lib/mood-log.js");
  const app = await bootChahuahui({
    seed(store) {
      const day = { ...new Date().toISOString() };
      store.savePartnerMood("nova", {
        date: day, moodId: "sad", intensity: 0.56, valence: -0.76, baseline: -0.91, streak: 1,
        settledAt: day, updatedAt: day, events: 1, repairs: 1, deepUsed: 0, lastRepairId: "m1",
        repairKeys: { "tpl:抱": { n: 1, at: day } },
      });
      store.setPartnerSettings("nova", { badge: { type: "common", id: "blue" }, badgeSince: day });
      store.logMoodEvent({ agentId: "nova", kind: "faint", key: "tpl:抱", gain: 0.06, before: -0.82, after: -0.76, moodId: "sad" });
    },
  });
  const tool = app.tools.get("chahuahui_mood_probe");
  assert.ok(tool, "探针得真的注册上，不然新窗口里调不到");
  const before = readMoodLog(app.dataDir).length;
  const result = await tool.execute({ agentId: "nova", days: 14 });
  const text = result.content[0].text;
  assert.match(text, /【小花（nova）】/);
  assert.match(text, /「难过」/);
  assert.match(text, /tpl:抱×1/);
  assert.match(text, /mood-log\.jsonl/);
  assert.equal(readMoodLog(app.dataDir).length, before, "探针只读，不能多记一笔流水");
});
