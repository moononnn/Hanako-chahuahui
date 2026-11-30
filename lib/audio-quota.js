/**
 * 听音额度：跟生图那本账相反，故意做得简单。
 *
 * 听一首歌是一次同步完成的请求，没有「排队中 / 结果不明」的中间态，
 * 所以不需要预占与结算两段式。这里只记两件事：哪个生活日记了几次、哪天归零。
 *
 * 只数成功的。失败本来就由 audio-enhance 那边的半小时冷却挡着，
 * 不用额度再挡一次——不然她连着碰上两次网络抖，当天的额度就白少了。
 */
import fs from "node:fs";
import path from "node:path";
import { dateKey } from "./clock.js";
import { writeJsonAtomic } from "./persistence.js";
import { DEFAULT_AUDIO_PER_DAY } from "./audio-understanding.js";

const fileOf = (dataDir) => path.join(dataDir, "v2", "audio-quota.json");

function readEntries(dataDir) {
  try {
    const state = JSON.parse(fs.readFileSync(fileOf(dataDir), "utf8"));
    if (!Array.isArray(state?.entries)) return [];
    return state.entries.filter((row) => row && typeof row.day === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(row.day));
  } catch {
    return [];
  }
}

export function createAudioQuota(dataDir, { getMaxPerDay, now = () => new Date() } = {}) {
  function limit() {
    const raw = Number(getMaxPerDay?.());
    return Number.isFinite(raw) ? Math.max(0, Math.min(20, Math.floor(raw))) : DEFAULT_AUDIO_PER_DAY;
  }
  function usage() {
    const day = dateKey(now());
    const entries = readEntries(dataDir);
    const used = entries.filter((row) => row.day === day).length;
    const cap = limit();
    return { day, used, limit: cap, left: Math.max(0, cap - used), exhausted: cap === 0 || used >= cap };
  }
  function consume(agentId = "") {
    const state = usage();
    if (state.exhausted) return null;
    // 只留最近三天的账，避免这个文件越写越长。
    const day = dateKey(now());
    const keepFrom = dateKey(new Date(now().getTime() - 2 * 24 * 60 * 60 * 1000));
    const entries = readEntries(dataDir).filter((row) => row.day >= keepFrom);
    const row = { day, agentId: String(agentId ?? "").slice(0, 60), at: new Date(now()).toISOString() };
    try {
      writeJsonAtomic(fileOf(dataDir), { entries: [...entries, row] });
      return { ...row, left: Math.max(0, state.limit - state.used - 1) };
    } catch {
      return null;
    }
  }
  return { usage, consume };
}