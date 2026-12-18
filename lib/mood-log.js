/**
 * 心情流水（2026-12-07 晚）。
 *
 * 为什么要单独存一份流水：
 *   `mood.json` 只记「今天现在是什么样」，跨天就被结算盖掉了。
 *   安慰有没有用、哪类话反复说会变薄、牌子挂了多久，这些都得靠时间才看得出来。
 *   日盘是账本，流水是账本的底稿：一行一笔，只追加，不改写。
 *   2026-12-18 起跨天结算时也落一条 kind:"daily"（早上心情底子、valence、浓淡、连续天数、睡眠），
 *   这样心情账不再被跨天盖掉，事后能按天回看「是不是真的低落偏多」。
 *
 * 只落在本机 v2/mood-log.jsonl，不联网、不上传，也不给界面直接用。
 * 读的那一头是探针工具（只有本地开发模式才注册），供事后翻。
 */

import fs from "node:fs";
import path from "node:path";
import { dayKey } from "./days.js";
import { moodById } from "./mood-daily.js";

const FILE = "mood-log.jsonl";
/** 读的时候只看这么多行，防止年久变肥把探针拖死。 */
const MAX_LINES = 4000;

const short = (value, limit) => String(value ?? "").trim().slice(0, limit);
const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

function logPath(dataDir) {
  return path.join(String(dataDir), "v2", FILE);
}

/**
 * 记一笔。写不进去就算了：流水是观察用的，不该把聊天拖下水。
 * @param {string} dataDir
 * @param {{agentId: string, kind: string, key?: string, gain?: number, before?: number, after?: number, valence?: number, baseline?: number, intensity?: number, streak?: number, sleepHours?: number, moodId?: string, source?: string, note?: string, now?: Date}} row
 */
export function appendMoodLog(dataDir, row = {}) {
  const agentId = short(row.agentId, 40);
  if (!agentId) return false;
  const at = (row.now instanceof Date ? row.now : new Date()).toISOString();
  const line = {
    at,
    day: dayKey(new Date(at)),
    agentId,
    kind: short(row.kind, 20) || "event",
    ...(row.key ? { key: short(row.key, 60) } : {}),
    ...(Number.isFinite(Number(row.gain)) ? { gain: round2(row.gain) } : {}),
    ...(Number.isFinite(Number(row.before)) ? { before: round2(row.before) } : {}),
    ...(Number.isFinite(Number(row.after)) ? { after: round2(row.after) } : {}),
    ...(Number.isFinite(Number(row.valence)) ? { valence: round2(row.valence) } : {}),
    ...(Number.isFinite(Number(row.baseline)) ? { baseline: round2(row.baseline) } : {}),
    ...(Number.isFinite(Number(row.intensity)) ? { intensity: round2(row.intensity) } : {}),
    ...(Number.isFinite(Number(row.streak)) ? { streak: Math.max(0, Math.floor(Number(row.streak))) } : {}),
    ...(Number.isFinite(Number(row.sleepHours)) ? { sleepHours: round2(row.sleepHours) } : {}),
    ...(row.moodId ? { moodId: short(row.moodId, 20) } : {}),
    ...(row.source ? { source: short(row.source, 40) } : {}),
    ...(row.note ? { note: short(row.note, 120) } : {}),
  };
  try {
    const file = logPath(dataDir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(line)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

/** 读回流水。范围不对的行直接丢掉，不抛。 */
export function readMoodLog(dataDir, { agentId = null, days = 0 } = {}) {
  let raw = "";
  try {
    raw = fs.readFileSync(logPath(dataDir), "utf8");
  } catch {
    return [];
  }
  const lines = raw.split(/\r?\n/u).filter(Boolean).slice(-MAX_LINES);
  const wanted = agentId ? short(agentId, 40) : null;
  const since = days > 0 ? Date.now() - days * 86400000 : 0;
  const out = [];
  for (const line of lines) {
    let row = null;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (!row || typeof row !== "object") continue;
    if (wanted && row.agentId !== wanted) continue;
    const at = Date.parse(String(row.at ?? ""));
    if (since && (!Number.isFinite(at) || at < since)) continue;
    out.push(row);
  }
  return out;
}

/**
 * 把流水按「天 × 伙伴」聚起来：这一天被安慰了几笔、总共抬了多少、哪几种话说过几遍。
 * 看趋势只需要这个，不用去翻每条明细。
 */
export function summarizeMoodLog(rows = []) {
  const byDay = new Map();
  for (const row of rows) {
    const day = String(row.day ?? "");
    if (!day) continue;
    const bucket = byDay.get(day) ?? { day, comfort: 0, gain: 0, kinds: {}, keys: {}, moodAtEnd: null, badges: 0, daily: null };
    if (row.kind === "badge") {
      bucket.badges += 1;
    } else if (row.kind === "daily") {
      bucket.daily = {
        at: row.at ?? null,
        moodId: row.moodId ?? null,
        valence: Number.isFinite(Number(row.valence)) ? round2(row.valence) : null,
        baseline: Number.isFinite(Number(row.baseline)) ? round2(row.baseline) : null,
        intensity: Number.isFinite(Number(row.intensity)) ? round2(row.intensity) : null,
        streak: Number.isFinite(Number(row.streak)) ? Math.max(0, Math.floor(Number(row.streak))) : null,
        sleepHours: Number.isFinite(Number(row.sleepHours)) ? round2(row.sleepHours) : null,
      };
      // 当天早上先记的底子；后面的安慰流水若换了格，moodAtEnd 会被它们更新。
      if (!bucket.moodAtEnd && row.moodId) bucket.moodAtEnd = row.moodId;
    } else {
      bucket.comfort += 1;
      bucket.gain = round2(bucket.gain + (Number(row.gain) || 0));
      const kind = String(row.kind ?? "?");
      bucket.kinds[kind] = (bucket.kinds[kind] ?? 0) + 1;
      if (row.key) bucket.keys[row.key] = (bucket.keys[row.key] ?? 0) + 1;
      if (row.moodId) bucket.moodAtEnd = row.moodId;
    }
    byDay.set(day, bucket);
  }
  return [...byDay.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
}

/**
 * 给她看的一页话。
 * 只说到「看得见的东西」：哪天、抬了多少、哪句话说了几遍；不出分数，不写建议。
 */
export function formatMoodReport({ partners = [], days = [], today = null } = {}) {
  const lines = [];
  if (today) {
    const when = today.when || "今天";
    lines.push(
      `${when}：${today.moodLabel ? `「${today.moodLabel}」` : "未结算"}`
      + `${Number.isFinite(today.valence) ? `，价 ${today.valence}` : ""}`
      + `${Number.isFinite(today.intensity) ? `，浓淡 ${today.intensity}` : ""}`
      + `；今天已记 ${today.repairs ?? 0} 笔安慰，大跳用掉 ${today.deepUsed ?? 0} 次。`,
    );
    if (today.badge) {
      lines.push(`戴着的牌子：「${today.badge}」${today.badgeSince ? `，从 ${today.badgeSince.slice(5, 16).replace("T", " ")} 起` : ""}。`);
    } else {
      lines.push("现在没挂牌子（或者挂着的是系统推的那一栏）。");
    }
    if (today.keys && Object.keys(today.keys).length) {
      lines.push(`今天说过的几种话：${Object.entries(today.keys).map(([key, n]) => `${key}×${n}`).join("，")}。`);
    }
  }
  if (!days.length) {
    lines.push("还没有跨天的记录，再聊几天就能看出走势。");
  } else {
    lines.push("按天：");
    const labelOf = (id) => (id ? (moodById(id)?.label ?? id) : "");
    for (const day of days.slice(0, 14)) {
      const kinds = Object.entries(day.kinds).map(([k, n]) => `${k}${n}`).join("/") || "无";
      const keys = Object.entries(day.keys).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => `${k}×${n}`).join("，");
      const settle = day.daily?.moodId
        ? `早上「${labelOf(day.daily.moodId)}」${Number.isFinite(day.daily.valence) ? `（价 ${day.daily.valence}）` : ""}，`
        : "";
      const comfort = day.comfort > 0 || Object.keys(day.kinds ?? {}).length
        ? `安慰 ${day.comfort} 笔，合计抬 ${day.gain}（${kinds}）${keys ? `；${keys}` : ""}`
        : "没有安慰流水";
      lines.push(`· ${day.day}：${settle}${comfort}${day.moodAtEnd ? `；收在「${labelOf(day.moodAtEnd)}」` : ""}`);
    }
  }
  if (partners.length) lines.push(`范围：${partners.join("、")}`);
  return lines.join("\n");
}
