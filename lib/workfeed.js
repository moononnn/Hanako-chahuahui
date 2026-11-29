import path from "node:path";
import { zonedTimestamp } from "./clock.js";
import { rankByOverlap } from "./longterm.js";

const MAX_TEXT = 800;
const MAX_EVENTS = 240;
const MAX_PROMPT_EVENTS = 8;

function cleanText(value, max = MAX_TEXT) {
  return String(value ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim()
    .slice(0, max);
}

function normalizePath(value) {
  return String(value ?? "").replace(/\\/g, "/").toLowerCase();
}

function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => {
    if (typeof part === "string") return part;
    if (part?.type === "text") return part.text;
    return "";
  }).filter(Boolean).join(" ");
}

/** 从 Hana 的 message_end 事件里只取外显正文，先去分析区块再截预算。 */
export function textFromSessionMessage(message) {
  if (!message || typeof message !== "object") return "";
  let text = contentText(message.content ?? message.text ?? message.message);
  if (String(message.role ?? "").toLowerCase() === "assistant") {
    text = text.replace(/<(mood|reflect|analysis|thinking|think)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/giu, " ");
  }
  return cleanText(text);
}

/** 当前宿主非隔离事件来自标准主会话；隔离标记由宿主转发时给出，不按任务措辞猜。 */
function computerConversation(sessionPath, event) {
  if (event?.isolated != null && event.isolated !== false) return null;
  const parts = String(sessionPath ?? "").replace(/\\/g, "/").split("/").filter(Boolean);
  const index = parts.findIndex(part => part.toLowerCase() === "agents");
  if (index < 0 || parts[index + 2]?.toLowerCase() !== "sessions" || parts.length !== index + 4
    || !/\.jsonl$/iu.test(parts[index + 3])) return null;
  const agentId = parts[index + 1];
  if (agentIdFromSession(sessionPath, event) !== agentId) return null;
  return { sourceKind: "computer-conversation", conversationId: parts[index + 3].replace(/\.jsonl$/iu, "") };
}

/** 茶话会自己的聊天不应回流到电脑端工作经历。 */
export function isTeaHouseSession(sessionPath, event = {}) {
  const pathText = normalizePath(sessionPath);
  const typeText = normalizePath(event?.customType ?? event?.source ?? event?.origin?.source);
  return pathText.includes("/app-data/chahuahui/")
    || pathText.includes("/apps/chahuahui/")
    || typeText.includes("chahuahui");
}

/** 从标准 agents/<id>/sessions/... 路径取伙伴 id，兼容事件自身携带的 agentId。 */
export function agentIdFromSession(sessionPath, event = {}) {
  const direct = String(event?.agentId ?? event?.session?.agentId ?? "").trim();
  if (direct) return direct;
  const parts = String(sessionPath ?? "").replace(/\\/g, "/").split("/").filter(Boolean);
  const index = parts.findIndex((part) => part.toLowerCase() === "agents");
  return index >= 0 && parts[index + 1] ? parts[index + 1] : "";
}

function eventTime(event, now = new Date()) {
  const candidate = event?.at ?? event?.timestamp ?? event?.message?.at;
  const date = candidate ? new Date(candidate) : now;
  return Number.isNaN(date.getTime()) ? now : date;
}

/** 生活日 04:00 切换；这里只用本地时间，和茶话会现有口径保持一致。 */
export function workLifeDay(date = new Date(), startHour = 4) {
  const value = new Date(date);
  if (Number.isNaN(value.getTime())) return "";
  if (value.getHours() < startHour) value.setDate(value.getDate() - 1);
  const y = value.getFullYear();
  const m = String(value.getMonth() + 1).padStart(2, "0");
  const d = String(value.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * 把宿主事件洗成茶话会自己的只读生活事件。
 * 这里不调用模型，不判断情绪，也不生成主动消息。
 */
export function normalizeWorkEvent(event, sessionPath, { now = new Date(), startHour = 4 } = {}) {
  if (String(event?.type ?? "") !== "message_end") return null;
  if (isTeaHouseSession(sessionPath, event)) return null;
  const source = computerConversation(sessionPath, event);
  if (!source) return null;
  const agentId = agentIdFromSession(sessionPath, event);
  const text = textFromSessionMessage(event?.message ?? event);
  if (!agentId || !text) return null;
  const at = eventTime(event, now);
  const role = String(event?.message?.role ?? event?.role ?? "").toLowerCase();
  if (role !== "user" && role !== "assistant") return null;
  const entry = {
    id: cleanText(event?.message?.entryId ?? event?.entryId ?? `${agentId}_${at.toISOString()}_${text.slice(0, 24)}`, 180),
    agentId: cleanText(agentId, 80),
    lifeDay: workLifeDay(at, startHour),
    at: at.toISOString(),
    role,
    text,
    ...source,
  };
  return entry;
}

export function normalizeWorkfeed(value) {
  const source = value && typeof value === "object" ? value : {};
  const events = Array.isArray(source.events) ? source.events : [];
  const seen = new Set();
  const clean = events.map((row) => ({
    id: cleanText(row?.id, 180),
    agentId: cleanText(row?.agentId, 80),
    lifeDay: cleanText(row?.lifeDay, 10),
    at: cleanText(row?.at, 40),
    role: row?.role === "assistant" ? "assistant" : "user",
    text: textFromSessionMessage({ role: row?.role, text: row?.text }),
    ...(row?.sourceKind === "computer-conversation" && String(row?.conversationId ?? "").trim()
      ? { sourceKind: "computer-conversation", conversationId: cleanText(row.conversationId, 180) }
      : {}),
  })).filter((row) => {
    if (!row.id || !row.agentId || !row.lifeDay || !row.at || !row.text || seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
  return { schemaVersion: 1, events: clean.slice(-MAX_EVENTS) };
}

export function appendWorkEvent(feed, event) {
  const current = normalizeWorkfeed(feed);
  const row = normalizeWorkfeed({ events: [event] }).events[0];
  if (!row || current.events.some((item) => item.id === row.id)) return current;
  current.events.push(row);
  current.events = current.events.slice(-MAX_EVENTS);
  return current;
}

export function recentWorkEvents(feed, agentId, { lifeDay = "", limit = MAX_PROMPT_EVENTS } = {}) {
  const id = String(agentId ?? "").trim();
  return normalizeWorkfeed(feed).events
    // 旧记录缺失来源证明，保留在原账本但不再当作已核实的共同经历。
    .filter((row) => row.sourceKind === "computer-conversation" && row.conversationId
      && Number.isFinite(Date.parse(row.at)) && row.agentId === id && (!lifeDay || row.lifeDay === lifeDay))
    .slice(-Math.max(0, Number(limit) || 0));
}

/** 给模型看的工作背景。只给少量最近事件，明确它是背景，不是待办。 */
export function buildWorkfeedText(feed, agentId, { lifeDay = "", limit = MAX_PROMPT_EVENTS, userName = "" } = {}) {
  return formatWorkfeedText(recentWorkEvents(feed, agentId, { lifeDay, limit }), userName);
}

/** 闲聊默认不看工作流水。只用这轮对方说的话找确实相关的同伙伴证据。 */
export function relatedWorkfeedText(feed, agentId, { query = "", userName = "" } = {}) {
  const text = String(query ?? "").trim();
  if (!text) return "";
  const rows = recentWorkEvents(feed, agentId, { limit: 24 });
  const ranked = rankByOverlap(text, rows, { minScore: 9 })
    .sort((a, b) => b.score - a.score || Date.parse(b.row.at) - Date.parse(a.row.at));
  return formatWorkfeedText(ranked.slice(0, 2).map(({ row }) => row), userName);
}

function formatWorkfeedText(rows, userName) {
  if (!rows.length) return "";
  // 标签用运行时的用户名，不写死：换个人装这个应用，标的不应该是别人的名字。
  const userLabel = String(userName ?? "").trim() || "你";
  const lines = rows.map((row) => `[时间戳：${zonedTimestamp(new Date(row.at))}｜来源：电脑工作对话｜会话：${row.conversationId}｜说话人：${row.role === "user" ? "用户→伙伴" : "伙伴→用户"}（${row.agentId}）] ${row.role === "user" ? userLabel : "伙伴"}：${row.text}`);
  return [
    "【电脑那边最近发生的事 · 工作对话背景】",
    ...lines,
    "（时间戳带时区，须与当前时间换算比较；生活日不等于自然日期。只证明所标会话里谁说过什么，不证明实物已看过、操作已完成或叫醒等因果。不是当前茶话会里的新消息或待执行任务；不要汇报、不要逐条复述，话题自然相关时才接，不能补写经历或因果。）",
  ].join("\n");
}

/**
 * 电脑那边最近有没有动静。
 *
 * 2026-10-05 加：茶话会和 Hana 里的其实是同一个伙伴，两边状态得对得上。
 * 「她已经收工了」和「她还在电脑那头忙」是两种处境，睡前收尾与早安都得看得见这个差别。
 * 只看这个伙伴自己的事件，不用别人的班次去猜她的动向。
 */
export function recentWorkActivity(feed, agentId, { now = Date.now(), withinMs = 45 * 60 * 1000 } = {}) {
  const id = String(agentId ?? "").trim();
  const events = recentWorkEvents(feed, id, { limit: MAX_EVENTS });
  let last = null;
  let at = NaN;
  for (const row of events) {
    const parsed = Date.parse(row.at);
    if (!Number.isFinite(parsed)) continue;
    if (!last || parsed >= at) {
      last = row;
      at = parsed;
    }
  }
  if (!last) return { active: false, at: null, gapMs: null, last: null };
  const gapMs = Math.max(0, Number(now) - at);
  return { active: gapMs <= Math.max(0, Number(withinMs) || 0), at: last.at, gapMs, last };
}

export function workfeedFile(dataDir) {
  return path.join(String(dataDir ?? ""), "v2", "workfeed.json");
}

export const WORKFEED_LIMITS = Object.freeze({ MAX_TEXT, MAX_EVENTS, MAX_PROMPT_EVENTS });
