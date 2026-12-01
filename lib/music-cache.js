/**
 * lib/music-cache.js — 听过一遍的歌，留在盘上。
 *
 * 2026-11-30 曾把音乐缓存整层删掉，理由是「不分登录态，A 账号缓存的片段会被
 * B 账号直接拿去用」。那条担心没错，但当时删掉的是**只按歌曲 ID 存、不分质量**
 * 的缓存——试听片段和完整版会互相盖。
 *
 * 这次加回来只缓存一种东西：**验证过、长度对得上的完整版**。
 *
 *   · 试听片段不缓存。三十秒的东西重取也快，落盘还会污染下一次判断。
 *   · 落盘前先核长度，文件不完整就当没有，丢掉重下。
 *   · 第一段一到就能开声，整首在后台慢慢补齐，不挡播放。
 *
 * 目录：{dataDir}/v2/music-cache/
 *   <songId>.mp3    音频本体
 *   <songId>.json   长度与来源（只记非敏感信息，不记地址、不记 cookie）
 */
import fs from "node:fs";
import path from "node:path";

/** 最多留多少首、多少兆。超了按最久没碰过的删。 */
export const MAX_CACHED_TRACKS = 30;
export const MAX_CACHE_BYTES = 600 * 1024 * 1024;

const dirOf = (dataDir) => path.join(dataDir, "v2", "music-cache");
const audioOf = (dataDir, songId) => path.join(dirOf(dataDir), `${songId}.mp3`);
const metaOf = (dataDir, songId) => path.join(dirOf(dataDir), `${songId}.json`);
const tempOf = (dataDir, songId) => path.join(dirOf(dataDir), `${songId}.part`);

function readMeta(dataDir, songId) {
  try {
    const raw = JSON.parse(fs.readFileSync(metaOf(dataDir, songId), "utf8"));
    const size = Number(raw?.size);
    return Number.isSafeInteger(size) && size > 0 ? { size, via: String(raw?.via ?? "") } : null;
  } catch {
    return null;
  }
}

export function createMusicCache(dataDir, { maxTracks = MAX_CACHED_TRACKS, maxBytes = MAX_CACHE_BYTES } = {}) {
  const dir = dirOf(dataDir);

  const ensureDir = () => {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      // 建不出来就当没有缓存，播放照旧走网络。
    }
  };

  /** 有完整的一份就返回它的路径与长度；长度对不上或文件没了都算没有。 */
  const lookup = (songId) => {
    const id = String(songId ?? "");
    if (!/^\d{1,20}$/u.test(id)) return null;
    const meta = readMeta(dataDir, id);
    if (!meta) return null;
    const file = audioOf(dataDir, id);
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size !== meta.size) {
        // 半截文件比没有更危险：留着会让下一次点歌以为已经缓存好了。
        try { fs.unlinkSync(file); } catch { /* 删不掉就算了 */ }
        try { fs.unlinkSync(metaOf(dataDir, id)); } catch { /* 同上 */ }
        return null;
      }
      // 摸一下修改时间：清理时按这个排新旧。
      const now = new Date();
      try { fs.utimesSync(file, now, now); } catch { /* 无妨 */ }
      return { path: file, size: meta.size, via: meta.via };
    } catch {
      return null;
    }
  };

  const tempPath = (songId) => {
    ensureDir();
    return tempOf(dataDir, String(songId));
  };

  /** 整首下完了再提交：先核长度，再改名。中途失败只留一个 .part，下次会覆盖。 */
  const commit = (songId, tempFile, size, { via = "" } = {}) => {
    const id = String(songId ?? "");
    if (!/^\d{1,20}$/u.test(id)) return null;
    const want = Number(size);
    if (!Number.isSafeInteger(want) || want <= 0) return null;
    try {
      const stat = fs.statSync(tempFile);
      if (stat.size !== want) {
        fs.unlinkSync(tempFile);
        return null;
      }
      fs.renameSync(tempFile, audioOf(dataDir, id));
      fs.writeFileSync(metaOf(dataDir, id), JSON.stringify({ size: want, via: String(via).slice(0, 60), savedAt: new Date().toISOString() }));
      return { path: audioOf(dataDir, id), size: want };
    } catch {
      return null;
    }
  };

  const discard = (songId) => {
    const id = String(songId ?? "");
    for (const file of [tempOf(dataDir, id), audioOf(dataDir, id), metaOf(dataDir, id)]) {
      try { fs.unlinkSync(file); } catch { /* 本来就不在 */ }
    }
  };

  /** 超量就按最久没被摸过的删。每次提交后跑一次，代价很小。 */
  const prune = () => {
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((one) => one.endsWith(".mp3"));
    } catch {
      return { removed: 0, bytes: 0 };
    }
    const rows = [];
    for (const name of names) {
      const id = name.slice(0, -4);
      const meta = readMeta(dataDir, id);
      if (!meta) {
        try { fs.unlinkSync(path.join(dir, name)); } catch { /* ignore */ }
        continue;
      }
      let at = 0;
      try { at = fs.statSync(path.join(dir, name)).mtimeMs; } catch { continue; }
      rows.push({ id, size: meta.size, at });
    }
    rows.sort((a, b) => a.at - b.at);
    let total = rows.reduce((sum, one) => sum + one.size, 0);
    let removed = 0;
    while (rows.length > maxTracks || total > maxBytes) {
      const oldest = rows.shift();
      if (!oldest) break;
      try { fs.unlinkSync(audioOf(dataDir, oldest.id)); } catch { /* ignore */ }
      try { fs.unlinkSync(metaOf(dataDir, oldest.id)); } catch { /* ignore */ }
      total -= oldest.size;
      removed++;
    }
    return { removed, bytes: total };
  };

  const stats = () => {
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((one) => one.endsWith(".mp3"));
    } catch {
      return { tracks: 0, bytes: 0 };
    }
    let bytes = 0;
    for (const name of names) {
      try { bytes += fs.statSync(path.join(dir, name)).size; } catch { /* ignore */ }
    }
    return { tracks: names.length, bytes };
  };

  return { lookup, tempPath, commit, discard, prune, stats, dirOf: () => dir };
}