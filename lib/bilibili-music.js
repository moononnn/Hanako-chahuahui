/**
 * lib/bilibili-music.js — 拿 B 站当第二个音源（2026-12-02）。
 *
 * 来处：茶话会是分享版，用的人不一定有网易云账号。没登录时那条路只能拿
 * 三十秒试听片段，等于所有歌都放不完。B 站这边不用凭据、不花会员费，
 * 代价是「一首歌」其实是「一个投稿」：标题是 UP 主起的，时长不受控，
 * 很多还是合集。
 *
 * 三条处理原则：
 *
 * 1) **曲目身份是「视频 + 分 P」**，不是歌名。所以 id 长 `bv:BV1xxxxxxxxx:12345`。
 *    分 P 拆开以后，合集自动变成专辑，反而比网易云好用。
 *
 * 2) **地址只现取不存**。playurl 给的直链带签名，两小时左右就废，
 *    跟网易云一样每次播放前现要一条。
 *
 * 3) **不落盘**。音频流从 B 站自己的 CDN 出来，我们只做透传；
 *    不下载、不转存、不进缓存目录。能不能听取决于原视频还在不在。
 */
import { searchVideos, fetchVideoMeta, videoGet } from "./video-source.js";

/** 曲目 id 的形状。前缀是为了跟网易云那些纯数字 id 分开，去掉前缀就会播错地方。 */
export const BILI_ID_PREFIX = "bv:";
const BILI_ID_RE = /^bv:(BV[0-9A-Za-z]{10}):(\d{1,12})$/u;

/**
 * B 站「音乐」父分区下的子分区。判「这条是不是歌」用这个。
 *
 * 音乐（parent 3）：26 原创音乐 / 27 乐评盘点 / 28 VOCALOID·UTAU / 29 音乐现场 /
 * 30 演奏 / 31 翻唱 / 59 音乐现场（旧）/ 130 音乐综合 / 193 MV。
 * 243·244 是后来拆出来的乐评与音乐教程子分区，一并认。
 */
const MUSIC_AREA_IDS = new Set([26, 27, 28, 29, 30, 31, 59, 130, 193, 243, 244]);
const MUSIC_AREA_NAMES = new Set([
  "原创音乐", "乐评盘点", "VOCALOID·UTAU", "音乐现场", "演奏", "翻唱",
  "音乐综合", "MV", "音乐教程", "音乐",
]);

/**
 * 这条视频是不是音乐区的。
 *
 * 2026-12-04 实机：搜索接口的 tname 恒为空串，靠它判分区永远判不出来；
 * 真正带值的是 typeid 和 typename（比如念白那条是 183 / 影视剪辑）。
 */
export function isMusicAreaVideo(video) {
  if (MUSIC_AREA_IDS.has(Number(video?.typeid) || 0)) return true;
  const name = String(video?.typename ?? video?.tname ?? "").trim();
  return Boolean(name) && MUSIC_AREA_NAMES.has(name);
}

/** 时长过短过长都不像一首歌。上限 0 表示不卡。取不到时长（0）时放行，宁可留着让人自己删。 */
function fitsDuration(durationMs, maxDurationMs) {
  const cap = Number(maxDurationMs) || 0;
  if (!cap) return true;
  const ms = Number(durationMs) || 0;
  if (!ms) return true;
  return ms <= cap;
}

export function makeBiliTrackId(bvid, cid) {
  const id = String(bvid ?? "").trim();
  const part = Number(cid);
  if (!/^BV[0-9A-Za-z]{10}$/u.test(id) || !Number.isSafeInteger(part) || part <= 0) return "";
  return `${BILI_ID_PREFIX}${id}:${part}`;
}

export function parseBiliTrackId(value) {
  const match = BILI_ID_RE.exec(String(value ?? "").trim());
  if (!match) return null;
  const cid = Number(match[2]);
  if (!Number.isSafeInteger(cid) || cid <= 0) return null;
  return { bvid: match[1], cid };
}

export function isBiliTrackId(value) {
  return BILI_ID_RE.test(String(value ?? "").trim());
}

/**
 * 秒数换成毫秒。B 站搜索给的是 "3:56" 这种文本，其他地方给的是数字，两种都要接。
 * 不接文本的话时长永远是 0，界面上那一行就只剩播放量了（2026-12-02 实机）。
 */
export const durationToMs = (seconds) => {
  const num = Number(seconds);
  if (Number.isFinite(num) && num > 0) return Math.round(num * 1000);
  const parts = String(seconds ?? "").split(":").map((one) => Number(one));
  if (!parts.length || parts.some((one) => !Number.isFinite(one))) return 0;
  return Math.round(parts.reduce((acc, one) => acc * 60 + one, 0) * 1000);
};

/**
 * 一次投稿 → 一条或多条曲目。
 *
 * 分 P 的规矩（她定的「能拆就拆」）：
 *   · 只有一 P：整条当一个曲目，标题用视频标题
 *   · 多 P：每 P 一条，标题用那一 P 自己的名字，合集名放 album
 *
 * 多 P 但 P 名都是空的，就退回视频标题加序号，不能让几条曲目全叫一个名字。
 */
export function videoToTracks(meta) {
  if (!meta || !/^BV[0-9A-Za-z]{10}$/u.test(String(meta.bvid ?? ""))) return [];
  const author = String(meta.author ?? "").slice(0, 40);
  const cover = String(meta.cover ?? "");
  const pages = Array.isArray(meta.allPages) ? meta.allPages : [];

  if (pages.length <= 1) {
    const cid = Number(meta.cid);
    if (!Number.isSafeInteger(cid) || cid <= 0) return [];
    return [{
      id: makeBiliTrackId(meta.bvid, cid),
      source: "bilibili",
      title: String(meta.title ?? "").slice(0, 120) || `BV ${meta.bvid}`,
      artists: author,
      album: "",
      cover,
      durationMs: durationToMs(meta.duration),
      biliPage: 1,
    }];
  }

  const used = new Set();
  const tracks = [];
  for (const one of pages) {
    const cid = Number(one?.cid);
    if (!Number.isSafeInteger(cid) || cid <= 0 || used.has(cid)) continue;
    used.add(cid);
    const rawTitle = String(one?.title ?? "").trim();
    const title = (rawTitle || `${String(meta.title ?? "").trim() || meta.bvid} P${one.page}`).slice(0, 120);
    tracks.push({
      id: makeBiliTrackId(meta.bvid, cid),
      source: "bilibili",
      title,
      artists: author,
      album: String(meta.title ?? "").slice(0, 120),
      cover,
      durationMs: durationToMs(one.duration),
      // 第几 P 存下来：不带 p 的链接只能到第一 P
      biliPage: Number(one.page) || 0,
    });
  }
  return tracks;
}

/**
 * 搜。走的是现成的视频搜索（wbi 签名那些都在 video-source 里），
 * 这里只负责把结果换成「能进歌单的候选」。
 *
 * **只留音乐区**（2026-12-04 补）。原先是关键词搜索原样交回去，结果歌单里
 * 混进了完全不是歌的东西：搜「慢速公路」回来的是公路旅行和网页游戏，
 * 搜「脚步训练」回来的是敏捷梯教学，还有一条影视剪辑区的「念白」。
 * 判据用分区（typeid / typename），不靠标题猜——标题是 UP 主随口起的，分区是投稿时选的。
 *
 * 不给封面：搜索结果里的图地址带时效，存进歌单两天就死。真加进去的时候
 * 再取一次 meta，封面跟着那时候的地址走。
 */
export async function searchBiliMusic(fetcher, keyword, { cookie = "", page = 1, musicOnly = true, maxDurationMs = 0 } = {}) {
  const result = await searchVideos(fetcher, keyword, { cookie, page, order: "totalrank" });
  if (!result?.ok) return { ok: false, reason: result?.reason || "搜索不可用", results: [] };
  const rows = (Array.isArray(result.results) ? result.results : []).map((row) => ({
    bvid: row.bvid,
    title: row.title,
    author: row.author,
    durationMs: durationToMs(row.duration),
    play: Number(row.play) || 0,
    pubdate: Number(row.pubdate) || 0,
    typeid: Number(row.typeid) || 0,
    typename: String(row.typename ?? row.tname ?? ""),
  }));
  const results = musicOnly
    ? rows.filter((row) => isMusicAreaVideo(row) && fitsDuration(row.durationMs, maxDurationMs))
    : rows;
  return { ok: true, results, scanned: rows.length, filtered: rows.length - results.length };
}

/**
 * 把一个视频（或它的某一 P）展开成曲目清单。
 *
 * 点搜索结果里的「加进歌单」走这里：先取 meta 拿 cid 和分 P 表，
 * 再交给 videoToTracks 决定拆成几条。
 */
export async function biliVideoToTracks(fetcher, bvid, { cookie = "", page = 1 } = {}) {
  const meta = await fetchVideoMeta(fetcher, bvid, { cookie, page });
  if (!meta?.ok) return { ok: false, reason: meta?.reason || "取不到这个视频", tracks: [] };
  const tracks = videoToTracks(meta.video);
  if (!tracks.length) return { ok: false, reason: "这个视频没有能放的音轨", tracks: [] };
  return { ok: true, video: meta.video, tracks };
}

/**
 * 取一条音轨的播放地址。
 *
 * 跟给模型听音那条路（fetchAudioStream）是同一个 playurl 接口，区别在于：
 * 那条要的是「装得进一次请求」的小体积，这条要的是「最高一档」。
 * 播放是流式的，体积不是问题。
 *
 * 不带 Cookie：媒体域名不认登录态，带过去反而把凭据往外送。
 */
export async function resolveBiliAudioUrl(fetcher, { bvid, cid }, { cookie = "" } = {}) {
  if (!/^BV[0-9A-Za-z]{10}$/u.test(String(bvid ?? ""))
    || !Number.isSafeInteger(Number(cid)) || Number(cid) <= 0) {
    return { ok: false, reason: "video-id-invalid" };
  }
  const query = new URLSearchParams({ bvid, cid: String(cid), fnver: "0", fnval: "16", fourk: "0" });
  const res = await videoGet(fetcher, `https://api.bilibili.com/x/player/playurl?${query}`, {
    cookie,
    referer: `https://www.bilibili.com/video/${bvid}`,
  });
  if (!res.ok) return { ok: false, reason: "playurl-unavailable" };
  const json = await res.response.json().catch(() => null);
  if (json?.code !== 0) return { ok: false, reason: "playurl-refused" };

  const streams = (Array.isArray(json?.data?.dash?.audio) ? json.data.dash.audio : [])
    .map((row) => ({
      bandwidth: Number(row?.bandwidth) || 0,
      url: String(row?.baseUrl ?? row?.base_url ?? "").trim(),
    }))
    .filter((row) => /^https:\/\//iu.test(row.url) && row.bandwidth > 0)
    .sort((a, b) => b.bandwidth - a.bandwidth);
  if (!streams.length) return { ok: false, reason: "no-audio-stream" };

  // 只交一条：B 站同一次响应里的几档是同一份内容，挑最高那档就够。
  // 不走 durl：那是整片视频，拿它当音频会白下一部片子的体积。
  return {
    ok: true,
    url: streams[0].url,
    bandwidth: streams[0].bandwidth,
    referer: `https://www.bilibili.com/video/${bvid}`,
  };
}

/** 歌单里一条 B 站曲目要不要显示「P几」。给界面拼副标题用。 */
export function biliTrackLabel(track) {
  const album = String(track?.album ?? "");
  const title = String(track?.title ?? "");
  if (!album || album === title) return "";
  return `《${album}》`;
}