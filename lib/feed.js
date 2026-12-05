const MAX_FEED_ITEMS = 32;

function cleanEmoji(value) {
  return String(value ?? "").trim().slice(0, 16);
}

function cleanCount(value) {
  return Math.max(1, Math.min(999, Math.floor(Number(value) || 1)));
}

export function normalizeFeed(value) {
  const source = value && typeof value === "object" ? value : {};
  const legacy = source.emoji ? [{ emoji: source.emoji, count: 1, at: source.at }] : [];
  const rawItems = Array.isArray(source.items) ? source.items : legacy;
  const items = [];
  const byEmoji = new Map();
  for (const raw of rawItems) {
    const emoji = cleanEmoji(raw?.emoji);
    if (!emoji) continue;
    const existing = byEmoji.get(emoji);
    if (existing) {
      existing.count = cleanCount(existing.count + cleanCount(raw?.count));
      existing.at = raw?.at || existing.at;
      continue;
    }
    const item = {
      emoji,
      count: cleanCount(raw?.count),
      ...(raw?.at ? { at: String(raw.at) } : {}),
    };
    byEmoji.set(emoji, item);
    items.push(item);
    if (items.length >= MAX_FEED_ITEMS) break;
  }
  return { items };
}

export function addFeed(value, emoji, at = new Date().toISOString()) {
  const feed = normalizeFeed(value);
  const target = cleanEmoji(emoji);
  if (!target) return feed;
  const item = feed.items.find((row) => row.emoji === target);
  if (item) {
    item.count = cleanCount(item.count + 1);
    item.at = String(at);
  } else {
    feed.items.push({ emoji: target, count: 1, at: String(at) });
  }
  return feed;
}

export function feedItems(value) {
  return normalizeFeed(value).items;
}

export function formatFeed(value) {
  return feedItems(value).map((row) => `${row.emoji}${row.count > 1 ? `×${row.count}` : ""}`).join(" ");
}

/* ── 按「看得见的那一片」分别记（2026-12-05）─────────────────────
 *
 * 以前一条消息只有一个总账，界面也只在最后那片下面挂一个总数；
 * 一条回复分成几片摆开时，根本看不出她喂的是哪一句。现在：
 *   · feed            仍然是这条消息的总账（模型上下文、摘要、手机都读它，只算一次）
 *   · feedByPiece     按「原始 bubbles 下标」另记一份，只做界面展示
 * 两份是同一笔投喂的两个视角，不叠起来算；旧调用不带片号时只进总账，
 * 界面把「总账里没分到片的那部分」当作旧尾巴挂在最后一片，绝不摊到各片头上。
 */

/** 片号只认非负整数；键是字符串（JSON 对象本来如此）。 */
export function normalizeFeedByPiece(value) {
  const source = value && typeof value === "object" ? value : {};
  const pieces = {};
  for (const [key, raw] of Object.entries(source)) {
    if (!/^\d+$/u.test(String(key))) continue;
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || index > 9999) continue;
    const normalized = normalizeFeed(raw);
    if (!normalized.items.length) continue;
    pieces[String(index)] = normalized;
  }
  return pieces;
}

export function addFeedByPiece(value, index, emoji, at = new Date().toISOString()) {
  const pieces = normalizeFeedByPiece(value);
  const wanted = Number(index);
  if (!Number.isInteger(wanted) || wanted < 0 || wanted > 9999) return pieces;
  pieces[String(wanted)] = addFeed(pieces[String(wanted)], emoji, at);
  return pieces;
}

export function feedItemsByPiece(value, index) {
  const wanted = Number(index);
  if (!Number.isInteger(wanted) || wanted < 0 || wanted > 9999) return [];
  return normalizeFeedByPiece(value)[String(wanted)]?.items ?? [];
}

function summedItems(rows) {
  const byEmoji = new Map();
  for (const row of rows) {
    const emoji = cleanEmoji(row?.emoji);
    if (!emoji) continue;
    const item = byEmoji.get(emoji) || { emoji, count: 0 };
    item.count = cleanCount(item.count + cleanCount(row?.count));
    byEmoji.set(emoji, item);
  }
  return [...byEmoji.values()].map((item) => ({ emoji: item.emoji, count: item.count }));
}

/** 各片已分掉的份数（只给减账用，不带时间）。 */
export function sumFeedByPiece(value) {
  const rows = [];
  for (const raw of Object.values(normalizeFeedByPiece(value))) {
    rows.push(...normalizeFeed(raw).items);
  }
  return summedItems(rows);
}

/** 总账里还没分到任何片的那部分：旧调用/旧数据的尾巴，界面只给最后一片。 */
export function unassignedFeed(feedValue, byPieceValue) {
  const assigned = new Map(sumFeedByPiece(byPieceValue).map((row) => [row.emoji, row.count]));
  const rest = [];
  for (const item of normalizeFeed(feedValue).items) {
    const left = cleanCount(item.count) - (assigned.get(item.emoji) || 0);
    if (left <= 0) continue;
    rest.push({ emoji: item.emoji, count: left, ...(item.at ? { at: String(item.at) } : {}) });
  }
  return rest;
}
