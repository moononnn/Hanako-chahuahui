/**
 * lib/partner-playing.js — 伙伴自己这会儿在听什么（2026-12-04）。
 *
 * 她定的规矩：
 *   · 伙伴也能有自己的音乐，她会在聊天标题那儿看到「ta 在听《x》」；
 *   · 那是**分别听**，不是一起听：她点「我也要听」只是把自己那台播放器切到这首，
 *     两人各放各的，状态不变成 joined；
 *   · 真想一起听，她得先发消息问，ta 按自己的心情和性格决定要不要发邀请。
 *
 * 拟真（2026-12-04 她补的第二版要求）：谁也不 24 小时开着音箱。
 *   · 想起来才听：一轮 15～45 分钟，听完关掉，隔一两个小时再开；
 *   · 听的是歌单，一首放完接下一首——正常人是列表循环，不是单曲循环；
 *   · 偶尔特别想听某首，才会把这一首翻来覆去放几遍（15% 的概率）。
 *
 * 所以这份状态不只是「在听哪首」，还有「这一轮听到什么时候」。
 */

import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./persistence.js";

/** 一轮听多久：15～45 分钟。 */
export const SESSION_MIN_MS = 15 * 60 * 1000;
export const SESSION_MAX_MS = 45 * 60 * 1000;
/** 关掉之后隔多久再想起来：45～100 分钟。
 * 2026-12-04 她问“啥时候才能看到”，原定 1～3 小时太长：功能做好了却半天不出现，
 * 谁都以为它坏了。缩短之后一天大概六七轮，出现与消失都有。 */
export const REST_MIN_MS = 45 * 60 * 1000;
export const REST_MAX_MS = 100 * 60 * 1000;
/** 这一轮是单曲循环的概率。正常人很少这么干。 */
export const LOOP_CHANCE = 0.15;
/** 循环最多几遍，再多就不是喜欢，是卡带。 */
export const LOOP_MAX_PLAYS = 4;
/** 曲目没给时长时，按四分钟算。 */
export const FALLBACK_TRACK_MS = 4 * 60 * 1000;

const fileOf = (dataDir) => path.join(dataDir, "v2", "partner-playing.json");

function text(value, max) {
  return String(value ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").trim().slice(0, max);
}

/** 一首歌只留要用的几格：展示、点「我也要听」时能直接放。 */
export function normalizePlayingTrack(track) {
  if (!track || !track.id) return null;
  const title = text(track.title, 120);
  if (!title) return null;
  const id = text(track.id, 32);
  /*
   * source 必须留着（2026-12-04 实操踩到的）：B 站那条 `bv:xxx` 的曲目
   * 一旦丢了 source，后端 normalizeTrack 会当它是一首网易云，id 对不上就直接丢掉；
   * 点「我也要听」就变成什么都没放起来。用前缀兼一道底，两边都不会漏。
   */
  const source = track.source === "bilibili" || /^bv:/u.test(id) ? "bilibili" : "netease";
  return {
    id,
    source,
    title,
    artists: text(track.artists, 120),
    album: text(track.album, 120),
    alias: text(track.alias, 120),
    cover: text(track.cover, 500),
    durationMs: Number(track.durationMs) || 0,
    biliPage: Math.max(0, Number(track.biliPage) || 0),
  };
}

/** 一首歌放多久。没给时长、或者短得不像一首歌（B 站投稿有几十秒的片段），就按四分钟。 */
export function trackLengthMs(track) {
  const ms = Number(track?.durationMs) || 0;
  return ms >= 60 * 1000 && ms < 15 * 60 * 1000 ? ms : FALLBACK_TRACK_MS;
}

/**
 * 从歌单里挑下一首。
 *
 * 播放器是列表循环：按歌单顺序往前走，走到头绕回第一首。
 * 用不上 previousId 的时候就随机开个头（刚打开这一轮）。
 */
export function pickPlayingTrack(tracks, { afterId = "", rng = Math.random } = {}) {
  const pool = (Array.isArray(tracks) ? tracks : [])
    .map((one) => normalizePlayingTrack(one))
    .filter(Boolean);
  if (!pool.length) return null;
  if (afterId) {
    const at = pool.findIndex((one) => one.id === afterId);
    if (at >= 0) return pool[(at + 1) % pool.length];
  }
  const index = Math.min(pool.length - 1, Math.max(0, Math.floor(rng() * pool.length)));
  return pool[index];
}

function between(min, max, rng) {
  return min + rng() * (max - min);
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
        if (!id) continue;
        if (one?.mode !== "listening" || !track) {
          // 关着的那一轮只留「什么时候再开」。
          next[id] = { mode: "off", nextOpenAt: typeof one?.nextOpenAt === "string" ? one.nextOpenAt : null };
          continue;
        }
        next[id] = {
          mode: "listening",
          track,
          since: typeof one.since === "string" ? one.since : null,
          endsAt: typeof one.endsAt === "string" ? one.endsAt : null,
          sessionEndsAt: typeof one.sessionEndsAt === "string" ? one.sessionEndsAt : null,
          loop: one.loop === true,
          loopPlays: Math.max(0, Number(one.loopPlays) || 0),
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

  const put = (id, one) => {
    const book = load();
    if (JSON.stringify(book.agents[id] ?? null) === JSON.stringify(one)) return one;
    save({ agents: { ...book.agents, [id]: one } });
    return one;
  };

  const startSession = (id, pool, nowMs) => {
    const track = pickPlayingTrack(pool, { rng });
    if (!track) return null;
    const loop = rng() < LOOP_CHANCE;
    const stamp = new Date(nowMs).toISOString();
    return put(id, {
      mode: "listening",
      track,
      since: stamp,
      endsAt: new Date(nowMs + trackLengthMs(track)).toISOString(),
      sessionEndsAt: new Date(nowMs + between(SESSION_MIN_MS, SESSION_MAX_MS, rng)).toISOString(),
      loop,
      loopPlays: 0,
    });
  };

  return {
    /** 这位伙伴这会儿在听什么（关着就 null）。 */
    get(agentId) {
      const one = load().agents[String(agentId ?? "")];
      if (!one || one.mode !== "listening") return null;
      return { ...one, track: { ...one.track } };
    },

    /** 所有人，给 /partners 一次发下去。 */
    all() {
      const out = {};
      for (const [id, one] of Object.entries(load().agents)) {
        if (one.mode === "listening") out[id] = { ...one, track: { ...one.track } };
      }
      return out;
    },

    /**
     * 顺手看一眼：该换歌就换，该关就关，该开新一轮就开。
     *
     * 惰性刷新，不另起定时器：她开着 App 才需要看。
     * @param {string} agentId
     * @param {Array} tracks ta 歌单里的曲目
     * @param {{ awake?: boolean }} opts 睡了就不在听
     */
    refresh(agentId, tracks, { awake = true } = {}) {
      const id = String(agentId ?? "");
      if (!id) return null;
      const book = load();
      const prev = book.agents[id] ?? null;
      const nowMs = now().getTime();
      const pool = (Array.isArray(tracks) ? tracks : []).map((one) => normalizePlayingTrack(one)).filter(Boolean);

      // 睡了或歌单空了：关掉，而且醒来再开一轮（不留「什么时候再开」的旧账）。
      if (!awake || !pool.length) {
        if (prev && prev.mode === "listening") put(id, { mode: "off", nextOpenAt: null });
        else if (prev?.nextOpenAt) put(id, { mode: "off", nextOpenAt: null });
        return null;
      }

      if (!prev || prev.mode === "off") {
        if (prev?.nextOpenAt && nowMs < Number(new Date(prev.nextOpenAt))) return null;
        return startSession(id, pool, nowMs);
      }

      // 这一轮听够了：关掉，隔一两个小时再想起来。
      if (prev.sessionEndsAt && nowMs >= Number(new Date(prev.sessionEndsAt))) {
        put(id, {
          mode: "off",
          nextOpenAt: new Date(nowMs + between(REST_MIN_MS, REST_MAX_MS, rng)).toISOString(),
        });
        return null;
      }

      // 这首放完了：单曲循环就再放一遍（有上限），否则接歌单下一首。
      if (!prev.endsAt || nowMs >= Number(new Date(prev.endsAt))) {
        if (prev.loop && prev.loopPlays < LOOP_MAX_PLAYS - 1) {
          return put(id, {
            ...prev,
            endsAt: new Date(nowMs + trackLengthMs(prev.track)).toISOString(),
            loopPlays: prev.loopPlays + 1,
          });
        }
        const nextTrack = pickPlayingTrack(pool, { afterId: prev.track?.id ?? "", rng });
        if (!nextTrack) return prev;
        return put(id, {
          ...prev,
          track: nextTrack,
          endsAt: new Date(nowMs + trackLengthMs(nextTrack)).toISOString(),
          loop: false,
          loopPlays: 0,
        });
      }

      return prev;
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