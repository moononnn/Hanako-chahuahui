import test from "node:test";
import assert from "node:assert/strict";
import { COMMON_BADGES, DEFAULT_BADGE, MUSIC_BADGES, USER_STATUSES, badgeGuide, badgeText, musicBadge, normalizeBadge, normalizeUserBadge, parseBadgeMarker, resolvePartnerBadge, sameBadge, userStatusPrompt } from "../lib/badges.js";

test("常见状态徽章只接受白名单，并保留统一形状", () => {
  assert.equal(COMMON_BADGES.some((row) => row.id === "sleeping"), true);
  assert.deepEqual(normalizeBadge({ type: "common", id: "online" }), {
    type: "common", id: "online", label: "在线", description: "正在这里，手边有手机。", updatedAt: null,
  });
  assert.equal(normalizeBadge({ type: "common", id: "not-real" }), null);
});

test("自定义徽章会裁剪长度并拒绝空标题", () => {
  const badge = normalizeBadge({ type: "custom", title: "  夜行猫  ", description: "晚上才有精神" });
  assert.equal(badge.title, "夜行猫");
  assert.equal(badge.description, "晚上才有精神");
  assert.equal(normalizeBadge({ type: "custom", title: "   " }), null);
});

test("伙伴回复里的徽章标记可被剥掉，正文不带控制语法", () => {
  const common = parseBadgeMarker("今天有点困 [徽章:睡着了]");
  assert.equal(common.badge.id, "sleeping");
  assert.equal(common.before, "今天有点困");
  assert.equal(common.after, "");

  const custom = parseBadgeMarker("我今晚想安静一点\n[徽章:自定义|夜行猫|晚上才有精神]");
  assert.equal(custom.badge.type, "custom");
  assert.equal(custom.badge.title, "夜行猫");
  assert.equal(custom.badge.description, "晚上才有精神");
  assert.equal(custom.before, "我今晚想安静一点");
});

test("全角括号与全角冒号也认：中文模型常写成【徽章：在线】", () => {
  for (const raw of ["【徽章：在线】", "【徽章:在线】", "[徽章：在线]", "[ 徽章 ： 在线 ]"]) {
    const parsed = parseBadgeMarker(raw);
    assert.equal(parsed.found, true, raw);
    assert.equal(badgeText(parsed.badge), "在线", raw);
    assert.equal(parsed.before, "", raw);
  }
  const inline = parseBadgeMarker("我回来了【徽章：自定义|夜行猫|晚上才有精神】");
  assert.equal(inline.before, "我回来了");
  assert.equal(inline.badge.title, "夜行猫");
  assert.equal(parseBadgeMarker("算了【徽章：摘掉】").clear, true);
});

test("状态位只认伙伴自己的表达：不再有后台兜底猜测（2026-12-08）", async () => {
  // 「刚聊完」「有新消息」「忙自己的」推出来的是后台状态，不是 ta 的状态。
  // 兜底整条拿掉：没挂就空着，只剩「睡着」这件硬事实由 partnerBadgeFor 先摊。
  const mod = await import("../lib/badges.js");
  assert.equal("fallbackBadge" in mod, false);
});

test("badgeText 遇到空徽章返回空串，界面上不显示", () => {
  assert.equal(badgeText(null), "");
  assert.equal(badgeText(normalizeBadge({ type: "common", id: "idle" })), "摸鱼中");
});

test("徽章说明要报出当前佩戴结果，ta 才有参照物判断该不该换", () => {
  const worn = badgeGuide({ current: { type: "common", id: "resting" } });
  assert.match(worn, /你现在佩戴的是「休息中」/, "得告诉 ta 现在戴着什么");
  assert.match(worn, /隐藏标记/, "换的时候仍然要教写法");
  // 已经戴着的，别催着每轮都改。
  assert.match(worn, /不要每轮都换/);

  // 自定义徽章也照报标题。
  assert.match(badgeGuide({ current: { type: "custom", title: "夜行猫" } }), /你现在佩戴的是「夜行猫」/);
});

test("还没戴过徽章的 ta：那一栏是默认的「在线」，想换就写标记", () => {
  const fresh = badgeGuide({ current: null });
  assert.match(fresh, /系统占位的「在线」/, "得说清那一栏显示的是什么");
  assert.match(fresh, /默认值，不是你挑的/, "不能把默认值说成 ta 挑的");
  assert.match(fresh, /想换成更贴你此刻的/, "要给它换的动作");
  assert.match(fresh, /\[徽章:/, "仍然要教标记写法");
  assert.doesNotMatch(fresh, /这一轮就定一个/, "不能催它每轮都改");
});

test("没挂牌子时插的是默认的「在线」，不是猜出来的状态（2026-12-08）", () => {
  assert.equal(badgeText(normalizeBadge(DEFAULT_BADGE)), "在线");
});

test("她自己的状态：预设白名单、自定义、摘掉（2026-12-17）", () => {
  assert.ok(USER_STATUSES.some((row) => row.id === "busy" && row.label === "在忙"));
  const busy = normalizeUserBadge({ type: "common", id: "busy" });
  assert.equal(busy.label, "在忙");
  assert.equal(busy.tone, "away");
  assert.equal(busy.icon, "away");
  // 伙伴那套的白名单不串给她；她的也不进伙伴那套
  assert.equal(normalizeUserBadge({ type: "common", id: "online" }), null);
  assert.equal(normalizeBadge({ type: "common", id: "busy" }), null);
  const custom = normalizeUserBadge({ type: "custom", title: "  在赶工 ", description: "晚上再回" });
  assert.equal(custom.type, "custom");
  assert.equal(custom.title, "在赶工");
  assert.equal(normalizeUserBadge(null), null);
});

test("她挂了状态才给伙伴那一段；没挂就不占字数", () => {
  assert.equal(userStatusPrompt(null), "");
  const text = userStatusPrompt({ type: "common", id: "busy" });
  assert.match(text, /她此刻的状态/);
  assert.match(text, /在忙/);
  assert.match(text, /别把它当成不许你找她的牌子/);
  const custom = userStatusPrompt({ type: "custom", title: "在赶工", description: "晚上再回" });
  assert.match(custom, /在赶工/);
  assert.match(custom, /晚上再回/);
});


test("心情徽章在库里，能走隐藏标记挂出来", () => {
  const ids = COMMON_BADGES.map((row) => row.id);
  for (const id of ["blue", "unspoken", "weary"]) assert.equal(ids.includes(id), true, `${id} 不在徽章表里`);
  for (const label of ["有点闷", "不想说话", "有点累"]) {
    const parsed = parseBadgeMarker(`今天不想多说\n[徽章:${label}]`);
    assert.equal(parsed.found, true);
    assert.equal(badgeText(parsed.badge), label);
    assert.equal(parsed.before, "今天不想多说");
  }
});

test("心情徽章被标出来了，不会自动推一个上去", () => {
  const moodOnes = COMMON_BADGES.filter((row) => row.mood === true).map((row) => row.id);
  assert.deepEqual(moodOnes.sort(), ["blue", "unspoken", "weary"]);
  // 心情牌子只能由 ta 自己写标记挂出来，任何自动推断都不该替 ta 选这个。
  for (const label of ["有点闷", "不想说话", "有点累"]) {
    assert.equal(badgeText(parseBadgeMarker(`【徽章：${label}】`).badge), label);
  }
});

test("徽章说明里写明心情不必挂，按性子来", () => {
  const guide = badgeGuide({ current: { type: "common", id: "blue" } });
  assert.match(guide, /不必挂/);
  assert.match(guide, /按你自己的性子/);
});

test("不想挂了可以摘，摘掉之后不再冒充 ta 挑的牌子", () => {
  const parsed = parseBadgeMarker("今天就这样吧\n[徽章:摘掉]");
  assert.equal(parsed.found, true);
  assert.equal(parsed.clear, true);
  assert.equal(parsed.badge, null);
  assert.equal(parsed.before, "今天就这样吧");
  for (const word of ["不挂", "没有"]) assert.equal(parseBadgeMarker(`[徽章:${word}]`).clear, true);
  assert.equal(parseBadgeMarker("[徽章:在线]").clear, false);
});

test("挂满两天起每轮都提，力度一天比一天硬，换了才停（2026-12-08）", () => {
  const now = new Date("2026-12-12T22:00:00+08:00");
  const badge = { type: "common", id: "blue" };
  const at = (days) => new Date(now.getTime() - Math.round(days * 24) * 3600_000).toISOString();
  // 一天半：还不到期，不提时长
  assert.doesNotMatch(badgeGuide({ current: badge, since: at(1.5), now }), /戴了/);
  // 两天：第一次，还是劝的语气
  const lv1 = badgeGuide({ current: badge, since: at(2), now });
  assert.match(lv1, /戴了 2 天/);
  assert.match(lv1, /换一块或者摘掉都行/);
  // 四天：口吻明显更硬，而且这一轮照样提（不是隔两天才提一次）
  const lv3 = badgeGuide({ current: badge, since: at(4), now });
  assert.match(lv3, /4 天/);
  assert.match(lv3, /这一轮就换掉/);
  assert.notEqual(lv1, lv3);
});

test("默认的「在线」挂久了按同一节奏催，力度同样递进", () => {
  const now = new Date("2026-12-12T22:00:00+08:00");
  const at = (days) => new Date(now.getTime() - Math.round(days * 24) * 3600_000).toISOString();
  assert.doesNotMatch(badgeGuide({ current: null, since: at(0.8), now }), /一直是系统默认的/, "不到两天不催");
  const lv1 = badgeGuide({ current: null, since: at(2), now });
  assert.match(lv1, /一直是系统默认的「在线」/);
  assert.match(lv1, /要不要顺手换成一块更像你此刻的/);
  const lv3 = badgeGuide({ current: null, since: at(4), now });
  assert.match(lv3, /就在这一轮定下来/);
  const lv4 = badgeGuide({ current: null, since: at(6), now });
  assert.match(lv4, /这一轮结束前定一块/);
});

test("今天的账已经不是那块牌子了，就要把这件事告诉 ta", () => {
  const guide = badgeGuide({
    current: { type: "common", id: "blue" },
    moodDay: { moodId: "calm" },
  });
  assert.match(guide, /已经不是那个样子/);
  assert.match(guide, /摘不摘你自己看/);
  // 对得上就不说有出入
  const fitting = badgeGuide({ current: { type: "common", id: "blue" }, moodDay: { moodId: "sad" } });
  assert.doesNotMatch(fitting, /已经不是那个样子/);
});

test("自定义写着「有点闷」的牌子，也认得出是在说心情", () => {
  const custom = { type: "custom", title: "有点闷", description: "不想多说话" };
  const guide = badgeGuide({ current: custom, moodDay: { moodId: "calm" } });
  assert.match(guide, /已经不是那个样子/, "实机里 ta 写的就是自定义牌子，不认它这一半就白做");
  assert.match(badgeGuide({ current: custom, moodDay: { moodId: "sad" } }), /戴了|佩戴的是/);
});

test("同一块牌子不重算佩戴起点，换了一块才重算", () => {
  const a = { type: "common", id: "blue" };
  assert.equal(sameBadge(a, { type: "common", id: "blue" }), true);
  assert.equal(sameBadge(a, { type: "common", id: "online" }), false);
  assert.equal(sameBadge({ type: "custom", title: "夜行猫" }, { type: "custom", title: "夜行猫" }), true);
  assert.equal(sameBadge(null, null), true);
});

test("听歌徽章按事实摊：睡着 > 一起听 > 自己挑的牌子 > 听歌中 > 在线（2026-12-17）", () => {
  assert.equal(musicBadge("listening").label, "听歌中");
  assert.equal(musicBadge("together").label, "一起听");
  assert.equal(badgeText(musicBadge("listening")), "听歌中");
  assert.equal(badgeText(musicBadge("together")), "一起听");
  for (const key of ["listening", "together"]) {
    const badge = MUSIC_BADGES[key];
    assert.equal(badge.description.includes("《"), false, "两块听歌徽章都不带歌名");
    assert.equal(COMMON_BADGES.some((row) => row.id === key), false, "不让模型自己写这两块");
    assert.equal(normalizeBadge({ type: "common", id: key }), null);
  }
  assert.equal(parseBadgeMarker("在听歌 [徽章:听歌中]").badge, null, "模型写不出这两块");

  assert.equal(resolvePartnerBadge({ listening: true }).id, "listening");
  assert.equal(resolvePartnerBadge({ listening: true, own: { type: "common", id: "online" } }).id, "listening",
    "存着的「在线」跟默认占位一个意思，听歌时照样让位");
  assert.equal(resolvePartnerBadge({ listening: true, own: { type: "common", id: "blue" } }).id, "blue",
    "自己挑的牌子不被听歌顶掉");
  assert.equal(resolvePartnerBadge({ listening: true, joined: true, own: { type: "common", id: "blue" } }).id, "together",
    "一起听压过自挂的牌子");
  assert.equal(resolvePartnerBadge({ joined: true, sleeping: true }).id, "sleeping", "睡着最大");
  assert.equal(resolvePartnerBadge({}).id, "online");
});

test("消息服务那三块不当状态徽章：有新消息、刚聊完、等回音都清掉了（2026-12-17）", () => {
  for (const [id, label] of [["new", "有新消息"], ["recent", "刚聊完"], ["awaiting", "等回音"]]) {
    assert.equal(COMMON_BADGES.some((row) => row.id === id), false, `${id} 还在徽章表里`);
    assert.equal(normalizeBadge({ type: "common", id }), null);
    assert.equal(parseBadgeMarker(`[徽章:${label}]`).badge, null);
  }
  // 例子文案也不能再教它们
  for (const current of [null, { type: "common", id: "online" }]) {
    const guide = badgeGuide({ current });
    for (const word of ["等回音", "有新消息", "刚聊完"]) assert.equal(guide.includes(word), false, word);
  }
});

test("忙自己的跟忙碌中重了，删掉忙碌中只留忙自己的（2026-12-17）", () => {
  assert.equal(COMMON_BADGES.some((row) => row.id === "busy"), false);
  assert.equal(normalizeBadge({ type: "common", id: "busy" }), null);
  assert.equal(parseBadgeMarker("[徽章:忙碌中]").badge, null);
  for (const current of [null, { type: "common", id: "resting" }]) {
    assert.equal(badgeGuide({ current }).includes("忙碌中"), false);
  }
});
