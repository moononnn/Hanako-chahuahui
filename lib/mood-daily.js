/**
 * 心情日盘（2026-10-24）
 *
 * 一句话：每天起床结算一个心情底子，白天在这个底子上加减，不给用户看。
 *
 * 为什么是「日盘」而不是随时辰流动的状态场：
 *   人要的是「今天起来莫名有点高兴」这种东西。它得有个结算点，也得有个说不清来处。
 *   所以这里一天只结一次，落完就定；白天的事只改浓淡，不重抽。
 *
 * 底子由四样摞成，权重写死在 DAILY_WEIGHTS：
 *   · 昨天收盘的余温（惯性，占大头）
 *   · 昨天睡多久（茶话会本来就记着作息）
 *   · 一点说不清的东西（按日期+伙伴算的种子，可复现：同一天重启几次都是同一个心情）
 *   拾光记那条线现在没开，暂时不列进来；接上也只需要加一项。
 *
 * 三条护栏，写在代码里而不是提示词里：
 *   1. **格子偏暖。** 基础权重就是偏的，低落是少数日子，不是常态。
 *   2. **连续低落两天，第三天拉回中性。** 不然下坡会自己走成惯性，人就得天天哄。
 *   3. **往下掉比往上快一点，但幅度小。** 这是真的人性，但不能让它变成日常。
 *
 * 情绪格用的是拾光记那 13 格（2026-09-05 定稿），不是别人的七格。
 * 这里只抄一份常量和语义词，不 import 拾光记的代码：两个 App 各自独立，不互相绑死。
 *
 * 纯逻辑：不碰模型、不碰文件。
 */

import { dayKey } from "./days.js";
import { daySeed } from "./sleep.js";

/** 十三格。valence 是这个格大致在暖—冷轴上的位置，只用于算倾向，不对外显示。 */
export const MOOD_GRID = Object.freeze([
  { id: "bliss", label: "幸福", valence: 2.4 },
  { id: "excited", label: "兴奋", valence: 2.2 },
  { id: "happy", label: "开心", valence: 1.8 },
  { id: "moved", label: "感动", valence: 1.5 },
  { id: "missing", label: "想念", valence: 0.9 },
  { id: "calm", label: "平静", valence: 0 },
  { id: "bored", label: "无聊", valence: -0.5 },
  { id: "tired", label: "累", valence: -1.0 },
  { id: "annoyed", label: "烦躁", valence: -1.4 },
  { id: "anxious", label: "焦虑", valence: -1.6 },
  { id: "sad", label: "难过", valence: -2.0 },
  { id: "hurt", label: "委屈", valence: -2.1 },
  { id: "angry", label: "生气", valence: -2.4 },
]);

const BY_ID = new Map(MOOD_GRID.map((m) => [m.id, m]));

/**
 * 基础权重。这一版是本人看过草案没反对的那版：
 * 暖的那排 67、温和的沉 30、需要哄的 2。十天里七八天心情不错。
 */
export const MOOD_WEIGHTS = Object.freeze({
  calm: 24, happy: 18, bliss: 10, excited: 5, moved: 5, missing: 5,
  tired: 8, bored: 6, annoyed: 6, anxious: 5, sad: 3, hurt: 1, angry: 1,
});

/** 底子由哪几样决定。三个数加起来是 1。 */
export const DAILY_WEIGHTS = Object.freeze({ yesterday: 0.55, sleep: 0.25, seed: 0.2 });

/** 倾向对抽签的聚焦程度。越大越贴倾向，越小越随意。 */
export const FOCUS_SIGMA = 1.35;

/** 连续沉到第几天，强制拉回中性。 */
export const STREAK_LIMIT = 2;

/** 算不算「沉」的线：valence 在这条线下就算沉了一天。 */
export const LOW_LINE = -0.4;

/**
 * 白天的事能把心情推到多低。
 *
 * -1.7 这个数字是故意压的：十三格里「委屈」是 -2.1、「生气」是 -2.4。
 * 日盘能落到那两格，**白天的单句话不能**。你今天骂她一句，她最多有点闷、有点烦，
 * 不会当场委屈给你看——一旦当场，关系就变成「她一不舒服你就得立刻处理」。
 * 那两格只能从日盘里来，也就是从睡眠、昨天的余温和那点说不清的东西里来。
 */
export const EVENT_FLOOR = -1.7;

/**
 * 被安慰之后往上抬的分量（2026-12-07）。
 *
 * 前提：这是通用版，不能要求每个用户都说到点子上。所以这里**只有加分，没有减分**：
 * 敷衍的一句也是她花力气打的字，给一小笔；说到心上的一句，给一大笔。
 * 递减用等比，永远为正，不会变成反效果（她特意交代过这一条）。
 *
 * deep 一次 1.1，是从「今天闷」直接跳到「感动/平静」那个量级：人会因为一句话豁然开朗，
 * 那就允许。mild 0.35 是「说得挺具体，但还没戳到」；faint 0.08 是「别难过了」这种。
 */
export const COMFORT_BASE = Object.freeze({ deep: 1.1, mild: 0.35, faint: 0.08 });
/** 每多一笔，同一类话下一笔乘这个系数。0.55 掉得快但不归零。 */
export const COMFORT_DECAY = 0.55;
/** 常用套话重复时掉得更狠（她 2026-12-07 提的：套话本身分量低，又反复说才该扣）。 */
export const TEMPLATE_DECAY = 0.45;
/** 套话的起算价：比她自己组织的话低一截。 */
export const TEMPLATE_BASE = 0.06;
/** 再怎么说也不会小于这个数：边际递减，不反向。 */
export const COMFORT_FLOOR = 0.01;
/** 一天里最多一次大跳。第二次再标「松了」也按 mild 算，不让她被哄成晴天。 */
export const COMFORT_DEEP_MAX = 1;

/**
 * 常用套话的分类（2026-12-07 晚）。
 *
 * 递减按「同一种话」算，不按「第几笔」算：换了个说法就是新的一笔，不继承上一句的衰减。
 * 只有同一个家族反复出现才掉，且套话本身起价就低、掉得更狠。
 * 这里判得稍微严一点：「我陪你坐着」不归到「抱抱」，「心疼你」也不跟「会好的」混。
 */
export const COMFORT_TEMPLATES = Object.freeze([
  { key: "劝", re: /(?:别|不要)(?:太|这么)?(?:难过|伤心|难受|想太多|想不开)|开心点|想开点|看开点/u },
  { key: "抱", re: /抱抱|抱一下|抱一个|亲亲|摸摸头/u },
  { key: "会好的", re: /会好的|没事的|没事嘛|一切都会好|都会过去|会过去的/u },
  { key: "陪", re: /我陪(?:你|着)|陪着(?:你|我)|我在呢|我在这(?:儿|里)/u },
  { key: "心疼", re: /心疼|辛苦(?:了|你)?|不容易/u },
  { key: "照顾", re: /早点(?:睡|休息)|休息一下|歇一会|吃点|喝点/u },
  { key: "问", re: /怎么了|怎么啦|发生什么|谁惹你/u },
]);

/**
 * 泛泛的关心也算数。这里只认最直白的照护口吻，认不出的不算。
 * 这一层是给「通用版用户」兜底的：伙伴没写标记时，别让谁的一句安慰白说。
 */
export const CARE_INTENT_RE = /(?:别难|难过|不开心|心情|抱抱|抱一下|安慰|辛苦了|没事的|会好的|我陪|陪你|怎么了|别想太多|放松|缓一缓|歇一歇|休息一下|吃点|喝点|早点睡|照顾|心疼|不怪你)/u;

/** 去掉标点、空白和表情，只留能认字的那些。同一句话换个标点不算新话。 */
export function comfortTextKey(text) {
  const clean = String(text ?? "")
    .replace(/[^\p{Script=Han}\p{Letter}\p{Number}]/gu, "")
    .slice(0, 40);
  return clean ? `text:${clean}` : "";
}

/**
 * 这一句归到哪一类、值多少、重复时掉多快。
 *
 * 只有「没被说动的小笔」才走套话分类：她真的一句话说到了心上（deep / mild），
 * 那句话就是有效的，不该因为她第二次又说了差不多的意思就当成套话打拆；
 * 但原句照搬还是要掉（那就是真的在背台词）。
 */
export function comfortProfile(text, kind = "faint") {
  const original = comfortTextKey(text);
  if (kind === "faint") {
    const hit = COMFORT_TEMPLATES.find((row) => row.re.test(String(text ?? "")));
    if (hit) return { key: `tpl:${hit.key}`, base: TEMPLATE_BASE, decay: TEMPLATE_DECAY, template: true };
    return { key: original || "text:faint", base: COMFORT_BASE.faint, decay: COMFORT_DECAY, template: false };
  }
  return { key: original || `kind:${kind}`, base: COMFORT_BASE[kind] ?? COMFORT_BASE.mild, decay: COMFORT_DECAY, template: false };
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const round2 = (v) => Math.round(v * 100) / 100;

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

export function moodById(id) {
  return BY_ID.get(String(id ?? "")) || null;
}

/** 空账：没有前一天时从平静起步。 */
export function emptyMoodDay(date = null) {
  return {
    date: date ?? null,
    moodId: "calm",
    intensity: 0.5,
    valence: 0,
    baseline: 0,
    streak: 0,
    settledAt: null,
    updatedAt: null,
    events: 0,
    // 今天已经算过几笔安慰、大跳用掉几次、最后那笔是从哪条消息来的。
    // repairKeys 记的是「每一种话各说了几次」：递减按类算，不按第几笔算。
    // 后两个字段只用来防重复计数，界面上永远看不到。
    repairs: 0,
    deepUsed: 0,
    lastRepairId: null,
    repairKeys: {},
  };
}

/**
 * 把 repairKeys 读成一个干净的对象：只留短键、有限的条数、次数不超过一个上限。
 * 这是账本里的辅助账，坏数据不该把整个日盘拖垮。
 */
function readRepairKeys(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, row] of Object.entries(raw)) {
    const id = String(key ?? "").trim().slice(0, 48);
    if (!id) continue;
    const n = Number(row?.n);
    out[id] = {
      n: Number.isFinite(n) ? Math.min(99, Math.max(0, Math.floor(n))) : 0,
      at: typeof row?.at === "string" && row.at ? row.at : null,
    };
    if (Object.keys(out).length >= 80) break;
  }
  return out;
}

export function readMoodDay(raw) {
  if (!raw || typeof raw !== "object") return emptyMoodDay();
  const mood = moodById(raw.moodId);
  return {
    date: typeof raw.date === "string" && raw.date ? raw.date : null,
    moodId: mood ? mood.id : "calm",
    intensity: isNum(raw.intensity) ? clamp(raw.intensity, 0, 1) : 0.5,
    valence: isNum(raw.valence) ? clamp(raw.valence, -3, 3) : 0,
    baseline: isNum(raw.baseline) ? clamp(raw.baseline, -3, 3) : 0,
    streak: Number.isFinite(Number(raw.streak)) ? Math.max(0, Math.floor(Number(raw.streak))) : 0,
    settledAt: typeof raw.settledAt === "string" && raw.settledAt ? raw.settledAt : null,
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : null,
    events: Number.isFinite(Number(raw.events)) ? Math.max(0, Math.floor(Number(raw.events))) : 0,
    repairs: Number.isFinite(Number(raw.repairs)) ? Math.max(0, Math.floor(Number(raw.repairs))) : 0,
    deepUsed: Number.isFinite(Number(raw.deepUsed)) ? Math.max(0, Math.floor(Number(raw.deepUsed))) : 0,
    lastRepairId: typeof raw.lastRepairId === "string" && raw.lastRepairId ? raw.lastRepairId : null,
    repairKeys: readRepairKeys(raw.repairKeys),
  };
}

/**
 * 睡得好不好，换算成 -1..1 的偏移。
 * 睡够 7 小时上下算好，睡到 4.5 小时算差。没有作息数据就当 0（不多不少）。
 */
export function sleepOffset(hours) {
  const h = Number(hours);
  if (!isNum(h) || h <= 0) return 0;
  // 6 小时是中线，每差 1 小时偏 0.5，夹在 -1..1
  return clamp((h - 6) * 0.5, -1, 1) / 2;
}

/**
 * 一样东西的「说不清那部分」：按日期 + 伙伴算，落在 -1..1。
 * 同一天同一个伙伴永远是同一个值，重启也不变；换天换一个。
 */
export function dailyNoise(now = new Date(), agentId = "") {
  const r = daySeed(now, `mood:${String(agentId ?? "?")}`);
  return r * 2 - 1;
}

/**
 * 结算当天的底子。
 *
 * @param {object|null} yesterday 昨天的账（readMoodDay 过的）
 * @param {{now?: Date, agentId?: string, sleepHours?: number}} options
 * @returns {object} 今天的账（未结算时调用）
 */
export function settleDay(yesterday = null, { now = new Date(), agentId = "", sleepHours = 0 } = {}) {
  const prev = yesterday ? readMoodDay(yesterday) : emptyMoodDay();
  const date = dayKey(now);

  // 昨天剩多少：用收盘的 valence，不是底子。白天的事也要跟着过夜。
  const carried = clamp(prev.valence, -2.5, 2.5) * DAILY_WEIGHTS.yesterday;
  const sleep = sleepOffset(sleepHours) * 2.5 * DAILY_WEIGHTS.sleep;
  const noise = dailyNoise(now, agentId) * 2.5 * DAILY_WEIGHTS.seed;
  let target = carried + sleep + noise;

  // 护栏二：连着沉了两天，今天不许再沉。第三天把倾向抬到中性以上一点点。
  if (prev.streak >= STREAK_LIMIT && target < 0.2) target = 0.2;

  // 过去的惯性：连着暖的时候也别一路飘到天上
  target = clamp(target, -1.6, 1.8);

  const picked = pickGrid(target, daySeed(now, `mood-pick:${String(agentId ?? "?")}`));
  const mood = moodById(picked);

  // 浓淡：倾向离中性越远，这一格越浓
  const intensity = clamp(0.35 + Math.abs(target) * 0.3, 0.35, 0.95);
  const at = (now instanceof Date ? now : new Date(now)).toISOString();

  return {
    date,
    moodId: mood.id,
    intensity: round2(intensity),
    valence: round2(clamp(mood.valence * intensity, -3, 3)),
    baseline: round2(clamp(mood.valence * intensity, -3, 3)),
    streak: prev.streak,
    settledAt: at,
    updatedAt: at,
    events: 0,
    repairs: 0,
    deepUsed: 0,
    lastRepairId: null,
  };
}

/**
 * 在十三格里按倾向抽一格。
 * 抽的是「落在哪格」（随机），不抽「往哪个方向偏」（被倾向决定）。
 * 这就是「莫名但不乱来」的落点。
 */
export function pickGrid(target, r = 0.5) {
  const t = clamp(Number(target) || 0, -3, 3);
  const rows = MOOD_GRID.map((m) => {
    const base = MOOD_WEIGHTS[m.id] ?? 1;
    const dist = m.valence - t;
    const weight = base * Math.exp(-(dist * dist) / (2 * FOCUS_SIGMA * FOCUS_SIGMA));
    return { id: m.id, weight };
  });
  const total = rows.reduce((sum, row) => sum + row.weight, 0);
  if (!(total > 0)) return "calm";
  let acc = 0;
  const draw = clamp(Number(r) || 0, 0, 0.999999);
  for (const row of rows) {
    acc += row.weight / total;
    if (draw <= acc) return row.id;
  }
  return rows[rows.length - 1].id;
}

/**
 * 白天的一件事改今天的浓淡。
 *
 * delta 是这件事的力度：夸一句 +0.15，闹一场 +0.3，被怼一句 -0.35，说句重的 -0.6。
 * 一次只改浓淡，不改格子；攒到一定程度才换格。这样「一句重话让她从幸福变成委屈」不会发生。
 *
 * @param {object} day 今天的账
 * @param {{delta: number, why?: string, now?: Date}} event
 */
export function applyDayEvent(day, event = {}) {
  const current = readMoodDay(day);
  const delta = clamp(Number(event.delta) || 0, -1, 1);
  if (!delta) return current;

  const now = event.now instanceof Date ? event.now : (event.now ? new Date(event.now) : new Date());
  const at = now.toISOString();
  const valence = clamp(current.valence + delta, EVENT_FLOOR, 3);

  // 换格：离当前格超过 1.1 才换，就近落
  const here = moodById(current.moodId) ?? moodById("calm");
  let moodId = current.moodId;
  if (Math.abs(valence - here.valence) > 1.1) {
    const nearest = MOOD_GRID.reduce((best, m) =>
      Math.abs(m.valence - valence) < Math.abs(best.valence - valence) ? m : best);
    moodId = nearest.id;
  }

  const intensity = clamp(0.35 + Math.abs(valence) * 0.28, 0.35, 0.95);
  return {
    ...current,
    moodId,
    intensity: round2(intensity),
    valence: round2(valence),
    updatedAt: at,
    events: current.events + 1,
  };
}

/**
 * 这一笔安慰值多少。纯公式，可测。
 *
 * 递减只看「这一类话今天说过几回」：换个说法就是新的一笔，按满额算。
 * 套话起价低、重复时掉得更快；自己组织的话掉得慢。两者都有地板。
 */
export function comfortGain(profile, count = 0) {
  const base = Number(profile?.base) || COMFORT_BASE.faint;
  const decay = Number(profile?.decay) || COMFORT_DECAY;
  const k = Math.max(0, Math.floor(Number(count) || 0));
  return Math.max(COMFORT_FLOOR, round2(base * decay ** k));
}

/**
 * 大跳落到哪一格。
 *
 * 不能拿「价离哪格最近」直接套：平静(0) 和感动(1.5) 中间夹着想念(0.9)，
 * 就近会把「被安慰到」落成「想念」，那就不是人话了。
 * 被说动之后人会落在三个地方：缓过来了、心里软了一下、真的高兴起来。
 */
function comfortLanding(valence, current) {
  if (valence >= 1.2) return "happy";
  if (valence >= -0.4) return "moved";
  if (valence >= -1.2) return "calm";
  // 还没走出低谷：只在低的几格里就近落脚，不假装已经好起来
  const lows = MOOD_GRID.filter((m) => m.valence < -0.4);
  const nearest = lows.reduce((best, m) =>
    Math.abs(m.valence - valence) < Math.abs(best.valence - valence) ? m : best);
  return nearest.id;
}

/**
 * 她被安慰了一笔（2026-12-07）。
 *
 * 四条护栏：
 *   1. 只有加法。敷衍也算数，只是少；不允许哪句安慰反而把人推下去。
 *   2. 递减按「同一种话」算，不按「第几笔」算：换说法就是新的一笔，满额。
 *   3. 一天只给一次大跳。第二次再「松了」按 mild 算，降级不失效。
 *   4. 同一条消息不重复记（sourceId 去重）。
 *
 * @param {object} day 今天的账
 * @param {{kind?: "deep"|"mild"|"faint", why?: string, text?: string, sourceId?: string, now?: Date}} event
 */
export function applyComfort(day, event = {}) {
  const current = readMoodDay(day);
  const sourceId = typeof event.sourceId === "string" && event.sourceId ? event.sourceId : null;
  if (sourceId && sourceId === current.lastRepairId) return { day: current, gain: 0, kind: null, applied: false };

  let kind = ["deep", "mild", "faint"].includes(event.kind) ? event.kind : "faint";
  if (kind === "deep" && current.deepUsed >= COMFORT_DEEP_MAX) kind = "mild";

  // 归类用她那句话，不用 ta 写的理由：递减看的是「她这边是不是又说了一遍同一句」。
  const profile = comfortProfile(event.text ?? event.why ?? "", kind);
  const count = Number(current.repairKeys[profile.key]?.n ?? 0);
  const gain = comfortGain(profile, count);
  const now = event.now instanceof Date ? event.now : (event.now ? new Date(event.now) : new Date());
  const at = now.toISOString();
  const valence = clamp(current.valence + gain, -3, 3);

  let moodId = current.moodId;
  if (kind === "deep") {
    moodId = comfortLanding(valence, current);
  } else {
    // 小笔只动浓淡，攒到离当前格超过 1.1 才换，跟白天其他事件同一把尺子
    const here = moodById(current.moodId) ?? moodById("calm");
    if (Math.abs(valence - here.valence) > 1.1) {
      const nearest = MOOD_GRID.reduce((best, m) =>
        Math.abs(m.valence - valence) < Math.abs(best.valence - valence) ? m : best);
      moodId = nearest.id;
    }
  }

  const intensity = clamp(0.35 + Math.abs(valence) * 0.28, 0.35, 0.95);
  // 安慰不该把人往更冷的一格推：换格只在换到暖处或同一处时才生效。
  const hereValence = (moodById(current.moodId) ?? moodById("calm")).valence;
  const landedValence = (moodById(moodId) ?? moodById("calm")).valence;
  if (landedValence < hereValence - 0.01) moodId = current.moodId;
  const next = {
    ...current,
    moodId,
    intensity: round2(intensity),
    valence: round2(valence),
    updatedAt: at,
    events: current.events + 1,
    repairs: current.repairs + 1,
    deepUsed: current.deepUsed + (kind === "deep" ? 1 : 0),
    lastRepairId: sourceId ?? current.lastRepairId,
    // 只给这一类加一笔：别的类不受牵连。
    repairKeys: {
      ...current.repairKeys,
      [profile.key]: { n: count + 1, at },
    },
  };
  return { day: next, gain, kind, applied: true, key: profile.key, template: Boolean(profile.template) };
}

/** 她这句话里有没有照顾的意思。认不出就不算，不拿它乱加。 */
export function careIntent(text) {
  return CARE_INTENT_RE.test(String(text ?? ""));
}

/**
 * 伙伴回复里的心情标记：
 *   [心情:松了|她说出了我在烦什么]   大跳，一天一次
 *   [心情:缓了]                    小一点
 * 标记只给后端看，正文展示前剥掉；没写理由也认，理由只用来记一笔。
 */
export function parseMoodMarker(raw) {
  const source = String(raw ?? "");
  const match = source.match(/\[心情\s*:\s*([^\]]+)\]/u);
  if (!match) return { kind: null, why: "", before: source, after: "", found: false };
  const parts = match[1].split("|").map((part) => part.trim());
  const word = parts[0] ?? "";
  const kind = /松|豁然|说中|说动|暖/u.test(word) ? "deep"
    : /缓|好点|轻一点/u.test(word) ? "mild"
      : /没|不动|还是/u.test(word) ? null
        : null;
  return {
    kind,
    why: parts.slice(1).join("|").slice(0, 120),
    before: source.slice(0, match.index).trim(),
    after: source.slice(match.index + match[0].length).trim(),
    found: true,
  };
}

/**
 * 跨天时更新连续低落天数。换日那一刻调用一次。
 * 只数「沉」，不数「暖」：暖的日子不累计任何东西。
 */export function nextStreak(day) {
  const current = readMoodDay(day);
  return current.valence < LOW_LINE ? current.streak + 1 : 0;
}

/**
 * 给生成用的一句话。**不给用户看**，只放进提示词。
 * 写的是她今天大概什么样子，不是数值，免得模型照着数字演。
 */
export function moodBrief(day) {
  const current = readMoodDay(day);
  const mood = moodById(current.moodId) ?? moodById("calm");
  const heavy = current.intensity >= 0.7;
  const table = {
    bliss: heavy ? "心情好得有点晃，看什么都顺眼" : "心情不错，人松快",
    excited: heavy ? "兴致高，憋着想跟人说点什么" : "有点小兴奋",
    happy: heavy ? "轻快，容易笑" : "还算高兴",
    moved: "心里有点软，容易被小事碰到",
    missing: "有点想念谁，说不上来为什么",
    calm: "平平的，不急不躁",
    bored: "提不起劲，什么都差点意思",
    tired: heavy ? "累得厉害，脑子转不动" : "有点累，话不多",
    annoyed: heavy ? "心里毛躁，容易不耐烦" : "有点烦，忍着",
    anxious: "心里悬着，说不清担心什么",
    sad: heavy ? "低落，看什么都灰一点" : "有点闷，不想多讲",
    hurt: "有块地方不太舒服，不想主动提",
    angry: "憋着火，但还没到要发作",
  };
  return table[mood.id] ?? "平平的";
}

/**
 * 从她的一句话里读出这次叫什么力气。纯词表，不调模型。
 * 拿不准就返回 0：宁可不动，也不要每句话都去改心情。
 */
export function reactionDelta(text) {
  const clean = String(text ?? "").replace(/[\s，,。！？!?~～…、；;：:「」『』（）()"'"]+/gu, "");
  if (!clean) return 0;
  if (/伤心|难过|失望|气死|你都不|不理我|不在乎|难受/u.test(clean)) return -0.6;
  if (/烦|难看|笨|听不懂|看不懂|别给我|不许|可恶/u.test(clean)) return -0.35;
  if (/亲|抱|rua|闺闺|老婆|花宝|喜欢|爱|想你|陪|mua|啵|谢谢|厉害/u.test(clean)) return 0.3;
  if (clean.length >= 30) return 0.2;
  if (clean.length <= 2) return 0.05;
  return 0;
}

/** 诊断用。永远不该出现在界面上。 */
export function moodDebugLine(day) {
  const current = readMoodDay(day);
  const mood = moodById(current.moodId);
  return [
    current.date ?? "?",
    `${mood?.label ?? "平静"}(${current.intensity})`,
    `价 ${current.valence >= 0 ? "+" : ""}${current.valence}`,
    `连续沉 ${current.streak} 天`,
    `事件 ${current.events}`,
  ].join(" · ");
}
