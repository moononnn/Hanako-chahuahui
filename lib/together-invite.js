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
import { warmthOf } from "./warmth.js";

/** 两次主动邀之间至少隔这么久。 */
export const INVITE_GAP_MS = 4 * 60 * 60 * 1000;
/** 一天最多主动邀几次。 */
export const INVITE_DAILY_CAP = 2;
/** 邀出去多久没回音就当这场算了。挂着一条没人应的邀请，面板上会一直写「等 ta 回话」。 */
export const INVITE_TTL_MS = 12 * 60 * 60 * 1000;
/** 记最近邀过哪几首。 */
export const INVITE_TRACK_KEEP = 20;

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
  "- 今天还没邀过、她这会儿也没在放歌，那就可以试一次——不必每次都说 Yes，但别一直推；",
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
export function togetherInviteSpec({ partnerName = "", currentTrack = null, now = new Date(), lastTalkMinutes = null, lastUserLine = "" } = {}) {
  const clock = new Date(now);
  const hour = clock.getHours();
  const phase = hour < 6 ? "凌晨" : hour < 9 ? "清早" : hour < 12 ? "上午" : hour < 14 ? "中午"
    : hour < 18 ? "下午" : hour < 22 ? "晚上" : "深夜";
  const blocks = [`现在是${phase}，${hour} 点 ${String(clock.getMinutes()).padStart(2, "0")} 分。`];

  const title = short(currentTrack?.title, 40);
  if (title) {
    const who = short(currentTrack?.artists, 20);
    blocks.push(`你此刻正在放的是《${title}》${who ? ` - ${who}` : ""}。真邀出去，她听到的就是这一首。`);
  } else {
    blocks.push("你这会儿没在放歌；这种情况不用考虑邀。");
  }

  const gap = Number(lastTalkMinutes);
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
  return { invite: true, note: short(row.note, 200) };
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

  return {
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
