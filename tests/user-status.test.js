import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { createStore } from "../lib/store.js";
import { resolveUserBadge, userMusicBadge, userStatusPrompt } from "../lib/badges.js";
import { bootChahuahui } from "./helpers/app-harness.js";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

test("我的状态存全局一份，重启还在；乱填的不认（2026-12-17）", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "chahuahui-user-status-"));
  const store = createStore(dir);
  assert.equal(store.getGlobalSettings().userBadge, null, "没挂就是 null");

  store.setGlobalSettings({ userBadge: { type: "common", id: "busy", updatedAt: "2026-12-17T10:00:00.000Z" } });
  const again = createStore(dir).getGlobalSettings().userBadge;
  assert.equal(again.label, "在忙");
  assert.equal(again.tone, "away");

  store.setGlobalSettings({ userBadge: { type: "common", id: "not-real" } });
  assert.equal(store.getGlobalSettings().userBadge, null, "不认识的状态按没挂算");

  store.setGlobalSettings({ userBadge: { type: "custom", title: "在赶工", description: "晚上再回" } });
  assert.equal(createStore(dir).getGlobalSettings().userBadge.title, "在赶工");
});

test("我的状态接口：挂上、读得回、跟 /partners 出去、能摘掉（2026-12-17）", async (t) => {
  const app = await bootChahuahui({ seed(store) {
    store.setGlobalSettings({ weatherEnabled: false, rhythmProactiveEnabled: false });
  } });
  t.after(() => rmSync(app.dataDir, { recursive: true, force: true }));

  let res = await app.request("GET", "/profile");
  assert.equal(res.body.ok, true);
  assert.equal(res.body.status, null);
  assert.ok(res.body.statusChoices.some((row) => row.id === "busy" && row.label === "在忙"));

  res = await app.request("POST", "/profile/status", { json: { status: { type: "common", id: "busy" } } });
  assert.equal(res.body.ok, true);
  assert.equal(res.body.status.label, "在忙");
  assert.equal(res.body.status.tone, "away");

  res = await app.request("GET", "/partners");
  assert.equal(res.body.userBadge.label, "在忙", "/partners 带出去，面板才画得出角标");

  res = await app.request("POST", "/profile/status", { json: { status: { type: "common", id: "not-real" } } });
  assert.equal(res.status, 400, "不认识的状态不收");

  res = await app.request("POST", "/profile/status", { json: { status: null } });
  assert.equal(res.body.ok, true);
  assert.equal(res.body.status, null);
});

test("接口、提示词、面板和设置页都接上了我的状态", () => {
  const app = read("index.js");
  const badges = read("lib/badges.js");
  const panel = read("ui/panel.html");
  const settings = read("ui/settings.html");
  const settingsJs = read("ui/assets/user-profile-settings.js");
  const panelCss = read("ui/assets/panel.css");

  assert.match(app, /app\.post\("\/profile\/status"/);
  assert.match(app, /statusChoices: USER_STATUSES/);
  assert.match(app, /userBadge: effectiveUserBadge\(\)/);
  assert.match(app, /autoStatus: userAutoBadge\(\)/);
  assert.match(app, /userStatusLine\(\)/);
  assert.match(app, /\[systemPromptBase, userProfileBrief\(readUserProfile\(\)\), userStatusLine\(\)/);

  assert.match(settings, /id="my-status-chips"/);
  assert.match(settings, /id="my-status-custom-save"/);
  assert.match(settings, /params\.get\("tab"\)/);
  assert.match(settingsJs, /request\("POST", "profile\/status"/);
  assert.match(settingsJs, /myAutoStatus/);

  assert.match(panel, /userBadge = data\.userBadge \?\? null|applyUserBadge\(data\.userBadge\)/);
  assert.match(panel, /function paintMessageBadge\(box, badge\)/);
  assert.match(panel, /function applyUserBadge\(next\)/);
  assert.match(panel, /function openAboutMeSettings\(\)/);
  assert.match(panel, /settings\.html\?embedded=1&tab=aboutme/);
  assert.match(panel, /box\.dataset\.who = agentId === "__user" \? "user" : "partner"/);
  const badgeCss = read("ui/assets/state-badge.css");
  assert.match(panelCss, /\.msg-av \{[^}]*overflow: visible;/s, "角标要露在头像外头");
  assert.match(badgeCss, /\.state-pin--free/);
  assert.match(badgeCss, /\.state-pin--tired/);
  // 心情不错（2026-12-23）：暖黄雏菊小花；设置页预览胶囊跟聊天里引同一份样式。
  assert.match(badges, /id: "happy"[^\n]*icon: "bloom"/);
  assert.match(settingsJs, /bloom: \[/);
  assert.match(settingsJs, /state-ico--\$\{key\}|state-ico state-ico--/);
  assert.match(badgeCss, /\.state-ico--bloom path:nth-child\(-n\+5\) \{ fill: var\(--badge-tint/);
  assert.match(badgeCss, /\.my-status-chip\[data-tone="waking"\] \{[^}]*--badge-tint: #f2d479/);
  assert.match(badgeCss, /\.state-ico--bloom \{ transform-origin: 50% 62%; animation: badge-bloom 5\.2s/, "设置页预览小花也会摇");
  assert.match(settings, /"assets\/state-badge\.css"/, "设置页引同一份徽章样式");
});

test("她听歌自动挂「听歌中」，一起听优先，停了/散了落回手动那块（2026-12-18）", () => {
  const own = { type: "common", id: "busy" };
  assert.equal(resolveUserBadge({ own }).id, "busy", "没听歌时还是手动那块");
  const listening = resolveUserBadge({ own, listening: true });
  assert.equal(listening.id, "listening");
  assert.equal(listening.label, "听歌中");
  assert.equal(listening.auto, true);
  assert.equal(listening.tone, "listening");
  const joined = resolveUserBadge({ own, listening: true, joined: true });
  assert.equal(joined.id, "together", "一起听顶掉听歌中");
  assert.equal(joined.label, "一起听");
  assert.equal(resolveUserBadge({ own: null }), null, "既没挂也没听歌就是空");

  const togetherPrompt = userStatusPrompt(userMusicBadge({ joined: true }));
  assert.match(togetherPrompt, /一起听/);
  assert.match(togetherPrompt, /不是她亲手挂的/);
  assert.doesNotMatch(togetherPrompt, /你自己挂了个状态|她自己挂了个状态/);
  const listenPrompt = userStatusPrompt(userMusicBadge({ listening: true }));
  assert.match(listenPrompt, /正在听歌/);
  assert.match(listenPrompt, /听歌中/);
});

test("听歌状态跟着事实走：/partners 和 /profile 都给自动结果，手动状态不被覆盖", async (t) => {
  const app = await bootChahuahui({ seed(store) {
    store.setGlobalSettings({
      weatherEnabled: false, rhythmProactiveEnabled: false,
      userBadge: { type: "common", id: "busy" },
    });
  } });
  t.after(() => rmSync(app.dataDir, { recursive: true, force: true }));

  let res = await app.request("GET", "/partners");
  assert.equal(res.body.userBadge.id, "busy");

  // 开始放歌：她自己挂的「在忙」暂居幕后，头上自动摊「听歌中」。
  res = await app.request("POST", "/music/playback", { json: { playing: true, trackId: "track-1" } });
  assert.equal(res.status, 200);
  assert.equal(res.body.userBadge.id, "listening");
  res = await app.request("GET", "/partners");
  assert.equal(res.body.userBadge.label, "听歌中");
  let profile = await app.request("GET", "/profile");
  assert.equal(profile.body.status.id, "busy", "存着的手动状态没被听歌改掉");
  assert.equal(profile.body.autoStatus.id, "listening", "设置页另拿到自动状态作说明");

  // 一起听（joined）优先于单独听的「听歌中」。
  res = await app.request("POST", "/music/playback", { json: {
    together: { agentId: "nova", state: "joined", by: "user", since: new Date().toISOString() },
  } });
  assert.equal(res.status, 200);
  assert.equal(res.body.userBadge.id, "together");
  res = await app.request("GET", "/partners");
  assert.equal(res.body.userBadge.label, "一起听");
  profile = await app.request("GET", "/profile");
  assert.equal(profile.body.autoStatus.id, "together");

  // 停歌、散场：自动状态收起来，露出原来手动挂的「在忙」。
  res = await app.request("POST", "/music/playback", { json: { playing: false, together: null } });
  assert.equal(res.status, 200);
  assert.equal(res.body.userBadge.id, "busy");
  res = await app.request("GET", "/partners");
  assert.equal(res.body.userBadge.id, "busy");
  profile = await app.request("GET", "/profile");
  assert.equal(profile.body.autoStatus, null);

  // 听歌状态不能手动存进预设表。
  res = await app.request("POST", "/profile/status", { json: { status: { type: "common", id: "listening" } } });
  assert.equal(res.status, 400);
});
