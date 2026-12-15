/**
 * lib/together-invite.js — ta 自己想起来邀她听歌（2026-12-04）。
 *
 * 来处：她说得对——邀不邀不该挂在「她正在不在听歌」上。
 * 真人想起一首歌要人听，跟对面是不是刚好戴着耳机没关系：
 * 可能是刚聊完什么、可能是这个点、也可能就是自己听了觉得好。
 *
 * 原先两条路都绑在她的动作上：
 *   · 聊天里的工具，只在她这轮提到「听、歌、音乐」时才交给 ta；
 *   · 放歌时那次搭话，前提是她那边正在放。
 * 所以她一整天不说话、或者不说话只听别的，ta 就没有开口的由头。
 *
 * 这个文件只做两件事：**该不该开口**（纯逻辑 + 一本小账），
 * 以及**问 ta 想不想开口**（一次很轻的模型调用）。
 * 怎么发走 listen-together-core 的 invite，规则只有那一处。
 *
 * 几条克制：
 *   · 4 小时内最多一次，一天两次封顶（2026-12-14 改：原来 20 小时 + 一天一次，
 *     等于天天最多一次而且得卡在同一时刻，她一次都没接到过）；
 *   · 已经有一场挂着（等她回话 / 已经在听）就不邀；
 *   · 她正在放歌时不走这条（那条由 ta 凑过去一起听，2026-12-14）；
 *   · 邀过的那首短时间里不重复（不然每次都是同一首）；
 *   · 每轮巡检先掂一把概率，命中了才去问 ta（2026-12-14）：五分钟问一次、
 *     一天问几百次，它很快就腻成了「不邀」的惯性。
 */

import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./persistence.js";
import { disclosureRatio } from "./relationship.js";
import { TOGETHER_INVITE_TTL_MS } from './listen-together-core.js';
import { warmthOf } from "./warmth.js";

/** 两次主动邀之间至少隔这么久。 */
export const INVITE_GAP_MS = 4 * 60 * 60 * 1000;
/** 一天最多主动邀几次。 */
export const INVITE_DAILY_CAP = 2;
/** 邀出去多久没回音就当这场算了。挂着一条没人应的邀请，面板上会一直写「等 ta 回话」。 */
export const INVITE_TTL_MS = TOGETHER_INVITE_TTL_MS;
/** 记最近邀过哪几首。 */
export const INVITE_TRACK_KEEP = 20;
/** 没回音后按时间事件选一次跟进的等待线。 */
export const FOLLOWUP_TIME_MS = 10 * 60 * 1000;
/** 换了歌之后至少放一会儿再跟进，别贴着邀请卡马上又冒一句。 */
export const FOLLOWUP_TRACK_CHANGE_MIN_MS = 5 * 60 * 1000;
/** 记最近处理过哪几场的跟进（发了或选择沉默都算一次）。 */
export const FOLLOWUP_KEEP = 20;

/**
 * 每轮巡检改问「要不要邀」的把握（2026-12-14）。
 * 五分钟一轮、一天几百轮，全问一遍的话它很快就腻成了「不邀」的惯性。
 */
export const TOGETHER_CHANCE_BASE = Object.freeze({
  rare: 0.02,
  sometimes: 0.05,
  often: 0.09,
  clingy: 0.13,
});

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** 这一轮要不要花一次模型调用去问 ta。跟来电那个把握一个道理。 */
export function togetherInviteChance({ tier = "sometimes", relationship = null, personality = null } = {}) {
  const base = TOGETHER_CHANCE_BASE[tier] ?? TOGETHER_CHANCE_BASE.sometimes;
  const rel = 0.5 + 0.5 * clamp(disclosureRatio(relationship), 0, 1);
  return clamp(base * rel * warmthOf(personality), 0, 0.4);
}

const fileOf = (dataDir) => path.join(dataDir, "v2", "together-invite.json");

const short = (value, max) => String(value ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, max);

/**
 * 把性格压成很短一段，只给「怎么写那一句」的轻量调用作口吻参考。
 * 不把整份人格、记忆或爱好塞进规划请求里。
 */
export function togetherPersonaBrief(personality, palette = null) {
  // 与聊天共用优先级：先取亲手定的自画像及启用项，没有才用旧性格。
  const portrait = palette?.portrait?.find(row => row?.text)?.text;
  const traits = palette?.derivatives?.filter(row => row?.on && row.text).slice(0, 3).map(row => row.text) ?? [];
  const brief = [short(portrait, 55), ...traits.map(t => short(t, 28))].filter(Boolean).join("；");
  if (brief) return short(brief, 120);
  const src = personality && typeof personality === "object" ? personality : null;
  if (!src) return "";
  const tags = [];
  const signals = [];
  const push = (list, value, max) => {
    const text = short(value, max);
    if (text && !list.includes(text)) list.push(text);
  };
  for (const layer of [src.surface, src.inner]) {
    if (!layer || typeof layer !== "object") continue;
    const layerTags = Array.isArray(layer.tags) ? layer.tags : (layer.tag ? [layer.tag] : []);
    for (const tag of layerTags) push(tags, tag, 16);
    for (const signal of (Array.isArray(layer.signals) ? layer.signals : [])) push(signals, signal, 28);
  }
  for (const tag of (Array.isArray(src.tags) ? src.tags : [])) push(tags, tag, 16);
  if (src.summary) push(signals, src.summary, 48);
  const parts = [];
  if (tags.length) parts.push(tags.slice(0, 4).join("、"));
  if (signals.length) parts.push(signals.slice(0, 3).join("；"));
  return short(parts.join("；"), 120);
}

/** 本地日：一天从 0 点算。 */
export function dayOf(date = new Date()) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * 此刻该不该问 ta「想不想邀她听一首」。
 *
 * 注意这里判的是「要不要花一次模型调用去问」，不是「邀不邀」。
 * 邀不邀最后仍由 ta 自己说，这里只把明显不该开口的时段挡掉。
 */
export function decideTogetherInvite({
  together = null,
  playing = false,
  lastAt = "",
  day = "",
  todayCount = 0,
  now = new Date(),
} = {}) {
  if (together && (together.state === "invited" || together.state === "joined" || together.state === "asked")) {
    return { ok: false, reason: "together" };
  }
  // 她正在放歌：那条路由「放歌时搭一句」处理，别两头同时开口。
  if (playing) return { ok: false, reason: "her-listening" };
  const nowMs = new Date(now).getTime();
  if (dayOf(now) === String(day ?? "") && todayCount >= INVITE_DAILY_CAP) {
    return { ok: false, reason: "daily-cap" };
  }
  if (lastAt && nowMs - Number(new Date(lastAt)) < INVITE_GAP_MS) {
    return { ok: false, reason: "cooldown" };
  }
  return { ok: true };
}

const SYSTEM = [
  "你在想一件事：此刻要不要让她听你正在放的那首。",
  "不是任务，也不是每天必须交的功课。真想起、真的想让她听到，才开口。",
  "硬要求：",
  "- 邀出去的就是你此刻正在放的那首，不用挑、也挑不了；",
  "- note 是你开口会说的那一句，像平时说话，具体到这天的这个时刻；不要写「分享一首好听的歌」这种。",
  "- 不想邀就把 invite 写成 false，note 留空。宁可这次不开口，也别为了有话说硬开口。",
  "- 不要出现她的名字、私事，也不要复述你们聊过的内容。",
  '严格输出 JSON：{"invite":true,"note":"…"} 或 {"invite":false,"note":""}。',
].join("\n");

/**
 * 问 ta 想不想邀的那段材料。
 *
 * 给的是「此刻」和「ta 手上有什么」，不给她的行为数据——
 * 她刚说了什么另有一套注入，这里塞进来只会让它为了接话而挑歌。
 */
export function togetherInviteSpec({ partnerName = "", currentTrack = null, now = new Date(), lastTalkMinutes = null, lastUserLine = "", personalityText = "" } = {}) {
  const clock = new Date(now);
  const hour = clock.getHours();
  const phase = hour < 6 ? "凌晨" : hour < 9 ? "清早" : hour < 12 ? "上午" : hour < 14 ? "中午"
    : hour < 18 ? "下午" : hour < 22 ? "晚上" : "深夜";
  const blocks = [`现在是${phase}，${hour} 点 ${String(clock.getMinutes()).padStart(2, "0")} 分。`];
  const persona = short(personalityText, 120);
  if (persona) blocks.push(`你的性子（只作口吻参考，不用说出来）：${persona}。`);

  const title = short(currentTrack?.title, 40);
  if (title) {
    const who = short(currentTrack?.artists, 20);
    blocks.push(`你此刻正在放的是《${title}》${who ? ` - ${who}` : ""}。真邀出去，她听到的就是这一首。`);
  } else {
    blocks.push("你这会儿没在放歌；这种情况不用考虑邀。");
  }

  // 没聊过/传空时 Number(null) 会变成 0，以前会误写成「几分钟前聊过」。
  const gap = lastTalkMinutes === null || lastTalkMinutes === undefined || lastTalkMinutes === ""
    ? NaN : Number(lastTalkMinutes);
  if (Number.isFinite(gap) && gap >= 0) {
    const when = gap < 5 ? "几分钟前" : gap < 60 ? `${Math.round(gap)} 分钟前` : `${Math.round(gap / 60)} 小时前`;
    blocks.push(`你们最近一次说话是${when}。`);
    if (lastUserLine) blocks.push(`她那句是「${short(lastUserLine, 60)}」。`);
  }

  blocks.push("此刻你想让她听你正在放的这首吗？不想就不邀。");
  return { systemPrompt: SYSTEM, userText: blocks.join("\n\n") };
}

/** 拆回包。planner 只决定「邀不邀」和那一句 note，不挑歌。 */
export function parseTogetherInviteReply(raw) {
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
  if (!row || typeof row !== "object" || row.invite !== true) return { invite: false, note: "" };
  // 没有一句真能开口说的话就不算要邀：别发一张光秃秃的卡。
  const note = short(row.note, 200);
  if (!note) return { invite: false, note: "" };
  return { invite: true, note };
}

/**
 * 等回话期间要不要再补一句（2026-12-15）。
 * 只按时间与换歌事件放行，允许沉默；真正开口前还要由调用方复核门禁与当场状态。
 */
export function decideTogetherFollowUp({
  together = null,
  agentId = "",
  inviteId = "",
  now = new Date(),
  seen = false,
  userReplied = false,
  currentTrackId = "",
  ttlMs = INVITE_TTL_MS,
} = {}) {
  if (seen) return { ok: false, reason: "already" };
  if (!together) return { ok: false, reason: "none" };
  const state = String(together.state ?? "");
  if (state === "declined") return { ok: false, reason: "declined" };
  if (state === "joined") return { ok: false, reason: "joined" };
  if (state !== "invited") return { ok: false, reason: "not-invited" };
  if (together.by !== "partner") return { ok: false, reason: "by-user" };
  if (agentId && String(together.agentId ?? "") !== String(agentId)) return { ok: false, reason: "other-agent" };
  const identity = String(together.inviteId ?? together.since ?? "");
  if (inviteId && identity !== String(inviteId)) return { ok: false, reason: "changed" };
  if (!identity) return { ok: false, reason: "no-invite-id" };
  const since = Date.parse(together.since ?? "") || 0;
  const nowMs = new Date(now).getTime();
  if (!since || !Number.isFinite(nowMs)) return { ok: false, reason: "no-time" };
  const ageMs = nowMs - since;
  if (ageMs >= ttlMs) return { ok: false, reason: "expired" };
  if (userReplied) return { ok: false, reason: "answered" };
  const invitedTrackId = String(together.trackId ?? "");
  const trackChanged = Boolean(currentTrackId && invitedTrackId && String(currentTrackId) !== invitedTrackId);
  const byTime = ageMs >= FOLLOWUP_TIME_MS;
  const byTrack = trackChanged && ageMs >= FOLLOWUP_TRACK_CHANGE_MIN_MS;
  if (!byTime && !byTrack) return { ok: false, reason: "wait", ageMs, trackChanged };
  return { ok: true, reason: byTrack ? "track-changed" : "time", ageMs, trackChanged, inviteId: identity };
}

const FOLLOWUP_SYSTEM = [
  "你之前邀她一起听一首歌，现在她还没回你。",
  "不是任务，也别催。此刻想顺口补一句就说；不想，或者觉得这会儿不该开口，就什么都不说。",
  "硬要求：",
  "- 只补一句，像平时发消息；note 是你真会顺口说的那一句，别把邀请卡上的话再说一遍，也别写「等你回话」「怎么还不理我」这种催问。",
  "- 只按下面给的实情说：不知道她为什么没回，别编她在忙什么、看没看到或试没试。",
  "- 不想说就把 follow 写成 false，note 留空；沉默也可以，不用每次都有话说。",
  "- 不要出现她的名字、私事，也不要复述你们聊过的内容。",
  '严格输出 JSON：{"follow":true,"note":"…"} 或 {"follow":false,"note":""}。',
].join("\n");

/** 问她还没回时，ta 此刻要不要再自然补一句。 */
export function togetherFollowUpSpec({
  now = new Date(),
  invitedTrack = null,
  currentTrack = null,
  minutesSinceInvite = null,
  trackChanged = false,
  previousNote = "",
  personalityText = "",
} = {}) {
  const clock = new Date(now);
  const hour = clock.getHours();
  const phase = hour < 6 ? "凌晨" : hour < 9 ? "清早" : hour < 12 ? "上午" : hour < 14 ? "中午"
    : hour < 18 ? "下午" : hour < 22 ? "晚上" : "深夜";
  const blocks = [`现在是${phase}，${hour} 点 ${String(clock.getMinutes()).padStart(2, "0")} 分。`];
  const persona = short(personalityText, 120);
  if (persona) blocks.push(`你的性子（只作口吻参考，不用说出来）：${persona}。`);

  const mins = minutesSinceInvite === null || minutesSinceInvite === undefined || minutesSinceInvite === ""
    ? NaN : Number(minutesSinceInvite);
  const when = Number.isFinite(mins) && mins >= 0
    ? (mins < 60 ? `${Math.max(1, Math.round(mins))} 分钟前` : `${Math.max(1, Math.round(mins / 60))} 小时前`)
    : "刚才";
  const invitedTitle = short(invitedTrack?.title, 40);
  const invitedWho = short(invitedTrack?.artists, 20);
  if (invitedTitle) {
    blocks.push(`你${when}邀她一起听《${invitedTitle}》${invitedWho ? ` - ${invitedWho}` : ""}，她还没回你。`);
  } else {
    blocks.push(`你${when}邀她一起听一首歌，她还没回你。`);
  }

  if (previousNote) blocks.push(`先前的邀请留言（别照抄）：${short(previousNote, 80)}`);
  const currentTitle = short(currentTrack?.title, 40);
  const currentWho = short(currentTrack?.artists, 20);
  if (trackChanged && currentTitle) {
    blocks.push(`你这边已经换了歌，此刻在放的是《${currentTitle}》${currentWho ? ` - ${currentWho}` : ""}。`);
  } else if (currentTitle && currentTitle === invitedTitle) {
    blocks.push("你这边还在放刚才那首。");
  }

  blocks.push("这会儿想顺口再补一句吗？不想就沉默。");
  return { systemPrompt: FOLLOWUP_SYSTEM, userText: blocks.join("\n\n") };
}

/** 拆回包：允许沉默；有 follow 且 note 非空才开口。 */
export function parseTogetherFollowUpReply(raw) {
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
  if (!row || typeof row !== "object" || row.follow !== true) return { follow: false, note: "" };
  const note = short(row.note, 100);
  if (!note) return { follow: false, note: "" };
  return { follow: true, note };
}

const emptyBook = () => ({ agents: {} });

function normalizeEntry(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    lastAt: typeof src.lastAt === "string" ? src.lastAt : "",
    day: typeof src.day === "string" ? src.day : "",
    count: Number.isFinite(Number(src.count)) ? Math.max(0, Math.floor(Number(src.count))) : 0,
    tracks: (Array.isArray(src.tracks) ? src.tracks : []).map((one) => short(one, 40)).filter(Boolean).slice(-INVITE_TRACK_KEEP),
  };
}

const followFileOf = (dataDir) => path.join(dataDir, "v2", "together-followup.json");

function normalizeFollowEntry(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const rows = Array.isArray(src.handled) ? src.handled : [];
  const handled = [];
  for (const item of rows) {
    const inviteId = short(typeof item === "object" && item ? item.inviteId : item, 80);
    if (!inviteId || handled.some((one) => one.inviteId === inviteId)) continue;
    handled.push({
      inviteId,
      at: typeof item?.at === "string" ? item.at : "",
      outcome: item?.outcome === "silent" ? "silent" : "sent",
    });
  }
  return { handled: handled.slice(-FOLLOWUP_KEEP) };
}

export function createTogetherInviteBook(dataDir) {
  const read = () => {
    try {
      const raw = JSON.parse(fs.readFileSync(fileOf(dataDir), "utf8"));
      const agents = {};
      for (const [key, value] of Object.entries(raw?.agents ?? {})) agents[key] = normalizeEntry(value);
      return { agents };
    } catch {
      return emptyBook();
    }
  };

  const write = (book) => {
    try { writeJsonAtomic(fileOf(dataDir), book); } catch { /* 记不上不影响这一轮 */ }
    return book;
  };

  const readFollow = () => {
    try {
      const raw = JSON.parse(fs.readFileSync(followFileOf(dataDir), "utf8"));
      const agents = {};
      for (const [key, value] of Object.entries(raw?.agents ?? {})) agents[key] = normalizeFollowEntry(value);
      return { agents };
    } catch {
      return { agents: {} };
    }
  };

  const writeFollow = (book) => {
    try { writeJsonAtomic(followFileOf(dataDir), book); } catch { /* 记不上不影响这一轮 */ }
    return book;
  };

  return {
    /** 轻量规划与跟进用的纯逻辑挂在账本上，调用方只拿现成这一份，不各导一遍。 */
    personaBrief: togetherPersonaBrief,
    decideFollowUp: decideTogetherFollowUp,
    followUpSpec: togetherFollowUpSpec,
    parseFollowUpReply: parseTogetherFollowUpReply,

    followUpSeen(agentId, inviteId) {
      const id = short(inviteId, 80);
      if (!id) return false;
      const entry = readFollow().agents[String(agentId ?? "")];
      return Boolean(entry?.handled?.some((one) => one.inviteId === id));
    },

    followUpOutcome(agentId, inviteId) {
      const id = short(inviteId, 80);
      if (!id) return "";
      const entry = readFollow().agents[String(agentId ?? "")];
      return entry?.handled?.find((one) => one.inviteId === id)?.outcome ?? "";
    },

    /** 绑定 inviteId 记下这一场已经选过跟进（包括选择沉默），重启后不重复。 */
    markFollowUp(agentId, inviteId, { outcome = "sent", at = new Date().toISOString() } = {}) {
      const key = String(agentId ?? "");
      const id = short(inviteId, 80);
      if (!id) return null;
      const book = readFollow();
      const entry = normalizeFollowEntry(book.agents[key]);
      const record = {
        inviteId: id,
        at: typeof at === "string" ? at : new Date(at).toISOString(),
        outcome: outcome === "silent" ? "silent" : "sent",
      };
      book.agents[key] = { handled: [...entry.handled.filter((one) => one.inviteId !== id), record].slice(-FOLLOWUP_KEEP) };
      writeFollow(book);
      return { ...record };
    },
    get(agentId) {
      const entry = read().agents[String(agentId ?? "")];
      return entry ? { ...entry } : normalizeEntry({});
    },

    decide(agentId, { together = null, playing = false } = {}) {
      const entry = this.get(agentId);
      return decideTogetherInvite({
        together,
        playing,
        lastAt: entry.lastAt,
        day: entry.day,
        todayCount: entry.count,
      });
    },

    /** 真发出去了才记：没发成不该吃掉一次额度。 */
    markSent(agentId, trackId) {
      const key = String(agentId ?? "");
      const book = read();
      const entry = normalizeEntry(book.agents[key]);
      const today = dayOf();
      const id = short(trackId, 40);
      book.agents[key] = {
        lastAt: new Date().toISOString(),
        day: today,
        count: entry.day === today ? entry.count + 1 : 1,
        tracks: [...entry.tracks.filter((one) => one !== id), id].slice(-INVITE_TRACK_KEEP),
      };
      write(book);
      return { ...book.agents[key] };
    },

    /** 最近邀过哪些，挑歌时避开。 */
    recentTracks(agentId) {
      return this.get(agentId).tracks;
    },
  };
}
