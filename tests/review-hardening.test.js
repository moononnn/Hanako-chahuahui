import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

/**
 * 市场审核（2026-12-07）打回来的几条，改完之后要有人盯着别再长回去。
 * 这组用例只读源码，不跑功能：它们守的是「红线本身」。
 */

const root = path.resolve(import.meta.dirname, "..");

function readAll(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "tests" || entry.name === "node_modules" || entry.name === ".git") continue;
      readAll(full, files);
      continue;
    }
    if (/\.(js|mjs|html|css|json)$/u.test(entry.name)) files.push(full);
  }
  return files;
}

const sources = readAll(root);

test("生产代码里不许出现执行远程脚本的能力（审核第 1 条）", () => {
  for (const file of sources) {
    const text = fs.readFileSync(file, "utf8");
    const rel = path.relative(root, file);
    assert.equal(/from "node:vm"|require\("node:vm"\)/u.test(text), false, `${rel} 还在用 node:vm`);
    assert.equal(/vm\.runInContext\s*\(/u.test(text), false, `${rel} 还在执行 vm.runInContext`);
    assert.equal(/\bnew Function\s*\(/u.test(text), false, `${rel} 用 new Function 拼代码`);
  }
});

test("无头浏览器不许关沙箱，也不许留着没有拦截的 -dump-dom 回落（审核第 2 条）", () => {
  for (const file of sources) {
    const text = fs.readFileSync(file, "utf8");
    const rel = path.relative(root, file);
    assert.equal(text.includes("--no-sandbox"), false, `${rel} 还带着 --no-sandbox`);
    assert.equal(text.includes("--dump-dom"), false, `${rel} 还有 --dump-dom 那条没拦截的回落`);
  }
});

test("「打开链接」的开关必须进白名单，否则用户存不进去也关不掉（审核第 2 条）", () => {
  const index = fs.readFileSync(path.join(root, "index.js"), "utf8");
  const block = /const GLOBAL_SETTING_KEYS = new Set\(\[([\s\S]*?)\]\);/u.exec(index)?.[1] ?? "";
  assert.match(block, /"linkOpenEnabled"/u, "GLOBAL_SETTING_KEYS 里没有 linkOpenEnabled");
});

test("manifest 如实声明本机环回访问（审核第 2 条）", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  assert.equal(manifest.network?.allowLocalhost, true, "无头浏览器的调试端口在本机，manifest 得声明 allowLocalhost");
});

test("凭据不能出现在任何响应投影里（审核第 3 条）", () => {
  const index = fs.readFileSync(path.join(root, "index.js"), "utf8");
  // 通用设置、主动那页、设置页三处都必须走脱敏投影，不许直接展开原始设置
  assert.equal(/c\.json\(\{[\s\S]{0,200}?\.\.\.store\.getGlobalSettings\(\)/u.test(index), false, "有响应直接把原始设置摊平了");
  assert.match(index, /global: globalSettingsView\(\)/u, "主动那页要改用 globalSettingsView()");
  // music cookie 落盘前必须过 protectKey，且加密失败要拒绝保存
  assert.match(index, /if \(!stored\) \{[\s\S]{0,200}?music\.cookie/u, "POST /music/cookie 加不住时没有拒存");
});

test("随包不再带第三方字体（审核第 5 条）", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  assert.equal(String(manifest.id), "chahuahui");
  assert.equal(fs.existsSync(path.join(root, "ui", "assets", "fonts")), false, "字体目录还在");
  const css = fs.readFileSync(path.join(root, "ui", "assets", "bubble-skins.css"), "utf8");
  assert.equal(/@font-face/u.test(css), false, "CSS 里还挂着 @font-face");
  assert.equal(/zpix/iu.test(css), false, "CSS 里还提到 zpix");
});
