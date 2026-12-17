import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { createStore } from "../lib/store.js";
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
  const panel = read("ui/panel.html");
  const settings = read("ui/settings.html");
  const settingsJs = read("ui/assets/user-profile-settings.js");
  const panelCss = read("ui/assets/panel.css");

  assert.match(app, /app\.post\("\/profile\/status"/);
  assert.match(app, /statusChoices: USER_STATUSES/);
  assert.match(app, /userBadge: normalizeUserBadge\(globalSettings\.userBadge\)/);
  assert.match(app, /userStatusLine\(\)/);
  assert.match(app, /\[systemPromptBase, userProfileBrief\(readUserProfile\(\)\), userStatusLine\(\)/);

  assert.match(settings, /id="my-status-chips"/);
  assert.match(settings, /id="my-status-custom-save"/);
  assert.match(settings, /params\.get\("tab"\)/);
  assert.match(settingsJs, /request\("POST", "profile\/status"/);

  assert.match(panel, /userBadge = data\.userBadge \?\? null/);
  assert.match(panel, /function paintMessageBadge\(box, badge\)/);
  assert.match(panel, /function openAboutMeSettings\(\)/);
  assert.match(panel, /settings\.html\?embedded=1&tab=aboutme/);
  assert.match(panel, /box\.dataset\.who = agentId === "__user" \? "user" : "partner"/);
  assert.match(panelCss, /\.msg-av \{[^}]*overflow: visible;/s, "角标要露在头像外头");
  assert.match(panelCss, /\.state-pin--free/);
  assert.match(panelCss, /\.state-pin--tired/);
});
