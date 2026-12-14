/**
 * lib/music-dropby.js — 她在放歌时，ta 偶尔路过搭一句（2026-12-04）。
 *
 * 她定的规矩：
 *   · 这首也在 ta 自己歌单里 → ta 可以说「我也喜欢，一起听吧」；
 *   · 不在 ta 歌单里 → 也能偶尔问一句好不好听，不用装懂；
 *   · 不用太勤。
 *
 * 所以这里只管一件事：这一首、此刻，该不该开口。说什么归 compose 里的
 * musicDropbySpec，怎么发归 index.js，这边是纯逻辑 + 一本小账。
 *
 * 几条不给开口的：
 *   · 刚点开 20 秒内不说——那会儿她自己都还没听进去；
 *   · 一首歌只在前 10 分钟里值得提，过了就当没听见；
 *   · 同一首只说一次，天天重复「这首我也喜欢」那是复读机；
 *   · 已经在一起听了、正在等她回话，或者盘上刚散过场，都不插嘴；
 *   · 3 小时内说过就不再开口，一天最多 2 次。
 */

import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./persistence.js";

/** 两次搭话之间至少隔这么久。 */
export const DROPBY_COOLDOWN_MS = 3 * 60 * 60 * 1000;
/** 一天最多搭几次。 */
export const DROPBY_DAILY_CAP = 2;
/** 刚点开不算，等她自己听进去一点。 */
export const DROPBY_MIN_MS = 20 * 1000;
/** 一首歌只在前 10 分钟里值得提。 */
export const DROPBY_WINDOW_MS = 10 * 60 * 1000;
/** 记账只留最近说过的这些首，不用无限长。 */
export const DROPBY_SAID_KEEP = 40;

/** 这一首才放没多久就不说，等真听进去一点。 */
export const TOGETHER_MIN_PROGRESS_S = 60;
/** 合听搭话自己的一本账：跟独听那本互不串味。 */
export const TOGETHER_COOLDOWN_MS = 30 * 60 * 1000;
/** 安静的那一次不许立刻重来；过完这一小段才再给一次机会。 */
export const TOGETHER_QUIET_MS = 10 * 60 * 1000;
/** 候选最多挑几首。多了一起到处都是，反而不像随手一说。 */
export const TOGETHER_CANDIDATE_LIMIT = 3;

const fileOf = (dataDir) => path.join(dataDir, "v2", "music-dropby.json");

/** 本地日：一天从 0 点算。 */
export function dayOf(date = new Date()) {
  const d = new Date(date);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

/**
 * 这一首、此刻，该不该开口。
 *
 * @returns {{ ok: true, mode: "invite"|"chat", trackId: string } | { ok: false, reason: string }}
 */
export function decideDropby({
  seen = null,
  ownIds = [],
  together = null,
  lastAt = "",
  day = "",
  todayCount = 0,
  saidIds = [],
  now = new Date(),
} = {}) {
  const nowMs = new Date(now).getTime();
  const trackId = String(seen?.trackId ?? "");
  if (!trackId) return { ok: false, reason: "no-track" };
  if (saidIds.includes(trackId)) return { ok: false, reason: "already-said" };
  if (together && (together.state === "joined" || together.state === "invited" || together.state === "asked")) {
    return { ok: false, reason: "together" };
  }
  const age = nowMs - Number(new Date(seen.at ?? 0));
  if (!Number.isFinite(age) || age < DROPBY_MIN_MS) return { ok: false, reason: "too-soon" };
  if (age > DROPBY_WINDOW_MS) return { ok: false, reason: "stale" };
  if (dayOf(now) !== String(day ?? "")) {
    // 换日了：冷却和次数都重新算，只剩「同一首不说第二次」还作数。
  } else {
    if (todayCount >= DROPBY_DAILY_CAP) return { ok: false, reason: "daily-cap" };
    if (lastAt && nowMs - Number(new Date(lastAt)) < DROPBY_COOLDOWN_MS) {
      return { ok: false, reason: "cooldown" };
    }
  }
  return { ok: true, mode: ownIds.includes(trackId) ? "invite" : "chat", trackId };
}

/* ── 合听时的主动搭话（2026-12-05）─────────────────────────────
 *
 * 跟上面那条「她放歌时路过搭一句」是两条路：那条是独听时偶尔说一句，
 * 这条是已经在一起听时，就着此刻真在放的那一首说一句。
 * 账也分开：独听的冷却、一天两条、同一首只说一次都不算进这条；
 * 这条自己记「这一场说过了」和「刚安静过」，互不串味。
 */

/** 歌手名拆成可比的小名：逗号、顿号、斜杠、&、feat. 都算分人。 */
function artistTokens(value) {
  const text = String(value ?? "").replace(/\s*(?:feat\.?|ft\.?|with)\s*/iu, ",");
  return text
    .split(/\s*(?:、|，|,|\/|／|&|＋|\+|;；|｜|\||·)\s*/u)
    .map((one) => one.replace(/\s+/gu, " ").trim().toLowerCase())
    .filter(Boolean);
}

/**
 * 从 ta 自己的歌单里挑几首跟此刻这首同一位歌手的，给模型当素材。
 *
 * 只认账面：歌手名对得上才算；此刻这首、以及她任何一张歌单里已有的，
 * 都排除在外（挑选范围在提示词里写明，不让模型以为还有别的）。
 */
export function pickTogetherCandidates({ track = null, partnerLists = [], herLists = [], limit = TOGETHER_CANDIDATE_LIMIT } = {}) {
  const currentId = String(track?.id ?? "");
  const tokens = new Set(artistTokens(track?.artists));
  if (!currentId || !tokens.size) return [];
  const hers = new Set();
  for (const list of Array.isArray(herLists) ? herLists : []) {
    for (const row of Array.isArray(list?.tracks) ? list.tracks : []) {
      const id = String(row?.id ?? "");
      if (id) hers.add(id);
    }
  }
  const seen = new Set([currentId]);
  const out = [];
  const max = Math.max(1, Number(limit) || TOGETHER_CANDIDATE_LIMIT);
  for (const list of Array.isArray(partnerLists) ? partnerLists : []) {
    for (const row of Array.isArray(list?.tracks) ? list.tracks : []) {
      const id = String(row?.id ?? "");
      if (!id || seen.has(id) || hers.has(id)) continue;
      const rowTokens = new Set(artistTokens(row?.artists));
      let shared = false;
      for (const token of tokens) {
        if (rowTokens.has(token)) { shared = true; break; }
      }
      if (!shared) continue;
      seen.add(id);
      out.push({
        id,
        title: String(row?.title ?? "").slice(0, 120),
        artists: String(row?.artists ?? "").slice(0, 120),
        album: String(row?.album ?? "").slice(0, 120),
        listName: String(list?.name ?? "").slice(0, 24),
        source: String(row?.source ?? "").slice(0, 16),
      });
      if (out.length >= max) return out;
    }
  }
  return out;
}

/**
 * 合听这一场，此刻该不该就着这首说一句。
 *
 * 只在 joined 时成立；一场只说一次，跨场有冷却，刚安静过的不立刻重来。
 * @returns {{ ok: true, mode: "together", trackId: string, sessionId: string } | { ok: false, reason: string }}
 */
export function decideTogetherDropby({
  together = null,
  trackId = "",
  playing = false,
  sessionId = "",
  progress = 0,
  ownSessionId = "",
  lastAt = "",
  quietSessionId = "",
  quietTrackId = "",
  quietAt = "",
  now = new Date(),
} = {}) {
  const nowMs = new Date(now).getTime();
  const id = String(trackId ?? "");
  const sid = String(sessionId ?? "");
  if (!id) return { ok: false, reason: "no-track" };
  if (!sid) return { ok: false, reason: "no-session" };
  if (!playing) return { ok: false, reason: "not-playing" };
  if (!together || together.state !== "joined" || !together.agentId) return { ok: false, reason: "not-together" };
  if (String(ownSessionId) === sid) return { ok: false, reason: "session-said" };
  if ((Number(progress) || 0) < TOGETHER_MIN_PROGRESS_S) return { ok: false, reason: "too-soon" };
  if (lastAt && nowMs - Number(new Date(lastAt)) < TOGETHER_COOLDOWN_MS) return { ok: false, reason: "cooldown" };
  if (String(quietSessionId) === sid && String(quietTrackId) === id && quietAt
    && nowMs - Number(new Date(quietAt)) < TOGETHER_QUIET_MS) {
    return { ok: false, reason: "quiet" };
  }
  return { ok: true, mode: "together", trackId: id, sessionId: sid };
}

function normalizeTogether(value) {
  const src = value && typeof value === "object" ? value : {};
  return {
    sessionId: String(src.sessionId ?? "").slice(0, 64),
    trackId: String(src.trackId ?? "").slice(0, 32),
    lastAt: typeof src.lastAt === "string" ? src.lastAt : "",
    quietSessionId: String(src.quietSessionId ?? "").slice(0, 64),
    quietTrackId: String(src.quietTrackId ?? "").slice(0, 32),
    quietAt: typeof src.quietAt === "string" ? src.quietAt : "",
  };
}

export function createMusicDropby(dataDir, { now = () => new Date() } = {}) {
  let cache = null;

  const load = () => {
    if (cache) return cache;
    try {
      const raw = JSON.parse(fs.readFileSync(fileOf(dataDir), "utf8"));
      const seen = raw?.seen && typeof raw.seen === "object" ? raw.seen : null;
      cache = {
        seen: seen?.trackId
          ? {
            trackId: String(seen.trackId).slice(0, 32),
            title: String(seen.title ?? "").slice(0, 120),
            artists: String(seen.artists ?? "").slice(0, 120),
            at: typeof seen.at === "string" ? seen.at : new Date().toISOString(),
          }
          : null,
        lastAt: typeof raw?.lastAt === "string" ? raw.lastAt : "",
        day: typeof raw?.day === "string" ? raw.day : "",
        count: Math.max(0, Number(raw?.count) || 0),
        said: Array.isArray(raw?.said) ? raw.said.map((one) => String(one).slice(0, 32)).slice(-DROPBY_SAID_KEEP) : [],
        together: normalizeTogether(raw?.together),
      };
    } catch {
      cache = { seen: null, lastAt: "", day: "", count: 0, said: [], together: normalizeTogether(null) };
    }
    return cache;
  };

  const save = (next) => {
    cache = next;
    try {
      writeJsonAtomic(fileOf(dataDir), next);
    } catch {
      // 写不进去不影响这一轮。
    }
  };

  return {
    /** 她在放什么（没在放就 null）。 */
    current() {
      const book = load();
      return book.seen ? { ...book.seen } : null;
    },

    /** 她换歌了：只有换了才记，同一首反复上报不刷新时间，不然永远停在前 20 秒。 */
    saw(track) {
      const id = String(track?.id ?? "").slice(0, 32);
      if (!id) return null;
      const book = load();
      if (book.seen?.trackId === id) return book.seen;
      const seen = {
        trackId: id,
        title: String(track?.title ?? "").slice(0, 120),
        artists: String(track?.artists ?? "").slice(0, 120),
        at: new Date(now()).toISOString(),
      };
      save({ ...book, seen });
      return seen;
    },

    /** 没在放了（停了、关了）：清掉，免得半小时后拿一首早就不放的歌去搭话。 */
    clearSeen() {
      const book = load();
      if (!book.seen) return;
      save({ ...book, seen: null });
    },

    /**
     * 该不该开口。ownIds 是这位伙伴歌单里的曲目 id。
     */
    decide({ ownIds = [], together = null } = {}) {
      const book = load();
      return decideDropby({
        seen: book.seen,
        ownIds,
        together,
        lastAt: book.lastAt,
        day: book.day,
        todayCount: book.count,
        saidIds: book.said,
        now: now(),
      });
    },

    /** 合听那本账的当前样子。 */
    togetherBook() {
      return { ...load().together };
    },

    /** 合听这一场该不该说一句（账是自己的，不读独听那本）。 */
    decideTogether(args = {}) {
      const book = load();
      return decideTogetherDropby({ ...book.together, ownSessionId: book.together.sessionId, now: now(), ...args });
    },

    /** 真发出去了才记这一场说过；没发成的不吃掉「一场只说一次」。 */
    markTogetherSent(sessionId, trackId) {
      const book = load();
      const sid = String(sessionId ?? "").slice(0, 64);
      const id = String(trackId ?? "").slice(0, 32);
      if (!sid || !id) return;
      save({ ...book, together: { ...book.together, sessionId: sid, trackId: id, lastAt: new Date(now()).toISOString() } });
    },

    /** 安静的这一次也记下来，免得同一首跟着模型问个没完。 */
    markTogetherQuiet(sessionId, trackId) {
      const book = load();
      const sid = String(sessionId ?? "").slice(0, 64);
      const id = String(trackId ?? "").slice(0, 32);
      if (!sid || !id) return;
      save({ ...book, together: { ...book.together, quietSessionId: sid, quietTrackId: id, quietAt: new Date(now()).toISOString() } });
    },

    /** 真发出去了才记账：没发成的重试不该吃掉一次额度。 */
    markSent(trackId) {
      const book = load();
      const id = String(trackId ?? "").slice(0, 32);
      if (!id) return;
      const today = dayOf(now());
      const count = book.day === today ? book.count + 1 : 1;
      const said = [...book.said.filter((one) => one !== id), id].slice(-DROPBY_SAID_KEEP);
      save({ ...book, lastAt: new Date(now()).toISOString(), day: today, count, said });
    },
  };
}