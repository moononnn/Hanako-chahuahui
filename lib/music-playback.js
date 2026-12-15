/**
 * lib/music-playback.js — 播放到哪儿了。
 *
 * 这个文件只有一个目的：让**伙伴知道她正在听什么、听到第几句**。
 * 播放本身在前端（<audio>），后端只当眼睛。
 *
 * 两条纪律：
 *
 * · 进度写得很勤（前端每五秒一次），所以内存里留一份，别每次都读盘。
 *   盘上的那份只为「App 重启后还能接着上次那首」。
 *
 * · 「一起听」不是同步播放。伙伴没有另一台设备要跟着走，它要的是
 *   「她听到哪一句」这个坐标。所以这里记的是进度和当前歌词行，
 *   不是一个要跟别人对齐的时钟。
 */
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./persistence.js";

const fileOf = (dataDir) => path.join(dataDir, "v2", "music-playback.json");

export const DEFAULT_PLAYBACK = Object.freeze({
  listId: "",
  index: 0,
  trackId: "",
  playing: false,
  progress: 0,
  durationMs: 0,
  lyricsLine: "",
  lyricsAt: 0,
  /** 一起听：{ agentId, state: "invited" | "joined" | "declined" | "asked", by, listId, trackId, inviteId, since, reply } */
  together: null,
  /**
   * 谁把这首换掉的（2026-12-03）。
   *
   * 以前只有她那边能操作播放器，所以“现在放哪首”永远以面板为准。
   * 现在伙伴也能直接切，两边就得有个交接凭证：面板看到 steer 比自己上次处理的新，
   * 说明这首不是自己换的，跟着换过去；上报的时候也不能把旧的那首盖回去。
   */
  steer: null,
  updatedAt: null,
});

function text(value, max) {
  return String(value ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").trim().slice(0, max);
}

export function normalizePlayback(value) {
  const src = value && typeof value === "object" ? value : {};
  const index = Number(src.index);
  const progress = Number(src.progress);
  const durationMs = Number(src.durationMs);
  const together = src.together && typeof src.together === "object" ? src.together : null;
  const state = together?.state;

  return {
    listId: text(src.listId, 40),
    index: Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0,
    trackId: text(src.trackId, 32),
    playing: src.playing === true,
    progress: Number.isFinite(progress) ? Math.max(0, Math.min(86400, progress)) : 0,
    durationMs: Number.isFinite(durationMs) ? Math.max(0, Math.round(durationMs)) : 0,
    lyricsLine: text(src.lyricsLine, 200),
    lyricsAt: Number.isFinite(Number(src.lyricsAt)) ? Math.max(0, Number(src.lyricsAt)) : 0,
    // asked 是「ta 问能不能一起听她放的这首」（2026-12-14）：白名单不认它，
    // 这一场就会被静默抹成 null，界面上什么也不会出现。
    together: together && (state === "invited" || state === "joined" || state === "declined" || state === "asked")
      ? {
        agentId: text(together.agentId, 60),
        state,
        since: typeof together.since === "string" ? together.since : null,
        reply: text(together.reply, 200),
        /**
         * 这一场是谁发起的（2026-12-02）：user 是她、partner 是 ta。
         * 歌单归属靠它：谁发起就听谁的，所以接受时要拿这个去建队列。
         */
        by: together.by === "partner" ? "partner" : "user",
        /** 这一场要放的那份歌单，和从哪一首开始。ta 发起时是 ta 自己的歌单。 */
        listId: text(together.listId, 40),
        trackId: text(together.trackId, 32),
        /** 这一场的稳定身份（2026-12-04）：state 与邀请消息用同一个 token，旧数据退回 since。 */
        inviteId: text(together.inviteId, 64),
        /** 这一场它已经切了几首（2026-12-03）。连切到上限就不准再切，得让歌活一会儿。 */
        cuts: Number.isFinite(Number(together.cuts)) ? Math.max(0, Math.min(99, Math.floor(Number(together.cuts)))) : 0,
        /** 这一场是不是从「我也能一起听吗」（asked）接过来的（2026-12-14 晚）：队列本来就是她的，散场不许动。 */
        fromAsk: together.fromAsk === true,
        /** 她放歌时那句问话在聊天里的消息 id（2026-12-14 晚）：有结果了要回填。 */
        askMessageId: text(together.askMessageId, 100),
        /** 真正加入这一场的时刻（2026-12-15）：自动掂量要不要退场时，用它算一起听了多久。 */
        joinedAt: typeof together.joinedAt === "string" ? together.joinedAt : null,
        /** 这一场是谁退掉的（2026-12-15）：ta 主动退出时记 partner，界面据此提示。 */
        leftBy: together.leftBy === "partner" ? "partner" : together.leftBy === "user" ? "user" : "",
        leftAt: typeof together.leftAt === "string" ? together.leftAt : null,
      }
      : null,
    /** 换歌凭证：{ seq, by: "partner"|"user", trackId, at, reason } */
    steer: src.steer && typeof src.steer === "object" && text(src.steer.trackId, 32)
      ? {
        seq: Number.isFinite(Number(src.steer.seq)) ? Math.max(0, Math.floor(Number(src.steer.seq))) : 0,
        by: src.steer.by === "partner" ? "partner" : "user",
        trackId: text(src.steer.trackId, 32),
        at: typeof src.steer.at === "string" ? src.steer.at : null,
        reason: text(src.steer.reason, 80),
      }
      : null,
    updatedAt: typeof src.updatedAt === "string" ? src.updatedAt : null,
  };
}

/** 一首歌的「听到哪了」用一句话说清，伙伴的注入里直接拼这个。 */
export function playbackLine(playback, track, { partnerName = "" } = {}) {
  if (!track) return "";
  const parts = [];
  parts.push(`正在听《${track.title}》${track.artists ? `（${track.artists}）` : ""}`);
  if (playback.playing === false) parts.push("现在是暂停着的");
  const seconds = Number(playback.progress) || 0;
  if (seconds > 1) {
    const minute = Math.floor(seconds / 60);
    const rest = Math.floor(seconds % 60);
    parts.push(`听到 ${minute}:${String(rest).padStart(2, "0")}`);
  }
  if (playback.lyricsLine) parts.push(`这一句是「${playback.lyricsLine}」`);
  if (playback.together && playback.together.state === "joined" && playback.together.agentId) {
    parts.push(`${partnerName || "ta"} 也在跟你一起听`);
  }
  return parts.join("，");
}

export function createMusicPlayback(dataDir, { now = () => new Date() } = {}) {
  let cache = null;

  const load = () => {
    if (cache) return cache;
    try {
      const raw = JSON.parse(fs.readFileSync(fileOf(dataDir), "utf8"));
      cache = normalizePlayback(raw?.playback);
    } catch {
      cache = { ...DEFAULT_PLAYBACK };
    }
    return cache;
  };

  return {
    get: () => ({ ...load() }),

    /** 合并写入。前端只上报它知道的那几格，其余保持不动。 */
    set(patch) {
      const next = normalizePlayback({
        ...load(),
        ...(patch && typeof patch === "object" ? patch : {}),
        updatedAt: new Date(now()).toISOString(),
      });
      cache = next;
      try {
        writeJsonAtomic(fileOf(dataDir), { playback: next });
      } catch {
        // 写不进去不影响播放：盘上那份只是给重启用的，内存这份才是当前真相。
      }
      return { ...next };
    },

    /** 整场散了：清掉歌，但保留「一起听」那条线（谁跟你听到最后，是个值得记的事）。 */
    stop() {
      const current = load();
      return this.set({
        playing: false,
        progress: 0,
        lyricsLine: "",
        lyricsAt: 0,
        together: current.together,
      });
    },
  };
}