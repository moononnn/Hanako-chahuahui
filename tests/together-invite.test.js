import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  decideTogetherInvite,
  decideTogetherFollowUp,
  parseTogetherInviteReply,
  parseTogetherFollowUpReply,
  togetherInviteSpec,
  togetherFollowUpSpec,
  togetherPersonaBrief,
  createTogetherInviteBook,
  INVITE_GAP_MS,
  INVITE_DAILY_CAP,
  INVITE_TRACK_KEEP,
  INVITE_TTL_MS,
  FOLLOWUP_TIME_MS,
  FOLLOWUP_TRACK_CHANGE_MIN_MS,
  FOLLOWUP_KEEP,
} from "../lib/together-invite.js";

/**
 * ta 自己想起来邀她听歌（2026-12-04）。
 *
 * 她说得对：邀不邀不该挂在她手上在不在放歌。这个文件盯两件事：
 *   · 该拦的时候真拦得住（她已经有一场挂着、她正在放歌、刚邀过、今天邀过了）；
 *   · 不拦的时候真拦不住——不然功能写完和没写一样。
 */

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-invite-"));
}

const NOW = new Date("2026-12-04T20:00:00+08:00");

test("什么时候不该问它想不想邀：挂着、她在放歌、刚邀过、今天邀过", () => {
  // 已经有一场等她回话 / 已经在听
  assert.equal(
    decideTogetherInvite({ together: { state: "invited" }, now: NOW }).ok,
    false,
  );
  assert.equal(
    decideTogetherInvite({ together: { state: "joined" }, now: NOW }).ok,
    false,
  );
  // 她放歌时那一问还挂着（asked）：也不许再发新邀
  assert.equal(
    decideTogetherInvite({ together: { state: "asked" }, now: NOW }).ok,
    false,
  );
  // 她正在放歌：那条路归「放歌时搭一句」，不能两头同时开口
  const playing = decideTogetherInvite({ playing: true, now: NOW });
  assert.equal(playing.ok, false);
  assert.equal(playing.reason, "her-listening");
  // 刚邀过
  const recent = decideTogetherInvite({ lastAt: new Date(NOW.getTime() - 60 * 60 * 1000).toISOString(), now: NOW });
  assert.equal(recent.ok, false);
  assert.equal(recent.reason, "cooldown");
  // 今天已经邀过一次
  const capped = decideTogetherInvite({
    day: "2026-12-04",
    todayCount: INVITE_DAILY_CAP,
    now: NOW,
  });
  assert.equal(capped.ok, false);
  assert.equal(capped.reason, "daily-cap");
});

test("什么时候该放行：隔够了、今天还没邀、她也没在放歌", () => {
  const ok = decideTogetherInvite({
    lastAt: new Date(NOW.getTime() - INVITE_GAP_MS - 60 * 1000).toISOString(),
    day: "2026-12-03",
    todayCount: 1,
    now: NOW,
  });
  assert.equal(ok.ok, true);

  // 从没邀过
  assert.equal(decideTogetherInvite({ now: NOW }).ok, true);
});

test("拆回包：只认 invite 与 note，不挑歌", () => {
  const yes = parseTogetherInviteReply(JSON.stringify({ invite: true, note: "这个点适合放这首。" }));
  assert.equal(yes.invite, true);
  assert.equal(yes.note, "这个点适合放这首。");
  assert.equal(yes.trackId, undefined, "planner 不再产出 trackId");

  // 模型顺手多写了一个 trackId 也当没看见：邀的是此刻在放的那首。
  const chatty = parseTogetherInviteReply('好。\n{"invite":true,"trackId":"111","note":"嗯"}');
  assert.equal(chatty.invite, true);
  assert.equal(chatty.note, "嗯");

  // 明确说不邀
  const no = parseTogetherInviteReply(JSON.stringify({ invite: false, note: "" }));
  assert.equal(no.invite, false);
});

test("问它的那段材料：给时刻、给此刻在放的那首，不给她的行为数据", () => {
  const spec = togetherInviteSpec({
    partnerName: "小花",
    currentTrack: { id: "111", title: "大裂缝", artists: "陈粒" },
    now: new Date("2026-12-04T23:10:00+08:00"),
    lastTalkMinutes: 130,
    lastUserLine: "今天累得很",
  });

  assert.match(spec.userText, /深夜/u);
  assert.match(spec.userText, /23 点 10 分/u);
  assert.match(spec.userText, /大裂缝》 - 陈粒/u);
  assert.match(spec.userText, /此刻正在放/u);
  assert.match(spec.userText, /2 小时前/u);
  // 提示词里要有「不想就不开口」，不然它天天硬开口
  assert.match(spec.systemPrompt, /不想邀就把 invite 写成 false/u);
  // 不再列歌单让它挑
  assert.doesNotMatch(spec.userText, /你手上这些歌单/u);
});

test("没聊过（null）不会误写成「几分钟前聊过」", () => {
  const spec = togetherInviteSpec({
    currentTrack: { id: "111", title: "大裂缝", artists: "陈粒" },
    now: new Date("2026-12-04T23:10:00+08:00"),
    lastTalkMinutes: null,
    lastUserLine: "今天累得很",
  });
  assert.doesNotMatch(spec.userText, /最近一次说话/u);
  assert.doesNotMatch(spec.userText, /几分钟前/u);
  assert.doesNotMatch(spec.userText, /她那句是/u);

  const empty = togetherInviteSpec({ currentTrack: { id: "111", title: "大裂缝" }, lastTalkMinutes: "", lastUserLine: "" });
  assert.doesNotMatch(empty.userText, /最近一次说话/u);
});

test("自动邀歌的轻量调用带一段精简性格，不塞整份人格", () => {
  const brief = togetherPersonaBrief({
    surface: { tags: ["温柔", "俏皮"], signals: ["说话柔和", "接话轻快"] },
    inner: { tags: ["敏感"], signals: ["会把小变化放在心上"] },
  });
  assert.match(brief, /温柔/u);
  assert.match(brief, /俏皮/u);
  assert.match(brief, /说话柔和/u);
  assert.ok(brief.length <= 120, "精简性格别撑长规划提示");
  assert.equal(togetherPersonaBrief(null), "");
  assert.equal(togetherPersonaBrief({}), "");
  // 老形状的 tags/summary 也读得到
  assert.match(togetherPersonaBrief({ tags: ["热情"], summary: "说话直" }), /热情/u);

  const spec = togetherInviteSpec({
    currentTrack: { id: "111", title: "大裂缝", artists: "陈粒" },
    now: NOW,
    personalityText: brief,
  });
  assert.match(spec.userText, /你的性子/u);
  assert.match(spec.userText, /温柔、俏皮/u);
  const rich = togetherPersonaBrief({
    surface: { tags: ["温柔", "俏皮"], signals: ["s1", "s2", "s3", "s4"] },
    inner: { tags: ["敏感"], signals: ["b1", "b2"] },
  });
  assert.match(rich, /s1/u);
  assert.doesNotMatch(rich, /s4/u, "只带一小撮信号，不把整份性格倒进去");
  assert.ok(rich.length <= 120);
});

test("没有真能开口的一句话就不算邀", () => {
  assert.equal(parseTogetherInviteReply(JSON.stringify({ invite: true, note: "" })).invite, false);
  assert.equal(parseTogetherInviteReply(JSON.stringify({ invite: true, note: "   " })).invite, false);
  assert.equal(parseTogetherInviteReply(JSON.stringify({ invite: true })).invite, false);
  assert.equal(parseTogetherInviteReply(JSON.stringify({ invite: false, note: "嗯" })).invite, false);
});

test("账本：发出去才记，记了日、次数、最近邀过的歌", () => {
  const book = createTogetherInviteBook(tempDir());
  const first = book.get("hana");
  assert.equal(first.lastAt, "");
  assert.deepEqual(first.tracks, []);

  book.markSent("hana", "111");
  book.markSent("hana", "222");
  const after = book.get("hana");
  assert.ok(after.lastAt);
  assert.equal(after.tracks.length, 2);
  assert.deepEqual(book.recentTracks("hana"), ["111", "222"]);

  // 同一首再记一次不会重复堆
  book.markSent("hana", "222");
  assert.deepEqual(book.recentTracks("hana"), ["111", "222"]);

  // 记到上限就只留最近这些
  for (let i = 0; i < INVITE_TRACK_KEEP + 5; i += 1) book.markSent("hana", `t${i}`);
  assert.equal(book.get("hana").tracks.length, INVITE_TRACK_KEEP);
});

test("未回应后的跟进：只按时间、换歌事件放行，且各道门都拦得住", () => {
  const now = new Date("2026-12-15T21:00:00+08:00");
  const ago = (minutes) => new Date(now.getTime() - minutes * 60_000).toISOString();
  const invited = (patch = {}) => ({
    agentId: "hana", state: "invited", by: "partner", inviteId: "inv-1",
    since: ago(40), trackId: "111", ...patch,
  });

  // 时间还没到、歌也没换：等
  assert.equal(decideTogetherFollowUp({ together: invited({ since: ago(10) }), now }).reason, "wait");
  // 到时间线了
  const byTime = decideTogetherFollowUp({ together: invited({ since: ago(FOLLOWUP_TIME_MS / 60_000) }), now });
  assert.equal(byTime.ok, true);
  assert.equal(byTime.reason, "time");
  // 换歌事件（过了最短等待线），不用等满半小时
  const byTrack = decideTogetherFollowUp({
    together: invited({ since: ago(FOLLOWUP_TRACK_CHANGE_MIN_MS / 60_000) }),
    now,
    currentTrackId: "222",
  });
  assert.equal(byTrack.ok, true);
  assert.equal(byTrack.reason, "track-changed");
  assert.equal(byTrack.trackChanged, true);
  // 换歌但太贴着邀请卡：先不就跟
  assert.equal(decideTogetherFollowUp({ together: invited({ since: ago(2) }), now, currentTrackId: "222" }).reason, "wait");

  assert.equal(decideTogetherFollowUp({ together: invited(), now, seen: true }).reason, "already");
  assert.equal(decideTogetherFollowUp({ together: invited({ state: "declined" }), now }).reason, "declined");
  assert.equal(decideTogetherFollowUp({ together: invited({ state: "joined" }), now }).reason, "joined");
  assert.equal(decideTogetherFollowUp({ together: invited({ by: "user" }), now }).reason, "by-user");
  assert.equal(decideTogetherFollowUp({ together: invited(), now, agentId: "luna" }).reason, "other-agent");
  assert.equal(decideTogetherFollowUp({ together: invited(), now, inviteId: "inv-2" }).reason, "changed");
  assert.equal(decideTogetherFollowUp({ together: invited(), now, userReplied: true }).reason, "answered");
  assert.equal(decideTogetherFollowUp({
    together: invited({ since: new Date(now.getTime() - INVITE_TTL_MS - 1000).toISOString() }),
    now,
  }).reason, "expired");
  assert.equal(decideTogetherFollowUp({ together: null, now }).reason, "none");
});

test("跟进的轻量材料：给时间、给的哪首、换歌实情与精简性格，并允许沉默", () => {
  const spec = togetherFollowUpSpec({
    now: NOW,
    invitedTrack: { id: "111", title: "大裂缝", artists: "陈粒" },
    currentTrack: { id: "222", title: "另一首", artists: "某人" },
    minutesSinceInvite: 45,
    trackChanged: true,
    personalityText: "温柔、俏皮",
  });
  assert.match(spec.userText, /大裂缝/u);
  assert.match(spec.userText, /45 分钟前/u);
  assert.match(spec.userText, /换了歌/u);
  assert.match(spec.userText, /另一首/u);
  assert.match(spec.userText, /温柔、俏皮/u);
  assert.match(spec.systemPrompt, /follow 写成 false/u);
  assert.match(spec.systemPrompt, /沉默也可以/u);
  assert.match(spec.systemPrompt, /别编/u);
});

test("拆跟进回包：允许沉默，note 非空才算开口", () => {
  const yes = parseTogetherFollowUpReply(JSON.stringify({ follow: true, note: " 这首前奏长一点，慢慢听 " }));
  assert.equal(yes.follow, true);
  assert.equal(yes.note, "这首前奏长一点，慢慢听");
  assert.equal(parseTogetherFollowUpReply(JSON.stringify({ follow: false, note: "在吗" })).follow, false);
  assert.equal(parseTogetherFollowUpReply(JSON.stringify({ follow: true, note: "   " })).follow, false);
  assert.equal(parseTogetherFollowUpReply("不是 JSON").follow, false);
});

test("跟进账本绑定 inviteId 落盘防重：沉默也算选过，重启后还记得", () => {
  const dir = tempDir();
  const book = createTogetherInviteBook(dir);
  assert.equal(book.followUpSeen("hana", "inv-1"), false);

  book.markFollowUp("hana", "inv-1", { outcome: "silent", at: "2026-12-15T12:00:00.000Z" });
  assert.equal(book.followUpSeen("hana", "inv-1"), true);
  assert.equal(book.followUpOutcome("hana", "inv-1"), "silent");

  const reopened = createTogetherInviteBook(dir);
  assert.equal(reopened.followUpSeen("hana", "inv-1"), true, "重启后不重复问同一场");
  assert.equal(reopened.followUpOutcome("hana", "inv-1"), "silent");

  reopened.markFollowUp("hana", "inv-2", { outcome: "sent" });
  assert.equal(reopened.followUpOutcome("hana", "inv-2"), "sent");
  assert.equal(reopened.followUpSeen("hana", "inv-1"), true, "各场分开记");
  assert.equal(reopened.followUpSeen("luna", "inv-1"), false, "各伙伴分开记");

  for (let i = 0; i < FOLLOWUP_KEEP + 3; i += 1) reopened.markFollowUp("hana", `inv-k${i}`, { outcome: "sent" });
  assert.equal(reopened.followUpSeen("hana", "inv-1"), false, "只留最近这些场");
  assert.equal(reopened.followUpSeen("hana", `inv-k${FOLLOWUP_KEEP + 2}`), true);

  // 账本上也挂出共用的规划口，index 不必另导一份
  assert.equal(typeof reopened.personaBrief, "function");
  assert.equal(typeof reopened.decideFollowUp, "function");
  assert.equal(typeof reopened.followUpSpec, "function");
  assert.equal(typeof reopened.parseFollowUpReply, "function");
});

test("自动邀歌与跟进接线：精简性格、非空才邀、成功才发话、换歌取消、发出前复核", () => {
  const app = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");
  assert.match(app, /personalityText: togetherInviteBook\.personaBrief\(inviteKnowing\.personality, inviteKnowing\.palette\)/, "自动邀歌轻量调用带精简性格");
  assert.match(app, /if \(!wanted\.invite \|\| !String\(wanted\.note \?\? ""\)\.trim\(\)\)/, "note 非空才邀");
  assert.match(app, /if \(String\(playingNow\.track\.id\) !== currentTrackId\) return \{ ok: false, reason: "track-changed" \}/, "模型那几秒里换歌就取消");
  assert.match(app, /if \(!cardDelivered\) return \{ ok: false, reason: "not-delivered" \}/, "邀请卡真发进聊天才算成功");
  assert.match(app, /togetherInviteBook\.markSent\(agentId, playingNow\.track\.id\);\s*\/\/[^\n]*\n\s*let speechId = "";\s*try \{\s*const row = store\.appendMessage\(agentId, \{\s*role: "assistant",\s*text: wanted\.note/, "成功之后才把那句话补成消息");
  assert.match(app, /const followed = await maybeFollowUpTogetherInvite\(together\)/);
  assert.match(app, /if \(togetherInviteBook\.followUpSeen\(agentId, inviteId\)\)/);
  assert.match(app, /withAutonomousLane\(agentId, \(\) => withGlobalAutonomousLane\(async \(\) => \{[\s\S]{0,900}togetherInviteId\(live\) !== inviteId/, "发出前再核同一场 inviteId 还在等");
  assert.match(app, /workBusyLevel\(workBusy, \{ at: Date\.now\(\) \}\) === "heavy"/, "忙时跟进让路");
});
