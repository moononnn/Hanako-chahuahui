import test from "node:test";
import assert from "node:assert/strict";

import { classifyMemoryEntry, filterChatMemory, splitMemoryEntries } from "../lib/memory-filter.js";

const mixed = [
  "# 钉选记忆",
  "",
  "- 阿澈喜欢被多叫名字或亲昵称呼，也接受闺蜜间的称呼；不喜欢被称为「用户」。",
  "- 阿澈家养了一只小狗，名字叫圆宝。",
  "- 发布规则：用户说发布/推送版本，默认完成 GitHub Release，并打干净包算 SHA-256。",
  "- 以后需要她操作命令行/终端时，让她打开 Windows Terminal（wt）。",
  "- 阿澈要求：开发新插件前先读 plugin-dev-guide/SKILL.md。",
  "- 阿澈希望日常对话中能用大白话就用大白话，避免堆砌英文术语。",
].join("\n");

test("聊天用的记忆：操作规程挡掉，关于她本人的留下", () => {
  const out = filterChatMemory(mixed);
  assert.ok(out.text.includes("圆宝"), "她家的狗是聊天用的");
  assert.ok(out.text.includes("亲昵称呼"), "称呼习惯得留");
  assert.ok(out.text.includes("大白话"), "说话偏好得留");
  assert.ok(!out.text.includes("GitHub Release"), "发布流程不该进闲聊");
  assert.ok(!out.text.includes("Windows Terminal"), "命令行用法不该进闲聊");
  assert.ok(!out.text.includes("plugin-dev-guide"), "插件开发纪律不该进闲聊");
  assert.equal(out.kept, 3);
  assert.equal(out.dropped, 3);
  assert.equal(out.droppedHeads.length, 3);
});

test("拿不准的先留：一句中文随笔不该被规则切掉", () => {
  const out = filterChatMemory("- 她说想去看看海，等忙完这阵子。");
  assert.ok(out.text.includes("想去看看海"), "没有工作信号就留");
});

test("没有条目结构时原样返回", () => {
  const prose = "阿澈最近在忙茶话会，晚上会跟我聊一会儿。";
  assert.equal(filterChatMemory(prose).text, prose);
  assert.equal(filterChatMemory("").text, "");
  assert.deepEqual(splitMemoryEntries(prose), []);
});

test("英文条目只过一遍不判断，一律保留", () => {
  const out = filterChatMemory("- She prefers short replies and hates being called 'user'.");
  assert.ok(out.text.includes("short replies"));
});

test("一条记忆的分类只报标识，不猜内容", () => {
  assert.equal(classifyMemoryEntry("阿澈喜欢喝拿铁").keep, true);
  assert.equal(classifyMemoryEntry("阿澈爱吃甜").reason, "person");
  assert.equal(classifyMemoryEntry("提交前跑 npm test，过了再 push").reason, "work");
  assert.equal(classifyMemoryEntry("").reason, "empty");
});

test("工作信号和人的信号撞在一起时，人优先", () => {
  // 「反自我否定」这条带着工作台文件路径，但它说的是怎么待她，必须留。
  const out = filterChatMemory("- 【反自我否定监督机制】她一旦说自己不行、卑微，就要提醒她，记录写到工作台文件里。");
  assert.ok(out.text.includes("自我否定"), "说的是怎么待她，就留");
});