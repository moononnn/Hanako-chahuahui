/**
 * lib/music-queue.js — 现在要放的顺序。
 *
 * 歌单是仓库，队列是「接下来放什么」，两件事分开（2026-12-01 定的）。
 * 以前播放位置就是「歌单第几首」，于是切歌等于在歌单里挪格子、
 * 加一首歌会顺手改掉播放顺序。现在照主流播放器的做法：
 *
 *   点一首歌  → 用这首歌 + 它后面那些歌组成队列，从这首开始放
 *   加进队列  → 只是排到队尾，不动正在放的这首
 *   单曲播放  → 队列只这一首（搜索结果直接听走这条）
 *
 * 队列里存的是**曲目快照**，不是歌单的引用。歌单之后被改、被删、
 * 被同名歌顶掉，都不该让正在放的这首变样——Spotify 也是这么做的。
 */
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./persistence.js";
import { normalizeTrack } from "./music-lists.js";

/** 队列上限。够一整个歌单，也不至于把文件写成怪物。 */
export const MAX_QUEUE_TRACKS = 300;

const fileOf = (dataDir) => path.join(dataDir, "v2", "music-queue.json");

function text(value, max) {
  return String(value ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").trim().slice(0, max);
}

export const EMPTY_QUEUE = Object.freeze({
  tracks: [],
  index: 0,
  source: { listId: "", name: "" },
  updatedAt: null,
});

/** 队列归一化。曲目逐条过 normalizeTrack，脏的丢掉，索引夹回合法范围。 */
export function normalizeQueue(value) {
  const src = value && typeof value === "object" ? value : {};
  const tracks = [];
  for (const one of Array.isArray(src.tracks) ? src.tracks : []) {
    const track = normalizeTrack(one);
    if (track) tracks.push(track);
    if (tracks.length >= MAX_QUEUE_TRACKS) break;
  }
  const rawIndex = Number(src.index);
  const index = tracks.length
    ? Math.min(tracks.length - 1, Math.max(0, Number.isFinite(rawIndex) ? Math.floor(rawIndex) : 0))
    : 0;
  const source = src.source && typeof src.source === "object" ? src.source : {};
  return {
    tracks,
    index,
    /** 这一轮是不是洗过的（2026-12-03）：随机播放洗一轮、放完再洗。 */
    shuffle: src.shuffle === true,
    source: { listId: text(source.listId, 40), name: text(source.name, 24) },
    updatedAt: typeof src.updatedAt === "string" ? src.updatedAt : null,
  };
}

export function createMusicQueue(dataDir, { now = () => new Date() } = {}) {
  let cache = null;

  const load = () => {
    if (cache) return cache;
    try {
      cache = normalizeQueue(JSON.parse(fs.readFileSync(fileOf(dataDir), "utf8"))?.queue);
    } catch {
      cache = { ...EMPTY_QUEUE, tracks: [], source: { listId: "", name: "" } };
    }
    return cache;
  };

  const save = (next) => {
    cache = { ...next, updatedAt: new Date(now()).toISOString() };
    try {
      writeJsonAtomic(fileOf(dataDir), { queue: cache });
    } catch {
      // 写不进去不影响这一轮播放，内存里那份才是当前真相。
    }
    return cache;
  };

  return {
    get() {
      const queue = load();
      return { ...queue, current: queue.tracks[queue.index] || null };
    },

    /**
     * 从某个歌单开播。
     *
     * 2026-12-03 改：队列不再是一堆临时拼的曲子，它就是「这张歌单的播放顺序」。
     * 随机播放时这里直接洗一轮：当前这首先放，剩下打乱，所以一轮里不会重复，
     * 放完再洗（见 step）。
     */
    fromList(list, trackId, { shuffle = false } = {}) {
      if (!list || !Array.isArray(list.tracks) || !list.tracks.length) return null;
      const at = list.tracks.findIndex((one) => one.id === String(trackId ?? ""));
      const start = at >= 0 ? at : 0;
      const head = list.tracks[start];
      let tracks = list.tracks.slice(0, MAX_QUEUE_TRACKS);
      if (shuffle && tracks.length > 1) {
        const rest = tracks.filter((one) => one.id !== head.id);
        for (let i = rest.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          [rest[i], rest[j]] = [rest[j], rest[i]];
        }
        tracks = [head, ...rest];
      } else {
        tracks = list.tracks.slice(start, start + MAX_QUEUE_TRACKS);
      }
      if (!tracks.length) return null;
      const queue = save({
        tracks,
        index: 0,
        shuffle: Boolean(shuffle),
        source: { listId: text(list.id, 40), name: text(list.name, 24) },
      });
      return { ...queue, current: queue.tracks[0] };
    },

    /** 只放这一首：队列被这一首顶掉。搜索结果里「马上听」走这条。 */
    playOne(track) {
      const row = normalizeTrack(track);
      if (!row) return null;
      const queue = save({ tracks: [row], index: 0, source: { listId: "", name: "" } });
      return { ...queue, current: queue.tracks[0] };
    },

    /** 排到队尾。正在放的这首不受影响。同一首重复加就只留最早那条。 */
    add(track) {
      const row = normalizeTrack(track);
      if (!row) return null;
      const queue = load();
      if (queue.tracks.some((one) => one.id === row.id)) {
        return { ...queue, current: queue.tracks[queue.index] || null, added: false };
      }
      const tracks = [...queue.tracks, row].slice(0, MAX_QUEUE_TRACKS);
      const next = save({ ...queue, tracks });
      return { ...next, current: next.tracks[next.index] || null, added: true };
    },

    /** 上一首 / 下一首。到头就绕回去，跟播放器按钮的直觉一致。 */
    step(delta) {
      const queue = load();
      if (!queue.tracks.length) return null;
      const size = queue.tracks.length;
      const step = Number(delta || 0);
      /*
       * 随机那一轮走完不回头重放这轮的顺序（2026-12-03）：重新洗一遍再开一轮。
       * 不重洗的话「随机」只是个固定顺序在循环，听两天就会发现每一轮一模一样。
       */
      if (queue.shuffle && size > 1 && step > 0 && queue.index >= size - 1) {
        const tracks = [...queue.tracks];
        for (let i = tracks.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
        }
        const next = save({ ...queue, tracks, index: 0 });
        return { ...next, current: next.tracks[0], reshuffled: true };
      }
      const index = ((queue.index + step) % size + size) % size;
      const next = save({ ...queue, index });
      return { ...next, current: next.tracks[index] };
    },

    /** 直接跳到某一首。随机播放时前端自己挑好了位置，用这条同步。 */
    setIndex(value) {
      const queue = load();
      if (!queue.tracks.length) return null;
      const wanted = Number(value);
      const index = Number.isFinite(wanted)
        ? Math.min(queue.tracks.length - 1, Math.max(0, Math.floor(wanted)))
        : queue.index;
      const next = save({ ...queue, index });
      return { ...next, current: next.tracks[index] };
    },

    /** 队列里去掉某一首。正在放的那首被删掉时，位置停在原地（即下一首顶上来）。 */
    remove(trackId) {
      const queue = load();
      const id = String(trackId ?? "");
      const at = queue.tracks.findIndex((one) => one.id === id);
      if (at < 0) return { ...queue, current: queue.tracks[queue.index] || null, removed: false };
      const tracks = queue.tracks.filter((one) => one.id !== id);
      const index = tracks.length ? Math.min(queue.index > at ? queue.index - 1 : queue.index, tracks.length - 1) : 0;
      const next = save({ ...queue, tracks, index });
      return { ...next, current: next.tracks[next.index] || null, removed: true };
    },

    clear() {
      return save({ tracks: [], index: 0, source: { listId: "", name: "" } });
    },
  };
}