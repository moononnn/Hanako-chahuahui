/**
 * 气泡换装的自主权（2026-11-26）
 *
 * 起因：换装本来是纯规则抽签（见 bubble-skin-mood.js）：穿满三天允许换、满一周必换、
 * 一天最多一次，还带 55% 的「今天不换」概率。她的原话是「心情变好了想换新气泡，规则硬不让换」。
 * 于是给这一层开一个口子：心情真的跨了线的那天，由 ta 自己决定换不换、换哪一套。
 *
 * 三条边界，缺一条这事就会走味：
 * 1. 主动消息只在跨线那天放权。小波动（累→平静）不算，天天放权就成了每天换皮。
 *    2026-12-17 加：普通聊天里她聊到气泡（气泡/皮肤/聊天框等）时，可跳过跨线门槛，
 *    但候选仍按今天心情、其余三道门照旧；只因为「她换了皮肤」不给额外名额。
 * 2. 频率自己再收一道：两次自主换装至少隔 48 小时，一周最多三回。规则抽签照旧跑，
 *    这里只是额外的一次机会，不是替换它。
 *    2026-12-18：她明确点名让 ta 自己换（asksBubbleChange）时，候选放宽到全部伙伴款、
 *    48 小时间隔不拦；一天一次和一周三回仍守。被拦住时要把「换不了」说穿，别让模型假装换了。
 * 3. 换的理由分两向：往亮处走（沉→扬）可以顺手显摆一句；往暗处走（扬→沉）只自己穿着，
 *    不显摆，最多过几天心情缓过来后用回看的口气提一句。聊到气泡放权的按闲聊分寸，不硬显摆。
 *
 * 账本单独存（skin-change.json），不动 bubble-skin.json 的形状：那边是「现在长什么样」，
 * 这边是「谁在什么时候为什么改的」，混在一起以后两边都不好读。
 *
 * 纯逻辑，不碰模型、不发请求；唯一的输入输出是普通对象。
 */

import { moodById, readMoodDay } from "./mood-daily.js";
import { BUBBLE_SKIN_GROUPS, PARTNER_SKIN_IDS, bubbleSkinById, skinsForMood, freshBubbleSkins } from "./bubble-skins.js";

/** 放权的门槛：两头顶的格子差值至少这么大，才算「跨过了一条线」。 */
export const VALENCE_JUMP = 2;
/** 她换了气泡这件事在语境里活多久：超过这个时间就不再提「跟你上次看到的不一样」。 */
export const HER_CHANGE_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
/** 两次自主换装之间至少隔这么久。 */
export const SELF_CHANGE_GAP_MS = 48 * 60 * 60 * 1000;
/** 七天这个窗口里最多自己换几回。 */
export const SELF_CHANGE_WEEK_MAX = 3;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const RECENT_KEEP = 12;

/** 标记：模型想换的时候在话里带一个，系统认了才真换，然后把标记剥掉。 */
export const SKIN_CHANGE_MARK = "换气泡";

const iso = (value) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null);
const skinLabel = (id) => bubbleSkinById(id)?.label ?? "";
const skinHint = (id) => bubbleSkinById(id)?.hint ?? "";
/** 气泡的大类（插画再带小类），让伙伴听得懂「光效」「花草那几款」这类说法。 */
const skinCategory = (id) => {
  const skin = bubbleSkinById(id);
  const group = skin ? BUBBLE_SKIN_GROUPS.find((row) => row.id === skin.group) : null;
  if (!group) return "";
  const sub = skin.sub ? (group.subs ?? []).find((row) => row.id === skin.sub)?.label : "";
  return sub ? `${group.label}·${sub}` : group.label;
};
const valenceOf = (moodId) => {
  const mood = moodId ? moodById(moodId) : null;
  return mood && Number.isFinite(mood.valence) ? mood.valence : null;
};

/**
 * 她这轮是不是在明确让伙伴自己换气泡（不是随口聊到气泡）。
 * 这种时候不能让「今天心情没合适候选 / 还没隔两天」把它堵死。
 */
export function asksBubbleChange(text) {
  const s = String(text ?? "");
  if (!s) return false;
  if (/自己换/u.test(s)) return true;
  if (/(?:气泡|皮肤|聊天框|对话框).{0,12}(?:换|穿|改)/u.test(s)) return true;
  if (/(?:换|改)(?:个|一个|一套|一下)?(?:新)?(?:气泡|皮肤)/u.test(s)) return true;
  if (/(?:换上吧|换个吧|换一个吧|换套吧)/u.test(s)) return true;
  if (/(?:挑|选).{0,10}换上/u.test(s)) return true;
  return false;
}

/**
 * 读账。坏值一律当「还没记过」，不拿坏数据去判该不该换。
 * @returns {{lastSelfAt: string|null, recent: Array<object>, hers: {skin: string|null, at: string|null}}}
 */
export function readSkinChangeBook(raw) {
  const empty = { lastSelfAt: null, recent: [], hers: { skin: null, at: null, changedAt: null } };
  if (!raw || typeof raw !== "object") return empty;
  const recent = (Array.isArray(raw.recent) ? raw.recent : [])
    .map((row) => {
      if (!row || typeof row !== "object") return null;
      const at = iso(row.at);
      const to = typeof row.to === "string" && bubbleSkinById(row.to) ? row.to : null;
      if (!at || !to) return null;
      return {
        at,
        from: typeof row.from === "string" && bubbleSkinById(row.from) ? row.from : null,
        to,
        moodId: typeof row.moodId === "string" ? row.moodId : null,
        valence: Number.isFinite(row.valence) ? row.valence : null,
      };
    })
    .filter(Boolean)
    .slice(-RECENT_KEEP);
  const hersRaw = raw.hers && typeof raw.hers === "object" ? raw.hers : {};
  return {
    lastSelfAt: iso(raw.lastSelfAt) ?? (recent.length ? recent[recent.length - 1].at : null),
    recent,
    hers: {
      skin: typeof hersRaw.skin === "string" && bubbleSkinById(hersRaw.skin) ? hersRaw.skin : null,
      at: iso(hersRaw.at),
      changedAt: iso(hersRaw.changedAt),
    },
  };
}

/**
 * 今天能不能自己换一套。
 *
 * @param {object} input
 * @param {object|null} input.skinBook 现在穿着的那本（readSkinBook 过的）
 * @param {object|null} input.moodDay 今天的心情日盘
 * @param {object} input.changeBook readSkinChangeBook 过的账
 * @param {Date} [input.now]
 * @returns {{allowed: boolean, reason: string, direction: "up"|"down"|null, from: string|null,
 *   pool: Array<{id: string, label: string, hint: string}>, jump: number|null, moodId: string|null}}
 */
export function planSkinChange({ skinBook = null, moodDay = null, changeBook = null, now = new Date(), allowTopic = false, allowRequest = false } = {}) {
  const book = readSkinChangeBook(changeBook);
  const day = readMoodDay(moodDay);
  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
  const from = typeof skinBook?.skin === "string" && bubbleSkinById(skinBook.skin) ? skinBook.skin : null;
  // 最近上新的款照旧参与按心情筛选；这里只把日期和名字带出去，供提示词提醒伙伴可以多留意。
  const fresh = freshBubbleSkins(now).map((skin) => ({ id: skin.id, label: skin.label, hint: skin.hint }));
  const freshIds = new Set(fresh.map((row) => row.id));
  const base = { allowed: false, reason: "", direction: null, from, pool: [], fresh, requested: Boolean(allowRequest), jump: null, moodId: day.moodId ?? null };

  // 心情还没结算：不知道今天是什么样，就什么都不该由着性子改。
  if (!day.settledAt || !day.moodId) return { ...base, reason: "no-mood" };

  const today = valenceOf(day.moodId);
  const before = valenceOf(skinBook?.moodId);
  const todayLabel = moodById(day.moodId)?.label ?? "";
  const beforeLabel = skinBook?.moodId ? (moodById(skinBook.moodId)?.label ?? "") : "";
  // 她自己点名让换时，候选放宽到全部伙伴能穿的款（不再卡今天心情）；
  // 只是随口聊到气泡，仍按今天的心情挑。两种都把身上这套排掉。
  const poolIds = allowRequest
    ? PARTNER_SKIN_IDS.filter((id) => id !== from)
    : skinsForMood(day.moodId).filter((id) => id !== from);
  const pool = poolIds
    .map((id) => ({ id, label: skinLabel(id), hint: skinHint(id), fresh: freshIds.has(id) }));

  // valence 的 0 是合法值（平静），不能当真值判断用。
  if (today === null || before === null) return { ...base, reason: "no-mood" };
  const jump = Math.round((today - before) * 100) / 100;
  const crossed = (before <= 0 && today > 0) || (before > 0 && today <= 0);
  const bigEnough = Math.abs(jump) >= VALENCE_JUMP;
  const turnAllowed = crossed && bigEnough;
  // 2026-12-17：普通聊天里她也聊到气泡时，可以跳过「心情大跨线」这一道；
  // 候选池仍按今天的心情来，一天一次 / 48 小时间隔 / 一周三回这几道门照旧。
  if (!turnAllowed && !allowTopic && !allowRequest) return { ...base, reason: "no-turn", jump, pool };

  const direction = turnAllowed ? (jump > 0 ? "up" : "down") : null;
  if (!pool.length) return { ...base, reason: "no-candidate", direction, jump, pool };

  // 今天已经自己换过：一天一次，别让它在同一天里换两套。
  const lastMs = book.lastSelfAt ? Date.parse(book.lastSelfAt) : NaN;
  if (Number.isFinite(lastMs)) {
    const lastDay = new Date(lastMs).toLocaleDateString("sv-SE");
    const todayDay = new Date(nowMs).toLocaleDateString("sv-SE");
    if (lastDay === todayDay) return { ...base, reason: "already-today", direction, jump, pool };
    // 她明确让换时，48 小时间隔不拦（昨天换过、今天她点名要换也行）；
    // 一天一次和一周三回这两道门照旧。
    if (!allowRequest && nowMs - lastMs < SELF_CHANGE_GAP_MS) return { ...base, reason: "gap", direction, jump, pool };
  }
  const weekCount = book.recent.filter((row) => nowMs - Date.parse(row.at) < WEEK_MS).length;
  if (weekCount >= SELF_CHANGE_WEEK_MAX) return { ...base, reason: "weekly-cap", direction, jump, pool };

  return {
    allowed: true,
    reason: turnAllowed ? "turn" : (allowRequest ? "request" : "topic"),
    requested: Boolean(allowRequest),
    direction,
    from,
    pool,
    fresh,
    jump,
    valence: today,
    moodId: day.moodId,
    moodLabel: todayLabel,
    fromMoodLabel: beforeLabel,
    // 换的理由：往亮处走是想让人看见，往暗处走只是自己穿着；聊到气泡时按闲聊分寸来。
    intent: turnAllowed ? (direction === "up" ? "showcase" : "commiserate") : (allowRequest ? "request" : "topic"),
  };
}

/**
 * 把这一轮的气泡语境写成一段话。
 *
 * 常驻的部分只说「你现在穿什么、她那边是什么」，并明确它不是任务；
 * 放权时才追加「可以换」和怎么换，候选带上每款一句样子/动效描述（hint）。
 * 写进提示词的东西越像任务清单，它就越会把这件事当差事办。
 *
 * @param {object} input
 * @param {string|null} input.mine 我这套的 id
 * @param {string|null} input.hers 她那套的 id
 * @param {boolean} [input.hersChanged] 她那套跟上次记的不一样
 * @param {object|null} [input.plan] planSkinChange 的结果
 * @param {string} [input.herName]
 */
export function bubbleContextText({ mine = null, hers = null, hersChanged = false, plan = null, herName = "她" } = {}) {
  const mineLabel = mine ? skinLabel(mine) : "";
  const hersLabel = hers ? skinLabel(hers) : "";
  const lines = [];
  // 气泡的三大类，以及插画里的四个小类；让伙伴听得懂分类说法。
  const subLabels = (BUBBLE_SKIN_GROUPS.find((group) => group.id === "illustrated")?.subs ?? []).map((sub) => sub.label);
  lines.push(`气泡分三类：${BUBBLE_SKIN_GROUPS.map((group) => group.label).join("、")}${subLabels.length ? `；插画装饰里再分${subLabels.join("、")}` : ""}。`);
  // 最近上新的款伙伴该知道：放权时标在候选里，平时也让它知道有新样子，但不硬劝它换。
  const freshRows = Array.isArray(plan?.fresh) ? plan.fresh : [];
  const freshIds = new Set(freshRows.map((row) => row.id));
  if (freshRows.length) {
    const groups = new Map();
    for (const row of freshRows) {
      const category = skinCategory(row.id) || "其他";
      if (!groups.has(category)) groups.set(category, []);
      groups.get(category).push(row);
    }
    const freshText = [...groups.entries()].map(([category, rows]) => {
      const items = rows.map((row) => {
        const hint = row.hint ?? skinHint(row.id);
        return hint ? `${row.label}（${hint}）` : row.label;
      }).join("、");
      return `${category}有${items}`;
    }).join("；");
    lines.push(`最近上新了几套气泡：${freshText}。你知道有新样子就行，不用专门提，也不用为了试新硬换。`);
  }
  if (mineLabel) {
    const category = skinCategory(mine);
    lines.push(`你现在这套聊天气泡叫「${mineLabel}」${category ? `（${category}）` : ""}，是你前阵子照自己当时的状态挑的。`);
  }
  if (hersLabel) {
    const category = skinCategory(hers);
    lines.push(`${herName}那一侧现在用的是「${hersLabel}」${category ? `（${category}）` : ""}${hersChanged ? "，跟你上次看到的那套不一样了" : ""}。`);
  }
  if (mineLabel && hersLabel && mine === hers) {
    lines.push("两边正好撞了同一套，这件事本身就有得聊。");
  }
  if (lines.length) {
    lines.push("这些只是你知道的事，不是这轮要汇报的内容：聊到顺口提一句可以，不提也完全正常，别为了提它硬拐话题。");
  }
  if (plan?.allowed) {
    // 带上每款一句样子/动效描述：光给名字它只能瞎猜，聊起来也接不住她夸的是哪里。
    const pool = plan.pool.map((row) => {
      const hint = row.hint ?? skinHint(row.id);
      const category = skinCategory(row.id);
      const name = category ? `${category}·${row.label}` : row.label;
      const mark = (row.fresh ?? freshIds.has(row.id)) ? "；最近上新" : "";
      return hint ? `${row.id}（${name}：${hint}${mark}）` : `${row.id}（${name}${mark}）`;
    }).join("、");
    if (plan.reason === "request") {
      lines.push(`她这轮明确让你自己挑一套喜欢的气泡换上。从下面候选里挑一套顺眼的，在话里带上标记：[${SKIN_CHANGE_MARK}: 皮肤id]；标记会被系统收走，别把它念出来，也别解释这套机制。`);
      lines.push(`只有这几套能挑：${pool}。`);
      if (freshRows.some((row) => plan.pool.some((item) => item.id === row.id))) {
        lines.push("最近上新的几款也在候选里，有兴致可以优先看它们；挑今天看着顺眼的就行。");
      }
      lines.push("挑好就自然穿着，她会看到你换成了哪套；这轮真没挑，就照实说，别假装已经换好了。");
      return lines.join("\n");
    }
    if (plan.reason === "topic") {
      lines.push(`她这轮聊到了气泡。要是你自己也想换一套，可以在话里带一个标记：[${SKIN_CHANGE_MARK}: 皮肤id]。选一套贴着今天心情、看着顺眼的；换了就自然穿着，不用专门解释。`);
      lines.push(`只有这几套能挑：${pool}。标记会被系统收走，别把它念出来，也别解释这套机制。`);
      if (freshRows.some((row) => plan.pool.some((item) => item.id === row.id))) {
        lines.push("要是这会儿想换，可以多留意刚上新的那几套，挑一套今天心情也合适的；不用为了试新而换。");
      }
      lines.push("不换也完全可以：这一轮没这个兴致，就照平常说话。");
      return lines.join("\n");
    }
    lines.push(
      plan.direction === "up"
        ? `今天你的状态跟当初换这套的时候差得挺远（那时偏「${plan.fromMoodLabel || "沉"}」，现在偏「${plan.moodLabel || "亮"}」）。要是想换一套新的，可以在话里带一个标记：[${SKIN_CHANGE_MARK}: 皮肤id]。换了以后可以顺手跟她显摆一句，说清换了什么、为什么挑它。`
        : `今天你的状态比当初换这套的时候沉了不少（那时偏「${plan.fromMoodLabel || "亮"}」，现在偏「${plan.moodLabel || "沉"}」）。想换一套贴着当下心情的也可以，带标记：[${SKIN_CHANGE_MARK}: 皮肤id]。这一种换了就自己穿着，别显摆，别拿它找话说。`,
    );
    lines.push(`只有这几套能挑：${pool}。标记会被系统收走，别把它念出来，也别解释这套机制。`);
    if (freshRows.some((row) => plan.pool.some((item) => item.id === row.id))) {
      lines.push("要是想试新，可以在这几套里挑一套今天心情也合适的刚上新款；不用为了试新而换。");
    }
    lines.push("不换也完全可以：这一轮没这个兴致，就照平常说话。");
  }
  // 明确让她自己换但被拦住时，提前说穿：别让模型顺口答应，更别假装已经换好了。
  if (!plan?.allowed && plan?.requested) {
    const why = {
      "already-today": "今天已经自己换过一次了",
      "gap": "离上次自己换还不到两天",
      "weekly-cap": "这一周自己换的次数用完了",
      "no-candidate": "这会儿没有合适的候选",
      "no-mood": "今天的心情还没结算",
    }[plan.reason] ?? "这会儿换不了";
    lines.push(`她这轮想让你自己换气泡，但${why}，这一轮换不了。别答应马上换，也别假装已经换了，照实跟她说就好。`);
  }
  return lines.join("\n");
}

/**
 * 从一段话里把换装标记摘出来。
 *
 * 认 `[换气泡: id]`、`【换气泡：id】` 这类写法；认不出的 id 直接丢掉，标记一律从正文里删掉，
 * 免得漏到界面上让用户看见一句「[换气泡: xxx]」。
 *
 * @returns {{text: string, skinId: string|null}}
 */
export function parseSkinChange(text) {
  const raw = String(text ?? "");
  if (!raw.includes(SKIN_CHANGE_MARK)) return { text: raw, skinId: null };
  let skinId = null;
  const pattern = new RegExp(`[\\[【]\\s*${SKIN_CHANGE_MARK}\\s*[:：]\\s*([^\\]】]+?)\\s*[\\]】]`, "g");
  const text2 = raw.replace(pattern, (_all, id) => {
    if (!skinId) {
      const value = String(id ?? "").trim().split(/\s+/)[0] ?? "";
      if (bubbleSkinById(value)) skinId = value;
    }
    return "";
  });
  // 剩下的零碎标记（写错形状、只写了一半）也清掉，别留在气泡里。
  const stray = new RegExp(`[\\[【]\\s*${SKIN_CHANGE_MARK}[^\\]】]*[\\]】]?`, "g");
  return { text: text2.replace(stray, "").replace(/\n{3,}/g, "\n\n").trim(), skinId };
}

/** 记一笔自主换装。账本只追加，不覆盖历史里的其他字段。 */
export function noteSelfSkinChange(changeBook, { from = null, to, moodId = null, valence = null, now = new Date() } = {}) {
  const book = readSkinChangeBook(changeBook);
  const at = (now instanceof Date ? now : new Date(now)).toISOString();
  return {
    ...book,
    lastSelfAt: at,
    recent: [...book.recent, { at, from, to, moodId, valence }].slice(-RECENT_KEEP),
  };
}

/** 记下「她现在用的是哪一套」，变化的时候同时记一笔时间；没变就一个字不动。 */
export function noteHerSkin(changeBook, { skin = null, now = new Date() } = {}) {
  const book = readSkinChangeBook(changeBook);
  if (!skin || !bubbleSkinById(skin)) return book;
  const at = (now instanceof Date ? now : new Date(now)).toISOString();
  if (book.hers.skin === skin) return book;
  return { ...book, hers: { skin, at, changedAt: at } };
}

/**
 * 她是不是最近换了气泡。
 *
 * 换装本身一次性就完成了，但「她换了」这件事得在语境里活几天：
 * 只给一轮机会的话，恰恰容易撞在它不想提话的那一轮，之后就永远错过了。
 * 所以记一个 changedAt，三天内每条都看得到，提不提由它自己。
 */
export function herSkinJustChanged(changeBook, { now = new Date() } = {}) {
  const book = readSkinChangeBook(changeBook);
  const at = Date.parse(book.hers.changedAt ?? "");
  if (!Number.isFinite(at)) return false;
  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
  return nowMs - at < HER_CHANGE_WINDOW_MS && nowMs >= at - 60_000;
}