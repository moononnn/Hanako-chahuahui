/**
 * 集中名单与实际上限。
 *
 * 1. 「给你递小东西」曾经是「挑哪些伙伴」的集中名单，2026-11-29 整条撤了：
 *    它是伙伴自己的动作，不该由她勾选；这里钉住那条路由已经不在。
 * 2. B站实际可用上限：global.videoShareEffectiveMaxPerDay。
 *    与真正执行同源（用户设置与配比表取小的），设置页看到的与发出去的必须是同一个数。
 */

import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

import { bootChahuahui } from "./helpers/app-harness.js";
import { createStore } from "../lib/store.js";
import { LAB_BUDGET } from "../index.js";

const PARTNERS = [{ id: "alpha", name: "甲" }, { id: "beta", name: "乙" }];
/** 与实际执行同口径：用户设置与配比表取小的那个。 */
const expectedVideoLimit = (setting) => (LAB_BUDGET.capDailyQuota ? Math.min(setting, LAB_BUDGET.video) : setting);

async function boot(t) {
  const app = await bootChahuahui({ partners: PARTNERS, seed(store) {
    store.setGlobalSettings({ videoShareMaxPerDay: 5 });
  } });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  return app;
}

/** 伙伴设置存在账本文件里：读盘上的那份，才看得出服务端到底写了什么。 */
const disk = (app) => createStore(app.dataDir);

/* ── 递小东西不再是设置项 ── */

test("递小东西不再是设置项：名单路由已经撤了", async t => {
  const app = await boot(t);
  const res = await app.request("PUT", "/settings/partner-feed", { json: { partnerIds: ["alpha"] } });
  assert.equal(res.status, 404, "界面不再提供这个入口，旧口子也不该留着");
  assert.equal(disk(app).getPartnerSettings("alpha").partnerFeedEnabled, undefined, "被拒的请求没有留下任何写入");
});

/* ── B站实际上限 ── */

test("B站实际可用上限：与真正执行同源，设置页与发出去的是同一个数", async t => {
  const app = await boot(t);
  const initial = await app.request("GET", "/settings");
  assert.equal(initial.status, 200, JSON.stringify(initial.body));
  assert.equal(initial.body.global.videoShareEffectiveMaxPerDay, expectedVideoLimit(5),
    "默认上限取用户设置与配比表里较小的那个");
  assert.equal(initial.body.global.videoShareMaxPerDay, 5, "她自己设的那档原样留着");

  // 她自己调低：生效上限跟着她走。
  const lowered = await app.request("PUT", "/settings/global", { json: { videoShareMaxPerDay: 1 } });
  assert.equal(lowered.status, 200, JSON.stringify(lowered.body));
  assert.equal(lowered.body.global.videoShareEffectiveMaxPerDay, expectedVideoLimit(1));
  assert.equal((await app.request("GET", "/settings")).body.global.videoShareEffectiveMaxPerDay, expectedVideoLimit(1));

  // 关掉：上限就是 0。
  const off = await app.request("PUT", "/settings/global", { json: { videoShareMaxPerDay: 0 } });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(off.body.global.videoShareEffectiveMaxPerDay, 0);

  // B站那份名单存完，回包里的上限与设置页读到的同一个数。
  const saved = await app.request("PUT", "/settings/video-sharing", { json: { maxPerDay: 3, partnerIds: ["alpha"] } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.global.videoShareMaxPerDay, 3, "她自己设的那档原样留着");
  assert.equal(saved.body.global.videoShareEffectiveMaxPerDay, expectedVideoLimit(3), "同源");
  assert.equal((await app.request("GET", "/settings")).body.global.videoShareEffectiveMaxPerDay, expectedVideoLimit(3),
    "保存回包与设置页读到的必须一致");
  assert.deepEqual(saved.body.partners, [
    { id: "alpha", videoSharingEnabled: true },
    { id: "beta", videoSharingEnabled: false },
  ], "参与名单照旧按可见名单落");
});
