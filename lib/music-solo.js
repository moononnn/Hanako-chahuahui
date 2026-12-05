/**
 * lib/music-solo.js — 她加入「ta 发起的一起听」时，先把自己的队列和进度押在这本账上。
 *
 * 为什么需要（2026-12-05）：接受 ta 的邀请会把全局队列换成 ta 那份歌单；
 * 以前散场只把状态改成 declined，队列一直留着——她的播放器上摆着别人的歌，
 * 重载也还是那样。现在接管前先拍一张快照，散场时按快照原样还回去。
 *
 * 纪律：
 * · 只有「真有旧队列」才留底。接受前队列是空的，就不写快照，
 *   散场时也没有旧进度可以还，只能回到安全暂停（不凭空造）。
 * · 只碰队列与播放账，绝不动歌单本身。
 */
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./persistence.js";
import { normalizeQueue } from "./music-queue.js";

const fileOf = (dataDir) => path.join(dataDir, "v2", "music-solo.json");

function text(value, max) {
  return String(value ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").trim().slice(0, max);
}

function numberOr(value, fallback = 0) {
  const next = Number(value);
  return Number.isFinite(next) ? next : fallback;
}

/** 快照归一化。没有可还的旧队列（空队列）就整张不作数。 */
export function normalizeSoloSnapshot(value) {
  const src = value && typeof value === "object" ? value : {};
  const queueSrc = src.queue && typeof src.queue === "object" ? src.queue : null;
  const queue = queueSrc ? normalizeQueue(queueSrc) : null;
  if (!queue || !queue.tracks.length) return null;
  const resumeSrc = src.resume && typeof src.resume === "object" ? src.resume : {};
  const progress = numberOr(resumeSrc.progress, 0);
  return {
    queue,
    resume: {
      listId: text(resumeSrc.listId, 40),
      index: Math.max(0, Math.floor(numberOr(resumeSrc.index, 0))),
      trackId: text(resumeSrc.trackId, 32),
      /** 散场一律先停着；进度只是「下次点开接着听的位置」，不是自动重放。 */
      progress: Math.max(0, Math.min(86400, Math.round(progress * 10) / 10)),
      durationMs: Math.max(0, Math.round(numberOr(resumeSrc.durationMs, 0))),
      lyricsLine: text(resumeSrc.lyricsLine, 200),
      lyricsAt: Math.max(0, Math.round(numberOr(resumeSrc.lyricsAt, 0))),
    },
    at: typeof src.at === "string" ? src.at : null,
  };
}

export function createMusicSolo(dataDir, { now = () => new Date() } = {}) {
  let cache;

  const load = () => {
    if (cache !== undefined) return cache;
    try {
      cache = normalizeSoloSnapshot(JSON.parse(fs.readFileSync(fileOf(dataDir), "utf8"))?.solo);
    } catch {
      cache = null;
    }
    return cache;
  };

  const clear = () => {
    cache = null;
    try {
      // 写空而不是删文件：原子落盘那条路已经处理过 Windows 上的占用重试。
      writeJsonAtomic(fileOf(dataDir), { solo: null });
    } catch {
      // 清不掉不影响这一轮散场，内存里那份已经不作数了。
    }
  };

  return {
    /** 接管前拍一张。空队列不写（没有旧东西可还）。 */
    capture({ queue = null, playback = null } = {}) {
      const snap = normalizeSoloSnapshot({
        queue: queue && typeof queue === "object" ? queue : null,
        resume: playback && typeof playback === "object" ? playback : null,
        at: new Date(now()).toISOString(),
      });
      if (!snap) {
        clear();
        return null;
      }
      cache = snap;
      try {
        writeJsonAtomic(fileOf(dataDir), { solo: snap });
      } catch {
        // 写不进去就只在内存里认这一份，不散场时强行还。
      }
      return snap;
    },

    peek() {
      return load();
    },

    /** 取走并清空：一次散场只用一次，不能反复还。 */
    consume() {
      const snap = load();
      clear();
      return snap;
    },
  };
}

/**
 * 现在这份队列是不是「这一场 ta 的那份」。
 *
 * 她中途自己点了歌（换成她自己的歌单、或搜索里单放一首），队列就不再是 ta 的了。
 * 那时候散场只改状态，谁也不许动她的队列——「切回自己听」不该被当成要恢复的旧账。
 */
export function queueIsSessionQueue(queue, together) {
  const listId = String(queue?.source?.listId ?? "");
  if (!listId) return false;
  return String(together?.listId ?? "") === listId;
}

/**
 * 接管前拍快照。队列与进度都从调用方手里那两份账上现取，不自己猜。
 * 拿不到账本就当作没拍到，散场时走「清掉 ta 的队列」那条路。
 */
export function captureSoloSnapshot({ musicQueue, musicPlayback, solo } = {}) {
  if (!solo || typeof solo.capture !== "function") return null;
  try {
    return solo.capture({
      queue: musicQueue && typeof musicQueue.get === "function" ? musicQueue.get() : null,
      playback: musicPlayback && typeof musicPlayback.get === "function" ? musicPlayback.get() : null,
    });
  } catch {
    return null;
  }
}

/**
 * 散场还队列。
 *
 * 有快照：整份队列按原来的顺序、原来的位置还回去，进度也只还在「对得上那首」时。
 * 没有快照（旧版本漏下来的、或接受前本来就是空队列）：把 ta 的队列从她界面拿走，
 * 播放账回到安全暂停。两条路都不自动开声。
 */
export function restoreSoloQueue({ musicQueue, musicPlayback, solo } = {}) {
  let snap = null;
  try {
    snap = solo && typeof solo.consume === "function" ? solo.consume() : null;
  } catch {
    snap = null;
  }

  if (snap && snap.queue && Array.isArray(snap.queue.tracks) && snap.queue.tracks.length
    && musicQueue && typeof musicQueue.replace === "function") {
    let queue = null;
    try {
      queue = musicQueue.replace(snap.queue);
    } catch {
      queue = null;
    }
    if (queue) {
      const resume = snap.resume ?? {};
      const trackId = String(queue.current?.id ?? "");
      const sameTrack = Boolean(trackId) && text(resume.trackId, 32) === trackId;
      const patch = {
        listId: String(queue.source?.listId ?? ""),
        index: queue.index,
        trackId,
        playing: false,
        progress: sameTrack ? numberOr(resume.progress, 0) : 0,
        durationMs: Math.max(0, Math.round(numberOr(sameTrack ? resume.durationMs : queue.current?.durationMs, 0))),
        lyricsLine: "",
        lyricsAt: 0,
        steer: null,
      };
      const playback = musicPlayback && typeof musicPlayback.set === "function"
        ? musicPlayback.set(patch) : null;
      return { queue, playback, restored: true };
    }
  }

  let queue = null;
  try {
    queue = musicQueue && typeof musicQueue.clear === "function" ? musicQueue.clear() : null;
  } catch {
    queue = null;
  }
  const playback = musicPlayback && typeof musicPlayback.set === "function"
    ? musicPlayback.set({
      listId: "", index: 0, trackId: "", playing: false,
      progress: 0, durationMs: 0, lyricsLine: "", lyricsAt: 0, steer: null,
    })
    : null;
  return { queue, playback, restored: false };
}
