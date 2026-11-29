/**
 * 表情包沉默提醒。
 *
 * 2026-10-23 到 10-25 实机：图库读得到（330 张）、标记解析和挑图都通，
 * 但模型连着几天一次 [表情:关键词] 都没写。诊断里 sticker.reply 的 marker 全是 null，
 * 也就是压根没伸手。原因是上下文里没有可模仿的示范：提示词自己写着「模型是模仿动物，
 * 看见怎么用的比读十条说明管用」，连着几轮没有一条带图，那段说明就退化成背景噪音。
 *
 * 所以这里补的不是「必须配图」，是给三个真正成立的时机放行一次：
 *   ① 她给了落地信号（连着两次只剩笑声／附和），或者直接甩了张图过来斗图；
 *   ② 她这轮在逗你、损你、激你、显摆（短句里带这股劲儿）；
 *   ③ 连着好几轮一张都没甩，一天最多提两次。
 *
 * 2026-11-29：阈值 6 降到 4、每日 1 次提到 2 次，并加了「玩起来」这个信号。
 * 实机二十五轮里二十四轮没伸手，唯一那一次还是沉默提醒逼出来的：
 * 光靠「连着好几轮」这一个杠杆，遇上当天额度用完就整整一天没任何提醒。
 *
 * 计数全部从聊天记录现数，发过图就自然归零，不另存一个迟早会忘记清的计数器。
 * 真正跨轮要留的只有「沉默兜底今天提过没有」，那一份落在伙伴设置里。
 */

/** 只认得窄的纯笑声/附和，跟回复规则共用同一套判据。 */
import { isClosingSignal } from "./prompt.js";

export const STICKER_NUDGE_SCHEMA_VERSION = 1;
/** 连着几轮没甩图算沉默。 */
export const SILENCE_ROUNDS = 4;
/** 沉默兜底一天最多提两次。 */
export const DAILY_SILENCE_LIMIT = 2;
/** 「玩起来」这种时机一天最多提几次。 */
export const DAILY_PLAY_LIMIT = 2;

/** 落库文本里表情包只留一个记号（见 index.js 的 visibleTextOf）。 */
const STICKER_MARK = "[表情]";

/** 「她在逗你」的窄词表：损、激将、逞能、显摆这几类。 */
const PLAY_MARKERS = [
  "不信", "你试试", "你敢", "有种", "再编", "你行你上", "来啊", "服了你",
  "你就这", "菜", "丑", "笨", "傻", "笑你", "嫌弃", "厉害", "牛", "棒",
  "可爱", "得意", "哼", "吹牛", "骗人", "假的吧", "糊弄", "谁信",
];
/** 认真、难受、报警的场合不提醒甩图。 */
const HEAVY_MOOD = [
  "难受", "撑不住", "撑不", "难过", "想哭", "焦虑", "崩溃", "心累",
  "烦死", "委屈", "生病", "疼", "报警", "救命",
];
/** 超过这个长度就不是一句玩笑。 */
const PLAY_MAX_CHARS = 30;

function textOf(row) {
  return typeof row?.text === "string" ? row.text : "";
}

/** 这条消息是不是带了一张图。 */
export function isStickerMessage(row) {
  if (!row) return false;
  if (row.attachment && row.attachment.kind === "sticker") return true;
  return textOf(row)
    .split("\n")
    .some((line) => line.trim() === STICKER_MARK);
}

/**
 * 从末尾往前数：连着几条伙伴回复没有甩图。
 * 用户消息、动作消息（kind: action）和召回的空壳都不占轮次；
 * 一碰到带图的回复就停，那张图就是示范，沉默到头了。
 */
export function stickerSilenceRounds(messages) {
  const rows = Array.isArray(messages) ? messages : [];
  let rounds = 0;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (!row || row.recalled) continue;
    if (row.role !== "assistant") continue;
    if (row.kind === "action") continue;
    if (!textOf(row).trim()) continue;
    if (isStickerMessage(row)) return rounds;
    rounds += 1;
  }
  return rounds;
}

/**
 * 她在把你逗起来吗。
 *
 * 只认窄的几类说法，且限短句：她认真说心事、报警、讲长段经历时不算，
 * 免得提醒落在最不该甩图的回合。误命中代价也只是多一句很轻的提醒。
 */
export function isPlaySignal(text) {
  const raw = String(text ?? "").trim();
  if (!raw || raw.length > PLAY_MAX_CHARS) return false;
  if (HEAVY_MOOD.some((word) => raw.includes(word))) return false;
  return PLAY_MARKERS.some((word) => raw.includes(word));
}

/**
 * 她这一轮给的信号。
 * @returns {"sticker"|"closing"|"play"|""} 甩图过来 / 真笑完落地 / 在逗你 / 没有信号
 */
export function latestUserSignal(messages) {
  const rows = Array.isArray(messages) ? messages : [];
  const lastUser = [...rows].reverse().find((row) => row?.role === "user" && !row.recalled);
  if (!lastUser) return "";
  if (isStickerMessage(lastUser)) return "sticker";
  if (isPlaySignal(lastUser.text)) return "play";
  if (!isClosingSignal(lastUser.text)) return "";
  // 2026-11-28：单次笑声不算落地（她在等你接），这里只认“连着两次只剩笑声”那种真收工。
  // 否则每句「哈哈哈」都会附一句「可以只用一张图收尾」，话头就被提前掐了。
  const index = rows.lastIndexOf(lastUser);
  const earlier = rows.slice(0, Math.max(0, index)).reverse()
    .find((row) => row?.role === "user" && !row.recalled && String(row?.text ?? "").trim());
  return earlier && isClosingSignal(earlier.text) ? "closing" : "";
}

const SIGNAL_TEXT = {
  sticker: [
    "【她递了张图过来】",
    "这一轮她的话就是一张图。接这一手最自然的是也甩一张回去，图能接住就单独甩，不够就配一句再接；不想接就正常说一句，别当没看见那张图，也不用解释她在发什么。",
  ],
  closing: [
    "【这一轮可以只用一张图收尾】",
    "她这句是笑完落地，没有新话题等你接。这种时候甩一张自己的图比再补一句话更像你：想甩就整条只写一行 [表情:关键词]，不想甩就安静收尾，不必为了接而接。",
  ],
  play: [
    "【这一轮她在逗你】",
    "她这句是在损你、激你、还是自己显摆，反正这事没完。这种来回里甩一张自己的图最顺手：图接得住就单独占一行 [表情:关键词]，接不住就配一句再接，不为了接而接。",
  ],
};

/**
 * 拼这一轮的提醒。信号优先，沉默兜底排在后面，同一轮最多一条。
 * @returns {{ kind: "sticker"|"closing"|"play"|"silence"|"", text: string }}
 */
export function buildStickerNudge({
  signal = "",
  silenceRounds = 0,
  nudgesToday = 0,
  playToday = 0,
  userName = "她",
  threshold = SILENCE_ROUNDS,
  dailyLimit = DAILY_SILENCE_LIMIT,
  playLimit = DAILY_PLAY_LIMIT,
} = {}) {
  if (signal && SIGNAL_TEXT[signal]) {
    // play 自己也有额度：不然她每损一句就提醒一次，比不提醒还烦。
    // sticker/closing 跟着她给的时机走，不设额度。
    const played = Math.max(0, Number(playToday) || 0);
    if (signal === "play" && played >= Math.max(0, Number(playLimit) || 0)) return { kind: "", text: "" };
    return { kind: signal, text: SIGNAL_TEXT[signal].join("\n") };
  }
  const rounds = Math.max(0, Number(silenceRounds) || 0);
  const used = Math.max(0, Number(nudgesToday) || 0);
  if (rounds >= threshold && used < Math.max(0, Number(dailyLimit) || 0)) {
    return {
      kind: "silence",
      text: [
        "【提醒你一下】",
        `你已经连着 ${rounds} 轮没甩过表情包了。不是要你补一张凑数，只是把这件事提醒回你手边：这一轮要是哪张正好合你说的话，就甩，别只挂在嘴上说。`,
        `顺带一句，${userName}笑完、甩图过来、或者损你的时候，就是最自然的时机。`,
      ].join("\n"),
    };
  }
  return { kind: "", text: "" };
}

/** 今天这一份提醒的账；跨天了就归零。沉默兜底和「玩起来」各算各的。 */
export function nudgeStateForToday(state, lifeDay) {
  const day = String(lifeDay ?? "");
  if (!state || String(state.lifeDay ?? "") !== day) return { lifeDay: day, count: 0, play: 0 };
  const count = Math.max(0, Number(state.count) || 0);
  const play = Math.max(0, Number(state.play) || 0);
  return { lifeDay: day, count, play };
}

/** 提过一次就记一笔；kind 决定记到哪一本账上。 */
export function bumpNudgeState(state, lifeDay, kind = "silence") {
  const today = nudgeStateForToday(state, lifeDay);
  if (kind === "play") return { ...today, play: today.play + 1 };
  return { ...today, count: today.count + 1 };
}
