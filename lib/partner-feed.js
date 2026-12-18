/**
 * 伙伴投喂 —— 她也可以给你递个小东西。
 *
 * 总纲见 `DESIGN-partner-feed.md`。这里只放判定和挑品，不碰存储、不调模型。
 *
 * 为什么要单开一条通道：ta 的其他表达都要"说一句话"，说话就有成本——
 * 说出去就等回音，可能已读不回，可能撞上「等回音」那段空白。
 * 投喂是这个结构里唯一一个成本为零的动作：沉默补位表达「我看到了」，
 * 回话时顺手点一下则从二十六枚投喂/心情/轻踩里挑一枚，轻轻表态。
 *
 * 三条硬规矩，写死在代码里，不交给提示词自觉：
 *   ① 只挂在 ta 真的读过的消息上（readAt）。没读过就递东西，等于替她说了她还没说的话。
 *   ② 不许拿来回避正题。直接问的、认真的心事，ta 该说就说，投喂顶不上。
 *   ③ 沉默补位一天最多两次；回话时顺手点一下另算，一天十次、隔半小时。
 */

import { FEED_FOODS, FEED_MOODS, FEED_EMOJIS, isNegativeFeedEmoji } from "./reactions.js";

/** 一天最多递这么多次。两次是上限，不是配额。 */
export const PARTNER_FEED_MAX_PER_DAY = 2;
/**
 * 回话时顺手点一下的那本账：跟「我还在」分开算。
 *
 * 两种动作时机不同：沉默补位是在她半天没接的时候补一句话，
 * 顺手点一下是在正常回话里顺手点一下她那条。混成一本账，
 * 一次冷处理就能把当天所有额度吃掉，之后她再说多好的东西也没得点。
 */
export const PARTNER_FEED_LIKE_MAX_PER_DAY = 10;
/** 顺手点一下之间也隔一阵，不然慢慢就成了每条都点。 */
export const PARTNER_FEED_LIKE_MIN_GAP_MS = 30 * 60 * 1000;
/** 被她夸/踩后的短时劲头：接下来三轮回复或二十分钟，先到哪个算哪个。 */
export const FEED_MOMENTUM_REPLY_WINDOW = 3;
export const FEED_MOMENTUM_MS = 20 * 60 * 1000;
/** 来劲/较劲期间，顺手点一下的间隔放宽到这里（日上限不变）。 */
export const FEED_MOMENTUM_MIN_GAP_MS = 8 * 60 * 1000;
/** 两次之间至少隔这么久。太密就变成刷屏了。 */
export const PARTNER_FEED_MIN_GAP_MS = 90 * 60 * 1000;
/** 最近递过的这几个不重复用，免得递出习惯。 */
export const RECENT_LIMIT = 3;

/**
 * 往回找候选时看最近这么多条；只回找伙伴尚未回应的连续用户消息。
 */
export const FEED_SCAN_LIMIT = 30;
/** 候选最多只能比现在早这么久。挂件落在半个月前的话上，像考古。 */
export const FEED_FRESH_HOURS = 48;
/** 伙伴只要回复过这条消息，就不再给它补「我看到了、但没有要接话」的投喂。 */
export const FEED_MAX_ANSWERS_AFTER = 0;
/** 读完到能递，至少隔这么久。刚读完就递会显得急，她可能正在回。 */
export const FEED_SETTLE_MIN = 5;
/** 冷处理那条：读过之后至少安静这么久，才递得像「我还在」而不是台阶。 */
export const FEED_COLD_HOURS = 3;

/**
 * ta 手边有什么。
 *
 * 这些不是"通用礼物表"，是「她自己的东西」：关键词命中 ta 兴趣里的词，
 * 那个东西才算她手边真有。命中不到就走兜底池，按伙伴 id 稳定轮转——
 * 换个人装这个应用，同一件事不会递出同一杯咖啡。
 *
 * 关键词一律两个字以上、不带泛化词。宁可漏判也不误判：
 * 「喝水」不该递奶茶、「糖尿病」不该递糖果、「看看」不该递一本书。
 */
export const FEED_ASSETS = Object.freeze([
  { emoji: "☕", keys: ["咖啡", "手冲", "拿铁", "美式", "espresso"] },
  { emoji: "🍵", keys: ["绿茶", "红茶", "乌龙", "普洱", "抹茶", "奶茶", "茶会"] },
  { emoji: "🧋", keys: ["珍珠", "奶茶", "饮品"] },
  { emoji: "🍰", keys: ["甜品", "蛋糕", "烘焙", "甜点", "面包"] },
  { emoji: "🍩", keys: ["甜甜圈", "donut"] },
  { emoji: "🍪", keys: ["饼干", "曲奇", "零食"] },
  { emoji: "🍫", keys: ["巧克力", "可可"] },
  { emoji: "🍬", keys: ["糖果", "奶糖", "水果糖"] },
  { emoji: "🍭", keys: ["棒棒糖"] },
  { emoji: "🍓", keys: ["草莓", "树莓"] },
  { emoji: "🍑", keys: ["桃子", "樱桃"] },
  { emoji: "🥛", keys: ["牛奶", "乳品", "酸奶"] },
  { emoji: "🍜", keys: ["拉面", "汤面", "意面"] },
  { emoji: "🍡", keys: ["麻薯", "日料", "和果子"] },
  { emoji: "🍙", keys: ["饭团", "便当"] },
  { emoji: "🌿", keys: ["薄荷", "香草", "绿植", "多肉"] },
  { emoji: "🎧", keys: ["音乐", "听歌", "唱歌", "乐队", "钢琴"] },
  { emoji: "📖", keys: ["读书", "小说", "漫画"] },
  { emoji: "🎬", keys: ["电影", "追剧", "动画"] },
  { emoji: "📷", keys: ["拍照", "摄影", "相机"] },
  { emoji: "🎮", keys: ["游戏", "主机"] },
  { emoji: "🧸", keys: ["毛绒", "娃娃", "玩偶", "公仔"] },
  { emoji: "🧵", keys: ["手作", "编织", "钩针", "手工"] },
  { emoji: "🌱", keys: ["种花", "种植", "多肉", "绿植"] },
  { emoji: "🐟", keys: ["金鱼", "养鱼", "水族"] },
]);

/** 什么都没命中时从这儿递（按 id 稳定轮转，不是随机）。 */
const FALLBACK_POOL = Object.freeze(["🍪", "🧋", "🍵", "🍬", "🥛", "🍊"]);

const MAX_ITEMS = 16;

function clean(value, max = 200) {
  return String(value ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, max);
}

function cleanEmoji(value) {
  return String(value ?? "").trim().slice(0, 16);
}

function cleanCount(value) {
  return Math.max(1, Math.min(99, Math.floor(Number(value) || 1)));
}

function truthyText(value) {
  return String(value ?? "").trim();
}

/* ── 账：消息上挂的那一份 ────────────────────────────────────── */

/**
 * 伙伴投喂的账本。跟用户给 ta 的投喂（feed.js）是两本，别混。
 * 多带一个 kind 和 reason：这不是"她喜欢"，是"她在什么情况下递的"。
 */
export function normalizePartnerFeed(value) {
  const source = value && typeof value === "object" ? value : {};
  const rawItems = Array.isArray(source.items) ? source.items : [];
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
      ...(raw?.kind ? { kind: clean(raw.kind, 40) } : {}),
      ...(raw?.reason ? { reason: clean(raw.reason, 160) } : {}),
    };
    byEmoji.set(emoji, item);
    items.push(item);
    if (items.length >= MAX_ITEMS) break;
  }
  return { items };
}

export function addPartnerFeed(value, emoji, { at = new Date().toISOString(), kind = "", reason = "" } = {}) {
  const feed = normalizePartnerFeed(value);
  const target = cleanEmoji(emoji);
  if (!target) return feed;
  const item = feed.items.find((row) => row.emoji === target);
  if (item) {
    item.count = cleanCount(item.count + 1);
    item.at = String(at);
  } else {
    feed.items.push({
      emoji: target,
      count: 1,
      at: String(at),
      ...(kind ? { kind: clean(kind, 40) } : {}),
      ...(reason ? { reason: clean(reason, 160) } : {}),
    });
  }
  return feed;
}

export function partnerFeedItems(value) {
  return normalizePartnerFeed(value).items;
}

export function formatPartnerFeed(value) {
  return partnerFeedItems(value)
    .map((row) => `${row.emoji}${row.count > 1 ? `×${row.count}` : ""}`)
    .join(" ");
}

/* ── 门禁 ─────────────────────────────────────────────────── */

/**
 * 该不该现在递。
 *
 * 只看三件事：今天递过几次、上次什么时候、ta 手上是不是正忙着。
 * 「该不该递」的技术判断都在这儿，语义判断留给 detectFeedSignal。
 */
export function gateFeed({
  state = null,
  now = new Date(),
  busy = false,
  day = "",
  maxPerDay = PARTNER_FEED_MAX_PER_DAY,
  minGapMs = PARTNER_FEED_MIN_GAP_MS,
} = {}) {
  if (busy) return { ok: false, reason: "busy" };
  const at = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(at.getTime())) return { ok: false, reason: "bad-time" };
  const today = day || lifeDay(at);
  const sameDay = String(state?.day ?? "") === today;
  const count = sameDay ? Number(state?.count ?? 0) : 0;
  if (count >= maxPerDay) return { ok: false, reason: "daily-max" };
  const lastAt = Date.parse(String(state?.lastAt ?? "") ?? "");
  if (Number.isFinite(lastAt) && at.getTime() - lastAt < minGapMs) {
    return { ok: false, reason: "too-soon" };
  }
  return { ok: true };
}

/** 顺手点一下走另一本账、另一组上限；其余判断与沉默补位同一套。 */
export function gateFeedLike({ state = null, now = new Date(), day = "", minGapMs = PARTNER_FEED_LIKE_MIN_GAP_MS } = {}) {
  return gateFeed({
    state,
    now,
    day,
    maxPerDay: PARTNER_FEED_LIKE_MAX_PER_DAY,
    minGapMs,
  });
}

const MOMENTUM_TILTS = new Set(["warm", "spiky"]);

/**
 * 她给 ta 投喂/夸（warm）或轻踩（spiky）时记一笔短时劲头。
 * 只存类型和时间，不进记忆，也不改性格；连续夸/踩只刷新，不叠加。
 */
export function noteFeedMomentum(emoji, now = new Date(), { stack = false } = {}) {
  const value = cleanEmoji(emoji);
  if (!FEED_EMOJIS.includes(value)) return null;
  const at = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(at.getTime())) return null;
  return {
    tilt: isNegativeFeedEmoji(value) ? "spiky" : "warm",
    at: at.toISOString(),
    // 憋着没当场发作：「下次回复多贴几个踩」的许可（2026-12-17）
    ...(stack ? { stack: true } : {}),
  };
}

export function normalizeFeedMomentum(value) {
  const source = value && typeof value === "object" ? value : {};
  const tilt = String(source.tilt ?? "").trim();
  const at = String(source.at ?? "").trim();
  const atMs = Date.parse(at);
  if (!MOMENTUM_TILTS.has(tilt) || !Number.isFinite(atMs)) return null;
  const servedRaw = String(source.servedAt ?? "").trim();
  const servedMs = Date.parse(servedRaw);
  return {
    tilt,
    at: new Date(atMs).toISOString(),
    ...(source.stack === true ? { stack: true } : {}),
    ...(servedRaw && Number.isFinite(servedMs) ? { servedAt: new Date(servedMs).toISOString() } : {}),
  };
}

const HEAVY_FOR_FEED_RE = /难受|撑不住|撑不|难过|想哭|焦虑|崩溃|心累|烦死|委屈|生病|疼|医院|报警|救命|不舒服|不开心|伤心|好累|太累|累死|疲惫/u;

/** 认真、难受、报警的当口不自动落回应；短句玩笑可以。 */
export function looksHeavyForFeed(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return true;
  return HEAVY_FOR_FEED_RE.test(raw);
}

/**
 * 劲头还热着吗：时间窗内，且她夸/踩之后 ta 还没回满三轮。
 * 主动消息和通话不算「这一轮回复」。
 */
export function activeFeedMomentum(value, { now = new Date(), messages = [] } = {}) {
  const momentum = normalizeFeedMomentum(value);
  if (!momentum) return null;
  const current = now instanceof Date ? now : new Date(now);
  const nowMs = current.getTime();
  const atMs = Date.parse(momentum.at);
  if (!Number.isFinite(nowMs) || nowMs < atMs || nowMs - atMs > FEED_MOMENTUM_MS) return null;
  const replies = (Array.isArray(messages) ? messages : []).filter((row) => {
    if (!row || row.role !== "assistant" || row.proactive || row.kind === "call") return false;
    const replyAt = Date.parse(String(row.at ?? ""));
    return Number.isFinite(replyAt) && replyAt > atMs;
  }).length;
  if (replies >= FEED_MOMENTUM_REPLY_WINDOW) return null;
  return momentum;
}

/**
 * 顺手点一下的标记：回复最后单独一行写 [回应:😆]。
 * 旧的 [投喂:...] 照旧认（2026-12-18 把协议词从「投喂」改成「回应」：
 * 「投喂」只占三类里的一类，名字却套在全部回应上，模型容易被带得专挑吃喝）。
 *
 * 挑什么由模型从二十六枚里选，写在冒号后面；没写或写歪了才本地兜底。
 * 标记永远剥掉，不能留在气泡里。
 */
const FEED_MARKER_RE = /[\[【［]\s*(?:投喂|回应)(?:\s*[:：]\s*([^\]】］\n]{0,24}))?\s*[\]】］]/gu;
const FEED_MARKER_DETECT_RE = new RegExp(FEED_MARKER_RE.source, "u");

/**
 * 把标记从正文里摘出来。
 *
 * 不管这一轮有没有额度，标记都必须剥掉：额度用完只是不点，
 * 让 [投喂] 留在气泡里就成了协议残片。
 */
export function parseFeedMarker(text) {
  const raw = String(text ?? "");
  const matched = raw.match(FEED_MARKER_DETECT_RE);
  // 检测另外起一条不带 lastIndex 状态的正则：带 g 的那条用来替换，不拿来做 .test。
  if (!matched && !/[\[【［]\s*(?:投喂|回应)/u.test(raw)) return { found: false, text: raw };
  const stripped = raw.replace(FEED_MARKER_RE, "\n").replace(/\n{3,}/gu, "\n\n").trim();
  // 一轮可以写多个标记，也可以一个标记里写两三个（2026-12-17）：连着的都认。
  // 一个都没有时不多塞字段；只有一个时跟旧形状一样只带 emoji；多了才多带一个 emojis。
  const emojis = [];
  for (const one of raw.matchAll(FEED_MARKER_RE)) {
    const rawPick = String(one[1] ?? "").trim();
    if (!rawPick) continue;
    for (const emoji of FEED_EMOJIS) {
      if (rawPick.includes(emoji) && !emojis.includes(emoji)) emojis.push(emoji);
    }
  }
  if (!emojis.length) return { found: true, text: stripped };
  if (emojis.length === 1) return { found: true, text: stripped, emoji: emojis[0] };
  return { found: true, text: stripped, emoji: emojis[0], emojis };
}

/**
 * 给聊天提示词的那一小段。只在今天真还有额度时才给——
 * 额度用完就不提，免得提示词里天天挂着一条做不了的动作。
 */
export function buildFeedHint({ tilt = "", stack = false } = {}) {
  const foodLine = FEED_FOODS.map((row) => `${row.emoji}${row.label}`).join(" ");
  const positiveLine = FEED_MOODS.filter((row) => row.tone === "positive").map((row) => `${row.emoji}${row.label}`).join(" ");
  const negativeLine = FEED_MOODS.filter((row) => row.tone === "negative").map((row) => `${row.emoji}${row.label}`).join(" ");
  const moodLine = tilt === "warm"
    ? "她最近夸了你、给你投喂了，你正有点来劲：这几轮至少挑一条合适的话顺手给她点一下，正面心情为主，偶尔投喂或嘴欠轻踩也照旧；她夸你、撒娇、对你亲近时回一个正面心情最自然。"
    : tilt === "spiky"
      ? (stack
        ? "她刚轻踩了你又没当场说什么，你心里还憋着：这一轮就在她那条上多贴几个不一样的轻踩（两三个，写成多个标记 [回应:🙄][回应:😒]），也可以顺嘴回一句嘴；别连着同一种，她真难受或认真说事时收住。"
        : "她最近轻踩了你，你有点不服气、正较着劲：这几轮至少挑一条合适的话轻踩回去（比如写 [回应:🙄]），正文里也能回嘴；别每条都踩，别连着同一种，她真难受或认真说事时收住。")
      : "";
  return [
    "【顺手点一下】",
    `她这条里有你真接住的东西，就在她那条话上顺手点一下，让她知道你看进去了。写在回复最后单独一行：[回应:😆]（换成你挑的那一个${stack ? "；这股劲要报复时，可以一行写两三个不同的，如 [回应:🙄][回应:😒]" : ""}）`,
    `只能从这些里挑一个，别自己造：\n投喂：${foodLine}\n心情：${positiveLine}\n轻踩：${negativeLine}`,
    "怎么挑：先看她这句是什么——她做成事、分享日常小事、说中你的心思，可以从心情里挑（开心、喜欢、星星眼、偷笑、得意、害羞这些都算夸）；她逗你、嘴硬、吹牛、欠欠的、说了让你想吐槽的话，就大方从轻踩里挑，轻踩比一味夸更好玩；她真难受、认真讲心事或你在追问时别踩也别乱点。投喂（吃的喝的）只是三类里的一类，别总是往投喂里挑：只有她聊到吃喝、累了、想犒劳你，或者你真想递点什么时，才用投喂那排。心情和轻踩轮着来，别每轮都是吃的喝的，也别每条都点、别连着同一种。",
    ...(moodLine ? [moodLine] : []),
    "这是动作不是给她的回复，别拿它替掉要说的话。",
  ].join("\n");
}

/* ── 被轻踩之后：当场发作还是憋着下次回敬（2026-12-17）─────
 * 她轻踩了 ta 一句，ta 怎么办由「气质标签 + 熟悉到哪一步」定：
 *   ask  —— 当场冒出来直接质问；
 *   sass —— 当场阴阳怪气一句；
 *   hold —— 当场咽下去，下次回复时一口气多贴几个轻踩当报复。
 * 当场开口走当场开口的账，跟主动消息、顺手点一下各算各的。
 */
export const FEED_BACK_MIN_GAP_MS = 30 * 60 * 1000;
export const FEED_BACK_MAX_PER_DAY = 3;
/** 只对最近这段时间里的消息发作，翻出很早的消息踩一下不当场闹。 */
export const FEED_BACK_FRESH_MS = 24 * 60 * 60 * 1000;
/** 排上了还没发出去，超过这么久就作废（她自己先开口的话另算）。 */
export const FEED_BACK_STALE_MS = 20 * 60 * 1000;

const DIRECT_WEIGHTS = { 热情: 1.2, 认真: 1.8, 清醒: 1.4, 敏感: 0.4, 俏皮: -0.2, 大方: 0.2, 松弛: -0.6, 温柔: -0.6, 有分寸: -0.4, 安静: -1.2 };
const SASS_WEIGHTS = { 俏皮: 2.4, 敏感: 1.5, 安静: 0.8, 清醒: 0.6, 有分寸: 0.2, 认真: 0, 松弛: 0.2, 大方: -0.2, 温柔: -0.3, 热情: -0.4 };
const HOLD_WEIGHTS = { 有分寸: 2, 温柔: 1.6, 大方: 1.4, 松弛: 1.4, 安静: 1.2, 敏感: 0.2, 清醒: -0.2, 认真: -0.6, 俏皮: -1, 热情: -1.6 };

/**
 * 她被轻踩之后怎么反应。
 * @param {{tags?: string[], stage?: number}} input tags 是 surface + inner 两层气质标签
 * @returns {"ask"|"sass"|"hold"}
 */
export function planFeedBack({ tags = [], stage = 0 } = {}) {
  const list = [...new Set((Array.isArray(tags) ? tags : []).map((tag) => String(tag ?? "").trim()).filter(Boolean))];
  const level = Math.max(0, Math.min(2, Math.floor(Number(stage) || 0)));
  // 没调过性格（一个标签都没有）：不猜性子，先闷着。
  if (!list.length) return "hold";
  // 初识：还不敢当面闹；只有「热情 + 认真/清醒」这种直脾气会当场问一句。
  if (level <= 0 && !(list.includes("热情") && (list.includes("认真") || list.includes("清醒")))) return "hold";
  const sum = (weights) => list.reduce((acc, tag) => acc + (weights[tag] ?? 0), 0);
  const nerve = level >= 2 ? 1 : 0.55;
  const direct = 1 + sum(DIRECT_WEIGHTS) + nerve * 1.6;
  const sass = 1 + sum(SASS_WEIGHTS) + nerve * 1.7;
  const hold = 1.4 + sum(HOLD_WEIGHTS) + (1 - nerve) * 1.2;
  if (hold >= direct && hold >= sass) return "hold";
  return direct >= sass ? "ask" : "sass";
}

/** 排上队的那一句：还没发出去的当场发作。 */
export function normalizeFeedBackPending(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const kind = String(value.kind ?? "").trim();
  if (kind !== "ask" && kind !== "sass") return null;
  const at = String(value.at ?? "").trim();
  if (!Number.isFinite(Date.parse(at))) return null;
  return {
    kind,
    at,
    messageId: clean(value.messageId, 80),
    emoji: cleanEmoji(value.emoji),
    label: clean(value.label, 20),
    messageText: clean(value.messageText, 160),
  };
}

/** 当场发作那一句的底稿：why 和语气由 kind 决定。 */
export function feedBackSpec({ kind = "ask", emoji = "", label = "", messageText = "" } = {}) {
  const quoted = clean(messageText, 120);
  const stance = kind === "sass"
    ? "你不打算直说，就阴阳怪气地刺她一句：拐着弯带点酸、带点不爽，比如拿腔拿调地反问、假装大方地嘲一句。别骂脏话，别真的翻脸。"
    : "你心里不服，想当场问清楚：用你自己的口气直接问她什么意思、哪句话让她踩了，或者干脆顶回去。不道歉，不装可怜，也别说教。";
  return {
    system: [
      "【她刚轻踩了你】",
      "这不是她发来的新消息：她只在你前面那条下面贴了一个轻踩，没再说别的。",
      stance,
      "就发一条，短，一两句到三句，像手机里随手发出去的；别解释系统或这些背景，别复述整条原文，不讲大道理。只输出聊天正文。",
    ].join("\n"),
    user: [
      quoted ? `你前面说的那条消息：「${quoted}」` : "你前面发过一条消息，她在那条下面贴了个轻踩。",
      `她贴的那个轻踩：${emoji}${label ? `（${label}）` : ""}`,
    ].join("\n"),
  };
}

/** 从二十六枚投喂/心情/轻踩里挑一个；最近的先避开，不够再回退全池。 */
export function pickPartnerReaction({ agentId = "", recent = [], rnd = null, allowNegative = true, tone = "" } = {}) {
  const used = new Set((Array.isArray(recent) ? recent : []).map(cleanEmoji).filter(Boolean));
  const foodPool = FEED_FOODS.map((row) => row.emoji);
  const positivePool = FEED_MOODS.filter((row) => row.tone === "positive").map((row) => row.emoji);
  const negativePool = FEED_MOODS.filter((row) => row.tone === "negative").map((row) => row.emoji);
  const pool = tone === "negative"
    ? negativePool
    : tone === "positive"
      // 回暖/回夸只用正面心情，不再混进吃的喝的（2026-12-18）：
      // 暖回礼本来就该是一个「夸」，以前食物占了小一半，整体就看着总在喂吃喝。
      ? positivePool
      : [
        ...foodPool,
        ...FEED_MOODS.filter((row) => allowNegative || row.tone !== "negative").map((row) => row.emoji),
      ];
  const fresh = pool.filter((emoji) => !used.has(emoji));
  const candidates = fresh.length ? fresh : pool;
  if (typeof rnd === "function") {
    const index = Math.min(candidates.length - 1, Math.max(0, Math.floor(rnd() * candidates.length)));
    return candidates[index];
  }
  const id = String(agentId ?? "");
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return candidates[hash % candidates.length];
}

/** 记一笔「今天又递了一次」。 */
export function noteFeed(state, now = new Date()) {
  const at = now instanceof Date ? now : new Date(now);
  const today = lifeDay(at);
  const sameDay = String(state?.day ?? "") === today;
  return {
    day: today,
    count: sameDay ? Number(state?.count ?? 0) + 1 : 1,
    lastAt: at.toISOString(),
    recent: [...(Array.isArray(state?.recent) ? state.recent : []), ...(state?.lastEmoji ? [cleanEmoji(state.lastEmoji)] : [])]
      .filter(Boolean)
      .slice(-RECENT_LIMIT),
    lastEmoji: state?.lastEmoji ?? null,
  };
}

/* ── 信号 ─────────────────────────────────────────────────── */

/** 生活日 04:00 切换，跟茶话会其余口径一致。 */
export function lifeDay(date = new Date(), startHour = 4) {
  const value = new Date(date);
  if (Number.isNaN(value.getTime())) return "";
  if (value.getHours() < startHour) value.setDate(value.getDate() - 1);
  const y = value.getFullYear();
  const m = String(value.getMonth() + 1).padStart(2, "0");
  const d = String(value.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const LINK_RE = /https?:\/\/|www\.|@[一-龥A-Za-z0-9_]{2,}|\/u\/\w+/u;

/** 她发的东西看着像"带来给我看看的"。 */
function looksShared(row) {
  if (row?.attachment) return true;
  if (Array.isArray(row?.bubbles) && row.bubbles.length) return true;
  if (row?.visionNote) return true;
  const text = String(row?.text ?? "");
  if (LINK_RE.test(text)) return true;
  return text.length >= 120;
}

/**
 * 这条消息 ta 确实读过了吗。
 *
 * `readAt` 必须是能解析成时间的值——异常旧数据里的空壳字段一律当没读过。
 * 没读过就递东西，等于替她说了一句她还没说的话；这种宁可漏，不能错。
 */
export function isFeedableTarget(row) {
  if (!row || row.role !== "user") return false;
  if (row.recalled) return false;
  if (row.kind === "action" || row.kind === "poke") return false;
  return Number.isFinite(Date.parse(String(row.readAt ?? "")));
}

/**
 * 现在有没有值得递一下的那句话。
 *
 * 刻意不做的事：不按时间投递。定时递出来的东西三个月后就没人看了。
 * 只有三种时刻算数：
 *   cold-treated —— ta 的话被读过了、她一直没接，ta 补一个「我还在」
 *   interest-hit —— 她说的事正好落在 ta 兴趣里
 *   shared       —— 她带来什么东西给她看
 * 三种都没有就什么都不做。
 *
 * 找候选的方式：从后往前扫一个窗口（FEED_SCAN_LIMIT 条 / FEED_FRESH_HOURS 小时），
 * 但不会跨过伙伴回复去回捡旧消息；新发的用户消息仍能在回复之后成为新候选。
 *
 * @returns {{kind: string, messageId: string, reason: string, message: object, weight: number}|null}
 */
export function detectFeedSignal({ messages, readThroughId = null, readThroughAt = null, interestText = "", now = Date.now() } = {}) {
  const rows = Array.isArray(messages) ? messages : [];
  if (!rows.length) return null;
  const at = now instanceof Date ? now.getTime() : Number(now) || Date.now();

  // 最后一条是谁说的，决定了这是哪一种时刻
  const last = rows[rows.length - 1];
  if (!last) return null;

  // ① ta 说了话、她读过了、她没接 —— 冷处理。这是最重的一个信号。
  //    仍然只认 ta 主动开的口：你提问、ta 答了，那叫对话结束，不叫冷处理。
  if (last?.role === "assistant" && last.proactive === true && readThroughId) {
    const readIndex = rows.findIndex((row) => row?.id === readThroughId);
    const lastIndex = rows.indexOf(last);
    const read = readIndex >= 0 && lastIndex >= 0 && lastIndex <= readIndex;
    if (read) {
      const readAt = Date.parse(String(readThroughAt ?? ""));
      const ageMs = Number.isFinite(readAt) ? Math.max(0, at - readAt) : 0;
      // 刚读完就还台阶太黏；安静够久之后再递，才像"我还在"。
      if (ageMs >= FEED_COLD_HOURS * 60 * 60 * 1000) {
        const target = lastUserBefore(rows, lastIndex);
        // 已经递过的不再递：同一条消息反复挂小东西会变廉价。
        if (isFeedableTarget(target) && !target.partnerFeed?.items?.length) {
          return {
            kind: "cold-treated",
            messageId: target.id,
            reason: "ta 上一条被读过了，她一直没接",
            message: target,
            weight: 3,
          };
        }
      }
    }
    // 冷处理没成立不关窗：下面的窗口扫描还要看（ta 主动说完，你也回了她）。
  }

  // ②③ 她说的话 ta 读过了，值得递一下：从后往前扫一个窗口，
  // 不再要求整条线程的最后一条必须是 user。
  const haystack = String(interestText ?? "");
  for (let i = rows.length - 1, scanned = 0; i >= 0 && scanned < FEED_SCAN_LIMIT; i -= 1, scanned += 1) {
    const row = rows[i];
    if (row?.role !== "user") continue;
    if (!isFeedableTarget(row) || row.partnerFeed?.items?.length) continue;
    const readAt = Date.parse(String(row.readAt ?? ""));
    if (!Number.isFinite(readAt)) continue;
    // 刚读完就递会显得急：她可能正在回
    if (at - readAt < FEED_SETTLE_MIN * 60 * 1000) continue;
    // 太旧的不递：挂件落在半个月前的话上不像她，像考古
    if (at - readAt > FEED_FRESH_HOURS * 60 * 60 * 1000) break;
    // 这条后面只要已有伙伴回复，就已经接住了，不再提示「没有要接话」。
    const answers = countAnswersAfter(rows, i);
    if (answers > FEED_MAX_ANSWERS_AFTER) continue;
    if (haystack.length >= 2) {
      const hit = hitInterest(row.text, haystack);
      if (hit) {
        return { kind: "interest-hit", messageId: row.id, reason: `正好撞上她在意的东西：${hit}`, message: row, weight: 2 };
      }
    }
    if (looksShared(row)) {
      return { kind: "shared", messageId: row.id, reason: "她带来了什么东西", message: row, weight: 1 };
    }
  }
  return null;
}

/** 这条之后 ta 接了几句话。 */
function countAnswersAfter(rows, index) {
  let count = 0;
  for (let i = index + 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (row?.role !== "assistant") continue;
    if (row.recalled) continue;
    count += 1;
    if (count > FEED_MAX_ANSWERS_AFTER) return count;
  }
  return count;
}

function lastUserBefore(rows, beforeIndex) {
  for (let i = Math.min(beforeIndex, rows.length) - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row?.role === "user" && !row.recalled) return row;
  }
  return null;
}

/** 消息正文里有没有踩到 ta 兴趣里的词。 */
export function hitInterest(text, interestText) {
  const body = String(text ?? "");
  if (!body.trim()) return "";
  const pool = String(interestText ?? "");
  const words = pool
    .split(/[\s,，、。.!！?？;；:：/|·—\-()（）"'"'\[\]]+/u)
    .map((row) => row.trim())
    .filter((row) => row.length >= 2 && row.length <= 8);
  for (const word of words) {
    if (body.includes(word)) return word;
  }
  return "";
}

/* ── 挑品 ─────────────────────────────────────────────────── */

/**
 * 从 ta 手边挑一样递过去。
 *
 * 命中 ta 兴趣里的关键词，就递对应的那个东西；一个都没命中就按 id 稳定轮转兜底池。
 * 最近递过的排除掉，避免递出习惯。
 */
export function pickFeedAsset({ assetText = "", agentId = "", recent = [], rnd = null } = {}) {
  const text = String(assetText ?? "");
  const used = new Set((Array.isArray(recent) ? recent : []).map(cleanEmoji).filter(Boolean));
  const owned = [];
  const seen = new Set();
  for (const asset of FEED_ASSETS) {
    if (seen.has(asset.emoji)) continue;
    if (used.has(asset.emoji)) continue;
    if (asset.keys.some((key) => text.includes(key))) {
      owned.push(asset.emoji);
      seen.add(asset.emoji);
    }
  }
  const pool = owned.length
    ? owned
    : FALLBACK_POOL.filter((emoji) => !used.has(emoji));
  const candidates = pool.length ? pool : FALLBACK_POOL;
  // 配了随机源就用随机（测试用），否则按 id 稳定轮转。
  if (typeof rnd === "function") {
    const index = Math.min(candidates.length - 1, Math.max(0, Math.floor(rnd() * candidates.length)));
    return candidates[index];
  }
  const id = String(agentId ?? "");
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return candidates[hash % candidates.length];
}

/** 从伙伴档案里凑出「她手边有什么」那段文本：兴趣、爱好、话题本。 */
export function feedAssetText({ hobbies = [], palette = null, topics = [] } = {}) {
  const parts = [];
  for (const hobby of Array.isArray(hobbies) ? hobbies : []) {
    parts.push(truthyText(hobby?.name), truthyText(hobby?.detail));
    for (const tag of Array.isArray(hobby?.tags) ? hobby.tags : []) parts.push(truthyText(tag));
  }
  const paletteTags = [
    ...(Array.isArray(palette?.surface?.tags) ? palette.surface.tags : []),
    ...(Array.isArray(palette?.inner?.tags) ? palette.inner.tags : []),
  ];
  parts.push(...paletteTags.map(truthyText));
  for (const topic of Array.isArray(topics) ? topics : []) {
    parts.push(truthyText(topic?.title), truthyText(topic?.focus));
  }
  return parts.filter(Boolean).join(" ");
}
