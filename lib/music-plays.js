/**
 * lib/music-plays.js — 今天这首歌放了几遍（2026-12-03）。
 *
 * 为什么要这本账：她说一起听的时候，伙伴听腻了应该能自己退场。可是「腻」得有依据，
 * 不然就是随机发脾气。最硬的一条依据就是重复次数：同一首今天已经第四遍，
 * 谁都该烦了。所以这里只记一件事，按生活日算，跟茶话会其他额度一个口径。
 *
 * 只记次数，不记听到了第几秒，也不记是谁放的——退场判据用得上就够了。
 */
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./persistence.js";

/** 一天只留这些，再多也没人看。 */
const MAX_TRACKS = 200;

const fileOf = (dataDir) => path.join(dataDir, "v2", "music-plays.json");

function text(value, max) {
  return String(value ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").trim().slice(0, max);
}

export function normalizePlays(value) {
  const src = value && typeof value === "object" ? value : {};
  const counts = {};
  let kept = 0;
  for (const [id, n] of Object.entries(src.counts && typeof src.counts === "object" ? src.counts : {})) {
    const key = text(id, 32);
    const num = Math.max(0, Math.floor(Number(n) || 0));
    if (!key || !num || kept >= MAX_TRACKS) continue;
    counts[key] = num;
    kept += 1;
  }
  return {
    day: text(src.day, 20),
    counts,
    updatedAt: typeof src.updatedAt === "string" ? src.updatedAt : null,
  };
}

export function createMusicPlays(dataDir, { now = () => new Date() } = {}) {
  let cache = null;
  const load = () => {
    if (cache) return cache;
    try {
      cache = normalizePlays(JSON.parse(fs.readFileSync(fileOf(dataDir), "utf8")));
    } catch {
      cache = normalizePlays(null);
    }
    return cache;
  };

  return {
    get: () => ({ ...load(), counts: { ...load().counts } }),

    /** 记一次「这首开始放了」。跨天自动清零，不用谁手动清。 */
    note(trackId, day) {
      const id = text(trackId, 32);
      if (!id) return this.get();
      const book = load();
      const sameDay = String(book.day ?? "") === String(day ?? "");
      const counts = sameDay ? { ...book.counts } : {};
      counts[id] = Math.min(999, (Number(counts[id]) || 0) + 1);
      const next = normalizePlays({ day: day ?? "", counts, updatedAt: new Date(now()).toISOString() });
      cache = next;
      try {
        writeJsonAtomic(fileOf(dataDir), next);
      } catch {
        // 写不进盘就当今天这遍没记住，不让播放这边跟着坏。
      }
      return { ...next, counts: { ...next.counts } };
    },

    /** 今天这首放了几遍。跨天的账不算数。 */
    countOf(trackId, day) {
      const book = load();
      if (String(book.day ?? "") !== String(day ?? "")) return 0;
      return Math.max(0, Number(book.counts[text(trackId, 32)]) || 0);
    },
  };
}