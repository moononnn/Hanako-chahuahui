/**
 * lib/music-lookup-tool.js — 聊天里按需查歌的只读口（2026-12-15）。
 *
 * 只读、只查自己的：自己的歌单（musicLists.of(agentId)）和当前这一场已经 joined
 * 且队列仍绑定在本场歌单上的合听队列。不常驻整张歌单，结果分页限量。
 */
import { queueIsSessionQueue } from "./music-solo.js";

export const MUSIC_LOOKUP_TOOL_NAME = "chahuahui_music_lookup";
export const MUSIC_LOOKUP_SCOPES = Object.freeze(["lists", "mine", "together"]);
export const MAX_MUSIC_QUERY = 60;
export const DEFAULT_MUSIC_PAGE_SIZE = 8;
export const MAX_MUSIC_PAGE_SIZE = 20;

export const MUSIC_LOOKUP_TOOL = {
  name: MUSIC_LOOKUP_TOOL_NAME,
  description:
    "按需查歌（只读）：lists 列你自己的歌单；mine 在自己的歌单里按歌名、歌手或歌单名找；"
    + "together 只查已加入的合听队列，不能邀请。发邀请卡用 chahuahui_listen_together 的 invite。看不到别人的歌单，也不能改歌；结果分页限量，按页码继续翻。",
  parameters: {
    type: "object",
    properties: {
      scope: {
        type: "string",
        enum: [...MUSIC_LOOKUP_SCOPES],
        description: "lists 自己的歌单；mine 自己的歌；together 当前合听队列。",
      },
      query: { type: "string", maxLength: MAX_MUSIC_QUERY, description: "可选：歌名、歌手或歌单名。" },
      listId: { type: "string", maxLength: 40, description: "可选（mine）：限定某一张自己的歌单。" },
      page: { type: "integer", minimum: 1, description: "第几页，从 1 起。" },
      limit: { type: "integer", minimum: 1, maximum: MAX_MUSIC_PAGE_SIZE, description: `每页几条，最多 ${MAX_MUSIC_PAGE_SIZE}。` },
    },
    required: ["scope"],
    additionalProperties: false,
  },
};

const clean = (value, max) => String(value ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, max);

/** 关键词拆词，每个词都要命中。 */
function matches(text, rawQuery) {
  const query = String(rawQuery ?? "").toLocaleLowerCase("zh-CN");
  if (!query) return true;
  const hay = String(text ?? "").toLocaleLowerCase("zh-CN");
  return query.split(/\s+/u).filter(Boolean).every((token) => hay.includes(token));
}

const pageNo = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 1 ? Math.min(9999, Math.floor(n)) : 1;
};
const pageSize = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 1 ? Math.min(MAX_MUSIC_PAGE_SIZE, Math.floor(n)) : DEFAULT_MUSIC_PAGE_SIZE;
};

function paginate(rows, page, limit) {
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / limit));
  const over = total > 0 && page > pages;
  return {
    items: over ? [] : rows.slice((page - 1) * limit, page * limit),
    total, pages, page, limit, hasMore: page < pages, over,
  };
}

function trackLine({ track, listName = "", position = null, current = false }) {
  const head = [
    current ? "[当前]" : "",
    position !== null ? `#${position}` : "",
    listName ? `《${listName}》` : "",
  ].filter(Boolean).join(" ");
  const artists = clean(track?.artists, 120);
  const album = clean(track?.album, 120);
  const id = clean(track?.id, 48);
  const why = clean(track?.why, 80);
  return `· ${head ? `${head} ` : ""}《${clean(track?.title, 120) || "没名字的曲子"}》${artists ? ` — ${artists}` : ""}`
    + `${album ? `（专辑《${album}》）` : ""}${id ? `（id=${id}）` : ""}${why ? ` · 备注：${why}` : ""}`;
}

const denied = (text) => ({ ok: false, isError: true, reason: "denied", text });

function ownLists(musicLists, who) {
  if (!musicLists || typeof musicLists.of !== "function") return [];
  try {
    const rows = musicLists.of(who);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function joinedTogether(musicPlayback, who) {
  if (!musicPlayback || typeof musicPlayback.get !== "function") return null;
  try {
    const together = musicPlayback.get()?.together;
    return together && together.agentId === who && together.state === "joined" ? together : null;
  } catch {
    return null;
  }
}

/** 这一轮值不值得把查歌工具递出去：有自己的歌单，或正在和 ta 合听。 */
export function musicLookupAvailable({ agentId = "", musicLists = null, musicPlayback = null } = {}) {
  const who = clean(agentId, 60);
  return Boolean(who && (ownLists(musicLists, who).length > 0 || joinedTogether(musicPlayback, who)));
}

/** 真正查一次（只读）。 */
export function lookupMusic({
  agentId = "", musicLists = null, musicPlayback = null, musicQueue = null,
  scope = "", query = "", listId = "", page = 1, limit = DEFAULT_MUSIC_PAGE_SIZE,
} = {}) {
  const who = clean(agentId, 60);
  if (!who) return denied("认不出你是哪位伙伴，查不了歌单。");
  const what = clean(scope, 20);
  if (!MUSIC_LOOKUP_SCOPES.includes(what)) {
    return { ok: false, isError: true, reason: "bad-scope", text: `scope 只能是 lists、mine 或 together，不是「${clean(scope, 20)}」。` };
  }
  const rawQuery = typeof query === "string" ? query : "";
  if (rawQuery.length > MAX_MUSIC_QUERY) {
    return { ok: false, isError: true, reason: "query-too-long", text: `关键词太长了（最多 ${MAX_MUSIC_QUERY} 字），说短一点再查。` };
  }
  const q = clean(rawQuery, MAX_MUSIC_QUERY);
  const pg = pageNo(page);
  const size = pageSize(limit);
  const meta = (reason, extra) => ({ ok: true, reason, scope: what, page: pg, limit: size, total: 0, pages: 1, hasMore: false, ...extra });

  if (what === "lists") {
    const own = ownLists(musicLists, who);
    if (!own.length) return meta("no-lists", { text: "你还没有自己的歌单。" });
    const rows = own.filter((list) => matches(list?.name, q));
    if (!rows.length) return meta("no-match", { text: `你的歌单里没有匹配「${q}」的。` });
    const paged = paginate(rows, pg, size);
    if (paged.over) return { ...meta("page-out-of-range", { text: `第 ${pg} 页已经翻过头了：你的歌单共 ${paged.total} 张，只有 ${paged.pages} 页。` }), total: paged.total, pages: paged.pages };
    const head = `你的歌单${q ? `里匹配「${q}」的` : ""}（共 ${paged.total} 张，第 ${paged.page}/${paged.pages} 页）：`;
    const lines = paged.items.map((list) => `· 《${clean(list.name, 40) || "没起名字的歌单"}》（id=${clean(list.id, 40)}，${Array.isArray(list.tracks) ? list.tracks.length : 0} 首${list.isDefault ? "，默认" : ""}）`);
    if (paged.hasMore) lines.push(`还有下一页：再调一次 scope=lists，page=${paged.page + 1}。`);
    return { ...meta("found", { text: [head, ...lines].join("\n"), items: paged.items }), page: paged.page, limit: paged.limit, total: paged.total, pages: paged.pages, hasMore: paged.hasMore };
  }

  if (what === "mine") {
    const own = ownLists(musicLists, who);
    if (!own.length) return meta("no-lists", { text: "你还没有自己的歌单，没得查。" });
    const wantedId = clean(listId, 40);
    const lists = wantedId ? own.filter((list) => list?.id === wantedId) : own;
    if (!lists.length) return denied("找不到这张你自己的歌单。");
    const rows = [];
    for (const list of lists) {
      const listName = clean(list?.name, 40);
      for (const track of Array.isArray(list?.tracks) ? list.tracks : []) {
        if (!track) continue;
        if (matches([track.title, track.artists, track.album, track.alias, listName].join(" "), q)) rows.push({ track, listName });
      }
    }
    const where = wantedId ? `歌单《${clean(lists[0]?.name, 40) || "没起名字的歌单"}》` : "你自己的歌单";
    if (!rows.length) return meta("no-match", { text: q ? `${where}里没查到匹配「${q}」的歌。别编歌名。` : `${where}里还没有歌。` });
    const paged = paginate(rows, pg, size);
    if (paged.over) return { ...meta("page-out-of-range", { text: `第 ${pg} 页已经翻过头了：共 ${paged.total} 首，只有 ${paged.pages} 页。` }), total: paged.total, pages: paged.pages };
    const head = `${where}里${q ? `匹配「${q}」的` : ""}（共 ${paged.total} 首，第 ${paged.page}/${paged.pages} 页）：`;
    const lines = paged.items.map(({ track, listName }) => trackLine({ track, listName: wantedId ? "" : listName }));
    if (paged.hasMore) lines.push(`还有下一页：再调一次 scope=mine，page=${paged.page + 1}（可带同样的 query/listId）。`);
    return { ...meta("found", { text: [head, ...lines].join("\n"), items: paged.items }), page: paged.page, limit: paged.limit, total: paged.total, pages: paged.pages, hasMore: paged.hasMore };
  }

  // together：只给这一场属于自己、已 joined，且队列仍绑定在这一场歌单上的。
  // fromAsk（她放歌时 ta 请求加入）队列是她的，但同样按这一场绑定，不扩大范围。
  const together = joinedTogether(musicPlayback, who);
  if (!together) return denied("你们现在没在一起听，查不到合听队列。若要发邀请卡，用 chahuahui_listen_together 的 invite。");
  let queue = null;
  try {
    queue = musicQueue && typeof musicQueue.get === "function" ? musicQueue.get() : null;
  } catch {
    queue = null;
  }
  if (!queueIsSessionQueue(queue, together)) return denied("现在的队列不是这一场一起听的歌单，查不到。");
  const tracks = Array.isArray(queue.tracks) ? queue.tracks : [];
  if (!tracks.length) return meta("empty-queue", { text: "合听队列现在是空的。" });
  const currentIndex = Number.isFinite(Number(queue.index))
    ? Math.min(tracks.length - 1, Math.max(0, Math.floor(Number(queue.index)))) : 0;
  const currentId = clean(tracks[currentIndex]?.id, 48);
  const rows = tracks
    .map((track, index) => ({ track, index }))
    .filter(({ track }) => matches([track?.title, track?.artists, track?.album, track?.alias].join(" "), q));
  if (!rows.length) return meta("no-match", { text: `当前合听队列里没有匹配「${q}」的歌。` });
  const paged = paginate(rows, pg, size);
  if (paged.over) return { ...meta("page-out-of-range", { text: `第 ${pg} 页已经翻过头了：这一场共 ${tracks.length} 首，匹配到 ${paged.total} 首，只有 ${paged.pages} 页。` }), total: paged.total, pages: paged.pages };
  const sourceName = clean(queue.source?.name, 40) || "未命名歌单";
  const by = together.fromAsk ? "你请求加入的" : together.by === "partner" ? "你发起的" : "她发起的";
  const currentLine = currentId ? `，现在放的是第 ${currentIndex + 1} 首` : "";
  const head = `一起听队列《${sourceName}》（${by}，共 ${tracks.length} 首${q ? `，匹配「${q}」的 ${paged.total} 首` : ""}，第 ${paged.page}/${paged.pages} 页${currentLine}）：`;
  const lines = paged.items.map(({ track, index }) => trackLine({
    track, position: index + 1, current: index === currentIndex,
  }));
  if (paged.hasMore) lines.push(`还有下一页：再调一次 scope=together，page=${paged.page + 1}（可带同样的 query）。`);
  return { ...meta("found", { text: [head, ...lines].join("\n"), items: paged.items }), page: paged.page, limit: paged.limit, total: paged.total, pages: paged.pages, hasMore: paged.hasMore };
}

/** 绑定当前伙伴与三本账，产出 chatToolTable 用的入口；agentId 不进 schema。 */
export function createMusicLookupTool({ agentId = "", musicLists = null, musicPlayback = null, musicQueue = null } = {}) {
  const bound = clean(agentId, 60);
  const available = () => musicLookupAvailable({ agentId: bound, musicLists, musicPlayback });
  const execute = async (payload) => {
    const args = payload?.arguments && typeof payload.arguments === "object" ? payload.arguments : {};
    // 执行前再复核一次：没东西可查（或这一场已经结束）就不执行。
    if (!available()) return { text: "现在没有你自己的歌单，也没在一起听，没什么可查的。", isError: true };
    const result = lookupMusic({
      agentId: bound, musicLists, musicPlayback, musicQueue,
      scope: args.scope, query: args.query, listId: args.listId, page: args.page, limit: args.limit,
    });
    return { text: result.text, isError: result.isError === true };
  };
  return { tool: MUSIC_LOOKUP_TOOL, available, execute };
}
