/**
 * lib/call-dial.js — 她拨出去，ta 接不接、几秒接（2026-12-14）。
 *
 * 原来的 /call/start 是秒接：她一点那颗电话，那边立刻「接通了，我在听」。
 * 人不是这样的。睡着的人接不起来；忙得腾不开手的人会拖一阵；刚认识的人
 * 得先想一下要不要按那个键；熟到不用客气的人反倒最快，有时候响一声就接。
 *
 * 这里只回答两件事：接不接、隔多久接。不建会话、不调模型、不写聊天。
 *
 * 一条额外的真实感：连着拨。她第一通没接通又拨一遍，第二通就更容易接，
 * 因为真实的人看见同一号码连着打，多半会接起来看一眼。
 */
import { getStage } from "./relationship.js";

/** 响这么久还没接，就当没接。 */
export const RING_MAX_MS = 22_000;
/** 再快也得响一下，不然像没拨出去。 */
export const ANSWER_MIN_MS = 800;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * 性子暖不暖：跟来电那条（call-invite.js）同一个口径，那边没导出，
 * 这里留一份自己的，免得两个功能互相牵着改。
 */
function warmthOf(personality) {
  const value = personality && typeof personality === "object" ? personality : {};
  const tags = [
    ...(Array.isArray(value.surface) ? value.surface : []),
    ...(Array.isArray(value.inner) ? value.inner : []),
    ...(Array.isArray(value.tags) ? value.tags : []),
    String(value.summary ?? ""),
  ].map((item) => String(item).toLowerCase()).join(" ");
  if (!tags) return 1;
  if (/克制|安静|谨慎|慢热|分寸|冷淡|疏离|怕打扰|社恐/u.test(tags)) return 0.6;
  if (/热情|外向|黏|活泼|话多|主动|亲昵|撒娇/u.test(tags)) return 1.25;
  return 1;
}

/** 没接的时候，她屏幕上那句解释。 */
export function dialMissLine(reason) {
  switch (reason) {
    case "refused":
      return "响了两声，ta 把电话挂了。";
    case "sleeping":
      return "响了很久，那边没动静。大概睡着了。";
    case "busy":
      return "响了很久没人接，ta 手上正忙着。";
    case "unfamiliar":
      return "响了很久没人接。还不太熟，ta 可能没敢接陌生来电。";
    case "mood":
      return "响了很久没人接。ta 这会儿情绪不太好，不想说话。";
    default:
      return "响了很久，没人接。";
  }
}

/**
 * 她拨出去这一通，那边会怎么应。
 *
 * @param {object} input
 * @param {Date}    input.now
 * @param {object}  input.relationship  关系账本（getStage / disclosureRatio 认得）
 * @param {object}  input.personality   性格（surface / inner / tags / summary）
 * @param {object}  input.mood          今日心情（valence -3..3）
 * @param {string}  input.busy          工作忙档 idle | light | medium | heavy
 * @param {boolean} input.sleeping      这会儿是不是在睡
 * @param {number}  input.lastTalkMinutes 最近一次说话是几分钟前（null = 今天还没说过）
 * @param {number}  input.redialCount   同一阵里连拨了几次（0 = 第一通）
 * @param {() => number} input.random
 * @returns {{answer: boolean, refuse: boolean, afterMs: number, reason: string}}
 */
export function planIncomingCall({
  now = new Date(),
  relationship = null,
  personality = null,
  mood = null,
  busy = "idle",
  sleeping = false,
  lastTalkMinutes = null,
  redialCount = 0,
  random = Math.random,
} = {}) {
  const stage = getStage(relationship);
  let answerChance = 1;
  let delay = 4000;

  // 关系：刚认识要掂量一下，熟透了反倒快。
  if (stage <= 0) { answerChance -= 0.12; delay = 9000; }
  else if (stage === 1) { answerChance -= 0.06; delay = 6000; }
  else { delay = 3000; }

  // 手上有事：越忙越慢，也越可能接不起来。
  if (busy === "heavy") { answerChance -= 0.35; delay += 6000; }
  else if (busy === "medium") { answerChance -= 0.2; delay += 4000; }
  else if (busy === "light") { answerChance -= 0.08; delay += 2000; }

  // 睡着了：多半接不起来，真接起来也是迷迷糊糊地慢。
  if (sleeping) { answerChance -= 0.7; delay += 8000; }

  // 心情：低落的时候不想讲话，高兴的时候接得利索。
  const valence = Number(mood?.valence ?? 0);
  if (Number.isFinite(valence) && valence <= -1.5) { answerChance -= 0.1; delay += 3000; }
  else if (Number.isFinite(valence) && valence >= 1.5) { delay -= 800; }

  // 性子：克制慢热的多想一会儿，热情的几乎不用想。
  const warmth = warmthOf(personality);
  if (warmth < 0.8) delay += 2500;
  else if (warmth > 1.15) delay -= 1200;

  // 刚聊完：人还在手边，接得快。
  if (Number.isFinite(lastTalkMinutes) && lastTalkMinutes >= 0 && lastTalkMinutes < 3) delay -= 2000;

  // 连着拨：同一号码又响，多半会接。
  if (redialCount > 0) {
    answerChance = Math.min(1, answerChance + 0.35 * redialCount);
    delay -= 2500 * redialCount;
  }

  answerChance = clamp(answerChance, 0.08, 1);
  delay = clamp(delay, ANSWER_MIN_MS, RING_MAX_MS - 2000);

  const roll = clamp(Number(random()) || 0, 0, 1);
  if (roll > answerChance) {
    const reason = sleeping ? "sleeping"
      : (busy === "heavy" || busy === "medium") ? "busy"
        : stage <= 0 ? "unfamiliar"
          : Number.isFinite(valence) && valence <= -1.5 ? "mood"
            : "away";
    // 接不起来还分两种（2026-12-14）：响到底没人理，或者干脆把电话挂了。
    // 后者更难开口，所以概率低，而且连着拨的时候一律不挂——同一个号码再响
    // 还挂人电话，就不是“不方便”是“情绪”了。
    let refuseChance = 0.02;
    if (sleeping) refuseChance = 0.35;
    else if (busy === "heavy") refuseChance = 0.15;
    else if (Number.isFinite(valence) && valence <= -1.5) refuseChance = 0.12;
    else if (stage <= 0) refuseChance = 0.06;
    if (redialCount > 0) refuseChance = 0;
    const refuseRoll = clamp(Number(random()) || 0, 0, 1);
    if (refuseRoll < refuseChance) {
      // 响两三声就挂：比响满 22 秒短得多，听感上能分出来。
      const hangMs = 2200 + Math.round(clamp(Number(random()) || 0, 0, 1) * 2300);
      return { answer: false, refuse: true, afterMs: hangMs, reason: "refused" };
    }
    return { answer: false, refuse: false, afterMs: RING_MAX_MS, reason };
  }

  // 接了也给一点抖动：真人不会每次都隔同一个秒数才拿起来。
  const jitter = Math.round(delay * 0.35 * (Number(random()) - 0.5));
  return {
    answer: true,
    refuse: false,
    afterMs: clamp(delay + jitter, ANSWER_MIN_MS, RING_MAX_MS - 1000),
    reason: "answered",
  };
}

/**
 * 接起来之后那句开场白要的材料。
 *
 * 不给她看到的统计（忙档、关系等级这些），只给「现在几点、你们刚说到哪」，
 * 让 ta 自己决定第一句是什么。
 */
const ANSWER_SYSTEM = [
  "你刚接起她的电话。说第一句。",
  "口语，短，一句，二十字以内；不写旁白、不描述动作、不发链接。",
  "忙就说得短一点，困就带点没睡醒，别每次都「喂，是我」。",
].join("\n");

export function callAnswerSpec({ now = new Date(), lastUserLine = "", lastTalkMinutes = null, busy = "idle", sleeping = false } = {}) {
  const clock = new Date(now);
  const hour = clock.getHours();
  const phase = hour < 6 ? "凌晨" : hour < 9 ? "清早" : hour < 12 ? "上午" : hour < 14 ? "中午"
    : hour < 18 ? "下午" : hour < 22 ? "晚上" : "深夜";
  const blocks = [`现在是${phase}，${hour} 点 ${String(clock.getMinutes()).padStart(2, "0")} 分。`];
  if (sleeping) blocks.push("你已经睡了，被这通电话吵醒。");
  else if (busy === "heavy") blocks.push("你手上正忙得腾不开。");
  else if (busy === "medium" || busy === "light") blocks.push("你手上还有点事没弄完。");
  const gap = Number(lastTalkMinutes);
  if (Number.isFinite(gap) && gap >= 0) {
    const when = gap < 5 ? "几分钟前" : gap < 60 ? `${Math.round(gap)} 分钟前` : `${Math.round(gap / 60)} 小时前`;
    blocks.push(`你们最近一次说话是${when}。`);
    if (lastUserLine) blocks.push(`她那句是「${String(lastUserLine).slice(0, 60)}」。`);
  }
  blocks.push("她打过来了，你接起来说什么？");
  return { systemPrompt: ANSWER_SYSTEM, userText: blocks.join("\n\n") };
}
