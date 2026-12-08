/**
 * 装载守卫：模块能不能被真的加载、apply 能不能跑通。
 *
 * 这道守卫是补出来的。原因：只跑 `node --check`（查语法）加上对源码的文本断言，
 * 拦不住「同一作用域里重复声明」这种错——ta不报语法错，但会让**整个模块加载失败**。
 * 宿主判定装载 failed 之后会把安装记录一起回滚，应用直接从列表里消失，
 * 表现就是「重启后茶话会不见了」。
 *
 * 所以凡是改完 index.js，这两条必须过。
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

test("index.js 能被真的加载，导出齐全", async () => {
  const mod = await import("../index.js");
  assert.equal(mod.name, "chahuahui");
  assert.equal(typeof mod.apply, "function");
  // 版本号：正式号 x.y.z；开发期按版本号纪律带 -dev.N（开发号不得打包、不得进市场）。
  assert.match(mod.version, /^\d+\.\d+\.\d+(-dev\.\d+)?$/);
});

test("apply 跑得通（装载那一刻出错会让整个应用消失）", async () => {
  const { apply } = await import("../index.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-load-"));
  const registered = [];
  const ctx = {
    dataDir: dir,
    logger: { info() {}, warn() {}, error() {} },
    bus: { request: async () => ({ agents: [] }), subscribe: () => () => {} },
    inputBanner: { set() {}, dismiss() {} },
    routes: { register: (fn) => registered.push(fn) },
    tools: { register: () => {} },
    resources: { read: async () => ({ content: "" }) },
  };
  assert.doesNotThrow(() => apply(ctx));
  assert.equal(registered.length, 1, "路由要注册上");
});

test("装载期不碰受保护接口（碰了宿主可能判定装载失败、回滚安装记录）", async () => {
  const { apply } = await import("../index.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-load-guard-"));
  const touched = [];
  const guard = (label) => () => {
    touched.push(label);
    return Promise.resolve({});
  };
  const ctx = {
    dataDir: dir,
    logger: { info() {}, warn() {}, error() {} },
    bus: { request: guard("bus.request"), subscribe: () => () => {} },
    inputBanner: { set() {}, dismiss() {} },
    routes: { register: () => {} },
    tools: { register: () => {} },
    resources: { read: guard("resources.read"), list: guard("resources.list") },
    models: { stream: guard("models.stream"), list: guard("models.list"), utility: guard("models.utility") },
  };
  apply(ctx);
  assert.deepEqual(touched, [], "apply 执行期间不该发起受权限保护的调用");
});

test("用量查询工具注册失败不能拖垮整个应用", async () => {
  const { apply } = await import("../index.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-usage-register-"));
  const errors = [];
  const ctx = {
    dataDir: dir,
    logger: { info() {}, warn() {}, error(value) { errors.push(value); } },
    bus: { request: async () => ({ agents: [] }), subscribe: () => () => {} },
    inputBanner: { set() {}, dismiss() {} },
    routes: { register() {} },
    tools: { register(tool) { if (tool.name === "chahuahui_usage_query") throw new Error("registration denied"); } },
    resources: { read: async () => ({ content: "" }) },
  };
  assert.doesNotThrow(() => apply(ctx));
  assert.ok(errors.some((line) => line.includes("用量查询工具注册失败")));
});

test("正式性格工具可注册，注册失败也不拖垮路由装载", async () => {
  const { apply } = await import("../index.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-personality-register-"));
  const tools = [];
  const errors = [];
  let routes = 0;
  const ctx = {
    dataDir: dir,
    logger: { info() {}, warn() {}, error(value) { errors.push(value); } },
    bus: { request: async () => ({ agents: [] }), subscribe: () => () => {} },
    inputBanner: { set() {}, dismiss() {} },
    routes: { register() { routes++; } },
    tools: { register(tool) { tools.push(tool.name); if (tool.name === "chahuahui_personality") throw new Error("registration denied"); } },
    resources: { read: async () => ({ content: "" }) },
  };
  assert.doesNotThrow(() => apply(ctx));
  assert.ok(tools.includes("chahuahui_personality"));
  assert.ok(errors.some((line) => line.includes("性格档案工具注册失败")));
  assert.equal(routes, 1);
});

test("内测入口必须包在 DEV_TOOLS 开关里（本地验收要用、发布版不许开）", () => {
  const src = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");
  // 这些口子能触发模型调用或后台写盘，发布副本构建时 DEV_TOOLS 置 false，整面关掉
  const routes = ["/probe/last", "/probe/taste", "/analyze/personality", "/notify/test", "/proactive/tick"];
  // 发布副本是整块剥掉哨兵，不是只关开关；那种形态下该验的是它们确实不在包里，
  // 而下面那条“包在开关里”只对带哨兵的源码成立。两种形态分别断言，不把一种冒充另一种。
  const stripped = !src.includes("// __CHAHUAHUI_DEV_ONLY_END__");
  for (const route of routes) {
    const escaped = route.replace(/\//g, "\\/");
    const pattern = new RegExp(`(?:if \\(DEV_TOOLS\\) )?app\\.(?:get|post)\\("${escaped}"`);
    if (stripped) {
      assert.doesNotMatch(src, pattern, `发布副本里不该还留着 ${route}`);
      continue;
    }
    assert.match(src, new RegExp(`if \\(DEV_TOOLS\\) app\\.(?:get|post)\\("${escaped}"`), `${route} 没包进 DEV_TOOLS`);
  }
  // 四个内测工具也不能裸着
  const toolRe = /if \(DEV_TOOLS\) ctx\.tools\.register\(\{[\s\S]{0,300}?name: "([^"]+)"/g;
  const guarded = new Set();
  let found;
  while ((found = toolRe.exec(src))) guarded.add(found[1]);
  if (stripped) {
    for (const name of ["chahuahui_ping", "chahuahui_remind_now", "chahuahui_taste_probe", "chahuahui_tool_probe", "chahuahui_mood_probe"]) {
      assert.doesNotMatch(src, new RegExp(`name: "${name}"`), `发布副本里不该还留着内测工具 ${name}`);
    }
    return;
  }
  assert.deepEqual(
    [...guarded].sort(),
    ["chahuahui_mood_probe", "chahuahui_ping", "chahuahui_remind_now", "chahuahui_taste_probe", "chahuahui_tool_probe"],
    "内测工具要刚好这几个，且都包在 DEV_TOOLS 里",
  );
});
