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

/**
 * 歌单会自己长（2026-12-04 她定的）。
 *
 * 原来那份只建一次，建完就冻住：十四首摆在那里再不动，几张歌单的名字也定死了。
 * 真人的歌单不是这么用的——隔几天想起来往里塞一首，心情变了就另开一张，
 * 旧的也不会消失。所以有了下面这组慢一点的数字。
 */
/** 一次长几首。宁可只加一首准的，也不要一口气满十首。 */
export const GROW_TARGET_TRACKS = 3;
/** 长一次至少核到几首才落库。一首就够，这本来就不是「生成」而是「添一首」。 */
export const GROW_MIN_TRACKS = 1;
/** 两次之间隔多久。给区间不给定值：每天准点添一首就不像人了。 */
export const GROW_INTERVAL_MS = { min: 20 * 60 * 60 * 1000, max: 36 * 60 * 60 * 1000 };
/** 一张歌单长到这个数就别再往里塞了，该开新的了。 */
export const GROW_LIST_FULL = 25;
/** 一个伙伴最多养几张。比界面允许的 12 再紧一些，人自己的歌单不会铺得满屏都是。 */
export const GROW_MAX_LISTS = 6;
/**
 * 分家（2026-12-14 她提的）。
 *
 * “歌单不是后天加一张就行，而是随时间慢慢多长出别的歌单”——新歌每次只来一两首，
 * 为那点东西开新张不划算，模型也从来没开过。人真正常做的是分家：一张越积越多，
 * 某天发现里面其实是两类东西（夜里听的 / 路上听的），就把一类挪出去。
 */
/** 源歌单至少这么多首，才谈得上分家。 */
export const SPLIT_MIN_TRACKS = 10;
/** 分出去至少这么多首，不然像误触。 */
export const SPLIT_MIN_MOVED = 3;
/** 源歌单留至少这么多首，别分到空。 */
export const SPLIT_MIN_KEEP = 4;
/** 开新歌单至少隔这么久。不然心情一变就多一张，几天就满了。 */
export const NEW_LIST_GAP_MS = 5 * 24 * 60 * 60 * 1000;
/**
 * 一次没长成（模型没报、或报的全搜不到）时，隔多久再试。
 *
 * 不按 20～36 小时算：那是「长了」的节奏。没长成多半是当天手气不好，
 * 隔几小时再问一次就行，等一天才试第二回就太钝了。
 */
export const GROW_RETRY_MS = { min: 3 * 60 * 60 * 1000, max: 5 * 60 * 60 * 1000 };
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

const GROW_SYSTEM = [
  "你在替一位伙伴收拾 ta 自己的歌单。这不是建一张新歌单，是像人一样隔一两天往里添几首。",
  "看完 ta 现在手里有哪几张、每张里已经有什么，再想 ta 这几天会想再听什么。",
  "硬要求：",
  `- 只报歌单里没有的新歌，已有的一首也不要重复报。报 ${GROW_TARGET_TRACKS} 首以内，一两首也行。`,
  "- 报真实存在的歌，写准确歌名和歌手。每一首都会被逐首核对，搜不到的直接扔掉，所以别写记不准的。",
  "- 能归到已有那张就归过去，给它的 listId；实在不属于任何一张，才开新的（newListName 里起个 ta 会用的名字）。",
  "- 开新歌单要有理由：是另一个时刻、另一种心情、另一种听法，不是随便多开一张。",
  "- 每首写一句 why：ta 为什么现在把它加进来。要具体，不要写旋律优美、值得单曲循环这种。",
  "- 不要出现她（用户）的名字、她的私事和你们的聊天内容。",
  '严格输出 JSON：{"listId":"…","newListName":"…","why":"…","tracks":[{"title":"…","artists":"…","why":"…"}]}。一首都想不出来就输出 {"listId":"","newListName":"","why":"","tracks":[]}。',
].join("\n");

/**
 * 生长那一步的输入：除了 ta 自己的人格与兴趣，还得把手上已有的歌单摆给它看。
 * 只给歌名和歌手，不给 why——为什么留着是当时的事，现在要判断的是「还缺什么」。
 */
export function musicGrowSpec({ partnerName = "", personalityText = "", hobbies = [], worldInterests = [], lists = [], missed = [] } = {}) {
  const blocks = [`这位伙伴叫「${partnerName || "ta"}」。`];
  const material = String(personalityText ?? "").trim();
  if (material) blocks.push(`ta 的注意方式和偏好结构：\n${material}`);

  const hobby = hobbyLines(hobbies);
  if (hobby.length) blocks.push(`ta 自己的兴趣：\n${hobby.slice(0, 6).join("\n")}`);

  const world = (Array.isArray(worldInterests) ? worldInterests : [])
    .map((one) => short(one?.name, 20))
    .filter(Boolean);
  if (world.length) blocks.push(`ta 平时自己会去刷的东西：${world.slice(0, 5).join("、")}`);

  const rows = Array.isArray(lists) ? lists : [];
  if (rows.length) {
    const lines = rows.map((list) => {
      const tracks = (Array.isArray(list?.tracks) ? list.tracks : [])
        .map((track) => `${short(track?.title, 40)}${track?.artists ? ` - ${short(track.artists, 20)}` : ""}`)
        .filter(Boolean);
      return `· [${short(list?.id, 40)}] ${short(list?.name, 24)}（${tracks.length} 首）\n  ${tracks.join("\n  ") || "（空）"}`;
    });
    blocks.push(`ta 手上已经有的歌单：\n${lines.join("\n")}`);
  } else {
    blocks.push("ta 手上还没有歌单，这次从头开一张。");
  }

  /*
   * 上次报了但核不过的几首（2026-12-04）。
   *
   * 不告诉它的话，它下次很可能又报同一批——模型报歌靠记忆，记错的那几首
   * 会反复出现，每报一次就白花一次核对。直接点名让它换。
   */
  const misses = (Array.isArray(missed) ? missed : [])
    .map((one) => `${short(one?.title, 40)}${one?.artists ? ` - ${short(one.artists, 20)}` : ""}`)
    .filter(Boolean)
    .slice(0, 8);
  if (misses.length) {
    blocks.push(`下面这几首上次报过，逐首核过都没搜到（歌名记错了或者根本不存在），这次不要再报：\n${misses.map((one) => `· ${one}`).join("\n")}`);
  }

  blocks.push("从上面这些都看不出来该添什么，就老实输出空 tracks，不要凑数。");
  return { kind: "music-grow", systemPrompt: GROW_SYSTEM, userText: blocks.filter(Boolean).join("\n\n") };
}

const SPLIT_SYSTEM = [
  "你在替一位伙伴收拾 ta 自己的歌单：一张歌单里堆了一阵子，现在看看里面是不是混了两类东西。",
  "不是任务，也不是隔天就要分一次。只有真能说清「这一组属于另一个时刻、另一种听法」时才分。",
  "硬要求：",
  `- 要分的那一组至少 ${SPLIT_MIN_MOVED} 首，而且别把大半张搬走：原歌单至少留 ${SPLIT_MIN_KEEP} 首。`,
  "- 新歌单的名字要像 ta 会脱口而出的叫法（比如「走路时听的」「下雨那阵」），不要叫「精选」「我的最爱」。",
  "- 挑歌只写歌名和歌手，必须跟原文一字不差；写不准的别写。",
  "- 说不清为什么要分，就输出 split:false。宁可不分，也别为了分而分。",
  "- 不要出现她（用户）的名字、她的私事和你们的聊天内容。",
  '严格输出 JSON：{"split":true,"newListName":"…","why":"…","picks":[{"title":"…","artists":"…"}]} 或 {"split":false,"newListName":"","why":"","picks":[]}。',
].join("\n");

/**
 * 分家那一步的材料（2026-12-14）：只给这一张歌单本身，不给其他歌单。
 * 它要判断的就一件事——这里面是不是混了两类东西。
 */
export function musicSplitSpec({ partnerName = "", personalityText = "", list = null } = {}) {
  const blocks = [`这位伙伴叫「${partnerName || "ta"}」。`];
  const material = String(personalityText ?? "").trim();
  if (material) blocks.push(`ta 的注意方式和偏好结构：\n${material}`);
  const name = short(list?.name, 24);
  const tracks = (Array.isArray(list?.tracks) ? list.tracks : [])
    .map((track) => `· ${short(track?.title, 40)}${track?.artists ? ` - ${short(track.artists, 20)}` : ""}`)
    .filter(Boolean);
  blocks.push(`ta 手上这张歌单叫「${name}」，现在 ${tracks.length} 首：\n${tracks.join("\n")}`);
  blocks.push("这张里有没有一组歌，其实是另一个时刻、另一种听法的？有就分出去，没有就不分。");
  return { kind: "music-split", systemPrompt: SPLIT_SYSTEM, userText: blocks.filter(Boolean).join("\n\n") };
}

/** 拆分家的回包：不明确要分的一律当不分。 */
export function parseMusicSplitReply(raw) {
  const text = String(raw ?? "").trim().replace(/^```(?:json)?\s*|```$/giu, "").trim();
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
  if (!row || typeof row !== "object" || row.split !== true) {
    return { split: false, newListName: "", why: "", picks: [] };
  }
  const picks = (Array.isArray(row.picks) ? row.picks : [])
    .map((one) => ({ title: short(one?.title, 60), artists: short(one?.artists, 40) }))
    .filter((one) => one.title);
  return { split: true, newListName: short(row.newListName, 24), why: short(row.why, 120), picks };
}

/**
 * 把模型挑的那一组（只有歌名和歌手）对回歌单里的真歌（2026-12-14）。
 * 对不上的就跳过；同一首不重复收；长短标题允许互相包含（模型常省掉尾巴）。
 */
export function matchSplitPicks(tracks, picks) {
  const rows = Array.isArray(tracks) ? tracks : [];
  const picked = [];
  for (const want of Array.isArray(picks) ? picks : []) {
    const wantTitle = normalizeForMatch(want?.title);
    if (!wantTitle) continue;
    const hit = rows.find((track) => {
      if (picked.includes(track.id)) return false;
      const title = normalizeForMatch(track?.title);
      if (!title) return false;
      return title === wantTitle || title.includes(wantTitle) || wantTitle.includes(title);
    });
    if (hit) picked.push(hit.id);
  }
  return picked;
}

/** 只接受已经在 ta 手里的 listId，拿不准就当没给（走新建或丢回给上层）。 */
export function parseMusicGrowReply(raw, { knownListIds = [] } = {}) {
  const base = parseMusicTasteReply(raw);
  const text = String(raw ?? "").trim().replace(/^```(?:json)?\s*|```$/giu, "").trim();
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
  const known = new Set((Array.isArray(knownListIds) ? knownListIds : []).map((id) => String(id)));
  const listId = known.has(String(row?.listId ?? "")) ? String(row.listId) : "";
  return {
    listId,
    newListName: short(row?.newListName, 24),
    why: short(row?.why, 120),
    tracks: base.tracks,
  };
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
    /** 歌单会自己长（2026-12-04）：上一次往歌单里添歌是什么时候。与 at（首次生成）分开记。 */
    lastGrowAt: typeof src.lastGrowAt === "string" ? src.lastGrowAt : null,
    /** 下一次什么时候再长。给一个随机的，不按整点，不然看着像定时任务。 */
    nextGrowAt: typeof src.nextGrowAt === "string" ? src.nextGrowAt : null,
    /** 上一次开新歌单是什么时候。开新歌单比添歌稀得多。 */
    lastNewListAt: typeof src.lastNewListAt === "string" ? src.lastNewListAt : null,
    /** 累计长进去多少首。只拿来在日志里看这张歌单活得好不好。 */
    grown: Number.isFinite(Number(src.grown)) ? Math.max(0, Math.floor(Number(src.grown))) : 0,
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