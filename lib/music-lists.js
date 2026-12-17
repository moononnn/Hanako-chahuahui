/**
 * lib/music-lists.js — 歌单：她的，和每位伙伴各自的。
 *
 * 两件事得先说清：
 *
 * 1) **歌单是按人分的**。`agentId` 空串就是她自己的那份，有值就是那位伙伴的。
 *    伙伴的歌单是 ta 自己的东西，不是"给她攒的收藏夹"——所以不合并、不互通，
 *    要听就整份听，要分享就一首一首分。
 *
 * 2) **曲目只存元信息，不存播放地址**。网易云的直链里带时间戳，几十分钟就废，
 *    存下来第二天全是一堆死链。地址一律现取，见 lib/netease.js 的 resolveAudioUrl。
 *
 * 这份文件只管形状和增删，不碰网络、不碰模型。
 */
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./persistence.js";

/** 单个歌单最多放多少首。够用，也不至于把文件写成一个怪物。 */
export const MAX_TRACKS_PER_LIST = 500;
/** 一个人最多几个歌单。 */
export const MAX_LISTS_PER_OWNER = 12;
/** 歌单名长度。 */
export const MAX_LIST_NAME = 24;

const fileOf = (dataDir) => path.join(dataDir, "v2", "music-lists.json");

function text(value, max) {
  return String(value ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").trim().slice(0, max);
}

/** 曲目归属哪个音源（2026-12-02）。老数据没这个字段，一律当网易云。 */
export const MUSIC_SOURCES = Object.freeze(["netease", "bilibili"]);

/** B 站那一路的曲目 id：`bv:BVxxxxxxxxxx:分P的cid`。 */
export const BILI_TRACK_ID_RE = /^bv:BV[0-9A-Za-z]{10}:\d{1,12}$/u;

/** 曲目归一化。id 的规矩按音源分：网易云是数字歌曲 ID，B 站是 bv:…:cid。 */
export function normalizeTrack(raw, at = new Date().toISOString()) {
  const src = raw && typeof raw === "object" ? raw : {};
  const source = src.source === "bilibili" ? "bilibili" : "netease";
  const id = text(src.id, 48);
  if (source === "bilibili") {
    if (!BILI_TRACK_ID_RE.test(id)) return null;
  } else if (!/^\d{1,20}$/u.test(id)) {
    return null;
  }
  const title = text(src.title, 120);
  if (!title) return null;
  const durationMs = Number(src.durationMs);
  return {
    id,
    /** netease 或 bilibili。界面靠它标来源，播放靠它选取流的路。 */
    source,
    title,
    artists: text(src.artists, 120),
    album: text(src.album, 120),
    /**
     * 别名（2026-12-03）：DJ 版、慢摇、remix 这类风格线索就写在这里。
     * 以前解析完就丢了，于是伙伴「看名字秒切」这件事根本没有料可用。
     */
    alias: text(src.alias, 120),
    cover: /^https:\/\//iu.test(String(src.cover ?? "")) ? String(src.cover).slice(0, 500) : "",
    durationMs: Number.isFinite(durationMs) ? Math.max(0, Math.round(durationMs)) : 0,
    /**
     * 伙伴自己那份歌单里带一句「为什么留着这首」（2026-12-02）。
     * 只有生成出来的歌单有，搜索来的曲目是空的，所以前端不用管它。
     */
    why: text(src.why, 80),
    /**
     * B 站那条是第几 P（2026-12-02）。
     * 存它是为了拼「去 B 站看」的地址：一个十 P 的合集，不带 p 就只能到第一 P。
     * 网易云的曲目这一格永远是 0。
     */
    biliPage: Number.isFinite(Number(src.biliPage)) && Number(src.biliPage) > 0
      ? Math.floor(Number(src.biliPage)) : 0,
    addedAt: typeof src.addedAt === "string" ? src.addedAt : at,
  };
}

/** 歌单归一化。曲目按 id 去重，先来的留位置。 */
export function normalizeList(raw, at = new Date().toISOString()) {
  const src = raw && typeof raw === "object" ? raw : {};
  const id = text(src.id, 40);
  if (!/^lst_[A-Za-z0-9]{6,32}$/u.test(id)) return null;
  const seen = new Set();
  const tracks = [];
  for (const one of Array.isArray(src.tracks) ? src.tracks : []) {
    const track = normalizeTrack(one, at);
    if (!track || seen.has(track.id)) continue;
    seen.add(track.id);
    tracks.push(track);
    if (tracks.length >= MAX_TRACKS_PER_LIST) break;
  }
  return {
    id,
    agentId: text(src.agentId, 60),
    name: text(src.name, MAX_LIST_NAME) || "没起名字的歌单",
    /**
     * 默认那张（2026-12-03）：不能改名、不能删。
     * 以前谁都能改，结果她把自己唯一那张改名又删了，歌就变成无家可归。
     */
    isDefault: src.isDefault === true,
    tracks,
    createdAt: typeof src.createdAt === "string" ? src.createdAt : at,
    updatedAt: typeof src.updatedAt === "string" ? src.updatedAt : at,
  };
}

export function normalizeLists(value, at = new Date().toISOString()) {
  const seen = new Set();
  const rows = [];
  for (const raw of Array.isArray(value) ? value : []) {
    const list = normalizeList(raw, at);
    if (!list || seen.has(list.id)) continue;
    seen.add(list.id);
    rows.push(list);
  }
  return rows;
}

/**
 * 把「默认那张」标出来（2026-12-03）。
 *
 * 老数据里没有这个旗子，所以这里现算：一个人名下第一张就是默认。
 * 不改盘，只把结果盖在返回的副本上——改名/删除的守卫也读同一份，不会一边认一边不认。
 */
export function withDefaults(lists) {
  const rows = Array.isArray(lists) ? lists : [];
  const owners = new Set(rows.map((one) => one.agentId));
  const first = new Map();
  for (const one of rows) {
    if (one.isDefault && !first.has(one.agentId)) first.set(one.agentId, one.id);
  }
  for (const one of rows) {
    if (first.has(one.agentId)) continue;
    first.set(one.agentId, one.id);
  }
  return rows.map((one) => ({ ...one, isDefault: first.get(one.agentId) === one.id }));
}

/** 造一个新歌单。id 里带时间戳和随机段，避免同一个人同一秒建两个撞上。 */
export function makeList({ agentId = "", name = "", now = new Date() } = {}) {
  const stamp = now.getTime().toString(36);
  const salt = Math.random().toString(36).slice(2, 8);
  return {
    id: `lst_${stamp}${salt}`,
    agentId: String(agentId ?? ""),
    name: text(name, MAX_LIST_NAME) || "新歌单",
    tracks: [],
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
  };
}

/**
 * 往歌单里加一首。同一首已经在里面就只更新元信息、位置不动——
 * 她连着点两次「加入歌单」，不该出现两条一样的。
 */
export function addTrackTo(list, track, now = new Date()) {
  if (!list || !track) return { list, added: false };
  const at = new Date(now).toISOString();
  const row = normalizeTrack(track, at);
  if (!row) return { list, added: false };

  const at_i = list.tracks.findIndex((one) => one.id === row.id);
  const tracks = at_i >= 0
    ? list.tracks.map((one, index) => (index === at_i ? { ...one, ...row, addedAt: one.addedAt } : one))
    : [{ ...row, addedAt: at }, ...list.tracks];

  return {
    list: { ...list, tracks: tracks.slice(0, MAX_TRACKS_PER_LIST), updatedAt: at },
    added: at_i < 0,
  };
}

export function removeTrackFrom(list, trackId, now = new Date()) {
  if (!list) return { list, removed: false };
  const id = text(trackId, 32);
  const tracks = list.tracks.filter((one) => one.id !== id);
  if (tracks.length === list.tracks.length) return { list, removed: false };
  return { list: { ...list, tracks, updatedAt: new Date(now).toISOString() }, removed: true };
}

/**
 * 歌单仓库。
 *
 * 读写都容错：文件坏了就当空，不抛。丢一份歌单比让整个 App 起不来好得多。
 */
export function createMusicLists(dataDir, { now = () => new Date() } = {}) {
  const file = fileOf(dataDir);
  const stampOf = () => {
    try {
      const st = fs.statSync(file, { bigint: true });
      return `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`;
    } catch {
      return null;
    }
  };
  /**
   * 轮询里的 partnerPlayingFor 会给每位伙伴各调一次 of()；以前每次调用都读盘 + JSON.parse。
   * 现在磁盘文件没变就直接复用上一次次归一结果；返回的是只读视图，调用方不得就地改它。
   */
  let cache = { stamp: null, lists: null };
  const view = () => {
    const stamp = stampOf();
    if (stamp !== null && cache.lists && cache.stamp === stamp) return cache.lists;
    let rows;
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      rows = normalizeLists(raw?.lists, new Date(now()).toISOString());
    } catch {
      return [];
    }
    if (stamp !== null) cache = { stamp, lists: rows };
    return rows;
  };
  /** 要改账时拿独立副本，别把缓存里的对象改脏。 */
  const read = () => structuredClone(view());

  const write = (lists) => {
    writeJsonAtomic(file, { lists });
    cache = { stamp: null, lists: null };
    return lists;
  };

  return {
    /** 某个人的全部歌单。agentId 空串 = 她的。 */
    of(agentId = "") {
      const who = String(agentId ?? "");
      return withDefaults(view()).filter((one) => one.agentId === who);
    },

    get(id) {
      const wanted = text(id, 40);
      return withDefaults(view()).find((one) => one.id === wanted) || null;
    },

    /** 全部（连别人的一起）：面板要分两份，默认那张也一并标出来。 */
    all() {
      return withDefaults(view());
    },

    create({ agentId = "", name = "" } = {}) {
      const lists = read();
      const who = String(agentId ?? "");
      if (lists.filter((one) => one.agentId === who).length >= MAX_LISTS_PER_OWNER) {
        const error = new Error("歌单太多了，先整理一下再加");
        error.code = 409;
        throw error;
      }
      const list = makeList({ agentId: who, name, now: now() });
      write([...lists, list]);
      return list;
    },

    /**
     * 一次把整份歌单写进去。
     *
     * 存在的理由是顺序：addTrackTo 是往头上插的（界面里「刚加的」应该在最前面），
     * 而生成的歌单有自己的先后，逐首 add 会把它整个倒过来。
     */
    createWithTracks({ agentId = "", name = "", tracks = [] } = {}) {
      const lists = read();
      const who = String(agentId ?? "");
      if (lists.filter((one) => one.agentId === who).length >= MAX_LISTS_PER_OWNER) {
        const error = new Error("歌单太多了，先整理一下再加");
        error.code = 409;
        throw error;
      }
      const stamp = new Date(now()).toISOString();
      const seen = new Set();
      const rows = [];
      for (const one of Array.isArray(tracks) ? tracks : []) {
        const track = normalizeTrack(one, stamp);
        if (!track || seen.has(track.id)) continue;
        seen.add(track.id);
        rows.push(track);
        if (rows.length >= MAX_TRACKS_PER_LIST) break;
      }
      const list = { ...makeList({ agentId: who, name, now: now() }), tracks: rows };
      write([...lists, list]);
      return list;
    },

    rename(id, name) {
      const wanted = text(id, 40);
      const next = text(name, MAX_LIST_NAME);
      const lists = read();
      // 默认那张不给改名（2026-12-03）：它是入口，改了名她下次就找不到自己那一张。
      const marked = withDefaults(lists).find((one) => one.id === wanted);
      if (marked?.isDefault) {
        const error = new Error("默认那张歌单不能改名");
        error.code = 409;
        throw error;
      }
      const at = new Date(now()).toISOString();
      let hit = null;
      const rows = lists.map((one) => {
        if (one.id !== wanted) return one;
        hit = { ...one, name: next || one.name, updatedAt: at };
        return hit;
      });
      if (!hit) return null;
      write(rows);
      return hit;
    },

    remove(id) {
      const wanted = text(id, 40);
      const lists = read();
      // 默认那张不给删（2026-12-03）：删了她就没有「放歌的地方」了。
      const marked = withDefaults(lists).find((one) => one.id === wanted);
      if (marked?.isDefault) {
        const error = new Error("默认那张歌单不能删");
        error.code = 409;
        throw error;
      }
      const rows = lists.filter((one) => one.id !== wanted);
      if (rows.length === lists.length) return false;
      write(rows);
      return true;
    },

    /**
     * 整张歌单重新排序（2026-12-03）。
     *
     * 她想要自己拖着排。传进来的是一串 id：认识的按这个顺序摆，
     * 没提到的（刚在别处加进来、前端还没刷到）保留原来的相对位置接在后面。
     */
    reorder(id, trackIds) {
      const wanted = text(id, 40);
      const lists = read();
      const list = lists.find((one) => one.id === wanted);
      if (!list) return null;
      const order = new Map();
      (Array.isArray(trackIds) ? trackIds : []).forEach((one, index) => {
        const key = text(one, 48);
        if (key && !order.has(key)) order.set(key, index);
      });
      if (!order.size) return list;
      const sorted = list.tracks
        .slice()
        .sort((a, b) => {
          const ai = order.has(a.id) ? order.get(a.id) : Number.MAX_SAFE_INTEGER;
          const bi = order.has(b.id) ? order.get(b.id) : Number.MAX_SAFE_INTEGER;
          if (ai === bi) return 0;
          return ai - bi;
        });
      const at = new Date(now()).toISOString();
      const next = { ...list, tracks: sorted, updatedAt: at };
      write(lists.map((one) => (one.id === wanted ? next : one)));
      return next;
    },

    addTrack(id, track) {
      const wanted = text(id, 40);
      const lists = read();
      let hit = null;
      let added = false;
      const rows = lists.map((one) => {
        if (one.id !== wanted) return one;
        const result = addTrackTo(one, track, now());
        hit = result.list;
        added = result.added;
        return hit;
      });
      if (!hit) return null;
      write(rows);
      return { list: hit, added };
    },

    removeTrack(id, trackId) {
      const wanted = text(id, 40);
      const lists = read();
      let hit = null;
      let removed = false;
      const rows = lists.map((one) => {
        if (one.id !== wanted) return one;
        const result = removeTrackFrom(one, trackId, now());
        hit = result.list;
        removed = result.removed;
        return hit;
      });
      if (!hit) return null;
      write(rows);
      return { list: hit, removed };
    },
  };
}