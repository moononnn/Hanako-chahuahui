import test from "node:test";
import assert from "node:assert/strict";

import {
  CLOSET_STYLES,
  closetFirstPrompt,
  closetIsOwn,
  closetReadyStyles,
  closetRedoPrompt,
  closetStyleOf,
  closetSummary,
  closetWearHint,
  normalizeCloset,
} from "../lib/closet.js";

test("风格清单短而有覆盖：男女都有得选，学院和甜美分开", () => {
  assert.ok(CLOSET_STYLES.length <= 10, "太多就回到选得头疼");
  const ids = CLOSET_STYLES.map((row) => row.id);
  for (const id of ["home", "casual", "sport", "work", "neutral", "school", "sweet"]) {
    assert.ok(ids.includes(id), `缺 ${id}`);
  }
  // JK 和洛丽塔画法完全不同，不能挤在同一个「甜美」里
  assert.match(closetStyleOf("school").brief, /JK/);
  assert.match(closetStyleOf("sweet").brief, /洛丽塔/);
});

test("第一版只画一套，不画备选件", () => {
  const prompt = closetFirstPrompt("sport", { gender: "female" });
  assert.match(prompt, /运动/);
  assert.match(prompt, /只画一套/);
  assert.match(prompt, /不要画备选件/);
  assert.match(prompt, /不要画两性的两个版本/);
  assert.match(prompt, /不出现人物/);
  assert.match(prompt, /按女装版型画/);
  // 没填性别就画中性版型，不替她选一边
  assert.match(closetFirstPrompt("home", { gender: "unset" }), /中性版型/);
  assert.equal(closetFirstPrompt("nonexistent"), "");
});

test("第一次生成也听她自己写的：不写才全靠配方", () => {
  const withWish = closetFirstPrompt("sweet", { gender: "female", wish: "米白蕾丝，裙子到脚踝" });
  assert.match(withWish, /她自己想要的是：米白蕾丝，裙子到脚踝/);
  assert.match(withWish, /别把风格丢掉/);
  assert.doesNotMatch(closetFirstPrompt("sweet", { gender: "female" }), /她自己想要的是/);
});

test("传了形象图就让画风跟它走，但不画那个人", () => {
  const withRef = closetFirstPrompt("school", { gender: "female", styleRef: true });
  assert.match(withRef, /画风跟随附那张参考图/);
  assert.match(withRef, /绝对不要出现/);
  assert.match(withRef, /不要把人物的衣着搬过来/);
  // 没传图就不提画风，也不凭空引一张参考图
  assert.doesNotMatch(closetFirstPrompt("school", { gender: "female" }), /画风跟随附/);
  const redo = closetRedoPrompt("school", { change: "颜色深一点", styleRef: true });
  assert.match(redo, /第一张是这套衣服本身，第二张只提供画风/);
  assert.match(redo, /画风以第二张（形象参考）为准/, "旧图是照片风时会拖回去，这句掰回来");
  assert.match(redo, /只改这一处：颜色深一点/);
  assert.match(redo, /只画一套/, "重做也不许多出备选件");
});

test("重新生成是继承加改一处，不是推倒重来", () => {
  const prompt = closetRedoPrompt("sport", { change: "颜色换成白色" });
  assert.match(prompt, /只改这一处：颜色换成白色/);
  assert.match(prompt, /其它版型、剪裁、构成、件数都保持原样/);
  assert.match(prompt, /基准重画/);
  // 没给修改意见时也不许乱换
  assert.match(closetRedoPrompt("sport"), /保持版型和构成不变/);
});

test("画她时衣服和人是两张图，冲突时各管各的", () => {
  const hint = closetWearHint("school");
  assert.match(hint, /学院/);
  assert.match(hint, /服装参考图只管衣服，不管人物/);
  assert.match(hint, /以服装图定衣服、以形象照定人/);
  assert.equal(closetWearHint("nope"), "");
});

test("衣橱的账：没图的风格不算定过，切换只在有图的那几套里", () => {
  const closet = normalizeCloset({
    active: "sport",
    styles: {
      sport: { image: true, prompt: "白色运动套装", at: "2026-11-27T10:00:00.000Z" },
      home: { image: false, prompt: "假装的" },
    },
  });
  assert.equal(closet.active, "sport");
  assert.deepEqual(Object.keys(closet.styles), ["sport"]);
  assert.deepEqual(closetReadyStyles(closet), ["sport"]);
  // 没图的时候 active 不算数
  assert.equal(normalizeCloset({ active: "cool", styles: {} }).active, "");
  const summary = closetSummary(closet);
  assert.equal(summary.active, "sport");
  assert.equal(summary.styles.find((row) => row.id === "sport").ready, true);
  assert.equal(summary.styles.find((row) => row.id === "home").ready, false);
});

test("「用我这身」是自定义那一格：不生成，也不往 styles 里存", () => {
  assert.ok(CLOSET_STYLES.some((row) => row.id === "own" && row.own === true));
  assert.equal(closetIsOwn("own"), true);
  assert.equal(closetIsOwn("school"), false);
  // 生成接口要能把它认出来拒掉
  assert.equal(closetStyleOf("own").name, "用我这身");
  // active 指到它时不会被 normalize 清掉（有没有图由调用方另行核实）
  assert.equal(normalizeCloset({ active: "own", styles: {} }).active, "own");
  // 它不会出现在 styles 里：这张图不归衣橱管
  assert.deepEqual(normalizeCloset({ active: "own", styles: {} }).styles, {});
});