/**
 * lib/together-ask.js — 她放歌时，ta 要不要问一句「我也能一起听吗」（2026-12-14）。
 *
 * 她说得很清楚：这件事不能做成固定触发。不是「她一听歌，ta 就来问」，
 * 要看 ta 此刻的状态、心情、两人的熟悉度，还有这首它自己喜不喜欢。
 *
 * 所以分成两层：
 *   ① 便宜的先筛一遍（这里）：关系、心情、忙不忙、这首在不在 ta 歌单里、
 *      这首是不是它本来就不爱听的那种。筛不过就不花模型调用。
 *   ② 筛过了再问 ta 自己（togetherAskSpec）：给它此刻和这首歌，让它说问不问。
 *
 * 这里不碰播放、不建会话、不发消息，纯判断。
 */
import { getStage } from "./relationship.js";

/** 刚认识的伙伴不问：还不到能一起听一首歌的交情。 */
export const ASK_MIN_STAGE = 1;
/** 心情差到这个份上就别凑上去了。 */
export const ASK_MIN_VALENCE = -1;

/**
 * 这一首 ta 喜不喜欢，粗判一道。
 *
 * 依据只有三样，都是账面上查得到的：在不在 ta 自己的歌单里、判曲那套怎么说、
 * 这首歌今天她放过几遍（放得多，ta 也更容易跟着听进去）。
 */
export function likesHerTrack({ inPartnerLists = false, judged = null, playsToday = 0 } = {}) {
  if (judged?.verdict === "dirty") return { liked: false, reason: "dirty" };
  if (inPartnerLists) return { liked: true, reason: "in-list" };
  if (Number(playsToday) >= 2) return { liked: true, reason: "repeated" };
  return { liked: null, reason: "unknown" };
}

/**
 * 值不值得花一次模型调用去问 ta。
 *
 * @param {object} input
 * @param {object}  input.relationship 关系账本
 * @param {object}  input.mood         今天的心情 { valence }
 * @param {string}  input.busy         工作忙档
 * @param {object}  input.like         likesHerTrack 的结果
 * @param {boolean} input.sleeping     是不是在睡（睡了不问）
 * @returns {{ok: boolean, reason: string}}
 */
export function shouldConsiderAsking({ relationship = null, mood = null, busy = "idle", like = null, sleeping = false } = {}) {
  if (getStage(relationship) < ASK_MIN_STAGE) return { ok: false, reason: "too-soon" };
  if (sleeping) return { ok: false, reason: "sleeping" };
  if (busy === "heavy") return { ok: false, reason: "busy" };
  const valence = Number(mood?.valence ?? 0);
  if (Number.isFinite(valence) && valence <= ASK_MIN_VALENCE) return { ok: false, reason: "mood" };
  // 明确不喜欢的（判曲判成那种改编舞曲）：不凑这个热闹。
  if (like?.liked === false) return { ok: false, reason: "disliked" };
  return { ok: true, reason: "ok" };
}

const SYSTEM = [
  "她正在放一首歌。你想不想问她一句「我也能一起听吗」。",
  "不是任务，也不是她每次听歌都要问。真觉得这首对味、或者你此刻就是想跟她一起听，才开口。",
  "硬要求：",
  "- 只问一句，像随口说的；note 是你真会说的那句，十五字以内，不要「分享一首好听的歌」这种。",
  "- 这首不在你的歌单里、你也说不清喜不喜欢，就别硬凑；不想问就把 ask 写成 false，note 留空。",
  "- 不要出现她的名字、私事，也不要复述你们聊过的内容。",
  '严格输出 JSON：{"ask":true,"note":"…"} 或 {"ask":false,"note":""}。',
].join("\n");

/**
 * 问 ta 要不要开口的那段材料。
 *
 * 给的是「此刻」和「这首歌跟你什么关系」：时刻、歌名歌手、在不在你歌单里、
 * 你今天心情如何、你们到哪一步了。不给她的行为统计——那些会让它为了有话说而开口。
 */
export function togetherAskSpec({
  now = new Date(),
  track = null,
  like = null,
  moodId = "",
  relationship = null,
  busy = "idle",
} = {}) {
  const clock = new Date(now);
  const hour = clock.getHours();
  const phase = hour < 6 ? "凌晨" : hour < 9 ? "清早" : hour < 12 ? "上午" : hour < 14 ? "中午"
    : hour < 18 ? "下午" : hour < 22 ? "晚上" : "深夜";
  const blocks = [`现在是${phase}，${hour} 点 ${String(clock.getMinutes()).padStart(2, "0")} 分。`];

  const title = String(track?.title ?? "").trim();
  const who = String(track?.artists ?? "").trim();
  if (title) blocks.push(`她正在听《${title}》${who ? ` - ${who}` : ""}。`);

  if (like?.liked === true) {
    blocks.push(like.reason === "in-list"
      ? "这首本来就在你自己的歌单里，是你自己留着的那种。"
      : "这首今天她听了好几遍，你也跟着听熟了。");
  } else if (like?.liked === null) {
    blocks.push("这首不在你的歌单里，你没怎么听过。");
  }

  if (moodId) blocks.push(`你今天的心情：${moodId}。`);
  const stage = getStage(relationship);
  if (stage >= 2) blocks.push("你们已经熟到不用客气。");
  else if (stage >= 1) blocks.push("你们还算聊得来，但没到无话不说。");
  if (busy === "medium" || busy === "light") blocks.push("你手上还有点事没弄完。");

  blocks.push("你要问她「我也能一起听吗」吗？不想问就别问。");
  return { systemPrompt: SYSTEM, userText: blocks.join("\n\n") };
}

/** 拆回包：只认一个是否要问和那一句。 */
export function parseTogetherAskReply(raw) {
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
  if (!row || typeof row !== "object" || row.ask !== true) return { ask: false, note: "" };
  const note = String(row.note ?? "").replace(/\s+/gu, " ").trim().slice(0, 60);
  return { ask: true, note };
}
