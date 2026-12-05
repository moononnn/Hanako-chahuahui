import { resolveRelationalPolicy } from "./plasticity.js";
import { feedItems } from "./feed.js";
import { dayKey } from "./days.js";
import { isStickerBubble } from "./stickers.js";
import { isConversationMessage } from "./memory.js";

/**
 * 主动那层的纯逻辑：什么时候够格、够格了发什么、不够格怎么办。（文件预算豁免）
 *
 * 为什么不合：配额、间隔、静默时段、伙伴作息、生活日第一句、跟进与未回应链
 * 是同一台状态机的全部判定，任一条都得拿到其余几条的结论才算成立。拆开就会
 * 冒出「配额算过了但静默没算」这类跨文件组合错误，而它们本来就只有组合起来
 * 才测得出东西。出口全是纯函数，不碰模型也不碰文件。
 *
 * 定死的几条硬规矩（写在这里，不交给模型发挥）：
 *   · 不是定时器响 —— 落点在区间里随机，事先不定
 *   · 带话的心意必须有由头，没由头就不发
 *   · 静默时段和伙伴作息都算睡觉：睡着时不主动发，醒着才联系
 *   · 时机不合适就只记下"想找你"，不硬发
 *
 * 这里不碰模型、不碰文件，全是可测的判定。
 */

const MIN = 60 * 1000;
const WAKE_ECHO_MAX_AGE_MS = 8 * 60 * MIN;
const SLEEPY_ECHO_RE = /困|睡会|睡一觉|回笼觉|眯一会|眯会儿|先睡|再睡|脑壳还在加载/iu;

/** 档位表。数字是起点，体感说了算。 */
export const TIER_PLANS = {
  rare: { label: "很少找我", minMs: 240 * MIN, maxMs: 360 * MIN, dailyMax: 2, pokeChance: 0, morningChance: 0.2 },
  sometimes: { label: "偶尔聊聊就好", minMs: 120 * MIN, maxMs: 180 * MIN, dailyMax: 4, pokeChance: 0, morningChance: 0.35 },
  often: { label: "经常来找我", minMs: 60 * MIN, maxMs: 120 * MIN, dailyMax: 6, pokeChance: 0.25, morningChance: 0.5 },
  clingy: { label: "很黏人", minMs: 30 * MIN, maxMs: 60 * MIN, dailyMax: 12, pokeChance: 0.5, morningChance: 0.7 },
};

export const DEFAULT_QUIET = { start: "23:00", end: "08:00" };
export const DEFAULT_GLOBAL_GATE = { minGapMinutes: 30, maxPerDay: 24 };
/** 设置页「一天最多收到几条」的三档，跟 ui/settings.html 保持一份。 */
export const GATE_MAX_CHOICES = [12, 24, 30];

/**
 * 老数据里可能存着已经下架的档位（比如 20），挪到最近的一档。
 * 20 会落到 24；认不出来的值（空/NaN）回默认档。
 */
export function normalizeGateMax(value) {
  if (value === null || value === undefined || value === "") return DEFAULT_GLOBAL_GATE.maxPerDay;
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_GLOBAL_GATE.maxPerDay;
  if (GATE_MAX_CHOICES.includes(n)) return n;
  return GATE_MAX_CHOICES.reduce(
    (best, cur) => (Math.abs(cur - n) < Math.abs(best - n) ? cur : best),
    GATE_MAX_CHOICES[0],
  );
}
// ── 睡前收尾、以及晚安之后又被叫起来（2026-10-05）──────────────
//
// 实机指出的穿帮：茶话会这边说了「我睡了」，电脑那边同一个伙伴还在陪她改插件。
// 两个窗口各报各的时间，人就不像一个人了。所以「睡觉」不能只看钟点，得看两边状态：
//   · 到睡点、电脑那边也安静了 → 道个别去睡
//   · 到睡点、电脑那边还在动   → 不说睡，吐槽/心疼/赶她去睡
//   · 说过晚安后电脑那边又动了 → 这一晚的账，生气/抗议（按性子，一晚最多一次）

export const FAREWELL_LEAD_MINUTES = 20;
/** 电脑那边这么久以内有动静，算她还在忙。 */
export const WORK_ACTIVE_WINDOW_MS = 45 * 60 * 1000;
/** 晚安之后这么久以内被叫起来，还算这一晚的事。 */
export const STIR_WINDOW_MS = 8 * 60 * 60 * 1000;
/** 一晚最多为「又被叫起来」闹几次。 */
export const MAX_STIR_PER_NIGHT = 1;

/** 本地日：YYYY-MM-DD。 */
function localDay(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * 睡点（或静默开始）那一下属于哪一天——用来给「今晚说过晚安没有」记账。
 * 睡点早于此刻的钟点，就是说这一觉要到明天才落下去。
 */
function anchorNight(now, anchorMinutes) {
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const d = new Date(now.getTime());
  if (anchorMinutes <= nowMinutes) d.setDate(d.getDate() + 1);
  return localDay(d);
}

/**
 * 现在是不是快到该睡了。
 *
 * @param {Array|object|null} sleep 已经算好的睡眠窗口（sleepWindows 的结果）
 * @param {string} [extraAnchor] 另一个不能错过的时刻（通常是安静时间的起点），"HH:MM"
 * @returns {{due: boolean, night: string|null, minutesLeft: number|null, start: string|null, reason: string|null}}
 */
export function inFarewellWindow(now, sleep, { leadMinutes = FAREWELL_LEAD_MINUTES, extraAnchor = null } = {}) {
  const windows = (Array.isArray(sleep) ? sleep : sleep ? [sleep] : []).filter((w) => w && w.start);
  const main = windows.find((w) => w.kind === "main") ?? windows[0] ?? null;
  const anchors = [];
  if (main) {
    const sleepStart = parseTime(main.start);
    if (sleepStart != null) anchors.push({ kind: "sleep", clock: main.start, minutes: sleepStart });
  }
  const quietStart = parseTime(extraAnchor);
  if (quietStart != null) anchors.push({ kind: "quiet", clock: String(extraAnchor), minutes: quietStart });
  if (!anchors.length) return { due: false, night: null, minutesLeft: null, start: null, reason: null };

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  let best = null;
  for (const anchor of anchors) {
    const left = (anchor.minutes - nowMinutes + 1440) % 1440;
    if (!best || left < best.left) best = { ...anchor, left };
  }
  const lead = Math.max(0, Number(leadMinutes) || 0);
  return {
    due: best.left <= lead,
    night: anchorNight(now, best.minutes),
    minutesLeft: best.left,
    start: best.clock,
    reason: best.kind,
  };
}

/** 今晚这条睡前收尾还没说过吧（生成失败最多重试几次，免得整晚反复叫模型）。 */
export function shouldSendFarewell(state, night, { maxTries = 3 } = {}) {
  if (!night) return false;
  if (state?.farewellNight === night) return false;
  const tries = state?.farewellFailNight === night ? Number(state?.farewellFailCount ?? 0) : 0;
  return tries < Math.max(0, Number(maxTries) || 0);
}

/**
 * 今天第一句要不要走「没由头的招呼」这条门。
 *
 * 2026-10-05 实机反馈：早上的第一条不必非得端着个话题出来。
 * 但也不能天天固定打卡，所以给的是把握，不是必发；清早她已经在电脑那边忙时这份把握大一些，
 * 因为那是真事：是她把人薅起来的。
 */
export function morningOpening({ tier, workActive = false, rnd = Math.random } = {}) {
  const plan = planFor(tier);
  const base = Math.min(0.95, Math.max(0, Number(plan.morningChance ?? 0.35)));
  const chance = workActive ? Math.min(0.95, base + 0.3) : base;
  return rnd() < chance;
}

/**
 * 晚安之后又在电脑那边忙起来了。
 *
 * 必须是「说完晚安之后」的新动静，不是之前就在忙的那些事。
 */
export function stirredUp({ state = {}, night = null, workAt = null, farewellAt = null, now = new Date(), maxPerNight = MAX_STIR_PER_NIGHT } = {}) {
  if (!night || !farewellAt || !workAt) return false;
  const said = Date.parse(farewellAt);
  const work = Date.parse(workAt);
  const current = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(said) || !Number.isFinite(work) || !Number.isFinite(current)) return false;
  if (work <= said) return false;
  if (current - work > STIR_WINDOW_MS) return false;
  const used = state?.stirNight === night ? Number(state.stirCount ?? 0) : 0;
  return used < Math.max(0, Number(maxPerNight) || 0);
}

/** 暂存意图最多留多久（过了就作废，不硬塞） */
export const INTENT_TTL_MS = 24 * 60 * MIN;
/** 每个伙伴最多同时搁几条“想找你” */
export const MAX_STAGED_INTENTS = 2;

// ── 说法去重（车轱辘话兑底）─────────────────────────────
// 口径（2026-09-15 定）：同一个由头可以再提，但每次得是新的延伸。
// 拦的不是话题，是“换了说法说同一句话”。计划那一侧靠话题本的角度账本，
// 这一层是出口兑底：模型没照做的时候，别把同一句话再发一遍。

/** 这么久以内发过的主动消息，才拿来跟新写的比。 */
export const PHRASING_WINDOW_MS = 6 * 3600 * 1000;
/** 相似到这个程度就算车轱辘话，不发了。 */
export const PHRASING_THRESHOLD = 0.86;

/** 归一：去标点空白、小写。 */
export function normalizePhrasing(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[\s，。、！？~～…,.!?·・"'“”‘’（）()【】\[\]]+/gu, "");
}

/** 最长公共子序列长度（一维滚动，文本短，够了）。 */
function lcsLength(a, b) {
  const row = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = 0;
    for (let j = 1; j <= b.length; j += 1) {
      const keep = row[j];
      row[j] = a[i - 1] === b[j - 1] ? diagonal + 1 : Math.max(row[j], row[j - 1]);
      diagonal = keep;
    }
  }
  return row[b.length];
}

/**
 * 两句像不像（0~1）。口径跟 difflib 的 ratio 一路：2×公共部分÷总长。
 * 中文按字算就行，不用分词；两句都短，算得起。
 */
export function textSimilarity(a, b) {
  const na = normalizePhrasing(a);
  const nb = normalizePhrasing(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const total = na.length + nb.length;
  return total > 0 ? (2 * lcsLength(na, nb)) / total : 0;
}

/**
 * 新写的这条，是不是在跟最近发过的某条重念一遍。
 *
 * @param {Array<{at: number|string, text: string}>} history 最近的主动消息（新的在后也行）
 * @returns {{repeated: boolean, score: number}}
 */
export function isRepeatedPhrasing(history, text, {
  now = Date.now(),
  windowMs = PHRASING_WINDOW_MS,
  threshold = PHRASING_THRESHOLD,
} = {}) {
  if (!normalizePhrasing(text)) return { repeated: false, score: 0 };
  let best = 0;
  for (const row of Array.isArray(history) ? history : []) {
    const at = typeof row?.at === "number" ? row.at : Date.parse(row?.at ?? "");
    if (!Number.isFinite(at) || now - at >= windowMs) continue;
    const score = textSimilarity(text, row?.text);
    if (score > best) best = score;
    if (score >= threshold) return { repeated: true, score };
  }
  return { repeated: false, score: best };
}

export function planFor(tier) {
  return TIER_PLANS[tier] ?? TIER_PLANS.sometimes;
}

const parseTime = (value) => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? "").trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) return null;
  return h * 60 + m;
};

/** 现在落在 start~end 这个窗口里吗？支持跨零点。 */
export function inWindow(now, window) {
  const start = parseTime(window?.start);
  const end = parseTime(window?.end);
  if (start == null || end == null || start === end) return false;
  const minutes = now.getHours() * 60 + now.getMinutes();
  if (start < end) return minutes >= start && minutes < end;
  return minutes >= start || minutes < end;
}

/**
 * 这个窗口是从哪天开始的（跨零点的窗口要往前一天算）。
 * 用来给"今晚最多一条破例"计数。
 */
export function windowStartDate(now, window) {
  const start = parseTime(window?.start);
  const end = parseTime(window?.end);
  if (start == null || end == null) return null;
  const d = new Date(now.getTime());
  const minutes = d.getHours() * 60 + d.getMinutes();
  if (start > end && minutes < end) d.setDate(d.getDate() - 1);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * 全局静默时段、以及伙伴自己的作息，任意一个命中就算在睡。
 *
 * 第三个参数可以是一个窗（`{start,end}`），也可以是一串窗——伙伴那边现在有主睡和午觉两条，
 * 而且每天时长会浮动，所以调用方算好当天的窗户再递进来（见 sleep.js 的 sleepWindows）。
 */
export function quietNow(now, quiet = DEFAULT_QUIET, sleep = null) {
  const extra = Array.isArray(sleep) ? sleep : sleep ? [sleep] : [];
  const windows = [quiet, ...extra].filter((w) => w && w.start && w.end);
  const hit = windows.find((w) => inWindow(now, w));
  return hit ? { sleeping: true, window: hit, night: windowStartDate(now, hit) } : { sleeping: false, night: null };
}

/** 下一次"可能想找你"的落点：区间里随机，不是固定周期。 */
export function rollIntervalMs(tier, rnd = Math.random) {
  const plan = planFor(tier);
  return Math.round(plan.minMs + rnd() * Math.max(0, plan.maxMs - plan.minMs));
}

export function scheduleNext(now, tier, rnd = Math.random) {
  return new Date(now.getTime() + rollIntervalMs(tier, rnd)).toISOString();
}

/** 主动联系和等回音共用的一份关系策略；这里只动软间隔，不碰设置与硬门禁。 */
export function resolveProactivePolicy({ guides = [], userGuides = [], partnerGuides = [], relationship = null, personality = null, context = {}, runtime = {}, now = new Date() } = {}) {
  const resolved = resolveRelationalPolicy({
    capability: "proactive.frequency",
    baseline: { intervalFactor: 1 },
    guides,
    userGuides,
    partnerGuides,
    relationship,
    personality,
    context,
    runtime,
    now,
    adapter: {
      applyPreference: (effective, direction) => ({ ...effective, intervalFactor: direction > 0 ? 0.75 : direction < 0 ? 1.5 : 1 }),
    },
  });
  return { ...resolved, intervalFactor: resolved.allowed === false ? 1 : Number(resolved.effective?.intervalFactor ?? 1) };
}

export function applyProactiveInterval(delayMs, policy = null) {
  const delay = Math.max(0, Number(delayMs) || 0);
  const factor = Math.max(0.5, Math.min(2, Number(policy?.intervalFactor ?? 1) || 1));
  return Math.round(delay * factor);
}

export function dailyKey(now) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** 首次主动联系按生活日判断；每日配额仍使用自然日。 */
export function isFirstProactiveOfLifeDay(lastSentAt, now = new Date()) {
  const lifeDay = dayKey(now);
  if (!lifeDay) return false;
  const lastSent = Date.parse(String(lastSentAt ?? ""));
  if (!Number.isFinite(lastSent)) return true;
  return dayKey(new Date(lastSent)) !== lifeDay;
}

function countOn(counter, day) {
  if (!counter || counter.day !== day) return 0;
  return Number(counter.count ?? 0) || 0;
}

/**
 * 综合门禁。返回 ok=false 时 reason 说明被谁拦下的（诊断用）。
 *
 * @param {object} input
 * @param {Date} input.now
 * @param {object} input.settings       这位伙伴的设置（tier/proactiveEnabled/sleep）
 * @param {object} input.globalSettings 全局（quiet/globalGate/rhythmProactiveEnabled）
 * @param {object} input.state          这位伙伴的主动状态（lastSentAt/sentToday/exceptionNight/exceptionCount）
 * @param {object} input.globalState    全局的（lastAnySentAt/sentToday）
 * @param {boolean} input.todoReminder  这条是到点待办提醒（2026-10-09 拍板）。她亲手设的钟点
 *        不跟闲聊共用配额：日上限和相邻间隔都不算在它头上，不然刚被别的话挤过一次，
 *        钟点提醒就得排队排到她自己把事做完了。睡着、安静时段、总闸、关系限制照旧管着。
 * @param {boolean} input.weatherReminder 独立天气提醒：跳过闲聊额度和相邻间隔，仍遵守静默及主动开关。
 * @param {boolean} input.freeOfQuota  不占每日额度的消息（如节日祝福，2026-10-24）。
 *        跟待办不一样：它只跳过两条日上限，相邻间隔照旧拦着。
 *        节日那天好几位都要说一句，不放行就会被早上的闲聊把额度吃光；
 *        但也不能四条一起炸屏，所以 15 分钟的间隔留着。
 */
export function gateCheck({ now, settings, globalSettings, state = {}, globalState = {}, relationalPolicy = null, ignoreSleep = false, todoReminder = false, freeOfQuota = false, imageChannel = false, weatherReminder = false }) {
  if (settings?.proactiveEnabled === false) return { ok: false, reason: "turned-off" };
  // 全局总闸：她没打开「允许伙伴主动来找你」就一个都不发。只认显式的 false，
  // 老调用方不传这一项时按旧行为走（不靠 undefined 猜默认）。
  if (globalSettings?.rhythmProactiveEnabled === false) return { ok: false, reason: "global-off" };

  const plan = planFor(settings?.tier);
  const day = dailyKey(now);
  const quiet = globalSettings?.quiet ?? DEFAULT_QUIET;
  const gate = { ...DEFAULT_GLOBAL_GATE, ...(globalSettings?.globalGate ?? {}) };

  // 图片通道（2026-11-27）：存货积压时专程送一张早先备好的图。
  // 它不占主动消息的日上限和全局间隔——一张图的打扰远比一句话低；
  // 自己的节奏由调用方管（照片够不够、距上次开了多久），不是无限制。
  // 只跳过这三道配额闸：睡着、关系、总闸照旧管着。
  const quotaFree = todoReminder || freeOfQuota || imageChannel || weatherReminder;
  if (!quotaFree && countOn(state.sentToday, day) >= plan.dailyMax) return { ok: false, reason: "tier-daily-max" };
  // 全部加起来的日上限
  if (!quotaFree && countOn(globalState.sentToday, day) >= gate.maxPerDay) return { ok: false, reason: "global-daily-max" };

  // 相邻两条至少隔多久（跨伙伴）
  const lastAny = Date.parse(globalState.lastAnySentAt ?? "") || 0;
  const gapMs = Math.max(1, Number(gate.minGapMinutes) || 0) * MIN;
  if (!todoReminder && !imageChannel && !weatherReminder && lastAny && now.getTime() - lastAny < gapMs) return { ok: false, reason: "global-gap" };

  // 睡着时不主动开口。睡眠是连续场景，不能一边睡一边主动发普通话题。
  // ignoreSleep 只给「说过晚安又被拉起来」那一条用：那一句本来就发生在睡着之后，
  // 不穿过去就永远发不出来。日上限与全局间隔仍然管着它。
  const sleep = quietNow(now, quiet, settings?.sleep);
  if (!ignoreSleep && sleep.sleeping) return { ok: false, reason: "quiet" };
  if (relationalPolicy?.allowed === false) return { ok: false, reason: "relationship-denied" };

  return { ok: true, exception: false, reason: "open" };
}

/** 由头和形式：优先带话；有自己的真实素材时也允许主动说一点。 */
/** 连续未回应时的退避倍率，沉默因素最多放大到 4 倍。 */
export function proactiveDelayFactor(silenceCount) {
  return 1 + Math.min(3, Math.max(0, Number(silenceCount) || 0));
}

// ── 自然对话刚结束的缓冲（2026-11-02）─────────────────────
//
// 实机：刚跟她聊完一轮（ta 已经回过话），普通主动消息又贴着来了，
// 读起来像没听懂「这轮已经结束了」，也像在追着人。
// 所以普通主动给一段按档位的缓冲：关系越轻，缓冲越长——很少找我的人最不该贴着上一句回来；
// 黏人的那位回来得快一点，但那也是人，不是一聊完就接着开口。
// 到点待办、节日天气、睡前收尾这些有时效的例外不走这道门（在调用方就排除了）。

/** 档位 → 对话结束后至少候多久（分钟）。 */
export const CONVERSATION_BUFFER_MINUTES = Object.freeze({
  rare: 90,
  sometimes: 60,
  often: 30,
  clingy: 15,
});
/** 超过这么久之前结束的对话，就不算「刚聊完」了。 */
export const CONVERSATION_BUFFER_MAX_AGE_MS = 6 * 60 * MIN;
/** 这些行不是话，不能拿它当对话的结尾。 */
const NON_CONVERSATION_KINDS = new Set(["action", "poke", "tavern-opening"]);

/**
 * 最近一次「自然对话」是什么时候结束的（毫秒时间戳）；没有就 null。
 *
 * 只看真正的话：动作、戳、酒馆开场都不算。末尾已经是主动那串时返回 null——
 * 那是「还没被接住」的处境，归 proactiveSilenceContext 管，不该再叠一层缓冲。
 */
export function lastConversationEndAt(messages) {
  const rows = Array.isArray(messages) ? messages : [];
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (!row || row.recalled) continue;
    if (NON_CONVERSATION_KINDS.has(row.kind)) continue;
    if (row.proactive === true) return null;
    const at = Date.parse(row.at ?? "");
    return Number.isFinite(at) ? at : null;
  }
  return null;
}

/**
 * 现在是不是还落在「刚聊完」的缓冲里。
 *
 * @param {object} input
 * @param {string} [input.tier] 这位伙伴的档位
 * @param {Array} [input.messages] 线程消息
 * @param {number|Date} [input.now]
 * @param {number|null} [input.minutes] 手动指定缓冲（测试和调试用）；不传就按档位表
 * @returns {{active: boolean, minutes: number, endedAt: number|null, untilAt: string|null, remainingMs: number}}
 */
export function conversationBuffer({ tier, messages = [], now = Date.now(), minutes = null, maxAgeMs = CONVERSATION_BUFFER_MAX_AGE_MS } = {}) {
  const current = now instanceof Date ? now.getTime() : Number(now);
  const bufferMinutes = minutes === null || minutes === undefined || minutes === ""
    ? (CONVERSATION_BUFFER_MINUTES[tier] ?? CONVERSATION_BUFFER_MINUTES.sometimes)
    : Math.max(0, Number(minutes) || 0);
  const idle = { active: false, minutes: bufferMinutes, endedAt: null, untilAt: null, remainingMs: 0 };
  if (!Number.isFinite(current)) return idle;
  const endedAt = lastConversationEndAt(messages);
  if (!Number.isFinite(endedAt)) return idle;
  const span = Math.max(0, Number(maxAgeMs) || 0);
  if (current - endedAt > span) return { ...idle, endedAt };
  const until = endedAt + bufferMinutes * MIN;
  const remainingMs = until - current;
  if (bufferMinutes <= 0 || remainingMs <= 0) return { ...idle, endedAt, untilAt: new Date(until).toISOString() };
  return {
    active: true,
    minutes: bufferMinutes,
    endedAt,
    untilAt: new Date(until).toISOString(),
    remainingMs,
  };
}

// ── 锚点门（2026-10-06）─────────────────────────────
//
// 实机指出的病：一条主动消息写得漂漂亮亮，却是 ta 在自己那儿讲自己的原则，
// 对方插不进嘴，只好已读不回。根子在这一趟开口其实没有一件跟她有关的真凭据。
// 所以内容型主动开口之前先过这道：手上有没有她最近的动静。
//   · 到点的待办、她刚说困、刚聊过一轮、她这几小时说过话、电脑那边刚动过
// 都没有（她一天没出声，电脑也静着）就宁可不发内容，把料留到下次。

/** 她说过话之后这么久以内，算手上还带着她的近况。 */
export const ANCHOR_USER_RECENT_MS = 6 * 60 * 60 * 1000;

/**
 * 她最后一次真的说了话是什么时候（号令行和摸一摸不算）。
 * @returns {number|null} 毫秒时间戳
 */
export function lastUserVoiceAt(messages) {
  const rows = Array.isArray(messages) ? messages : [];
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (!row || row.role !== "user") continue;
    if (row.kind === "action" || row.kind === "poke") continue;
    if (row.recalled) continue;
    if (!String(row.text ?? "").trim()) continue;
    const at = Date.parse(row.at ?? "");
    if (Number.isFinite(at)) return at;
  }
  return null;
}

/**
 * 这一趟开口有没有真锚点。
 * @returns {{ok: boolean, kind: string|null}}
 */
export function proactiveAnchor({
  sceneEcho = null,
  todoNudge = "",
  wakeEcho = null,
  workActive = false,
  lastUserAt = null,
  now = Date.now(),
} = {}) {
  if (String(todoNudge ?? "").trim()) return { ok: true, kind: "todo" };
  if (wakeEcho) return { ok: true, kind: "wake" };
  if (sceneEcho) return { ok: true, kind: "scene" };
  const at = typeof lastUserAt === "number" ? lastUserAt : Date.parse(lastUserAt ?? "");
  if (Number.isFinite(at) && now - at < ANCHOR_USER_RECENT_MS) return { ok: true, kind: "recent-user" };
  if (workActive) return { ok: true, kind: "workfeed" };
  return { ok: false, kind: null };
}

/**
 * 最近几条主动消息里是不是已经把「留个问句」用尽了。
 * 连着追问会把“说话”变成“采访”，所以干脆在提示词里告诉她这次别问。
 */
export function askBudgetSpent(recentTexts, { window = 3, need = 2, isAsk = (text) => /[?？]/u.test(String(text ?? "")) } = {}) {
  const rows = (Array.isArray(recentTexts) ? recentTexts : []).map((row) => String(row ?? "")).filter(Boolean).slice(-Math.max(1, window));
  if (rows.length < Math.max(1, need)) return false;
  return rows.filter((row) => isAsk(row)).length >= Math.max(1, need);
}

export function decideForm({ topic, selfSource = false, tier, rnd = Math.random }) {
  if (topic) return { form: "word", topic };
  // 自己有可用底子时，偶尔从自身状态/兴趣开口；没有底子仍不凭空编话题。
  if (selfSource && rnd() < 0.35) return { form: "word", topic: null };
  const plan = planFor(tier);
  if (plan.pokeChance > 0 && rnd() < plan.pokeChance) return { form: "poke", topic: null };
  return { form: "none", topic: null };
}

/**
 * 找出最近一串“主动发出后还没被用户接住”的消息。
 * 主动联系下一轮要先感知这件事，不能把沉默当成继续播同一话题的许可。
 */
/** 照片专用：最近一轮面对面聊天最多能当多久的凭据（跨主动消息也算）。 */
export const PHOTO_SCENE_MAX_AGE_MS = 24 * 60 * MIN;

/**
 * 找最近一轮完整的面对面对话，给主动消息垫一层过渡语境。
 *
 * ignoreProactive（照片专用模式）：中间的主动消息不当边界，也不当user/reply；
 * 酒馆初见仍是边界。照片模式另按 conversationMessages 的口径认有效发言，并带回两条原文的 id。
 * 默认模式（普通主动）行为未变。
 */
export function recentSceneFor(messages, { now = Date.now(), maxAgeMs = 12 * 60 * MIN, ignoreProactive = false } = {}) {
  const rows = Array.isArray(messages) ? messages : [];
  const lastBoundary = rows.reduce((index, row, current) =>
    row?.kind === "tavern-opening" || (ignoreProactive && row?.recalled) || (!ignoreProactive && row?.role === "assistant" && row?.proactive === true) ? current : index, -1);
  const usable = rows
    .map((row, index) => ({ row, index }))
    .filter(({ row, index }) => index > lastBoundary && row
      // 照片模式按 conversationMessages 的同一口径认“有效发言”：撤回的原文不能
      // 因为这一层另取一份依据就又被塞回提示词里。
      && (ignoreProactive ? isConversationMessage(row) : true)
      && (row.role === "user" || (row.role === "assistant" && !row.proactive && row.kind !== "action" && row.kind !== "poke" && row.kind !== "tavern-opening")));
  // 照片模式：连续几条助手消息（拆成几段发的那种）算同一轮回复，
  // 取其中最近的一条，再往前找最近的用户那条——要的是最近完整的一问一答。
  const reply = ignoreProactive ? usable.findLast((row) => row.row.role === "assistant") : usable.at(-1);
  const user = ignoreProactive
    ? (reply ? usable.slice(0, usable.indexOf(reply)).findLast((row) => row.row.role === "user") : null)
    : usable.at(-2);
  if (!reply || reply.row.role !== "assistant" || !user || user.row.role !== "user") return null;
  const at = Date.parse(reply.row.at ?? "");
  if (!Number.isFinite(at) || now - at < 0 || now - at > maxAgeMs) return null;
  // 照片补充上下文最多1200字，不绕过常规历史预算；撤回消息作为新边界。
  const userText = String(user.row.text ?? "").trim().slice(0, ignoreProactive ? 600 : undefined);
  const assistantText = String(reply.row.text ?? "").trim().slice(0, ignoreProactive ? 600 : undefined);
  if (!userText || !assistantText) return null;
  return {
    userText,
    assistantText,
    at: reply.row.at,
    ...(ignoreProactive ? { userId: user.row.id ?? null, assistantId: reply.row.id ?? null, userAt: user.row.at ?? null } : {}),
  };
}

/** 找一条最近的“我还困着/再睡会”状态，供醒来后的第一次主动联系回声。 */
export function wakeEchoFor(messages, { now = Date.now(), consumedId = null, maxAgeMs = WAKE_ECHO_MAX_AGE_MS } = {}) {
  const rows = Array.isArray(messages) ? messages : [];
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (!row) continue;
    // 用户、主动消息、动作和酒馆卡初见问候都表示场景已经往前走了，不能穿过去捡旧困意。
    if (row.role === "user" || row.proactive || row.kind === "action" || row.kind === "poke" || row.kind === "tavern-opening") return null;
    if (row.role !== "assistant") continue;
    const at = Date.parse(row.at ?? "");
    if (!Number.isFinite(at) || now - at < 0 || now - at > maxAgeMs) return null;
    if (row.id === consumedId) return null;
    if (!SLEEPY_ECHO_RE.test(String(row.text ?? ""))) return null;
    return { sourceId: String(row.id ?? ""), sourceText: String(row.text ?? "").trim(), at: row.at };
  }
  return null;
}

/** 用户紧接着回复伙伴主动消息时，沿用伙伴已经醒着的场景。 */
export function isDirectReplyToProactive(messages) {
  const rows = Array.isArray(messages) ? messages : [];
  const last = rows[rows.length - 1];
  return Boolean(last?.role === "assistant" && last?.proactive === true);
}

/**
 * 她还有话没被看到吗（线程末尾挂着她说了、ta 还没看到的话）。
 *
 * 从后往前看：动作跳过（戳一下不算“说了话”）；碰到 ta 的话就说明这轮已经接过了，
 * 不存在“等被看到”；碰到她那句，就看它 readAt 有没有值。
 * 有未读时 ta 不该主动开口也不该戳——该做的是先把她说的话看完。
 */
export function hasUnseenUserMessage(messages) {
  const list = Array.isArray(messages) ? messages : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const row = list[i];
    if (!row) continue;
    if (row.kind === "action" || row.kind === "poke") continue;
    if (row.role === "assistant") return false;
    if (row.role !== "user") continue;
    if (row.recalled) return false;
    return !row.readAt;
  }
  return false;
}

/** 未回应那一串最多带几条原文进语境（再多也不是「接话」，是翻旧账）。 */
export const MAX_FOLLOWUP_CHAIN_TEXTS = 4;
/** 单条原文进语境的长度上限。 */
export const FOLLOWUP_CHAIN_TEXT_LIMIT = 160;

/**
 * 这一串里的一条，压成一行给模型看的语境。
 *
 * 只发了表情包的那条正文是「[表情]」，直接摆进去等于什么都没说；
 * 换算成「只发了一张表情包」模型才知道自己上一手是张图，接话才不会接成一句话。
 */
export function followupChainText(row, { limit = FOLLOWUP_CHAIN_TEXT_LIMIT } = {}) {
  const text = String(row?.text ?? "").replace(/\s+/gu, " ").trim();
  const hasSticker = Array.isArray(row?.bubbles) && row.bubbles.some((piece) => isStickerBubble(piece));
  const stickerOnly = hasSticker && !text.replace(/[\[［]\s*表情\s*[\]］]/gu, "").trim();
  if (stickerOnly) return "（只发了一张表情包）";
  return text.slice(0, Math.max(1, Number(limit) || FOLLOWUP_CHAIN_TEXT_LIMIT));
}

export function proactiveSilenceContext(messages, { readThroughId = null, readThroughAt = null, now = Date.now() } = {}) {
  const source = Array.isArray(messages) ? messages : [];
  const rows = source.filter((row) => row && (row.role === "user" || (row.kind !== "action" && row.kind !== "poke"))) ;
  let lastUser = -1;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (rows[i].role === "user") {
      lastUser = i;
      break;
    }
  }
  const tail = rows.slice(lastUser + 1);
  if (!tail.length || tail[tail.length - 1]?.proactive !== true) return null;
  const proactive = [];
  for (let i = tail.length - 1; i >= 0 && tail[i]?.proactive === true; i -= 1) {
    proactive.unshift(tail[i]);
  }
  const last = proactive[proactive.length - 1];
  const lastAt = Date.parse(last?.at ?? "");
  const acknowledged = Number.isFinite(lastAt) && feedItems(last?.feed).some((item) => {
    const fedAt = Date.parse(item?.at ?? "");
    return Number.isFinite(fedAt) && fedAt >= lastAt;
  });
  if (acknowledged) return null;
  const readIndex = readThroughId ? source.findIndex((row) => row?.id === readThroughId) : -1;
  const lastIndex = last ? source.indexOf(last) : -1;
  const read = readIndex >= 0 && lastIndex >= 0 && lastIndex <= readIndex;
  // 「读过」还要带上「多久前读的」：刚看到和看了半天没理，是两种处境。
  const parsed = read && readThroughAt ? Date.parse(readThroughAt) : NaN;
  const readAgeMs = Number.isFinite(parsed) ? Math.max(0, now - parsed) : null;
  // 整串都是这次开口的语境（2026-11-02）：以前只递最后一条，等于把前面几条当成各自独立的开场，
  // 模型手上没有「我已经说过了什么」，只能另起一个话题。按时间顺序带上最近几条原文。
  const previousTexts = proactive
    .map((row) => followupChainText(row))
    .filter(Boolean)
    .slice(-MAX_FOLLOWUP_CHAIN_TEXTS);
  return {
    count: proactive.length,
    last,
    read,
    readAt: read ? (readThroughAt ?? null) : null,
    readAgeMs,
    previousText: String(last?.text ?? "").trim(),
    previousTexts,
    previousTopicId: last?.topicId ?? null,
  };
}

/** 只给普通主动跟进保存来由；晚安和待办有各自的触发原因。 */
export function proactiveContextFor({ kind = "proactive", todoNudge = "", followup = null, exception = false } = {}) {
  if (exception || kind !== "proactive" || String(todoNudge ?? "").trim() || !followup) return null;
  // 整串原文一起落账（2026-11-02）：下一轮把它当一段连续的语境读，
  // 「上一条原文」留着不动，老记录和只认这一项的地方照旧能用。
  const chain = (Array.isArray(followup.previousTexts) ? followup.previousTexts : [])
    .map((row) => String(row ?? "").trim().slice(0, 200))
    .filter(Boolean)
    .slice(-MAX_FOLLOWUP_CHAIN_TEXTS);
  return {
    kind: followup.read ? "read-followup" : "unread-followup",
    previousText: String(followup.previousText ?? "").trim().slice(0, 400),
    ...(chain.length ? { previousTexts: chain } : {}),
  };
}

/** 该不该现在动手：到点了才动手，没到点不打扰。 */
export function dueNow(state, now) {
  const due = Date.parse(state?.nextDueAt ?? "") || 0;
  return due === 0 || now.getTime() >= due;
}

/** 把一条"想找你"记进暂存（过了 TTL 或满了就丢最老的）。 */
export function stageIntent(state, intent, now = new Date()) {
  const kept = (state?.staged ?? []).filter(
    (row) => now.getTime() - Date.parse(row.at ?? 0) < INTENT_TTL_MS,
  );
  kept.push(intent);
  return kept.slice(-MAX_STAGED_INTENTS);
}

/** 暂存里还有活着的意图吗（最老的那个先兑现）。 */
export function takeIntent(state, now = new Date()) {
  const alive = (state?.staged ?? []).filter(
    (row) => now.getTime() - Date.parse(row.at ?? 0) < INTENT_TTL_MS,
  );
  if (alive.length === 0) return { intent: null, rest: [] };
  return { intent: alive[0], rest: alive.slice(1) };
}

/** 记一次成功送出（这位 + 全局各记一笔）。 */
export function noteSent(
  { state = {}, globalState = {}, now = new Date() },
  { exception = false, quiet = DEFAULT_QUIET, freeOfQuota = false } = {},
) {
  const day = dailyKey(now);
  const bump = (counter) =>
    counter?.day === day ? { day, count: Number(counter.count ?? 0) + 1 } : { day, count: 1 };
  // freeOfQuota（到点待办提醒）：不算进 ta 自己和全体的今日配额——她要的是「提醒不占额度」。
  // 时间戳照写：这一条是真的发出去了，紧接着再发闲聊就该照常排间隔。
  const nextState = {
    ...state,
    lastSentAt: now.toISOString(),
    sentToday: freeOfQuota ? (state.sentToday ?? null) : bump(state.sentToday),
  };
  if (exception) {
    // 破例计数按"今晚"算，所以要拿真正在用的静默时段来算窗口起始日
    const night = windowStartDate(now, quiet ?? DEFAULT_QUIET);
    nextState.exceptionNight = night;
    nextState.exceptionCount = state.exceptionNight === night ? Number(state.exceptionCount ?? 0) + 1 : 1;
  }
  return {
    state: nextState,
    globalState: {
      ...globalState,
      lastAnySentAt: now.toISOString(),
      sentToday: freeOfQuota ? (globalState.sentToday ?? null) : bump(globalState.sentToday),
    },
  };
}

/** 记一次"想找你但时机不对"。 */
export function noteSkipped(state = {}, now = new Date()) {
  return { ...state, lastSkippedAt: now.toISOString() };
}
