/**
 * 听音接在视频材料这条链上：她把链接递过来，ta 除了能看画面，还能真听一遍。
 *
 * 跟 video-understanding.js 是同一个位置、同一种纪律：
 *   - 缓存的是「听到了什么」这份事实，不缓存音频字节、不缓存签名直链；
 *   - 每轮只放行一次新请求，失败冷却半小时，不自动付费重试；
 *   - 失败一律降级成「没有音频材料」，绝不因为她发的东西有毛病就把整条回复拖垮。
 *
 * 有一处跟画面不同，得写在前面：画面这块认的是「看到了哪一档」，
 * 声音这块认的是「听到的就是听到的」。所以这里不允许退到「只有标题」那种模糊档
 * ——没听到就是没有，交给上层如实说。
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { writeJsonAtomic } from "./persistence.js";
import { fetchAudioStream, downloadAudioStream } from "./video-source.js";
import { needsRemux, describeContainer } from "./audio-container.js";
import { resolveFfmpeg, remuxToStandardM4a } from "./ffmpeg-tool.js";
import {
  describeAudioBytes,
  classifyAudioFailure,
  normalizeAudioConfig,
  normalizeAudioNote,
  MAX_AUDIO_BYTES,
} from "./audio-understanding.js";

const CACHE_TTL = 7 * 24 * 60 * 60 * 1000;
const FAIL_COOLDOWN = 30 * 60 * 1000;
const MAX_CACHE = 60;
const VERSION = 1;
/**
 * B 站 DASH 音轨是 AAC 装在碎片化 MP4 里。
 *
 * 重封装之后（ffmpeg -c:a copy）就是标准的纯音频 m4a，mime 写 audio/mp4 或
 * audio/x-m4a 都能过。但没重封装过的原文件，这两个 mime 都会被 400 退回——
 * 模型认的不是后缀，是容器结构。
 */
const AUDIO_MIME = "audio/mp4";
/** 包根：vendor 里那份 ffmpeg 就在这个目录下面。 */
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function cacheKey(video, config) {
  return createHash("sha256")
    .update(JSON.stringify([VERSION, video?.bvid, video?.cid, video?.page, video?.duration, config?.baseUrl, config?.model]))
    .digest("hex");
}

function validVideo(video) {
  return /^BV[0-9A-Za-z]{10}$/u.test(String(video?.bvid ?? ""))
    && Number.isSafeInteger(video?.cid) && video.cid > 0
    && Number.isFinite(video?.duration) && video.duration > 0;
}

export function createAudioUnderstanding(ctx, {
  diagnostics = null,
  now = () => Date.now(),
  fetchAudio = fetchAudioStream,
  downloadAudio = downloadAudioStream,
  describeAudio = describeAudioBytes,
} = {}) {
  const file = path.join(ctx.dataDir, "v2", "audio-note-cache.json");
  const cache = new Map();
  const pending = new Map();
  const failedUntil = new Map();
  let loaded = false;
  const log = (event, fields = {}) => diagnostics?.({ event: `audio.understand.${event}`, ...fields });

  function freshNote(raw) {
    const row = raw && typeof raw === "object" ? raw : null;
    if (!row || row.status !== "ok" || !String(row.note ?? "").trim()) return null;
    const age = now() - Date.parse(String(row.observedAt ?? ""));
    return age >= -300_000 && age < CACHE_TTL ? row : null;
  }

  function load() {
    if (loaded) return;
    loaded = true;
    try {
      if (fs.statSync(file).size > 1024 * 1024) return;
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      if (raw?.version !== VERSION || !Array.isArray(raw.entries)) return;
      for (const row of raw.entries.slice(-MAX_CACHE)) {
        const hit = freshNote(row?.note);
        if (/^[a-f0-9]{64}$/u.test(String(row?.key ?? "")) && hit) cache.set(row.key, hit);
      }
    } catch (error) {
      if (error?.code !== "ENOENT") log("cache-unavailable");
    }
  }

  function save(key, note) {
    cache.delete(key);
    cache.set(key, note);
    for (const [oldKey, oldNote] of cache) if (!freshNote(oldNote)) cache.delete(oldKey);
    while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
    try { writeJsonAtomic(file, { version: VERSION, entries: [...cache].map(([key, note]) => ({ key, note })) }); }
    catch { log("cache-save-failed"); }
  }

  function fail(key) {
    failedUntil.delete(key);
    failedUntil.set(key, now() + FAIL_COOLDOWN);
    while (failedUntil.size > MAX_CACHE) failedUntil.delete(failedUntil.keys().next().value);
  }

  /**
   * 真去听一遍。
   *
   * 顺序是死的：先拿音轨地址、再下字节、再送模型。任何一步断掉都只返回 null，
   * 让上层当成「这轮没有声音材料」，而不是抛一个整轮失败。
   */
  async function listen(materials, config, apiKey, cookie, canContinue, signal = null) {
    const fetcher = typeof ctx.network?.fetch === "function" ? ctx.network.fetch.bind(ctx.network) : null;
    if (!fetcher) { log("unavailable", { stage: "network" }); return null; }

    const stream = await fetchAudio(fetcher, materials.video, { cookie });
    if (!stream.ok) {
      log("unavailable", { stage: "playurl", bvid: materials.video.bvid,
        reason: ["video-id-invalid", "playurl-unavailable", "no-audio-stream", "audio-too-large"].includes(stream.reason)
          ? stream.reason : "unavailable" });
      return null;
    }
    if (!canContinue()) return null;

    const media = await downloadAudio(fetcher, stream.url, { referer: materials.video.link });
    if (!media.ok) {
      log("unavailable", { stage: "download", bvid: materials.video.bvid,
        reason: ["not-allowed-host", "audio-too-large", "empty-audio"].includes(media.reason) ? media.reason : "download-failed" });
      return null;
    }
    if (!canContinue()) return null;

    // 碎片化 MP4 先重封装一步：模型不认 fMP4，白送一次只会换来一个 400。
    let bytes = media.bytes;
    let mimeType = AUDIO_MIME;
    if (needsRemux(bytes)) {
      const container = describeContainer(bytes);
      const ffmpeg = await resolveFfmpeg(APP_DIR);
      if (!ffmpeg) {
        log("unavailable", { stage: "remux", bvid: materials.video.bvid, container, reason: "no-ffmpeg" });
        return null;
      }
      const remuxed = await remuxToStandardM4a(ffmpeg.path, bytes, { tmpDir: ctx.dataDir });
      if (!remuxed.ok) {
        log("unavailable", { stage: "remux", bvid: materials.video.bvid, container, reason: remuxed.reason.slice(0, 60) });
        return null;
      }
      log("remuxed", { bvid: materials.video.bvid, container, ffmpeg: ffmpeg.source,
        from: bytes.length, to: remuxed.bytes.length });
      bytes = remuxed.bytes;
    }
    if (bytes.length > MAX_AUDIO_BYTES) {
      log("unavailable", { stage: "size", bvid: materials.video.bvid, bytes: bytes.length });
      return null;
    }
    if (!canContinue()) return null;

    log("request", { bvid: materials.video.bvid, bytes: bytes.length, model: config.model });
    let result;
    try {
      result = await describeAudio({
        fetchImpl: fetcher,
        config: { ...config, apiKey },
        bytes,
        mimeType,
        title: String(materials.video.title ?? ""),
        duration: Number(materials.video.duration) || 0,
      });
    } catch (error) {
      const kind = classifyAudioFailure(error);
      // 原始报错必须留下来：上层的 kind 是分过类的，兜底分支会把真实原因吮掉。
      log("failed", { bvid: materials.video.bvid, kind, stage: "model", bytes: bytes.length,
        detail: String(error?.message ?? error ?? "").slice(0, 300) });
      throw Object.assign(new Error("audio-understand-failed"), { kind, detail: String(error?.message ?? "") });
    }
    const normalized = normalizeAudioNote(result.text);
    if (!normalized.text) { log("failed", { bvid: materials.video.bvid, stage: "empty" }); return null; }

    const note = {
      status: "ok",
      note: normalized.text,
      hasLyrics: normalized.hasLyrics,
      model: config.model,
      audioTokens: result.audioTokens ?? 0,
      seconds: result.seconds ?? Math.round(Number(materials.video.duration) || 0),
      observedAt: new Date(now()).toISOString(),
    };
    log("ready", { bvid: materials.video.bvid, chars: normalized.text.length, hasLyrics: note.hasLyrics, audioTokens: note.audioTokens });
    return note;
  }

  return {
    /**
     * @param {object} materials 视频材料（必须有 video.bvid / cid / duration）
     * @param {object} options
     * @param {object} options.config 归一化后的听音配置
     * @param {string} options.apiKey 解开后的 Key
     * @param {boolean} options.allowNewRequest 本轮还允不允许发一次新请求（额度由调用方控制）
     */
    async enhance(materials, { config = null, apiKey = "", cookie = "", allowNewRequest = true, canContinue = () => true, signal = null } = {}) {
      const original = (reason, attempted = false) => ({ materials, reason, attempted });
      const normalized = normalizeAudioConfig(config);
      if (!materials?.ok || !validVideo(materials.video) || !normalized.baseUrl || !normalized.model || !apiKey || !canContinue()) {
        return original("not-ready");
      }
      const key = cacheKey(materials.video, normalized);
      const result = (note, reason, attempted = false) => {
        if (note && canContinue()) return { materials: { ...materials, audio: note }, reason, attempted };
        // 真去听了但没成也留一条失败记录：packMaterials 靠它说「这次没能听到」，
        // 不然它会拿标题当内容讲。缓存命中与额度不足不进这里。
        if (attempted && canContinue()) {
          return { materials: { ...materials, audio: { status: "failed", reason: String(reason ?? "unavailable") } }, reason, attempted };
        }
        return original(reason, attempted);
      };
      load();
      const cached = freshNote(cache.get(key));
      if (cached) { log("cache-hit", { bvid: materials.video.bvid }); return result(cached, "cache"); }
      if (pending.has(key)) return result(await pending.get(key), "shared-request");
      if (!allowNewRequest) return original("budget");
      if ((failedUntil.get(key) ?? 0) > now()) return original("cooling");

      const work = listen(materials, normalized, apiKey, cookie, canContinue, signal).catch((error) => {
        const kind = classifyAudioFailure(error);
        log("listen-failed", { bvid: materials.video.bvid, kind,
          detail: String(error?.detail ?? error?.message ?? "").slice(0, 300) });
        return null;
      });
      pending.set(key, work);
      try {
        const note = await work;
        // 听到了就落缓存：同一个视频第二次递过来不再花一次钱，也不再等二十秒。
        if (note) save(key, note);
        if (!note && canContinue()) fail(key);
        return result(note, note ? "observed" : "unavailable", true);
      } finally { pending.delete(key); }
    },
  };
}