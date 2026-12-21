/**
 * 内置节日表测试。
 *
 * 守一件事：公历表里该有的日子别漏——漏了茶话会当天就认不出来。
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { getBuiltinFestivals, getMonthFestivals } from "../lib/festivals.js";

const at = (y, m, d) => new Date(y, m - 1, d, 12, 0, 0);

const namesOf = (date) => getBuiltinFestivals(date).map((row) => row.name);

test("公历节日：十月最后一天是万圣节", () => {
  assert.deepEqual(namesOf(at(2026, 10, 31)), ["万圣节"]);
  assert.deepEqual(namesOf(at(2027, 10, 31)), ["万圣节"]);
  assert.deepEqual(namesOf(at(2030, 10, 31)), ["万圣节"]);
});

test("万圣节按公历报，带南瓜图标", () => {
  const [row] = getBuiltinFestivals(at(2026, 10, 31));
  assert.equal(row.kind, "solar");
  assert.equal(row.source, "公历");
  assert.equal(row.emoji, "🎃");
});

test("万圣节不越界：前一天和后一天都不报", () => {
  assert.deepEqual(namesOf(at(2026, 10, 30)), []);
  assert.deepEqual(namesOf(at(2026, 11, 1)), []);
});

test("光棍节已从节日表删除：11-11 不再报", () => {
  assert.deepEqual(namesOf(at(2026, 11, 11)), []);
});

test("月视图里十月能看见万圣节", () => {
  const october = getMonthFestivals(2026, 10);
  assert.equal(october.get("2026-10-31")?.[0]?.name, "万圣节");
});

// ── 节气：按年表来，不写死某一天 ──

test("节气按真实年份：2026 冬至在 12-22，不在 12-21", () => {
  assert.ok(namesOf(at(2026, 12, 22)).includes("冬至"));
  assert.ok(!namesOf(at(2026, 12, 21)).includes("冬至"));
  const [row] = getBuiltinFestivals(at(2026, 12, 22)).filter((r) => r.name === "冬至");
  assert.equal(row.kind, "term");
  assert.equal(row.source, "节气");
});

test("节气会挪日子：冬至 2025 在 12-21，2027 在 12-22，2028 回到 12-21", () => {
  assert.ok(namesOf(at(2025, 12, 21)).includes("冬至"));
  assert.ok(!namesOf(at(2025, 12, 22)).includes("冬至"));
  assert.ok(namesOf(at(2027, 12, 22)).includes("冬至"));
  assert.ok(namesOf(at(2028, 12, 21)).includes("冬至"));
  assert.ok(!namesOf(at(2028, 12, 22)).includes("冬至"));
});

test("2026 年旧表另两处偏差一并纠正：雨水 02-18、大暑 07-23", () => {
  assert.ok(namesOf(at(2026, 2, 18)).includes("雨水"));
  assert.ok(!namesOf(at(2026, 2, 19)).includes("雨水"));
  assert.ok(namesOf(at(2026, 7, 23)).includes("大暑"));
  assert.ok(!namesOf(at(2026, 7, 22)).includes("大暑"));
});

test("2026 年 24 个节气全部按真实日期落位", () => {
  const expected = [
    [1, 5, "小寒"], [1, 20, "大寒"], [2, 4, "立春"], [2, 18, "雨水"],
    [3, 5, "惊蛰"], [3, 20, "春分"], [4, 5, "清明"], [4, 20, "谷雨"],
    [5, 5, "立夏"], [5, 21, "小满"], [6, 5, "芒种"], [6, 21, "夏至"],
    [7, 7, "小暑"], [7, 23, "大暑"], [8, 7, "立秋"], [8, 23, "处暑"],
    [9, 7, "白露"], [9, 23, "秋分"], [10, 8, "寒露"], [10, 23, "霜降"],
    [11, 7, "立冬"], [11, 22, "小雪"], [12, 7, "大雪"], [12, 22, "冬至"],
  ];
  for (const [m, d, name] of expected) {
    assert.ok(namesOf(at(2026, m, d)).includes(name), `2026-${m}-${d} 应是 ${name}`);
    assert.ok(!namesOf(at(2026, m, d - 1)).includes(name), `${name} 不该提前到 ${m}-${d - 1}`);
  }
});

test("月视图按年表标节气：2026-12-22 冬至，12-21 没有", () => {
  const map = getMonthFestivals(2026, 12);
  assert.equal(map.get("2026-12-22")?.[0]?.name, "冬至");
  assert.equal(map.get("2026-12-21"), undefined);
});

test("超出年表（2000–2100）不报节气，也不报错", () => {
  assert.deepEqual(namesOf(at(2101, 12, 22)), []);
});

test("远期年份按天文台年表对齐（2046/2050/2080/2084/2093/2097 的 9 处）", () => {
  const cases = [
    [2046, 2, 4, "立春"], [2050, 7, 22, "大暑"], [2080, 6, 5, "芒种"],
    [2084, 9, 6, "白露"], [2093, 10, 22, "霜降"], [2093, 11, 6, "立冬"],
    [2097, 8, 6, "立秋"], [2097, 10, 22, "霜降"], [2097, 11, 6, "立冬"],
  ];
  for (const [y, m, d, name] of cases) {
    assert.ok(namesOf(at(y, m, d)).includes(name), `${y}-${m}-${d} 应是 ${name}`);
  }
});
