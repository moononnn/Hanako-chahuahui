import test from "node:test";
import assert from "node:assert/strict";
import { formatFeed, normalizeFeed, toggleFeed } from "../lib/feed.js";

test("回应是开关：同一款再点取消，不同款并存，新点只记一份", () => {
  const once = toggleFeed(null, "🧋", "2026-09-23T12:00:00.000Z");
  assert.equal(once.action, "added");
  assert.deepEqual(once.feed.items.map(({ emoji, count }) => ({ emoji, count })), [{ emoji: "🧋", count: 1 }]);

  const mixed = toggleFeed(once.feed, "🍰", "2026-09-23T12:02:00.000Z");
  assert.equal(mixed.action, "added");
  assert.deepEqual(mixed.feed.items.map(({ emoji, count }) => ({ emoji, count })), [
    { emoji: "🧋", count: 1 },
    { emoji: "🍰", count: 1 },
  ]);
  assert.equal(formatFeed(mixed.feed), "🧋 🍰");

  const off = toggleFeed(mixed.feed, "🧋", "2026-09-23T12:03:00.000Z");
  assert.equal(off.action, "removed");
  assert.deepEqual(off.feed.items.map(({ emoji, count }) => ({ emoji, count })), [{ emoji: "🍰", count: 1 }]);
  assert.equal(formatFeed(off.feed), "🍰");
});

test("兼容旧版单个投喂记录，并合并重复条目", () => {
  const feed = normalizeFeed({
    emoji: "☕",
    items: [{ emoji: "☕", count: 2 }, { emoji: "🍪", count: 1 }],
  });
  assert.deepEqual(feed.items.map(({ emoji, count }) => ({ emoji, count })), [
    { emoji: "☕", count: 2 },
    { emoji: "🍪", count: 1 },
  ]);
});
