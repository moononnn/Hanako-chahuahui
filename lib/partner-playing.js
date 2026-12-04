/**
 * lib/partner-playing.js — 伙伴自己这会儿在听什么（2026-12-04）。
 *
 * 她定的规矩：
 *   · 伙伴也能有自己的音乐，她会在聊天标题那儿看到「ta 在听《x》」；
 *   · 那是**分别听**，不是一起听：她点「我也要听」只是把自己那台播放器切到这首，
 *     两人各放各的，状态不变成 joined；
 *   · 真想一起听，她得先发消息问，ta 按自己的心情和性格决定要不要发邀请。
 *
 * 所以这份状态只回答一个问题：这位伙伴此刻在听哪首。
 * 歌从 ta 自己的歌单里挑（music-taste 生成的那份），挑不出就说明这会儿没在听。
 *
 * 两条节制：
 *   1. 换歌要慢，35 到 75 分钟随机一首——一天几十首那不叫在听，叫刷榜；
 *   2. 睡了就不在听，醒来再挑新的。
 */

import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./persistence.js";

/** 换一首的间隔。慢一点才像在听。 */
export const PLAYING_MIN_GAP_MS = 35 * 60 * 1000;
export const PLAYING_MAX_GAP_MS = 75 * 60 * 1000;

const fileOf = (dataDir) => path.join(dataDir, "v2", "partner-playing.json");

function text(value, max) {
  return String(value ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").trim().slice(0, max);
}

/** 一首歌只留要用的几格：展示、点「我也要听」时能直接放。 */
export function normalizePlayingTrack(track) {
  if (!track || !track.id) return null;
  const title = text(track.title, 120);
  if (!title) return null;
  return {
    id: text(track.id, 32),
    title,
    artists: text(track.artists, 120),
    cover: text(track.cover, 500),
    durationMs: Number(track.durationMs) || 0,
  };
}

/**
 * 从歌单里挑下一首。
 *
 * 不挑上一首（同一首连着挂两小时最假），池子空了就退回去。
 * rng 可注入，测试里好钉。
 */
export function pickPlayingTrack(tracks, previousId = "", rng = Math.random) {
  const pool = (Array.isArray(tracks) ? tracks : [])
    .map((one) => normalizePlayingTrack(one))
    .filter(Boolean);
  if (!pool.length) return null;
  const fresh = pool.filter((one) => one.id !== previousId);
  const from = fresh.length ? fresh : pool;
  const at = Math.min(from.length - 1, Math.max(0, Math.floor(rng() * from.length)));
  return from[at];
}

/** 下一首什么时候换。 */
export function nextSwapAt(now, rng = Math.random) {
  const gap = PLAYING_MIN_GAP_MS + rng() * (PLAYING_MAX_GAP_MS - PLAYING_MIN_GAP_MS);
  return new Date(new Date(now).getTime() + gap).toISOString();
}

export function createPartnerPlaying(dataDir, { now = () => new Date(), rng = Math.random } = {}) {
  let cache = null;

  const load = () => {
    if (cache) return cache;
    try {
      const raw = JSON.parse(fs.readFileSync(fileOf(dataDir), "utf8"));
      const agents = raw?.agents && typeof raw.agents === "object" ? raw.agents : {};
      const next = {};
      for (const [id, one] of Object.entries(agents)) {
        const track = normalizePlayingTrack(one?.track);
        if (!track || !id) continue;
        next[id] = {
          track,
          since: typeof one.since === "string" ? one.since : null,
          nextAt: typeof one.nextAt === "string" ? one.nextAt : null,
        };
      }
      cache = { agents: next };
    } catch {
      cache = { agents: {} };
    }
    return cache;
  };

  const save = (next) => {
    cache = next;
    try {
      writeJsonAtomic(fileOf(dataDir), next);
    } catch {
      // 写不进去不影响这一轮：盘上那份只是给重启用的。
    }
  };

  return {
    /** 这位伙伴这会儿在听什么（没有就 null）。 */
    get(agentId) {
      const one = load().agents[String(agentId ?? "")];
      return one ? { ...one, track: { ...one.track } } : null;
    },

    /** 所有人，给 /partners 一次发下去。 */
    all() {
      const agents = load().agents;
      const out = {};
      for (const [id, one] of Object.entries(agents)) out[id] = { ...one, track: { ...one.track } };
      return out;
    },

    /**
     * 到点就换一首（惰性刷新：她开着 App 才需要，不另起定时器）。
     *
     * @param {string} agentId
     * @param {Array} tracks ta 歌单里所有能放的歌
     * @param {{ awake?: boolean }} opts 睡了就不在听
     */
    refresh(agentId, tracks, { awake = true } = {}) {
      const id = String(agentId ?? "");
      if (!id) return null;
      const book = load();
      const prev = book.agents[id] ?? null;
      if (!awake) {
        if (prev) {
          const next = { agents: { ...book.agents } };
          delete next.agents[id];
          save(next);
        }
        return null;
      }
      const pool = (Array.isArray(tracks) ? tracks : []).filter((one) => one?.id);
      if (!pool.length) {
        if (prev) {
          const next = { agents: { ...book.agents } };
          delete next.agents[id];
          save(next);
        }
        return null;
      }
      const due = !prev?.nextAt || Number(new Date(prev.nextAt)) <= now().getTime();
      // 上一首已经不在歌单里了（换过歌单、歌没了）也得换。
      const stale = prev && !pool.some((one) => String(one.id) === prev.track.id);
      if (prev && !due && !stale) return prev;

      const track = pickPlayingTrack(pool, prev?.track?.id ?? "", rng);
      if (!track) return prev;
      const stamp = new Date(now()).toISOString();
      const one = { track, since: stamp, nextAt: nextSwapAt(now(), rng) };
      save({ agents: { ...book.agents, [id]: one } });
      return one;
    },

    /** 手动记一首（伙伴自己说「我在听 x」时也能落到这儿，现在还没接）。 */
    set(agentId, track) {
      const id = String(agentId ?? "");
      const one = normalizePlayingTrack(track);
      if (!id || !one) return null;
      const book = load();
      const stamp = new Date(now()).toISOString();
      const next = { track: one, since: stamp, nextAt: nextSwapAt(now(), rng) };
      save({ agents: { ...book.agents, [id]: next } });
      return next;
    },

    clear(agentId) {
      const id = String(agentId ?? "");
      const book = load();
      if (!book.agents[id]) return;
      const next = { agents: { ...book.agents } };
      delete next.agents[id];
      save(next);
    },
  };
}