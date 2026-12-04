import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { Readable } from "node:stream";
import { inspectAudioBytes, resolveAudioUrl } from "./netease.js";

const CHUNK = 2 * 1024 * 1024;
const MAX_WHOLE = 20 * 1024 * 1024;
/**
 * 网易云的三十秒试听片段大约 480KB（128kbps）。低于这个数的，
 * 不管来源怎么标，都只是片段。
 *
 * 2026-12-04 实测四个公共节点：两个只给 481115 字节、一个直接 418、
 * 只有 api.qijieya.cn 给 11847097 字节整首。所以这里只认实测长度，不认声明。
 */
const SHORT_PREVIEW_BYTES = 700 * 1024;
const IDLE_MS = 20 * 60_000;
const MAX_PLAYS = 4;

function segment(header, total) {
  if (!header) return { start: 0, end: Math.min(CHUNK, total) - 1 };
  const match = /^bytes=(\d*)-(\d*)$/iu.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const first = match[1] ? Number(match[1]) : null;
  const last = match[2] ? Number(match[2]) : null;
  if ([first, last].some((n) => n !== null && !Number.isSafeInteger(n))) return null;
  const start = first === null ? Math.max(0, total - last) : first;
  const end = first === null ? total - 1 : Math.min(last ?? total - 1, total - 1);
  if (start >= total || end < start) return null;
  return { start, end: Math.min(end, start + CHUNK - 1) };
}

function invalid(code) {
  return Object.assign(new Error(code), { code });
}

// A playable URL stays on the server. Cookie is only used to resolve the URL.
async function readPart(network, url, { start, end }, first = null, extraHeaders = null) {
  const response = await network.fetch(url, {
    method: "GET",
    // B 站那条要 Referer，网易云不要（带了反而多一道风险）。
    headers: { Range: `bytes=${start}-${end}`, "User-Agent": "Mozilla/5.0", ...(extraHeaders || {}) },
    maxResponseBytes: first ? CHUNK : MAX_WHOLE,
    timeoutMs: 12_000,
  });
  const status = Number(response.status);
  if (status !== 206 && (status !== 200 || first)) throw invalid(`http-${status || "error"}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const headers = response.headers;
  const type = headers?.get?.("content-type")?.split(";")[0].trim().toLowerCase();
  const mime = type?.startsWith("audio/") ? type : first?.mime || "audio/mpeg";
  const etag = headers?.get?.("etag") || "";
  const returnedUrl = response.url || url;
  if (!first) {
    const check = inspectAudioBytes(bytes, headers);
    if (!check.ok) throw invalid(check.reason);
  }
  if (status === 200) {
    if (bytes.length > MAX_WHOLE || headers?.get?.("content-range")) throw invalid("invalid-whole");
    return { bytes, total: bytes.length, end: bytes.length - 1, whole: true, mime, etag, returnedUrl };
  }
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/u.exec(headers?.get?.("content-range") || "");
  if (!range) throw invalid("invalid-content-range");
  const [actualStart, actualEnd, total] = range.slice(1).map(Number);
  if (![actualStart, actualEnd, total].every(Number.isSafeInteger) || actualStart !== start
    || actualEnd !== Math.min(end, total - 1) || bytes.length !== actualEnd - start + 1 || !bytes.length
    || (type && !type.startsWith("audio/") && type !== "application/octet-stream")
    || (first && (total !== first.total || mime !== first.mime || etag !== first.etag || returnedUrl !== first.returnedUrl))) {
    throw invalid("inconsistent-range");
  }
  return { bytes, total, end: actualEnd, whole: false, mime, etag, returnedUrl };
}

export function registerMusicRange(app, { network, readCookie, credentialRevision, diagnostics, cache, bili = null }) {
  const plays = new Map();
  /** 正在后台把整首补下来的歌曲，同一个 ID 只跑一份。 */
  const warming = new Set();

  /**
   * B 站那一路的起播（2026-12-02）。
   *
   * 跟网易云三步完全一样（取地址、拉第一段、交给同一套 Range 服务），
   * 只有三处不同，每处都写在这儿：
   *   · 要带 Referer，不带一律 403；
   *   · **不落盘、不预热**——音频流只透传，不进缓存目录；
   *   · 直链两小时就废，所以每次起播都现取，不从上次的地址里接着用。
   */
  const prepareBili = async (c, id) => {
    const parsed = bili?.parse ? bili.parse(id) : null;
    if (!parsed) return unavailable(c, 400, "这个曲目 ID 不对");
    const cookie = typeof bili.readCookie === "function" ? (await bili.readCookie().catch(() => "")) : "";
    // B 站那几个接口那边要的是「一个 fetch 函数」，不是 network 对象（两套形状）。
    const fetcher = (url, options) => network.fetch(url, options);
    const resolved = await bili.resolve(fetcher, parsed, { cookie });
    if (!resolved?.ok) {
      diagnostics({ event: "music.bili.resolve.failed", id, reason: resolved?.reason || "unknown" });
      return unavailable(c, 502, "这个视频取不到音轨，可能已经删了或要会员");
    }
    const extra = { Referer: resolved.referer || "https://www.bilibili.com", "User-Agent": "Mozilla/5.0" };
    try {
      const first = await readPart(network, resolved.url, { start: 0, end: CHUNK - 1 }, null, extra);
      forgetExpired();
      if (plays.size >= MAX_PLAYS) plays.delete(plays.keys().next().value);
      const playbackId = randomUUID();
      plays.set(playbackId, {
        url: resolved.url,
        first,
        extra,
        expires: Date.now() + IDLE_MS,
        revision: credentialRevision(),
      });
      diagnostics({
        event: "music.bili.ready",
        id,
        total: first.total,
        bandwidth: Number(resolved.bandwidth) || 0,
        mode: first.whole ? "whole" : "range",
      });
      return c.json({ ok: true, playbackId, full: true }, 200, { "cache-control": "no-store" });
    } catch (error) {
      diagnostics({ event: "music.bili.range.failed", id, code: String(error?.code || error?.message || "").slice(0, 40) });
      return unavailable(c);
    }
  };

  /**
   * 第一段一到就能开声，剩下的在后台慢慢补齐（2026-12-01）。
   * 下一次点同一首歌就直接读盘，不再取链、不再下一遍。
   * 只补**验证过长度对得上的完整版**，试听片段不落盘。
   */
  async function warmWhole(id, url, total) {
    if (!cache || warming.has(id) || cache.lookup(id)) return;
    warming.add(id);
    let fd = null;
    const temp = cache.tempPath(id);
    try {
      fd = fs.openSync(temp, "w");
      let at = 0;
      while (at < total) {
        const end = Math.min(at + CHUNK - 1, total - 1);
        const res = await network.fetch(url, {
          method: "GET",
          headers: { Range: `bytes=${at}-${end}`, "User-Agent": "Mozilla/5.0" },
          maxResponseBytes: CHUNK + 512 * 1024,
          timeoutMs: 20_000,
        });
        const status = Number(res.status);
        if (status !== 206 && at > 0) break;
        const bytes = Buffer.from(await res.arrayBuffer());
        if (!bytes.length) break;
        fs.writeSync(fd, bytes);
        at += bytes.length;
      }
      fs.closeSync(fd);
      fd = null;
      if (at >= total) {
        cache.commit(id, temp, total);
        const pruned = cache.prune();
        diagnostics({ event: "music.cache.saved", id, bytes: total, pruned: pruned.removed });
      } else {
        cache.discard(id);
        diagnostics({ event: "music.cache.incomplete", id, got: at, want: total });
      }
    } catch (error) {
      if (fd !== null) { try { fs.closeSync(fd); } catch { /* ignore */ } }
      cache.discard(id);
      diagnostics({ event: "music.cache.failed", id, reason: String(error?.message || error).slice(0, 80) });
    } finally {
      warming.delete(id);
    }
  }
  const unavailable = (c, status = 502, message = "可用音源没有返回可播放的音频") =>
    c.json({ ok: false, error: { message } }, status, { "cache-control": "no-store" });
  const mediaHeaders = (first) => ({
    "content-type": first.mime,
    "cache-control": "no-store",
    "accept-ranges": "bytes",
  });
  const forgetExpired = () => {
    const now = Date.now();
    const revision = credentialRevision();
    for (const [key, play] of plays) {
      if (play.expires <= now || play.revision !== revision) plays.delete(key);
    }
  };

  app.get("/music/prepare", async (c) => {
    const id = c.req.query("id") || "";
    // B 站曲目走另一条：曲目身份是「视频 + 分 P」，不是数字歌曲 ID。
    if (bili && typeof bili.isTrackId === "function" && bili.isTrackId(id)) return prepareBili(c, id);
    if (!/^\d{1,20}$/u.test(id)) return unavailable(c, 400, "歌曲 ID 不对");
    const revision = credentialRevision();

    // 盘上有整首就直接开：不取链、不下载，点下去几乎立刻出声。
    const cached = cache?.lookup(id);
    if (cached) {
      forgetExpired();
      if (plays.size >= MAX_PLAYS) plays.delete(plays.keys().next().value);
      const playbackId = randomUUID();
      plays.set(playbackId, {
        file: cached.path,
        total: cached.size,
        mime: "audio/mpeg",
        expires: Date.now() + IDLE_MS,
        revision,
      });
      diagnostics({ event: "music.cache.hit", id, bytes: cached.size });
      return c.json({ ok: true, playbackId, full: true, cached: true }, 200, { "cache-control": "no-store" });
    }

    try {
      const cookie = await readCookie();
      const audio = await resolveAudioUrl(network, { id, cookie });
      /*
       * 官方那条为什么没进候选，得留个痕（2026-12-04）。
       * 她账号是会员、cookie 也在，播的时候却只走公共节点拿片段；
       * 只看日志只能看到节点在失败，看不出官方是被跳过了还是被拒了。
       */
      if (audio.reasons?.length || !cookie) {
        diagnostics({
          event: "music.audio.candidates",
          id,
          signedIn: Boolean(cookie),
          reasons: (audio.reasons ?? []).map((one) => one.code),
          first: audio.candidates?.[0]?.via ?? "",
        });
      }
      const candidates = [...audio.candidates];
      let refreshed = false;
      /** 这一份候选能起播：把播放会话记下来，盘上还没整首就交给后台补。 */
      const startPlay = (candidate, first) => {
        forgetExpired();
        if (plays.size >= MAX_PLAYS) plays.delete(plays.keys().next().value);
        const playbackId = randomUUID();
        plays.set(playbackId, { url: candidate.url, first, expires: Date.now() + IDLE_MS, revision });
        const full = candidate.state === "preview" ? false
          : candidate.state === "full" && first.total === candidate.size ? true : null;
        // 公共节点给回来的东西可能只有三十秒。按实测长度说真话：
        // 短就说短，别让前端拿「不是官方试听」去推断它能放完整。
        const short = candidate.via !== "music.163.com" && first.total < SHORT_PREVIEW_BYTES;
        diagnostics({ event: "music.range.ready", id, via: candidate.via, total: first.total, mode: first.whole ? "whole" : "range", full, short });
        // 完整版且还没在盘上：等这一轮起播稳下来，后台再把整首补齐。
        // 延迟不是磨蹭：一开始就去抢带宽会跟正在播的第一段抢，
        // 而且测试里也不该让后台任务去扰动网络序列。
        if (full === true) {
          const timer = setTimeout(() => void warmWhole(id, candidate.url, first.total), 3000);
          timer.unref?.();
        }
        // full 已经是真了就不该再带「为什么不是整首」的原因，那两个字段别打架。
        const why = full === true ? "" : String(audio.reasons?.[0]?.code ?? "");
        return c.json({ ok: true, playbackId, full, account: Boolean(cookie), reason: why, ...(short ? { short: true } : {}) }, 200, { "cache-control": "no-store" });
      };
      /*
       * 落到试听之前再问官方一次（2026-12-04）。
       *
       * 来处：12-04 01:13 那几分钟整机网络都在抖，歌词、B 站、四个公共节点
       * 一起 fetch failed，官方取址也跟着失败。结果是这一场只能用节点的片段，
       * 听三十秒就没了，得手动重新点一次歌才回到整首。抖一下就锁死一整场，太脆。
       *
       * 只重问一次，不循环：真不给（没版权、非会员）问几次都是同一个答案。
       * 冷却或者又失败，都只当这次升级没成，片段照放，不把整场弄挂。
       */
      let upgradedOnce = false;
      /** 先记着的短片段：后面找不到整首就回来用它。 */
      let shortFallback = null;
      const tryFullUpgrade = async () => {
        try {
          const again = await resolveAudioUrl(network, { id, cookie });
          const full = again.candidates.find((one) => one.via === "music.163.com" && one.state === "full");
          if (!full) {
            diagnostics({ event: "music.range.upgrade", id, ok: false });
            return null;
          }
          if (revision !== credentialRevision()) return null;
          const first = await readPart(network, full.url, { start: 0, end: CHUNK - 1 });
          diagnostics({ event: "music.range.upgrade", id, ok: true, total: first.total });
          return { candidate: full, first };
        } catch {
          diagnostics({ event: "music.range.upgrade", id, ok: false });
          return null;
        }
      };
      for (let index = 0; index < candidates.length; index++) {
        const candidate = candidates[index];
        try {
          // 排在前面的是完整版就不必问；轮到片段了，先争取一次整首，别一上来就认命。
          // 已经为 403 换过一次官方地址的（refreshed）不再问：同一个对象换了地址也还是拒绝，
          // 再问只会多花一次请求和两秒闸门。
          if (candidate.state === "preview" && cookie && !upgradedOnce && !refreshed) {
            upgradedOnce = true;
            const better = await tryFullUpgrade();
            if (better) return startPlay(better.candidate, better.first);
          }
          const first = await readPart(network, candidate.url, { start: 0, end: CHUNK - 1 });
          if (revision !== credentialRevision()) return unavailable(c, 409, "网易云登录设置已变更，请重新点歌");
          /*
           * 公共节点给回来的多半只有三十秒（试听片段的标准大小约 480KB）。
           * 既然是兜底，就别头一个节点给什么就吃什么：先记着，后面还有候选就再试一家，
           * 万一有节点给整首（实测 api.qijieya.cn 会给 11.8MB），就不该拿片段凑数。
           */
          if (candidate.via !== "music.163.com" && first.total < SHORT_PREVIEW_BYTES) {
            if (!shortFallback) shortFallback = { candidate, first };
            if (index + 1 < candidates.length) continue;
            return startPlay(shortFallback.candidate, shortFallback.first);
          }
          return startPlay(candidate, first);
        } catch (error) {
          const code = typeof error?.code === "string" && /^(http-\d{3}|invalid-content-range|invalid-whole|inconsistent-range|not-audio-content-type|html-page|not-audio-bytes|empty|truncated|compressed-body)$/u.test(error.code)
            ? error.code : "fetch-failed";
          diagnostics({
            event: "music.range.candidate.failed",
            id,
            via: candidate.via,
            code,
            sourceState: candidate.state,
            expectedBytes: Number.isSafeInteger(candidate.size) && candidate.size > 0 ? candidate.size : null,
          });
          // A rejected, signed URL can be stale. Re-resolve once through the same provider and account;
          // never repeat the rejected URL or redirect around the CDN response.
          if (!refreshed && code === "http-403" && candidate.via === "music.163.com" && candidate.state === "full") {
            refreshed = true;
            if (revision !== credentialRevision()) return unavailable(c, 409, "网易云登录设置已变更，请重新点歌");
            try {
              const next = await resolveAudioUrl(network, { id, cookie });
              if (revision !== credentialRevision()) return unavailable(c, 409, "网易云登录设置已变更，请重新点歌");
              const replacement = next.candidates.find((one) => one.via === candidate.via
                && one.state === "full" && one.url !== candidate.url);
              diagnostics({ event: "music.range.address.refresh", id, changed: Boolean(replacement) });
              if (replacement) candidates.splice(index + 1, 0, replacement);
            } catch (refreshError) {
              diagnostics({ event: "music.range.address.refresh", id, changed: false });
              if (refreshError?.cooldown) return unavailable(c, 429, "网易云暂时限制请求，请稍后再试");
            }
          }
        }
      }
      // 节点全试完，手里只剩短片段：那就放它，并如实标出来。
      if (shortFallback) return startPlay(shortFallback.candidate, shortFallback.first);
    } catch (error) {
      if (error?.cooldown) return unavailable(c, 429, "网易云暂时限制请求，请稍后再试");
    }
    return unavailable(c);
  });

  // Called by the existing /music/stream route only when a playback ID is present.
  return async function serveMusicRange(c, playbackId) {
    forgetExpired();
    const play = plays.get(playbackId);
    if (!play) return unavailable(c, 404, "播放已失效，请重新点歌");

    /* 盘上那份：直接按 Range 读文件，不走网络。 */
    if (play.file) {
      play.expires = Date.now() + IDLE_MS;
      const fileHeaders = {
        "content-type": play.mime || "audio/mpeg",
        "cache-control": "no-store",
        "accept-ranges": "bytes",
      };
      const rangeHeader = c.req.header("if-range") ? null : c.req.header("range");
      try {
        if (!rangeHeader) {
          const stream = Readable.toWeb(fs.createReadStream(play.file));
          return c.body(stream, 200, { ...fileHeaders, "content-length": String(play.total) });
        }
        const wanted = segment(rangeHeader, play.total);
        if (!wanted) return c.body(null, 416, { ...fileHeaders, "content-range": `bytes */${play.total}` });
        const stream = Readable.toWeb(fs.createReadStream(play.file, { start: wanted.start, end: wanted.end }));
        return c.body(stream, 206, {
          ...fileHeaders,
          "content-range": `bytes ${wanted.start}-${wanted.end}/${play.total}`,
          "content-length": String(wanted.end - wanted.start + 1),
        });
      } catch (error) {
        diagnostics({ event: "music.cache.read.failed", reason: String(error?.message || error).slice(0, 80) });
        plays.delete(playbackId);
        return unavailable(c);
      }
    }

    const { first, url, revision } = play;
    const headers = mediaHeaders(first);
    play.expires = Date.now() + IDLE_MS;
    const read = async (requested) => {
      if (revision !== credentialRevision()) throw invalid("credentials-changed");
      if (requested.end <= first.end) return first.bytes.subarray(requested.start, requested.end + 1);
      const chunk = await readPart(network, url, requested, first, play.extra || null);
      if (revision !== credentialRevision()) throw invalid("credentials-changed");
      return chunk.bytes;
    };
    // No validators are exposed for this no-store URL. If-Range therefore gets a full 200.
    const range = c.req.header("if-range") ? null : c.req.header("range");
    if (!range) {
      if (first.whole || first.end + 1 === first.total) {
        return c.body(first.bytes, 200, { ...headers, "content-length": String(first.total) });
      }
      // A client without Range gets a standard 200 response, still pulled in bounded chunks.
      let start = 0;
      const body = new ReadableStream({ async pull(controller) {
        if (start >= first.total) return controller.close();
        const end = Math.min(start + CHUNK, first.total) - 1;
        try {
          controller.enqueue(await read({ start, end }));
          start = end + 1;
        } catch { controller.error(new Error("music segment unavailable")); }
      } });
      return c.body(body, 200, { ...headers, "content-length": String(first.total) });
    }
    const wanted = segment(range, first.total);
    if (!wanted) return c.body(null, 416, { ...headers, "content-range": `bytes */${first.total}` });
    try {
      const bytes = await read(wanted);
      return c.body(bytes, 206, {
        ...headers,
        "content-range": `bytes ${wanted.start}-${wanted.end}/${first.total}`,
        "content-length": String(bytes.length),
      });
    } catch {
      diagnostics({ event: "music.range.segment.failed", start: wanted.start, end: wanted.end });
      return unavailable(c);
    }
  };
}
