/**
 * 情绪图标主题与轻踩（2026-12-15）。
 *
 * 吃的八样不动，情绪符号正负各六枚；图标分茶杯（默认）和 OC 两套，
 * 全局设置能切换，桌面 / 手机 / 设置页都带同一条主题；轻踩要让伙伴读得出负面意思。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { bootChahuahui } from "./helpers/app-harness.js";
import { FEED_EMOJIS, FEED_FOODS, FEED_MOODS } from "../lib/reactions.js";
import { threadToMessages } from "../lib/prompt.js";

const HERE = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const read = (rel) => fs.readFileSync(path.join(HERE, rel), "utf8");

test("图标素材齐了：食物八枚，茶杯与小圆子各十八枚，都在分享包里", () => {
  assert.equal(FEED_FOODS.length, 8);
  assert.equal(FEED_MOODS.length, 18);
  assert.equal(FEED_MOODS.filter((row) => row.tone === "positive").length, 9);
  assert.equal(FEED_MOODS.filter((row) => row.tone === "negative").length, 9);
  assert.equal(FEED_EMOJIS.length, 26);
  for (const row of FEED_FOODS) {
    assert.ok(fs.existsSync(path.join(HERE, "ui/assets/reactions/food", `${row.key}.png`)), `缺食物图标 ${row.key}`);
  }
  for (const theme of ["teacup", "oc"]) {
    for (const row of FEED_MOODS) {
      assert.ok(fs.existsSync(path.join(HERE, `ui/assets/reactions/${theme}/${row.key}.png`)), `缺 ${theme}/${row.key}`);
    }
  }
});

test("设置：默认茶杯，可切 OC；设置、伙伴、手机三条回包都跟着变", async (t) => {
  const app = await bootChahuahui();
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));

  const firstSettings = await app.request("GET", "/settings");
  assert.equal(firstSettings.body.global.feedEmotionTheme, "teacup", "默认是茶杯");
  const firstPartners = await app.request("GET", "/partners");
  assert.equal(firstPartners.body.feedEmotionTheme, "teacup");
  assert.equal(firstPartners.body.feedFoods.length, 8);
  assert.equal(firstPartners.body.feedMoods.length, 18);

  const saved = await app.request("PUT", "/settings/global", { json: { feedEmotionTheme: "oc" } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.global.feedEmotionTheme, "oc");
  const afterPartners = await app.request("GET", "/partners");
  assert.equal(afterPartners.body.feedEmotionTheme, "oc", "聊天窗轮询要拿到新主题");

  const bad = await app.request("PUT", "/settings/global", { json: { feedEmotionTheme: "neko" } });
  assert.notEqual(bad.status, 200, "不认得的主题不能悄悄存进去");
  const afterBad = await app.request("GET", "/settings");
  assert.equal(afterBad.body.global.feedEmotionTheme, "oc", "被拒的保存不改原值");

  const source = read("index.js");
  assert.match(source, /feedEmotionTheme: normalizeFeedEmotionTheme\(globalSettings\.feedEmotionTheme\)/, "手机 thread.get 也带当前主题");
});

test("投喂接口收新情绪字符，也照旧收老食物八件；乱写的仍拒绝", async (t) => {
  const app = await bootChahuahui();
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  const row = app.store.appendMessage("nova", { role: "assistant", text: "哼" });

  const negative = await app.request("POST", `/thread/nova/feed/${row.id}`, { json: { emoji: "🙄" } });
  assert.equal(negative.status, 200, JSON.stringify(negative.body));
  assert.equal(negative.body.feed.items.find((item) => item.emoji === "🙄")?.count, 1);

  const positive = await app.request("POST", `/thread/nova/feed/${row.id}`, { json: { emoji: "😆" } });
  assert.equal(positive.status, 200);
  const food = await app.request("POST", `/thread/nova/feed/${row.id}`, { json: { emoji: "🍓" } });
  assert.equal(food.status, 200, "旧食物投喂照旧能用");

  const bad = await app.request("POST", `/thread/nova/feed/${row.id}`, { json: { emoji: "👻" } });
  assert.equal(bad.status, 400);
});

test("伙伴读到的正负都写成人话：心情带中文名，轻踩明说不认同、怎么接看它自己，且不夹在伙伴自己的回复里", () => {
  const rows = threadToMessages([
    {
      role: "assistant",
      text: "就赖着吧",
      at: "2026-12-15T12:00:00.000Z",
      feed: { items: [{ emoji: "😆", count: 1 }, { emoji: "🥹", count: 1 }, { emoji: "☕", count: 1 }, { emoji: "🙄", count: 2 }] },
    },
    { role: "user", text: "你接着说吧", at: "2026-12-15T12:01:00.000Z" },
  ], 24, { userName: "用户" });
  assert.doesNotMatch(rows[0].content[0].text, /投喂了|轻踩了/, "回复正文里不能混后台备注，模型会当成自己说过的话照抄");
  const text = rows[1].content;
  assert.match(text, /后台备注，不是她这轮说的话/);
  assert.match(text, /用户给前面你那条消息投喂了😆 🥹 ☕（开心、感动）/);
  assert.doesNotMatch(text, /咖啡/, "食物不追加中文名");
  assert.match(text, /轻踩了🙄×2/);
  assert.match(text, /（翻白眼）/);
  assert.match(text, /不认同/);
  assert.match(text, /按你自己的性子/);
  assert.match(text, /别把这条备注念出来/);
});

test("新增六枚在桌面、手机和图标表里都接齐：害羞/得意/偷笑是心情，害怕/心虚/疑惑是轻踩", () => {
  const panel = read("ui/panel.html");
  const mobile = read("ui/assets/mobile-client.js");
  const css = read("ui/assets/panel.css");
  const promptSource = read("lib/prompt.js");
  for (const [emoji, key, label, tone] of [
    ["😳", "shy", "害羞", "positive"],
    ["😏", "proud", "得意", "positive"],
    ["🤭", "giggle", "偷笑", "positive"],
    ["😨", "scared", "害怕", "negative"],
    ["😬", "guilty", "心虚", "negative"],
    ["😕", "confused", "疑惑", "negative"],
  ]) {
    const row = new RegExp(`emoji: "${emoji}", key: "${key}", tone: "${tone}", label: "${label}"`);
    assert.match(panel, row, `桌面缺 ${label}`);
    assert.match(mobile, row, `手机缺 ${label}`);
    assert.ok(css.includes(`.feed-emoji[data-feed-emoji="${emoji}"] { background-image: url("reactions/teacup/${key}.png"); }`), `缺茶杯 CSS ${label}`);
    assert.ok(css.includes(`:root[data-feed-theme="oc"] .feed-emoji[data-feed-emoji="${emoji}"] { background-image: url("reactions/oc/${key}.png"); }`), `缺小圆子 CSS ${label}`);
  }
  assert.match(promptSource, /心情九枚附上中文名/);
  const s = FEED_MOODS.map((row) => `${row.emoji}:${row.tone}:${row.label}`);
  assert.ok(s.includes("😳:positive:害羞") && s.includes("😏:positive:得意") && s.includes("🤭:positive:偷笑"));
  assert.ok(s.includes("😨:negative:害怕") && s.includes("😬:negative:心虚") && s.includes("😕:negative:疑惑"));
});

test("桌面、手机、设置页：三排菜单 + 情绪图标切换入口都接好", () => {
  const panel = read("ui/panel.html");
  const mobile = read("ui/assets/mobile-client.js");
  const settings = read("ui/settings.html");
  const css = read("ui/assets/panel.css");
  const settingsCss = read("ui/assets/settings.css");

  assert.match(panel, /tone: "negative"/);
  assert.match(panel, /message-feed-group-label/);
  assert.match(panel, /feed-hover-preview/);
  assert.match(panel, /showFeedPreview\(button, item, group\)/);
  assert.match(panel, /function currentPartnerName\(\)/);
  assert.match(panel, /bindFeedPreview\(unit, \{ emoji: item\.emoji, label: feedEmojiLabel\(item\.emoji\) \}, feedGroupOf\(item\.emoji\)/);
  assert.match(panel, /`\$\{partnerName\} 给你贴了一下：看到了或觉得不错`/);
  assert.doesNotMatch(panel, /feed\.dataset\.tip = hasNegative/, "挂件自带放大预览，不再叠旧文字提示");
  assert.match(css, /\.feed-hover-preview \.feed-preview-icon\.feed-emoji\.has-icon \{ width: 66px; height: 66px; \}/);
  assert.match(panel, /applyFeedEmotionTheme\(data\.feedEmotionTheme\)/);
  assert.match(mobile, /FEED_MOODS/);
  assert.match(mobile, /message-feed-group-label/);
  assert.match(mobile, /nextFeedTheme !== state\.feedTheme/);
  assert.match(mobile, /doc\.documentElement\?\.setAttribute\("data-feed-theme", nextFeedTheme\)/);
  assert.match(settings, /id="mood-theme-picker"/);
  assert.match(settings, /label: "小圆子"/, "分享版里第二套叫小圆子");
  assert.doesNotMatch(settings, /我的 OC 小头/, "分享版界面不能露出 OC 字样");
  assert.match(settings, /feedEmotionTheme: theme\.id/);
  assert.match(settingsCss, /\.mood-theme-pick/);
  assert.match(css, /:root\[data-feed-theme="oc"\] \.feed-emoji\[data-feed-emoji="😆"\]/);
  assert.match(css, /reactions\/teacup\/happy\.png/);
  assert.match(css, /reactions\/food\/strawberry\.png/);
});
