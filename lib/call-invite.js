/**
 * lib/call-invite.js — ta 自己想打一通电话过来（2026-12-13）。
 *
 * 定下来的几条（她拍过板的，写在这里，不交给模型发挥）：
 *   · 开关由她决定，频率不进设置页：打多密交给性格和熟悉程度；
 *   · 共享池：开了主动消息的伙伴合计一天 2 通、一周 7 通，谁先想谁先打；
 *   · 两通之间至少隔 3 小时，通完电话也至少隔 3 小时；
 *   · 邀请挂着 3 分钟还能接，过了就是没接；同一时间只允许一通挂着；
 *   · 她挂了和没接是两回事，前者该降温，后者不算拒绝。
 *
 * 这个文件只管「该不该打」和「记到哪一步」，不碰模型、不碰消息。
 */

import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./persistence.js";
import { disclosureRatio, getStage } from "./relationship.js";
import { warmthOf } from "./warmth.js";

/** 邀请挂着还能接的时长。过了就当没接。 */
export const INVITE_TTL_MS = 3 * 60 * 1000;
/** 共享池：合计一天最多几通。 */
export const CALL_DAILY_CAP = 2;
/** 共享池：合计一周最多几通。 */
export const CALL_WEEKLY_CAP = 7;
/** 两通之间至少隔这么久（不管上一通接通了还是没接）。 */
export const CALL_MIN_GAP_MS = 3 * 60 * 60 * 1000;
/** 她挂断一次，这几天不再提。 */
export const REJECT_COOLDOWN_MS = 3 * 24 * 60 * 60 * 1000;
/** 连着挂断两次，一周不再提。 */
export const REJECT_STREAK_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

/** 各档位的基础把握：一次主动开口的机会里，改问「要不要打个电话」的概率。 */
export const CALL_BASE_CHANCE = Object.freeze({
  rare: 0.03,
  sometimes: 0.06,
  often: 0.1,
  clingy: 0.14,
});

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const short = (value, max) => String(value ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, max);

/** 本地日：YYYY-MM-DD。 */
export function dayOf(date = new Date()) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * 本地周：2026-W51。周一为界，跨年那周按所属年份算。
 */
export function weekOf(date = new Date()) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = (d.getDay() + 6) % 7; // 周一 = 0
  d.setDate(d.getDate() - day + 3); // 本周四：周四定归属年
  const year = d.getFullYear();
  const jan4 = new Date(year, 0, 4);
  const week1Monday = new Date(year, 0, 4 - ((jan4.getDay() + 6) % 7));
  const week = 1 + Math.round((d - week1Monday) / (7 * 86400000));
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/**
 * 这一次开口里，改问「要不要打个电话」的把握。
 *
 * 关系还没到第一级就返回 0：刚认识三天就打过来，那不是朋友是骚扰。
 * 熟悉起来之后，基础概率乘关系与性子两把尺子。
 */
export function callChance({ tier = "sometimes", relationship = null, personality = null } = {}) {
  if (getStage(relationship) < 1) return 0;
  const base = CALL_BASE_CHANCE[tier] ?? CALL_BASE_CHANCE.sometimes;
  const rel = 0.4 + 0.6 * clamp(disclosureRatio(relationship), 0, 1);
  return clamp(base * rel * warmthOf(personality), 0, 0.5);
}

/**
 * 此刻能不能打。
 *
 * @param {object} input
 * @param {Date}   input.now
 * @param {object} input.pool       共享池 { day, dayCount, week, weekCount, lastAt, lastResult }
 * @param {object} input.agent      这一位 { lastAt, lastResult, rejectStreak, cooldownUntil }
 * @param {boolean} input.pending   已经有一通挂着
 * @returns {{ok: boolean, reason: string}}
 */
export function decideCallInvite({ now = new Date(), pool = {}, agent = {}, pending = false, relationship = null } = {}) {
  if (pending) return { ok: false, reason: "pending" };
  if (getStage(relationship) < 1) return { ok: false, reason: "too-soon" };
  const today = dayOf(now);
  const week = weekOf(now);
  if (pool.day === today && Number(pool.dayCount ?? 0) >= CALL_DAILY_CAP) return { ok: false, reason: "daily-cap" };
  if (pool.week === week && Number(pool.weekCount ?? 0) >= CALL_WEEKLY_CAP) return { ok: false, reason: "weekly-cap" };
  const nowMs = new Date(now).getTime();
  const until = Date.parse(String(agent?.cooldownUntil ?? ""));
  if (Number.isFinite(until) && until > nowMs) return { ok: false, reason: "cooldown" };
  const poolLast = Date.parse(String(pool?.lastAt ?? ""));
  if (Number.isFinite(poolLast) && nowMs - poolLast < CALL_MIN_GAP_MS) return { ok: false, reason: "gap" };
  return { ok: true, reason: "ok" };
}

/** 连着挂断的时间窗：隔了这么多天再挂一次，就不算「连着两次」了。 */
export const REJECT_STREAK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** 上一次挂断到现在还在时间窗内？旧账没有 lastRejectAt 的，按还连着算。 */
function chainedRejectStreak(agent = {}, now = new Date()) {
  const last = Date.parse(String(agent?.lastRejectAt ?? ""));
  const recent = !Number.isFinite(last) || new Date(now).getTime() - last <= REJECT_STREAK_WINDOW_MS;
  return recent ? Math.max(0, Math.floor(Number(agent?.rejectStreak ?? 0))) : 0;
}

/** 挂断之后的降温：一次三天，连着两次一周。 */
export function cooldownAfterReject(agent = {}, now = new Date()) {
  const nowMs = new Date(now).getTime();
  const streak = chainedRejectStreak(agent, now) + 1;
  const span = streak >= 2 ? REJECT_STREAK_COOLDOWN_MS : REJECT_COOLDOWN_MS;
  return new Date(nowMs + span).toISOString();
}

const emptyEntry = () => ({ lastAt: "", lastResult: "", rejectStreak: 0, cooldownUntil: "", lastRejectAt: "" });

function normalizeEntry(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    lastAt: typeof src.lastAt === "string" ? src.lastAt : "",
    lastResult: ["accepted", "rejected", "missed"].includes(src.lastResult) ? src.lastResult : "",
    rejectStreak: Number.isFinite(Number(src.rejectStreak)) ? Math.max(0, Math.floor(Number(src.rejectStreak))) : 0,
    cooldownUntil: typeof src.cooldownUntil === "string" ? src.cooldownUntil : "",
    lastRejectAt: typeof src.lastRejectAt === "string" ? src.lastRejectAt : "",
  };
}

function normalizePool(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    day: typeof src.day === "string" ? src.day : "",
    dayCount: Number.isFinite(Number(src.dayCount)) ? Math.max(0, Math.floor(Number(src.dayCount))) : 0,
    week: typeof src.week === "string" ? src.week : "",
    weekCount: Number.isFinite(Number(src.weekCount)) ? Math.max(0, Math.floor(Number(src.weekCount))) : 0,
    lastAt: typeof src.lastAt === "string" ? src.lastAt : "",
    lastResult: ["accepted", "rejected", "missed"].includes(src.lastResult) ? src.lastResult : "",
  };
}

function normalizePending(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const agentId = short(src.agentId, 80);
  const token = short(src.token, 80);
  const at = typeof src.at === "string" ? src.at : "";
  if (!agentId || !token || !at) return null;
  // note 是 ta 拨出去时想说的那一句（2026-12-14）：聊天里不再落中间态，
  // 所以这一句只能挂在账上，接通时拿来当开场白的上下文。
  // 这一通是谁的口：auto = 后台巡检自己想打（吃共享池），manual = 她开口要的（不吃池）。
  return { agentId, token, at, note: short(src.note, 120), source: src.source === "manual" ? "manual" : "auto", expiresAt: new Date(Date.parse(at) + INVITE_TTL_MS).toISOString() };
}

const emptyBookShape = () => ({ pool: normalizePool({}), agents: {}, pending: null });

export function createCallInviteBook(dataDir) {
  const file = path.join(dataDir, "v2", "call-invite.json");
  const read = () => {
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      const agents = {};
      for (const [key, value] of Object.entries(raw?.agents ?? {})) agents[key] = normalizeEntry(value);
      return { pool: normalizePool(raw?.pool), agents, pending: normalizePending(raw?.pending) };
    } catch {
      return emptyBookShape();
    }
  };
  const write = (book) => {
    try { writeJsonAtomic(file, book); } catch { /* 记不上不该让这一通打不出去 */ }
    return book;
  };

  return {
    snapshot(agentId) {
      const book = read();
      return { pool: { ...book.pool }, agent: { ...(book.agents[String(agentId ?? "")] ?? emptyEntry()) }, pending: book.pending };
    },

    /** 现在挂着的那通（过期的算没有，但要交给 takeExpired 落账）。 */
    pending(now = new Date()) {
      const row = read().pending;
      if (!row) return null;
      return new Date(now).getTime() >= Date.parse(row.expiresAt) ? null : row;
    },

    /** 过期的邀请：取走并清掉，交给调用方落一条「没接」。 */
    takeExpired(now = new Date()) {
      const book = read();
      const row = book.pending;
      if (!row) return null;
      if (new Date(now).getTime() < Date.parse(row.expiresAt)) return null;
      book.pending = null;
      // 她开口要的那通不进共享池：过期只记在这一位头上，不动池子。
      if (row.source !== "manual") book.pool.lastResult = "missed";
      book.agents[row.agentId] = { ...normalizeEntry(book.agents[row.agentId]), lastResult: "missed" };
      write(book);
      return row;
    },

    /**
     * 真发出邀请才记账：没发成不该吃掉一次额度。
     *
     * countPool=false 是「她开口要的那通」：不扣日/周额度，也不刷新 3 小时间隔。
     * 已经有一通挂着时返回 null，不覆盖别人的邀请（2026-12-14 晚：tick 与手动拨号撞车会吞掉一通）。
     */
    begin(agentId, token, now = new Date(), note = "", { countPool = true, source = "auto" } = {}) {
      const key = String(agentId ?? "");
      const book = read();
      const nowMs = new Date(now).getTime();
      if (book.pending && nowMs < Date.parse(book.pending.expiresAt || "")) return null;
      const iso = new Date(now).toISOString();
      if (countPool) {
        const today = dayOf(now);
        const week = weekOf(now);
        book.pool = {
          ...book.pool,
          day: today,
          dayCount: book.pool.day === today ? book.pool.dayCount + 1 : 1,
          week,
          weekCount: book.pool.week === week ? book.pool.weekCount + 1 : 1,
          lastAt: iso,
          lastResult: "",
        };
      }
      book.pending = normalizePending({ agentId: key, token: String(token ?? ""), at: iso, note, source });
      book.agents[key] = { ...normalizeEntry(book.agents[key]), lastAt: iso, lastResult: "" };
      write(book);
      return { ...book.agents[key] };
    },

    /** 落结果：接听了、她挂了、没接。挂断要进降温，另外两种不进。 */
    settle(token, result, now = new Date()) {
      const book = read();
      const row = book.pending;
      if (!row || row.token !== String(token ?? "")) return null;
      const key = row.agentId;
      const value = ["accepted", "rejected", "missed"].includes(result) ? result : "missed";
      const iso = new Date(now).toISOString();
      const entry = normalizeEntry(book.agents[key]);
      // 她开口要的那通（manual）：她挂断不算「她拒了 ta 的好意」，不进后台的连挂/降温，也不占池。
      const manual = row.source === "manual";
      const next = {
        ...entry,
        lastAt: iso,
        lastResult: value,
        // 接听算聊过了，连挂清零；没接保持原值——「挂断、没接、又挂断」仍然连着。
        rejectStreak: value === "rejected" ? (manual ? entry.rejectStreak : chainedRejectStreak(entry, now) + 1)
          : value === "accepted" ? 0 : entry.rejectStreak,
        // 接听连旧冷却一起撤掉（2026-12-14 晚：以前只清 streak，挂过三天里接了也还哑着）。
        cooldownUntil: value === "rejected" && !manual ? cooldownAfterReject(entry, now)
          : value === "accepted" ? "" : entry.cooldownUntil,
        lastRejectAt: value === "rejected" && !manual ? iso : entry.lastRejectAt,
      };
      book.agents[key] = next;
      book.pending = null;
      if (!manual) {
        book.pool.lastAt = iso;
        book.pool.lastResult = value;
      }
      write(book);
      return { ...next };
    },
  };
}

/**
 * 问它自己想不想打的那一段材料。
 *
 * 给的是「此刻」和「你们最近聊到哪」，不给她的行为统计：
 * 频率已经由账本管着了，这里再塞一堆数据只会让它为了有理由而硬打。
 */
const INVITE_SYSTEM = [
  "你在想一件事：此刻要不要给她打个电话。",
  "不是任务，也不是每天必须交的功课。有个具体的由头可以打，忽然想听听她的声音、觉得好久没聊了，也可以打。",
  "硬要求：",
  "- 由头可以是：一件想跟她说的事、一句没接完的话、一个真想问她的问题、一件刚想到或刚遇到的事；也可以就是此刻想听她的声音，或惦记着好久没聊了。",
  "- 闲着没事、到点该联系、怕冷场才打，不算理由；说不清为什么想打就 call 写 false。",
  "- note 是挂在她屏幕上的那一句，短，像真的在电话那头开口，三十字以内；得让人看得出这通电话是来说什么的——可以直白说想听她的声音、好久没聊，也可以点一下那件事，别只写一句不咸不淡的招呼。",
  "- 不要写她的名字，不要提她的私事；聊过的内容别整段复述，点一下由头就够。",
  '严格输出 JSON：{"call":true,"note":"…"} 或 {"call":false,"note":""}。',
].join("\n");

export function callInviteSpec({ now = new Date(), lastTalkMinutes = null, lastUserLine = "", hourHint = "", recentLines = [] } = {}) {
  const clock = new Date(now);
  const hour = clock.getHours();
  const phase = hourHint || (hour < 6 ? "凌晨" : hour < 9 ? "清早" : hour < 12 ? "上午" : hour < 14 ? "中午"
    : hour < 18 ? "下午" : hour < 22 ? "晚上" : "深夜");
  const blocks = [`现在是${phase}，${hour} 点 ${String(clock.getMinutes()).padStart(2, "0")} 分。`];
  // 最近聊过的几句：给由头用的材料。没有由头它就该不打电话，不靠它现编。
  const recap = (Array.isArray(recentLines) ? recentLines : [])
    .map((line) => short(line, 120))
    .filter(Boolean)
    .slice(-8);
  const gap = lastTalkMinutes == null ? NaN : Number(lastTalkMinutes);
  if (Number.isFinite(gap) && gap >= 0) {
    const when = gap < 5 ? "几分钟前" : gap < 60 ? `${Math.round(gap)} 分钟前` : `${Math.round(gap / 60)} 小时前`;
    blocks.push(`你们最近一次说话是${when}。`);
    if (lastUserLine && !recap.length) blocks.push(`她那句是「${short(lastUserLine, 60)}」。`);
  }
  if (recap.length) blocks.push(`你们最近聊过的（旧在前）：\n${recap.join("\n")}`);
  blocks.push("此刻你想给她打个电话吗？不想就不打。");
  return { systemPrompt: INVITE_SYSTEM, userText: blocks.join("\n\n") };
}

/** 拆回包：只要一个是否打和那一句 note。 */
export function parseCallInviteReply(raw) {
  const text = String(raw ?? "").trim().replace(/^```(?:json)?\s*|```$/giu, "").trim();
  let row = null;
  try {
    row = JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try { row = JSON.parse(text.slice(start, end + 1)); } catch { row = null; }
    }
  }
  if (!row || typeof row !== "object" || row.call !== true) return { call: false, note: "" };
  return { call: true, note: short(row.note, 120) };
}
