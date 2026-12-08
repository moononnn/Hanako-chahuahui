import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

/**
 * 上架自检（2026-12-07）。
 *
 * 来处：茶话会 v0.25.0 提交市场被退回五条。复盘时发现发布工坊守的是
 * 「包做得对不对」，守不住「包能不能交出去」。这组用例补的是
 * B1/B2/B3（披露与代码对账）、A8（开关三处对齐）、C1/C2（素材许可登记）。
 * 清单全文见 REVIEW-CHECKLIST.md。
 */

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const readme = read("README.md");
const manifest = JSON.parse(read("manifest.json"));
const indexSource = read("index.js");
const settingsHtml = read("ui/settings.html");

function walk(dir, filter, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, filter, out);
    else if (filter(full)) out.push(full);
  }
  return out;
}

/** 开发期才注册、发布包里被哨兵剥掉的工具：README 不该提它们。 */
const DEV_ONLY_TOOLS = new Set([
  "chahuahui_ping",
  "chahuahui_taste_probe",
  "chahuahui_tool_probe",
  "chahuahui_remind_now",
  "chahuahui_thread_range_admin",
  "chahuahui_model_probe",
  "chahuahui_usage_probe",
  "chahuahui_video_ab_probe",
  "chahuahui_video_frame_diagnose",
  "chahuahui_mood_probe",
]);

/** 只走无头浏览器、不进 ctx.network 白名单的域名：README 里要写明它走的是浏览器。 */
const BROWSER_ONLY_HOSTS = new Set(["www.bilibilitoy.com"]);

test("B1：外部域名在 manifest、README 两边对得上（审核第 4 条）", () => {
  const listLine = readme.match(/\*\*完整的对外域名清单\*\*：([^\n]+)/u)?.[1] ?? "";
  assert.ok(listLine, "README 里要有「完整的对外域名清单」那一段");
  const listed = [...listLine.matchAll(/`([^`]+)`/gu)].map((m) => m[1]);

  // manifest 声明的，README 必须写到
  for (const host of manifest.network.allowedHosts) {
    const needle = host.replace(/^\*\./u, "");
    assert.ok(
      listed.some((entry) => entry.includes(needle)),
      `${host} 在 manifest.network.allowedHosts 里，README 的域名清单没写`,
    );
  }

  // README 写到的，要么在 manifest，要么在「只走浏览器」的例外表里
  for (const entry of listed) {
    if (!/\.[a-z]{2,}/iu.test(entry)) continue;
    const needle = entry.replace(/^\*\./u, "");
    const inManifest = manifest.network.allowedHosts.some((host) => host.includes(needle));
    const browserOnly = BROWSER_ONLY_HOSTS.has(needle);
    assert.ok(inManifest || browserOnly, `${entry} 写在 README 里，manifest 没声明，也不在浏览器例外表`);
    if (browserOnly) {
      assert.match(readme, /无头浏览器/u, "浏览器例外的域名，README 要说明它走的是无头浏览器");
    }
  }
});

test("B2：工具名在代码与 README 之间双向对齐（审核第 4 条）", () => {
  const codeTools = new Set();
  for (const file of walk(path.join(root, "lib"), (f) => f.endsWith(".js"))) {
    const text = read(path.relative(root, file));
    for (const m of text.matchAll(/name:\s*"(chahuahui_[a-z0-9_]+)"/gu)) {
      if (!DEV_ONLY_TOOLS.has(m[1])) codeTools.add(m[1]);
    }
    // 有些工具名先定义成常量再拼进 schema（如 chahuahui_history_lookup）
    for (const m of text.matchAll(/TOOL_NAME\s*=\s*"(chahuahui_[a-z0-9_]+)"/gu)) {
      if (!DEV_ONLY_TOOLS.has(m[1])) codeTools.add(m[1]);
    }
  }
  for (const m of indexSource.matchAll(/name:\s*"(chahuahui_[a-z0-9_]+)"/gu)) {
    if (!DEV_ONLY_TOOLS.has(m[1])) codeTools.add(m[1]);
  }
  const readmeTools = new Set([...readme.matchAll(/(chahuahui_[a-z0-9_]+)/gu)].map((m) => m[1]));

  for (const tool of codeTools) {
    assert.ok(readmeTools.has(tool), `${tool} 在代码里注册/下发，README 的工具清单没列`);
  }
  for (const tool of readmeTools) {
    assert.ok(codeTools.has(tool), `README 列了 ${tool}，代码里找不到这个工具`);
    assert.equal(DEV_ONLY_TOOLS.has(tool), false, `${tool} 是内测工具，README 不该提`);
  }

  // 聊天里那几个不带前缀的工具同样要对得上
  for (const name of ["web_search", "open_page", "submit_test", "read_bilibili_video", "find_image"]) {
    assert.ok(readme.includes(name), `README 的工具清单没写 ${name}`);
    const inCode = walk(path.join(root, "lib"), (f) => f.endsWith(".js"))
      .some((file) => read(path.relative(root, file)).includes(`"${name}"`));
    assert.ok(inCode, `${name} 写在 README 里，lib/ 下找不到它`);
  }
});

test("B3：README 写的能力数等于发布包实际声明的（审核第 4 条）", () => {
  const CN = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十",
    "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十"];
  // app/resources.write 只在本机开发态声明，发布副本会剥掉
  const published = manifest.capabilities.filter((row) => row !== "app/resources.write");
  assert.ok(CN[published.length], "能力数超出这张表，补一下中文数字");
  assert.match(
    readme,
    new RegExp(`${CN[published.length]}项能力`, "u"),
    `README 的能力数要和发布包一致（发布包 ${published.length} 项）`,
  );
});

test("A8：关键开关三处对齐（后端白名单、设置页入口、README 说明）", () => {
  const switches = [
    { key: "linkOpenEnabled", ui: "link-open-switch", readme: ["打开链接", "关"] },
  ];
  const keysBlock = /const GLOBAL_SETTING_KEYS = new Set\(\[([\s\S]*?)\]\);/u.exec(indexSource)?.[1] ?? "";
  for (const row of switches) {
    assert.match(keysBlock, new RegExp(`"${row.key}"`, "u"), `${row.key} 不在 GLOBAL_SETTING_KEYS，用户存不进去也关不掉`);
    assert.ok(settingsHtml.includes(row.ui), `设置页找不到开关 ${row.ui}`);
    for (const needle of row.readme) {
      assert.ok(readme.includes(needle), `README 没写「${needle}」，用户不知道这个开关怎么关`);
    }
  }
});

test("C1/C2：第三方素材都登记了，包内不带字体（审核第 5 条）", () => {
  const ledger = read("THIRD_PARTY_LICENSES.md");
  const thirdParty = [
    "lib/vendor/omggif.cjs",
    "lib/vendor/video-qrcode/",
    "ui/assets/sdk.js",
    "ui/assets/hana-app-sdk-ui.js",
  ];
  for (const rel of thirdParty) {
    assert.ok(fs.existsSync(path.join(root, rel)), `${rel} 不在了，THIRD_PARTY_LICENSES.md 要同步删掉那一行`);
    assert.ok(ledger.includes(rel), `${rel} 是第三方文件，THIRD_PARTY_LICENSES.md 里没登记`);
  }

  const fontFiles = walk(root, (file) => /\.(woff2?|ttf|otf)$/iu.test(file));
  assert.deepEqual(fontFiles, [], "包内不带字体；要带必须先在 THIRD_PARTY_LICENSES.md 登记许可");
});
