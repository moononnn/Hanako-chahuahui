import test from "node:test";
import assert from "node:assert/strict";
import {
  DAILY_PLAY_LIMIT,
  DAILY_SILENCE_LIMIT,
  SILENCE_ROUNDS,
  buildStickerNudge,
  bumpNudgeState,
  isPlaySignal,
  isStickerMessage,
  latestUserSignal,
  nudgeStateForToday,
  stickerSilenceRounds,
} from "../lib/sticker-nudge.js";

const user = (text, extra = {}) => ({ role: "user", text, ...extra });
const bot = (text, extra = {}) => ({ role: "assistant", text, ...extra });

test("认出带图的消息：落库记号与 attachment 两种写法", () => {
  assert.equal(isStickerMessage(bot("要得\n[表情]")), true);
  assert.equal(isStickerMessage(bot("[表情]")), true);
  assert.equal(isStickerMessage(user("哈哈", { attachment: { kind: "sticker", stickerId: "stk_001" } })), true);
  // 正文里聊到「[表情]」这三个字不算发过图
  assert.equal(isStickerMessage(bot("你那个 [表情] 标记没生效")), false);
  assert.equal(isStickerMessage(bot("")), false);
  assert.equal(isStickerMessage(null), false);
});

test("沉默轮次只数伙伴说话的回复，碰到发过图的那条就停", () => {
  const rows = [
    bot("在的", {}),
    user("嗯"),
    bot("[表情]"),
    user("然后呢"),
    bot("刚看完"),
    user("哦"),
    bot("确实"),
  ];
  assert.equal(stickerSilenceRounds(rows), 2);
});

test("用户消息、动作消息、召回的空壳都不占轮次", () => {
  const rows = [
    bot("[表情]"),
    { role: "assistant", kind: "action", text: "戳了戳你的肚皮" },
    { role: "assistant", text: "被撤回的那句", recalled: true },
    user("哈哈"),
    user("真的"),
    bot("是嘛"),
  ];
  assert.equal(stickerSilenceRounds(rows), 1);
});

test("一直没发过图时按实际回复条数算，没有回复就是 0", () => {
  assert.equal(stickerSilenceRounds([user("在吗")]), 0);
  assert.equal(stickerSilenceRounds([user("在吗"), bot("在"), user("哦"), bot("咋啦")]), 2);
  assert.equal(stickerSilenceRounds([]), 0);
});

test("她的信号：连着笑两次才算落地、甩图过来、带内容的哈哈都不算信号", () => {
  // 2026-11-28：单次笑声不是落地（她在等你接），别每次「哈哈哈」都挂一句可以收尾。
  assert.equal(latestUserSignal([user("哈哈哈哈哈")]), "");
  assert.equal(latestUserSignal([user("笑死")]), "");
  assert.equal(latestUserSignal([bot("这个自嘲我服了"), user("哈哈哈哈哈"), bot("你看你"), user("笑死")]), "closing");
  assert.equal(latestUserSignal([user("[表情]", { attachment: { kind: "sticker", stickerId: "stk_001" } })]), "sticker");
  // 后面还挂着具体事，就不是落地信号
  assert.equal(latestUserSignal([user("哈哈哈哈这个 bug 你看了吗？")]), "");
  assert.equal(latestUserSignal([user("我那个需求改完了")]), "");
  assert.equal(latestUserSignal([bot("在的")]), "");
});

test("信号优先于沉默兜底，同一轮只出一条", () => {
  const nudge = buildStickerNudge({ signal: "sticker", silenceRounds: 99, nudgesToday: 0 });
  assert.equal(nudge.kind, "sticker");
  assert.match(nudge.text, /递了张图/);

  const closing = buildStickerNudge({ signal: "closing", silenceRounds: 99, nudgesToday: 0 });
  assert.equal(closing.kind, "closing");
  assert.match(closing.text, /只用一张图收尾/);
});

test("沉默够久才提醒，不足阈值什么都不说", () => {
  assert.equal(buildStickerNudge({ silenceRounds: SILENCE_ROUNDS - 1 }).kind, "");
  const hit = buildStickerNudge({ silenceRounds: SILENCE_ROUNDS });
  assert.equal(hit.kind, "silence");
  assert.match(hit.text, new RegExp(`连着 ${SILENCE_ROUNDS} 轮`));
  // 提醒是放行，不是派活
  assert.match(hit.text, /不是要你补一张/);
});

test("沉默兜底一天两次，用完就不再提", () => {
  assert.equal(buildStickerNudge({ silenceRounds: 12, nudgesToday: DAILY_SILENCE_LIMIT }).kind, "");
  assert.equal(buildStickerNudge({ silenceRounds: 12, nudgesToday: DAILY_SILENCE_LIMIT - 1 }).kind, "silence");
  assert.equal(buildStickerNudge({ silenceRounds: 12, nudgesToday: 0 }).kind, "silence");
});

test("她逗你、损你、激将时给一路「玩起来」的提醒，认真难受时不给", () => {
  assert.equal(isPlaySignal("你今天这身有点丑哈"), true);
  assert.equal(isPlaySignal(""), false);
  assert.equal(latestUserSignal([user("我就不信你还能再编一个")]), "play");
  assert.equal(latestUserSignal([user("你今天这身有点丑哈")]), "play");
  // 认真找人说话、累得不行都不算玩笑场
  assert.equal(latestUserSignal([user("我有点撑不住了 想找你说说话")]), "");
  assert.equal(latestUserSignal([user("我今天有点累 想早点睡")]), "");
  // 长句是讲事，不是逗你
  assert.equal(latestUserSignal([user("我跟你讲今天公司那个事真的特别复杂，从早上开会一直到下午，中间还出了个岔子")]), "");
});

test("「玩起来」这条路自己也有额度，用完就安静", () => {
  assert.equal(buildStickerNudge({ signal: "play", playToday: 0 }).kind, "play");
  assert.match(buildStickerNudge({ signal: "play", playToday: 0 }).text, /她在逗你/);
  assert.equal(buildStickerNudge({ signal: "play", playToday: DAILY_PLAY_LIMIT }).kind, "");
  // 她递图、笑完落地这两路跟着她给的时机走，不设额度
  assert.equal(buildStickerNudge({ signal: "sticker", playToday: 99 }).kind, "sticker");
  assert.equal(buildStickerNudge({ signal: "closing", playToday: 99 }).kind, "closing");
});

test("沉默账按生活日归零，提过一次就加一", () => {
  assert.deepEqual(nudgeStateForToday(null, "2026-10-26"), { lifeDay: "2026-10-26", count: 0, play: 0 });
  assert.deepEqual(nudgeStateForToday({ lifeDay: "2026-10-25", count: 3 }, "2026-10-26"), { lifeDay: "2026-10-26", count: 0, play: 0 });
  assert.deepEqual(nudgeStateForToday({ lifeDay: "2026-10-26", count: 1 }, "2026-10-26"), { lifeDay: "2026-10-26", count: 1, play: 0 });
  assert.deepEqual(bumpNudgeState({ lifeDay: "2026-10-26", count: 0 }, "2026-10-26"), { lifeDay: "2026-10-26", count: 1, play: 0 });
  assert.deepEqual(bumpNudgeState({ lifeDay: "2026-10-25", count: 9 }, "2026-10-26"), { lifeDay: "2026-10-26", count: 1, play: 0 });
  // 两本账各记各的，不互相挤额度
  assert.deepEqual(bumpNudgeState({ lifeDay: "2026-10-26", count: 2, play: 1 }, "2026-10-26", "play"), { lifeDay: "2026-10-26", count: 2, play: 2 });
});
