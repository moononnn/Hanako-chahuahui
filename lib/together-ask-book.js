/**
 * lib/together-ask-book.js — 她放歌时「我也能一起听吗」那本账（2026-12-14 晚落盘）。
 *
 * 原来放在内存 Map 里，重启就清零，「一天最多两次、两回隔两小时」跟着失效。
 * 这本跟 together-invite.json 一个写法：按伙伴记 { at, day, count }。
 * at 既管冷却，也在「被婉拒」时更新（免得每五分钟去问一次 ta）。
 */
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./persistence.js";

/** 两回之间隔多久。 */
export const TOGETHER_ASK_GAP_MS = 2 * 60 * 60 * 1000;
/** 一天最多问几次。 */
export const TOGETHER_ASK_DAILY = 2;

const fileOf = (dataDir) => path.join(dataDir, "v2", "together-ask.json");
const emptyEntry = () => ({ at: 0, day: "", count: 0 });

function normalizeEntry(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const at = Number(src.at);
  return {
    at: Number.isFinite(at) && at > 0 ? Math.floor(at) : 0,
    day: typeof src.day === "string" ? src.day : "",
    count: Number.isFinite(Number(src.count)) ? Math.max(0, Math.floor(Number(src.count))) : 0,
  };
}

export function createTogetherAskBook(dataDir) {
  const read = () => {
    try {
      const raw = JSON.parse(fs.readFileSync(fileOf(dataDir), "utf8"));
      const agents = {};
      for (const [key, value] of Object.entries(raw?.agents ?? {})) agents[key] = normalizeEntry(value);
      return { agents };
    } catch {
      return { agents: {} };
    }
  };
  const write = (book) => {
    try { writeJsonAtomic(fileOf(dataDir), book); } catch { /* 记不上不影响这一轮 */ }
    return book;
  };

  return {
    get(agentId) {
      const entry = read().agents[String(agentId ?? "")];
      return entry ? { ...entry } : emptyEntry();
    },

    /** 记一笔：被婉拒也记时间（冷却用），真发出去了才把今天的次数 +1。 */
    stamp(agentId, { at = Date.now(), day = "", count = 0 } = {}) {
      const key = String(agentId ?? "");
      const book = read();
      book.agents[key] = normalizeEntry({ at: Number(at), day: String(day ?? ""), count });
      write(book);
      return { ...book.agents[key] };
    },
  };
}
