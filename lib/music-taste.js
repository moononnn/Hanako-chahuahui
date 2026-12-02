/**
 * lib/music-taste.js — ta 自己那份歌单。
 *
 * 2026-12-02 定的规矩：一起听「谁发起听谁的歌单」，所以伙伴这边必须真的有一份。
 * 「真的」有两个意思，缺一个这份歌单就废了：
 *
 *   1) **是 ta 的**。素材只取 ta 自己的注意方式、原生兴趣和世界领域，
 *      不从她聊过的话题、她的口味反推。ta 的歌单不是「给她攒的收藏夹」。
 *   2) **每首都存在**。模型报歌名靠记忆，必然有幻觉；报上来一首不存在的歌，
 *      她下次点播放就是一条死链。所以逐首去网易云核对，搜不到的一律不进歌单。
 *
 * 核对是有价格的：那边一道闸门，两次请求至少隔 2 秒，撞到 405/429 整体冷却 60 秒。
 * 十五首要三十秒起步。所以这份生成只放后台跑，绝不挡在对话中间。
 */
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./persistence.js";
import { normalizeTrack } from "./music-lists.js";

/** 核对完至少留下这么多首才值得落库；凑不够就整份不写，等下次重来。 */
export const MIN_TASTE_TRACKS = 6;
/** 让模型报几首。报得多核对得久，闸门只隔 2 秒，别贪。 */
export const TARGET_TASTE_TRACKS = 14;
/** 同一份歌单两次生成之间至少隔一天。 */
export const TASTE_RETRY_MS = 24 * 60 * 60 * 1000;
/** 一首歌搜回来最多看前几条命中。前三条里没有就是没有，往下翻只是白费请求。 */
const MATCH_LOOKAHEAD = 6;

const short = (value, max) => String(value ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, max);

const SYSTEM = [
  "你在替一位伙伴挑一份歌单。这份歌单是 ta 自己的，不是给谁准备的礼物，也不是播放量榜单。",
  "先读懂材料里 ta 的注意方式和偏好，再想 ta 平时真的会点开听什么。",
  "硬要求：",
  `- 报真实存在的歌，写准确歌名和歌手。报上来的每一首都会被逐首核对，搜不到的直接扔掉，所以别写记不准的，更别自己拼一个歌名出来。`,
  `- 一共 ${TARGET_TASTE_TRACKS} 首左右。宁可少报几首准的，不要凑数。`,
  "- 允许杂：老的和新的、中文和外文、唱的和对的，都可以混。要像一个人自己攒的，不要像一张「精选集」。",
  "- 每首写一句 why：ta 为什么留着这首。要具体（哪个时段听、听的是哪一句、连着什么习惯），不要写旋律优美、值得单曲循环这种。",
  "- 歌单名像 ta 会脱口而出的叫法，不要叫「我的歌单」「我的最爱」「精选」这类。",
  "- 不要出现她（用户）的名字、她的私事和你们的聊天内容。这份歌单在认识她之前也成立。",
  '严格输出 JSON：{"listName":"…","tracks":[{"title":"…","artists":"…","why":"…"}]}。一首都想不出来就输出 {"listName":"","tracks":[]}。',
].join("\n");

function hobbyLines(hobbies) {
  const lines = [];
  for (const one of Array.isArray(hobbies) ? hobbies : []) {
    if (!one || typeof one !== "object") continue;
    const pieces = [one.object, one.preference, one.ritual, one.friction].map((item) => short(item, 60)).filter(Boolean);
    if (pieces.length) lines.push(`· ${pieces.join(" / ")}`);
  }
  return lines;
}

/**
 * 生成用的两段文本。
 *
 * 只递 ta 自己的东西：人格的偏好结构、原生兴趣、世界领域。她聊过什么一概不进去，
 * 否则歌单就成了她的口味回声，那不叫 ta 有歌单。
 */
export function musicTasteSpec({ partnerName = "", personalityText = "", hobbies = [], worldInterests = [] } = {}) {
  const blocks = [`这位伙伴叫「${partnerName || "ta"}」。`];
  const material = String(personalityText ?? "").trim();
  if (material) blocks.push(`ta 的注意方式和偏好结构：\n${material}`);

  const hobby = hobbyLines(hobbies);
  if (hobby.length) blocks.push(`ta 自己的兴趣（落点 / 偏好 / 平时的小动作 / 边界）：\n${hobby.slice(0, 8).join("\n")}`);

  const world = (Array.isArray(worldInterests) ? worldInterests : [])
    .map((one) => {
      const name = short(one?.name, 20);
      const domains = (Array.isArray(one?.domains) ? one.domains : []).map((item) => short(item, 40)).filter(Boolean);
      return name ? `· ${name}${domains.length ? `：${domains.join("、")}` : ""}` : "";
    })
    .filter(Boolean);
  if (world.length) blocks.push(`ta 平时自己会去刷的东西：\n${world.slice(0, 4).join("\n")}`);

  blocks.push(`照上面这些，给 ta 定一份 ${TARGET_TASTE_TRACKS} 首左右的歌单。`);
  return { kind: "music-taste", systemPrompt: SYSTEM, userText: blocks.filter(Boolean).join("\n\n") };
}

/** 拆模型那段 JSON。花括号包着的东西得先剥出来，模型爱在外面垫一句「好的」。 */
export function parseMusicTasteReply(raw) {
  const text = String(raw ?? "").trim().replace(/^```(?:json)?\s*|```$/giu, "").trim();
  if (!text) return { listName: "", tracks: [] };
  let row = null;
  try {
    row = JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try { row = JSON.parse(text.slice(start, end + 1)); } catch { row = null; }
    }
  }
  if (!row || typeof row !== "object") return { listName: "", tracks: [] };

  const seen = new Set();
  const tracks = [];
  for (const one of Array.isArray(row.tracks) ? row.tracks : []) {
    const title = short(one?.title, 120);
    const artists = short(one?.artists, 120);
    if (!title) continue;
    const key = `${title.toLowerCase()}|${artists.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    tracks.push({ title, artists, why: short(one?.why, 80) });
    if (tracks.length >= 30) break;
  }
  return { listName: short(row.listName, 24), tracks };
}

/**
 * 比对用的归一键：去括号里的版本说明、去 feat/live 这类尾巴、去标点和空白。
 *
 * 中文没有词边界，所以英文那几个尾巴词用词边界匹配，中文的「现场版」「伴奏」
 * 直接按字面删。宁可多删，也不能把「晴天」和「晴天（Live）」判成两首不同的歌。
 */
export function normalizeForMatch(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[（(【\[].*?[)）】\]]/gu, " ")
    .replace(/(?:现场|演唱会|伴奏|纯音乐|女声版|男声版|翻唱|重制|新版|完整版|片段)/gu, " ")
    // 版本词后面跟的年份一块儿删：「Remastered 2019」不能剩个 2019 把两首不同的歌顶开。
    .replace(/\b(?:remaster(?:ed)?|version|edit)\b[\s-]*\d{0,4}/gu, " ")
    .replace(/\b(?:feat|ft|live|acoustic|demo|inst|instrumental|cover|radio)\b/gu, " ")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/** 只要第一个歌手。合唱曲报三个人，核对比对会一直不过在。 */
export function firstArtist(value) {
  return String(value ?? "").split(/[/、,;&＆]|feat\.?|ft\.?/iu).map((one) => one.trim()).filter(Boolean)[0] ?? "";
}

/** 名字包含也得够像：短的一边至少两个字，长的一边不能超过短的 1.6 倍。 */
function looksAlike(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const [small, big] = a.length <= b.length ? [a, b] : [b, a];
  if (small.length < 2) return false;
  if (!big.includes(small)) return false;
  return big.length <= Math.max(small.length + 4, Math.ceil(small.length * 1.6));
}

/** 搜回来的这条是不是 ta 报的那首。歌名必须像，歌手在有报的时候也得像。 */
export function trackLooksSame(want, song) {
  const wantTitle = normalizeForMatch(want?.title);
  const songTitle = normalizeForMatch(song?.title);
  if (!looksAlike(wantTitle, songTitle)) return false;
  const wantArtist = normalizeForMatch(firstArtist(want?.artists));
  if (!wantArtist) return true;
  const songArtist = normalizeForMatch(song?.artists);
  if (!songArtist) return false;
  return songArtist.includes(wantArtist) || looksAlike(wantArtist, normalizeForMatch(firstArtist(song?.artists)));
}

/**
 * 逐首核对。
 *
 * 每一首都是一次真搜（闸门 2 秒一次），所以这里的耗时是分钟级的，
 * 调用方得放后台。命中就当真是这一首；没命中就记账，不进歌单——
 * 宁可歌单少三首，不能让她点开一首死歌。
 *
 * @returns {{tracks: Array, missed: Array, stopped: boolean, tried: number}}
 */
export async function verifyMusicTaste(tracks, { search, onStep = null, maxTracks = TARGET_TASTE_TRACKS, fallback = null } = {}) {
  const rows = Array.isArray(tracks) ? tracks : [];
  const out = [];
  const missed = [];
  let stopped = false;
  let tried = 0;

  for (const want of rows) {
    if (out.length >= maxTracks) break;
    if (stopped) break;
    const keyword = [want?.title, firstArtist(want?.artists)].filter(Boolean).join(" ").trim();
    if (!keyword) continue;
    tried += 1;
    let result = null;
    try {
      result = await search(keyword);
    } catch (error) {
      // 撞限流就别硬顶：接着搜只会把冷却期越拖越长，剩下的留到下次。
      if (error?.cooldown) {
        stopped = true;
        missed.push({ ...want, reason: "cooldown" });
      } else {
        missed.push({ ...want, reason: short(error?.message, 40) || "search-failed" });
      }
      if (typeof onStep === "function") onStep({ keyword, ok: false, error });
      continue;
    }
    const songs = Array.isArray(result?.songs) ? result.songs : [];
    const hit = songs.slice(0, MATCH_LOOKAHEAD).find((song) => trackLooksSame(want, song)) ?? null;
    if (hit) {
      const row = normalizeTrack({
        id: hit.id,
        title: hit.title,
        artists: hit.artists,
        album: hit.album,
        cover: hit.cover,
        durationMs: hit.durationMs,
        why: want.why,
      });
      if (row) out.push({ ...row, why: short(want.why, 80) });
    } else {
      /*
       * 主源没有，就问一句备用源（2026-12-02）。
       * 这条是分享版的关键：别人不一定有网易云账号，那边大半只能听三十秒，
       * 歌单里要是全是那些，一起听等于放不完整。
       * 备用源也只收确切的：返回 null 就当没有，不拿一条「大致像」的去凑数。
       */
      let alt = null;
      if (typeof fallback === "function") {
        try {
          alt = await fallback(want);
        } catch {
          alt = null;
        }
      }
      const altRow = alt ? normalizeTrack({ ...alt, why: want.why }) : null;
      if (altRow) {
        out.push({ ...altRow, why: short(want.why, 80) });
      } else {
        missed.push({ ...want, reason: "not-found" });
      }
    }
    if (typeof onStep === "function") onStep({ keyword, ok: out.some((one) => one.title === want.title), title: want.title });
  }

  return { tracks: out, missed, stopped, tried };
}

const fileOf = (dataDir) => path.join(dataDir, "v2", "music-taste.json");

const emptyBook = () => ({ agents: {} });

function normalizeEntry(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    listId: short(src.listId, 40),
    at: typeof src.at === "string" ? src.at : null,
    tried: Number.isFinite(Number(src.tried)) ? Math.max(0, Math.floor(Number(src.tried))) : 0,
    found: Number.isFinite(Number(src.found)) ? Math.max(0, Math.floor(Number(src.found))) : 0,
    /** 没找到的那几首。ta 自己也得知道，不然会在对话里提一首根本不在歌单里的歌。 */
    missed: (Array.isArray(src.missed) ? src.missed : []).map((one) => ({
      title: short(one?.title, 120),
      artists: short(one?.artists, 120),
      reason: short(one?.reason, 40),
    })).filter((one) => one.title).slice(0, 40),
  };
}

/** 生成记录：哪份歌单、什么时候、核对了几首、丢了几首。只做账，不放歌。 */
export function createMusicTasteBook(dataDir) {
  const read = () => {
    try {
      const raw = JSON.parse(fs.readFileSync(fileOf(dataDir), "utf8"));
      const agents = {};
      for (const [key, value] of Object.entries(raw?.agents ?? {})) agents[key] = normalizeEntry(value);
      return { agents };
    } catch {
      return emptyBook();
    }
  };

  const write = (book) => {
    try { writeJsonAtomic(fileOf(dataDir), book); } catch { /* 账本写不进去不影响歌单本身 */ }
    return book;
  };

  return {
    get(agentId) {
      const key = String(agentId ?? "");
      const entry = read().agents[key];
      return entry ? { ...entry } : null;
    },

    /** 上一次尝试是什么时候。节流按这个算，失败也算一次，不然会疯狂重试。 */
    lastTryAt(agentId) {
      const entry = this.get(agentId);
      return Date.parse(entry?.at ?? "") || 0;
    },

    save(agentId, patch) {
      const key = String(agentId ?? "");
      const book = read();
      book.agents[key] = normalizeEntry({ ...(book.agents[key] ?? {}), ...(patch ?? {}), at: new Date().toISOString() });
      write(book);
      return { ...book.agents[key] };
    },

    clear(agentId) {
      const key = String(agentId ?? "");
      const book = read();
      delete book.agents[key];
      write(book);
    },
  };
}