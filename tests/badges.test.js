import test from "node:test";
import assert from "node:assert/strict";
import { COMMON_BADGES, badgeGuide, badgeText, fallbackBadge, normalizeBadge, parseBadgeMarker, sameBadge } from "../lib/badges.js";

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

test("没有伙伴自主表达时，徽章由真实运行状态提供只读兜底", () => {
  assert.equal(fallbackBadge({ sleeping: true }).id, "sleeping");
  assert.equal(fallbackBadge({ awaiting: true }).id, "awaiting");
  assert.equal(fallbackBadge({ busy: true }).id, "busy");
  assert.equal(fallbackBadge({ unread: 1 }).id, "new");
  assert.equal(fallbackBadge({ lastMessage: { role: "assistant", at: new Date(Date.now() - 30 * 60_000).toISOString() } }).id, "recent");
});

test("没有真实可说的就不给徽章：手机在不在手不再决定状态（2026-12-08）", () => {
  // 那套模拟几分钟就能翻一次，用户看不出依据。手机状态仍管「多久看见消息」，只是不再冒充状态。
  assert.equal(fallbackBadge({}), null);
  assert.equal(fallbackBadge({ holdingPhone: true }), null);
  assert.equal(fallbackBadge({ holdingPhone: false }), null);
});

test("短暂状态优先于长期兜底状态", () => {
  const recent = { role: "assistant", at: new Date(Date.now() - 10 * 60_000).toISOString() };
  assert.equal(fallbackBadge({ unread: 1, lastMessage: recent }).id, "new");
  assert.equal(fallbackBadge({ busy: true, unread: 1, lastMessage: recent }).id, "busy");
  assert.equal(fallbackBadge({ sleeping: true, busy: true, unread: 1 }).id, "sleeping");
});

test("一个字都没说过的 ta 不给徽章：没数据就别拿默认值冒充 ta 的状态", () => {
  // 实机：某位伙伴聊天记录为空，界面上照样显示「摸鱼中」，像 ta 已经在过日子了。
  assert.equal(fallbackBadge({ hasHistory: false }), null);
  // 有真实对话也一样：没有可确认的状态就空着。
  assert.equal(fallbackBadge({ hasHistory: true }), null);
});

test("badgeText 遇到空徽章返回空串，界面上不显示", () => {
  assert.equal(badgeText(null), "");
  assert.equal(badgeText(normalizeBadge({ type: "common", id: "idle" })), "摸鱼中");
});

test("徽章说明要报出当前佩戴结果，ta 才有参照物判断该不该换", () => {
  const worn = badgeGuide({ current: { type: "common", id: "busy" } });
  assert.match(worn, /你现在佩戴的是「忙碌中」/, "得告诉 ta 现在戴着什么");
  assert.match(worn, /隐藏标记/, "换的时候仍然要教写法");
  // 已经戴着的，别催着每轮都改。
  assert.match(worn, /不要每轮都换/);

  // 自定义徽章也照报标题。
  assert.match(badgeGuide({ current: { type: "custom", title: "夜行猫" } }), /你现在佩戴的是「夜行猫」/);
});

test("还没戴过徽章的 ta：门槛降到「现在就定一个」，并说清那一栏不是自己挑的", () => {
  const fresh = badgeGuide({ current: null });
  assert.match(fresh, /还没有自己的状态徽章/);
  assert.match(fresh, /不是你自己挑的/, "得说清界面上那个是系统推的默认值");
  assert.match(fresh, /顺手定一个/, "首次要给出明确动作");
  assert.match(fresh, /\[徽章:/, "仍然要教标记写法");
  assert.doesNotMatch(fresh, /你现在佩戴的是/, "没戴过就不该说有佩戴结果");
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

test("心情徽章被标出来了，兜底不会自动推一个上去", () => {
  const moodOnes = COMMON_BADGES.filter((row) => row.mood === true).map((row) => row.id);
  assert.deepEqual(moodOnes.sort(), ["blue", "unspoken", "weary"]);
  // 兜底只认真实运行状态，不许拿「有点闷」冒充 ta 自己的状态；一样都沾不上就空着
  const fallback = fallbackBadge({ sleeping: false, unread: 0, lastMessage: null, hasHistory: true });
  assert.equal(fallback, null);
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

test("戴久了要说出来：不告诉它戴了多久，它就没理由换", () => {
  const now = new Date("2026-12-07T22:00:00+08:00");
  const fresh = badgeGuide({ current: { type: "common", id: "blue" }, since: new Date(now.getTime() - 30 * 60_000).toISOString(), now });
  assert.doesNotMatch(fresh, /戴了 \d+ 小时/, "半个钟头不该催");
  const long = badgeGuide({ current: { type: "common", id: "blue" }, since: new Date(now.getTime() - 9 * 3600_000).toISOString(), now });
  assert.match(long, /戴了 9 小时/);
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
