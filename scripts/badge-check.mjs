/**
 * 徽章系统的体检报告（2026-12-08）。
 *
 * 只读，不改任何账。回答三个问题：
 * 1. 每个伙伴此刻那一栏显示什么（自己挂的 / 默认的在线 / 睡着那枚）；
 * 2. 这一栏挂了多久，按规则该催到第几档了；
 * 3. 历史上换过、摘过几次，最近一次是什么时候。
 *
 * 用法：node scripts/badge-check.mjs
 * 数据目录可用环境变量 CHUAHUI_DATA 指定，默认找 ~/.hanako/app-data/chahuahui。
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { DEFAULT_BADGE, badgeText, normalizeBadge } from "../lib/badges.js";
import { dozingNow } from "../lib/sleep.js";

const DAY_MS = 24 * 3600 * 1000;
const LONG_WEAR_MS = 2 * DAY_MS;

function findDataDir() {
  const candidates = [
    process.env.CHUAHUI_DATA,
    path.join(os.homedir(), ".hanako", "app-data", "chahuahui"),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "v2", "state.json"))) return dir;
  }
  throw new Error(`找不到数据目录，试过：${candidates.join(" / ")}`);
}

const dataDir = findDataDir();
const v2 = path.join(dataDir, "v2");
const state = JSON.parse(fs.readFileSync(path.join(v2, "state.json"), "utf8"));

function readThread(agentId) {
  const file = path.join(v2, "threads", `${agentId}.json`);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function readBadgeEvents() {
  const file = path.join(v2, "mood-log.jsonl");
  if (!fs.existsSync(file)) return [];
  const rows = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (row?.kind === "badge") rows.push(row);
    } catch { /* 坏行跳过 */ }
  }
  return rows;
}

function levelOf(wornMs) {
  if (!Number.isFinite(wornMs) || wornMs < LONG_WEAR_MS) return 0;
  const days = Math.floor(wornMs / DAY_MS);
  return Math.min(4, Math.max(1, days - 1));
}

function spanText(ms) {
  const days = Math.floor(ms / DAY_MS);
  if (days >= 1) return `${days} 天`;
  const hours = Math.floor(ms / 3600000);
  if (hours >= 1) return `${hours} 小时`;
  return `${Math.max(0, Math.floor(ms / 60000))} 分钟`;
}

const now = new Date();
const events = readBadgeEvents();
const prefs = state.pref ?? {};
const ids = Object.keys(prefs);

console.log(`徽章体检 · ${now.toLocaleString("zh-CN")}`);
console.log(`数据目录 ${dataDir}`);
console.log("");

let selfPicked = 0;
let defaulted = 0;
let sleeping = 0;
let nudging = 0;

for (const agentId of ids) {
  const pref = prefs[agentId] ?? {};
  const thread = readThread(agentId);
  const messages = Array.isArray(thread?.messages) ? thread.messages : [];
  const hasHistory = messages.some((item) => (
    (item?.role === "user" || item?.role === "assistant")
    && item?.kind !== "action" && item?.kind !== "poke"
  ));
  if (!hasHistory) continue;

  const own = normalizeBadge(pref.badge);
  const asleep = Boolean(dozingNow(now, pref.sleep).dozing);
  const shown = asleep ? normalizeBadge({ type: "common", id: "sleeping" }) : (own ?? normalizeBadge(DEFAULT_BADGE));
  const sinceMs = Date.parse(String(pref.badgeSince ?? ""));
  const wornMs = Number.isFinite(sinceMs) ? Math.max(0, now.getTime() - sinceMs) : null;
  const level = wornMs === null ? 0 : levelOf(wornMs);

  if (asleep) sleeping += 1;
  else if (own) selfPicked += 1;
  else defaulted += 1;
  if (!asleep && level > 0) nudging += 1;

  const mine = events.filter((row) => row.agentId === agentId);
  const lastEvent = mine[mine.length - 1];

  console.log(`【${agentId}】`);
  console.log(`  这一栏显示：${badgeText(shown)}${asleep ? "（作息在睡，盖过牌子）" : own ? "（ta 自己挂的）" : "（系统默认值）"}`);
  console.log(`  起点：${wornMs === null ? "没有记录（下次读提示词时会补上）" : `${new Date(sinceMs).toLocaleString("zh-CN")}，已挂 ${spanText(wornMs)}`}`);
  console.log(`  催的档位：${level === 0 ? (wornMs === null ? "无法判断" : "还没到两天，不催") : `第 ${level} 档（满两天起每轮都提，力度按天递增）`}`);
  console.log(`  历史：换/摘过 ${mine.length} 次${lastEvent ? `，最近一次 ${new Date(lastEvent.at).toLocaleString("zh-CN")}（${lastEvent.key}）` : ""}`);
  console.log("");
}

console.log("── 汇总 ──");
console.log(`说过话的伙伴 ${selfPicked + defaulted + sleeping} 位：自己挂牌子 ${selfPicked}，靠默认「在线」${defaulted}，睡着 ${sleeping}`);
console.log(`正在催换的 ${nudging} 位（满两天还没动）`);
console.log(`徽章事件总数 ${events.length} 条，覆盖 ${new Set(events.map((row) => row.agentId)).size} 位伙伴`);
if (events.length === 0) {
  console.log("一条换牌记录都没有：说明还没有伙伴写过 [徽章:...] 标记。");
}
