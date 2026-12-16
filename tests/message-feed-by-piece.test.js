/**
 * 按「看得见的那一片」投喂（2026-12-05）。
 *
 * 以前一条消息只有一个总账，界面只在最后那片下面挂一个总数；回复分成几片摆开时，
 * 看不出她喂的是哪一句。现在：
 *   · feed         仍是整条消息的总账（模型上下文、摘要、手机都读它，只算一次）
 *   · feedByPiece  按原始 bubbles 下标另记一份，只做界面展示
 * 片号稳定：同文重复的两片各归各；刷新/重走渲染用的是同一套下标。
 * 旧调用不带片号只进总账；界面把没分到片的旧尾巴挂在最后一片，绝不摊到每片头上。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

import {
  addFeed,
  addFeedByPiece,
  toggleFeedForPiece,
  normalizeFeedByPiece,
  feedItemsByPiece,
  sumFeedByPiece,
  unassignedFeed,
} from "../lib/feed.js";
import { bootChahuahui } from "./helpers/app-harness.js";

const panel = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");

function functionSource(source, name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `缺少函数 ${name}`);
  const end = source.indexOf("\n    }", start);
  assert.ok(end >= start);
  return source.slice(start, end + 6);
}

/* ── lib/feed.js：分片账本 ─────────────────────────────── */

test("分片各片单选：同一 emoji 可落两片，再点第一片是取消，总账跟着减", () => {
  let state = toggleFeedForPiece(null, null, 0, "🍰", "2026-12-05T12:00:00.000Z");
  assert.equal(state.action, "added");
  assert.equal(feedItemsByPiece(state.pieces, 0)[0].count, 1);
  assert.equal(state.feed.items.find((row) => row.emoji === "🍰").count, 1);

  state = toggleFeedForPiece(state.feed, state.pieces, 1, "🍰", "2026-12-05T12:01:00.000Z");
  assert.equal(state.action, "added");
  assert.equal(feedItemsByPiece(state.pieces, 1)[0].count, 1);
  assert.equal(state.feed.items.find((row) => row.emoji === "🍰").count, 2);

  state = toggleFeedForPiece(state.feed, state.pieces, 0, "🍰", "2026-12-05T12:02:00.000Z");
  assert.equal(state.action, "removed");
  assert.equal(feedItemsByPiece(state.pieces, 0).length, 0, "再点就取消这一片");
  assert.equal(feedItemsByPiece(state.pieces, 1)[0].count, 1, "另一片还在");
  assert.equal(state.feed.items.find((row) => row.emoji === "🍰").count, 1);

  state = toggleFeedForPiece(state.feed, state.pieces, 1, "🍰", "2026-12-05T12:03:00.000Z");
  assert.equal(state.action, "removed");
  assert.deepEqual(state.feed.items, [], "两片都取消，总账干净");
  assert.deepEqual(state.pieces, {});
  assert.deepEqual(sumFeedByPiece(state.pieces), []);
});

test("分片账不碰总账；没分给任何片的旧尾巴单独算得出来", () => {
  const total = addFeed(addFeed(addFeed(null, "🍰"), "🍰"), "🍰");
  const pieces = addFeedByPiece(addFeedByPiece(null, 0, "🍰"), 1, "🍰");
  assert.deepEqual(total.items.map((row) => row.count), [3], "总账只由总账自己累加");
  const left = unassignedFeed(total, pieces);
  assert.equal(left.length, 1);
  assert.equal(left[0].emoji, "🍰");
  assert.equal(left[0].count, 1);

  const none = normalizeFeedByPiece(null);
  assert.equal(unassignedFeed(total, none)[0].count, 3, "没有分片账时整笔都是旧尾巴");
});

test("分片键只认非负整数；坏键不进来", () => {
  const normalized = normalizeFeedByPiece({
    0: { items: [{ emoji: "🍰", count: 2 }] },
    "1.5": { items: [{ emoji: "☕", count: 9 }] },
    "-1": { items: [{ emoji: "🍪", count: 9 }] },
    x: { items: [{ emoji: "🍓", count: 9 }] },
  });
  assert.deepEqual(Object.keys(normalized), ["0"]);
});

/* ── 路由：片号校验、落盘、重载后同一套身份 ─────────────── */

const PARTNER = "nova";

test("两片同文也各归各；再点同一片取消；刷新后身份不变", async () => {
  let messageId = "";
  const app = await bootChahuahui({
    seed: (store) => {
      const made = store.appendMessage(PARTNER, { role: "assistant", text: "一样 一样", bubbles: ["一样", "一样"] });
      messageId = made.id;
    },
  });

  const first = await app.request("POST", `/thread/${PARTNER}/feed/${messageId}`, {
    json: { emoji: "🍰", pieceIndex: 0 },
  });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.feed.items.find((row) => row.emoji === "🍰").count, 1, "总账先记一份");
  assert.equal(first.body.feedByPiece["0"].items[0].count, 1);
  assert.equal(first.body.feedByPiece["1"], undefined);

  const second = await app.request("POST", `/thread/${PARTNER}/feed/${messageId}`, {
    json: { emoji: "🍰", pieceIndex: 1 },
  });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.action, "added");
  assert.equal(second.body.feedByPiece["1"].items[0].count, 1, "同文的第二片另算");
  assert.equal(second.body.feed.items.find((row) => row.emoji === "🍰").count, 2, "两片各一份");

  const again = await app.request("POST", `/thread/${PARTNER}/feed/${messageId}`, {
    json: { emoji: "🍰", pieceIndex: 0 },
  });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.action, "removed", "同一片再点就是取消");
  assert.equal(again.body.feed.items.find((row) => row.emoji === "🍰").count, 1, "总账只剩第二片那份");
  assert.equal(again.body.feedByPiece["0"], undefined, "第一片取消了");
  assert.equal(again.body.feedByPiece["1"].items[0].count, 1, "第二片仍 1 份");

  // 刷新：换一个真 App 实例读同一份账本，片号与份数一模一样
  const reloaded = await bootChahuahui({ dataDir: app.dataDir });
  const page = await reloaded.request("GET", `/thread/${PARTNER}?limit=50`);
  const row = page.body.messages.find((one) => one.id === messageId);
  assert.equal(row.feed.items.find((one) => one.emoji === "🍰").count, 1);
  assert.equal(row.feedByPiece["0"], undefined);
  assert.equal(row.feedByPiece["1"].items[0].count, 1);

  // 第二片也再点一次就全清了
  const off = await reloaded.request("POST", `/thread/${PARTNER}/feed/${messageId}`, {
    json: { emoji: "🍰", pieceIndex: 1 },
  });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(off.body.action, "removed");
  assert.deepEqual(off.body.feed.items, []);
  assert.deepEqual(off.body.feedByPiece, {});
});

test("片号必须真的在这条消息里；老调用不带片号只进总账", async () => {
  let target = null;
  let legacy = null;
  const app = await bootChahuahui({
    seed: (store) => {
      target = store.appendMessage(PARTNER, { role: "assistant", text: "两句", bubbles: ["一", "二"] });
      legacy = store.appendMessage(PARTNER, { role: "assistant", text: "一句" });
    },
  });

  const bad = await app.request("POST", `/thread/${PARTNER}/feed/${target.id}`, {
    json: { emoji: "🍰", pieceIndex: 2 },
  });
  assert.equal(bad.status, 400, "只有两片，喂第 3 片要拒");
  for (const weird of [true, 1.5, "1.5", "abc"]) {
    const refused = await app.request("POST", `/thread/${PARTNER}/feed/${target.id}`, {
      json: { emoji: "🍰", pieceIndex: weird },
    });
    assert.equal(refused.status, 400, `片号 ${JSON.stringify(weird)} 不该被当成有效下标`);
  }
  const afterBad = await app.request("GET", `/thread/${PARTNER}?limit=50`);
  const untouched = afterBad.body.messages.find((one) => one.id === target.id);
  assert.equal(untouched.feed ?? null, null, "被拒的投喂一点都不能落盘");
  assert.equal(untouched.feedByPiece ?? undefined, undefined);

  const ok = await app.request("POST", `/thread/${PARTNER}/feed/${target.id}`, {
    json: { emoji: "🍰", pieceIndex: 1 },
  });
  assert.equal(ok.status, 200);

  const old = await app.request("POST", `/thread/${PARTNER}/feed/${legacy.id}`, { json: { emoji: "☕" } });
  assert.equal(old.status, 200, "不带片号的老调用照旧收");
  assert.equal(old.body.feed.items.find((row) => row.emoji === "☕").count, 1);
  assert.equal(old.body.feedByPiece, undefined, "老调用不进分片账，界面当旧尾巴挂最后一片");

  const fallback = await app.request("POST", `/thread/${PARTNER}/feed/${legacy.id}`, {
    json: { emoji: "🍰", pieceIndex: 0 },
  });
  assert.equal(fallback.status, 200, "单文本消息安全回退到第 0 片");
  assert.equal(fallback.body.feedByPiece["0"].items[0].emoji, "🍰");
});

/* ── 面板：分片渲染与刷新一致 ─────────────────────────── */

class Node {
  constructor(tag = "div") {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.dataset = {};
    this.className = "";
    this.hidden = false;
    this.attributes = {};
    this._text = "";
    this.parent = null;
  }
  get textContent() { return this._text + this.children.map((node) => node.textContent).join(""); }
  set textContent(value) { this._text = String(value ?? ""); this.children = []; }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  appendChild(node) { node.parent = this; this.children.push(node); return node; }
  addEventListener(type, handler) { (this.handlers ||= {})[type] = handler; }
  remove() {
    if (!this.parent) return;
    const at = this.parent.children.indexOf(this);
    if (at >= 0) this.parent.children.splice(at, 1);
    this.parent = null;
  }
  querySelector(selector) {
    const all = [];
    const walk = (node) => { for (const child of node.children) { all.push(child); walk(child); } };
    walk(this);
    return selector.startsWith(".") ? all.find((node) => String(node.className).split(/\s+/u).includes(selector.slice(1))) ?? null : null;
  }
}

function panelApi(names) {
  const namesToLoad = [...names, "messageFeedItems", "messageFeedPieces", "messageFeedItemsByPiece", "messageFeedUnassigned", "formatMessageFeed", "feedFoodMeta", "feedMoodMeta", "feedEmojiLabel", "feedGroupOf", "feedEmojiNode"];
  const sandbox = {
    console, Date,
    document: { createElement: (tag) => new Node(tag) },
    bindFeedPreview: () => {},
  };
  const context = vm.createContext(sandbox);
  const prelude = panel.slice(panel.indexOf("const FEED_FOODS = ["), panel.indexOf("const FEED_EMOJIS = ["));
  vm.runInContext(prelude + "\n" + namesToLoad.map((name) => functionSource(panel, name)).join("\n"), context);
  return (name) => vm.runInContext(name, context);
}

test("渲染：两片 1/1 再喂第一片 2/1，各自挂各自下面；同文也不会串", () => {
  const api = panelApi(["renderMessageFeed", "indexOfNthBubble"]);
  const message = {
    role: "assistant",
    feed: { items: [{ emoji: "🍰", count: 3 }] },
    feedByPiece: {
      0: { items: [{ emoji: "🍰", count: 2 }] },
      1: { items: [{ emoji: "🍰", count: 1 }] },
    },
  };
  const col0 = new Node();
  col0.dataset.feedPiece = "0";
  const col1 = new Node();
  col1.dataset.feedPiece = "1";
  col1.dataset.feedTail = "1";

  api("renderMessageFeed")(col0, message);
  api("renderMessageFeed")(col1, message);
  assert.match(col0.querySelector(".message-feed").textContent, /🍰/u);
  assert.match(col0.querySelector(".message-feed").textContent, /2份/u, "第一片 2 份");
  // 一份只写 emoji，不写「1份」——第二片既不能串成 2 份，也不能悄悄消失
  assert.equal(col1.querySelector(".message-feed").textContent, "🍰", "第二片 1 份，且不串第一片的数");
  assert.equal(col1.querySelector(".message-feed").dataset.piece, "1");

  // 刷新/重画：同一份数据再画一遍，结果一个字都不差，也不会多出一个挂件
  api("renderMessageFeed")(col0, message);
  api("renderMessageFeed")(col1, message);
  assert.equal(col0.querySelectorAll?.(".message-feed").length ?? col0.children.filter((node) => String(node.className).includes("message-feed")).length, 1, "重画只换不叠");
  assert.match(col0.querySelector(".message-feed").textContent, /2份/u);
  assert.equal(col1.querySelector(".message-feed").textContent, "🍰");

  // 同文两片按出现次序对号
  assert.equal(api("indexOfNthBubble")({ bubbles: ["一样", "一样"] }, "一样", 0), 0);
  assert.equal(api("indexOfNthBubble")({ bubbles: ["一样", "一样"] }, "一样", 1), 1);
});

test("右键具体某一片：片号跟着那一行走，投喂请求带上它", () => {
  const panel = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");
  // 绑定与浮层确实读的是同一份行上片号，请求体也确实带片号。
  assert.match(panel, /const taggedPiece = Number\(row\.dataset\?\.feedPiece\)/);
  assert.match(panel, /row\.__feedPiece = Number\.isInteger\(pieceIndex\)[\s\S]{0,160}?taggedPiece/);
  assert.match(panel, /const rawPiece = Number\(row\?\.__feedPiece\)/);
  assert.match(panel, /feedMessageOn\(agentId, message\.id, item\.emoji, pieceIndex\)/);
  assert.match(panel, /const body = \{ emoji, \.\.\.\(Number\.isInteger\(pieceIndex\) && pieceIndex >= 0 \? \{ pieceIndex \} : \{\}\) \};/);

  const names = ["bindMessageFeed"];
  const opened = [];
  const sandbox = {
    console,
    current: "nova",
    row: null,
    openMessageFeed: (row, message) => opened.push({ row, message }),
    closeMessageActions: () => {},
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(names.map((name) => functionSource(panel, name)).join("\n"), context);
  vm.runInContext("bindMessageFeed", context);
  const row = new Node();
  row.dataset.feedPiece = "1";
  const message = { id: "m_1", role: "assistant" };
  const bind = vm.runInContext("bindMessageFeed", context);
  bind(row, message);
  assert.equal(row.__feedPiece, 1, "同文的第二片也不能串成第一片");
  const event = { button: 2, preventDefault() {}, stopPropagation() {}, target: null };
  row.handlers.contextmenu(event);
  assert.equal(opened.length, 1);
});

test("旧账只记总账、没有分片的那款，按片再点也能取消", async () => {
  let target = null;
  const app = await bootChahuahui({
    seed: (store) => {
      target = store.appendMessage(PARTNER, { role: "assistant", text: "两句", bubbles: ["一", "二"] });
      store.patchMessage(PARTNER, target.id, { feed: { items: [{ emoji: "🍰", count: 2, at: "2026-12-05T12:00:00.000Z" }] } });
    },
  });
  const off = await app.request("POST", `/thread/${PARTNER}/feed/${target.id}`, {
    json: { emoji: "🍰", pieceIndex: 0 },
  });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(off.body.action, "removed", "旧的只记总账也应该再点取消，而不是又加一份");
  assert.deepEqual(off.body.feed.items, []);
  assert.deepEqual(off.body.feedByPiece, {});
});

test("旧账只在最后一片挂总账；分片之后旧尾巴只剩没分掉的那部分", () => {
  const api = panelApi(["renderMessageFeed"]);
  const legacy = {
    role: "assistant",
    feed: { items: [{ emoji: "🍰", count: 3 }] },
  };
  const head = new Node(); head.dataset.feedPiece = "0";
  const tail = new Node(); tail.dataset.feedPiece = "1"; tail.dataset.feedTail = "1";
  api("renderMessageFeed")(head, legacy);
  api("renderMessageFeed")(tail, legacy);
  assert.equal(head.querySelector(".message-feed"), null, "旧账不摊到每片头上");
  assert.match(tail.querySelector(".message-feed").textContent, /3份/u);

  const mixed = {
    role: "assistant",
    feed: { items: [{ emoji: "🍰", count: 3 }] },
    feedByPiece: { 0: { items: [{ emoji: "🍰", count: 2 }] } },
  };
  const head2 = new Node(); head2.dataset.feedPiece = "0";
  const tail2 = new Node(); tail2.dataset.feedPiece = "1"; tail2.dataset.feedTail = "1";
  api("renderMessageFeed")(head2, mixed);
  api("renderMessageFeed")(tail2, mixed);
  assert.match(head2.querySelector(".message-feed").textContent, /2份/u);
  assert.equal(tail2.querySelector(".message-feed").textContent, "🍰", "旧尾巴只显示没分掉的那一份，不重复计");

  // 最后一片自己有分片数、又有没分掉的旧账：合起来显示，既不丢也不重复计。
  const merged = {
    role: "assistant",
    feed: { items: [{ emoji: "🍰", count: 4 }] },
    feedByPiece: { 0: { items: [{ emoji: "🍰", count: 2 }] }, 1: { items: [{ emoji: "🍰", count: 1 }] } },
  };
  const head3 = new Node(); head3.dataset.feedPiece = "0";
  const tail3 = new Node(); tail3.dataset.feedPiece = "1"; tail3.dataset.feedTail = "1";
  api("renderMessageFeed")(head3, merged);
  api("renderMessageFeed")(tail3, merged);
  assert.match(head3.querySelector(".message-feed").textContent, /2份/u);
  assert.match(tail3.querySelector(".message-feed").textContent, /2份/u, "本片 1 份 + 旧尾巴 1 份");
});
