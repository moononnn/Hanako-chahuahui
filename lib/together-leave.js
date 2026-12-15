/**
 * lib/together-leave.js — 一起听时，ta 自己掂量要不要先走（2026-12-15）。
 *
 * 来处：她在电话里给了 ta 主动挂断的自主权，一起听这边也要一样：
 *   · 聊天里的 leave 不再卡「听够十五分钟、切过三首、同一首四遍」；
 *   · 就算她没开口，ta 在一起听满一会儿后也能自己想一想还愿不愿意继续。
 *
 * 这个文件只管两件：什么时候值得花一次轻量模型调用去问 ta，以及怎么问、怎么拆回包。
 * 真退出仍走 listen-together-core 的 leave，规则只有那一处。
 *
 * 几条克制：
 *   · 至少一起听满 TOGETHER_LEAVE_MIN_MS 才问，刚开一场不催 ta 表态；
 *   · 每一场只问一次（按场次身份落盘），问过不想走就不再反复问；
 *   · 暂停、没在放歌时不问，免得在空屋子里自言自语。
 */

import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./persistence.js";

/** 一起听满这么久，才给 ta 一次「要不要先走」的掂量。 */
export const TOGETHER_LEAVE_MIN_MS = 5 * 60 * 1000;

const short = (value, max) => String(value ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * 这一场此刻要不要问 ta「还想不想继续」。
 *
 * 只决定「值不值得花这次轻量调用」，走不走最后还是 ta 自己说。
 */
export function decideTogetherLeave({
  together = null,
  sessionId = "",
  playing = false,
  consideredSessionId = "",
  now = new Date(),
  minMs = TOGETHER_LEAVE_MIN_MS,
} = {}) {
  if (!together || together.state !== "joined" || !together.agentId) return { ok: false, reason: "not-joined" };
  const sid = short(sessionId || together.inviteId || together.since || "", 80);
  if (!sid) return { ok: false, reason: "no-session" };
  if (consideredSessionId && consideredSessionId === sid) return { ok: false, reason: "considered" };
  if (!playing) return { ok: false, reason: "not-playing" };
  const since = Date.parse(together.joinedAt ?? together.since ?? "") || 0;
  const nowMs = new Date(now).getTime();
  if (!since || !Number.isFinite(nowMs)) return { ok: false, reason: "no-time" };
  if (nowMs - since < minMs) return { ok: false, reason: "too-soon" };
  return { ok: true, sessionId: sid };
}

const SYSTEM = [
  "你们现在在一起听歌。你在想一件事：这一场还要不要继续听下去。",
  "走不走是你自己的事，不用她批准，也不用非等够多少分钟。真不想听了、想去忙别的、或者实在待不下去，都可以走。",
  "但别把退出演成闹脾气：还愿意听、只是这一首不合口味，就留下（leave 写成 false）；真觉得这一场不想继续了，再走。不确定就留下。",
  "- note 是你走之前在聊天里对她说的一句，像平时说话，口语、短，一到两句，别写小作文、别念歌名清单。",
  "- 不要出现她的名字、私事，也不要复述你们聊过的内容。",
  '严格输出 JSON：{"leave":true,"note":"…"} 或 {"leave":false,"note":""}。',
].join("\n");

/** 问 ta 还想不想继续的那段材料：只给此刻的实情。 */
export function togetherLeaveSpec({
  partnerName = "",
  track = null,
  minutes = 0,
  progress = 0,
  cuts = 0,
  lastUserLine = "",
  personalityText = "",
  now = new Date(),
} = {}) {
  const clock = new Date(now);
  const hour = clock.getHours();
  const phase = hour < 6 ? "凌晨" : hour < 9 ? "清早" : hour < 12 ? "上午" : hour < 14 ? "中午"
    : hour < 18 ? "下午" : hour < 22 ? "晚上" : "深夜";
  const blocks = [`现在是${phase}，${hour} 点 ${String(clock.getMinutes()).padStart(2, "0")} 分。`];
  if (partnerName) blocks.push(`你是「${short(partnerName, 40)}」。`);
  const persona = short(personalityText, 120);
  if (persona) blocks.push(`你的性子（只作口吻参考，不用说出来）：${persona}。`);

  const title = short(track?.title, 60);
  const who = short(track?.artists, 30);
  const mins = Math.max(1, Math.round(Number(minutes) || 0));
  if (title) blocks.push(`你们正一起听《${title}》${who ? `（${who}）` : ""}，已经一起听了大约 ${mins} 分钟。`);
  else blocks.push(`你们已经一起听了大约 ${mins} 分钟。`);
  const seconds = Number(progress) || 0;
  if (seconds > 0) blocks.push(`这一首大约听到 ${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}。`);
  if (cuts > 0) blocks.push(`这一场你已经切过 ${cuts} 首歌。`);
  const last = short(lastUserLine, 80);
  if (last) blocks.push(`她最近在聊天里说的是：「${last}」。`);

  blocks.push("这一场你还想继续听吗？想继续就留下；真不想听了就自己走。");
  return { systemPrompt: SYSTEM, userText: blocks.join("\n\n") };
}

/** 拆回包：允许留下；要走时 note 用来在聊天里说一声（空着时由调用方兜一句）。 */
export function parseTogetherLeaveReply(raw) {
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
  if (!row || typeof row !== "object" || row.leave !== true) return { leave: false, note: "" };
  return { leave: true, note: short(row.note, 120) };
}

const fileOf = (dataDir) => path.join(dataDir, "v2", "together-leave.json");
const emptyBook = () => ({ agents: {} });

function normalizeEntry(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    sessionId: short(src.sessionId, 80),
    at: typeof src.at === "string" ? src.at : "",
    outcome: src.outcome === "left" ? "left" : src.outcome === "stay" ? "stay" : "",
  };
}

export function createTogetherLeaveBook(dataDir) {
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
    decide(agentId, args = {}) {
      const entry = read().agents[String(agentId ?? "")];
      const considered = entry?.outcome ? entry.sessionId : "";
      return decideTogetherLeave({ ...args, consideredSessionId: considered });
    },

    /** 记下这一场已经问过（选了留下也算）；同一场不再问第二遍。 */
    mark(agentId, sessionId, outcome = "stay", at = new Date().toISOString()) {
      const key = String(agentId ?? "");
      const sid = short(sessionId, 80);
      if (!key || !sid) return null;
      const book = read();
      const record = normalizeEntry({ sessionId: sid, at, outcome });
      book.agents[key] = record;
      write(book);
      return { ...record };
    },

    get(agentId) {
      return normalizeEntry(read().agents[String(agentId ?? "")]);
    },
  };
}
