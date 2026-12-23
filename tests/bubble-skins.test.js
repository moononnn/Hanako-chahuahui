import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

import { createStore } from "../lib/store.js";
import {
  BUBBLE_SKINS,
  BUBBLE_SKIN_GROUPS,
  PARTNER_SKIN_IDS,
  bubbleSkinById,
  freshBubbleSkins,
  normalizeBubbleSkin,
  skinsForMood,
} from "../lib/bubble-skins.js";

const panel = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");
const settings = fs.readFileSync(new URL("../ui/settings.html", import.meta.url), "utf8");
const skinsCss = fs.readFileSync(new URL("../ui/assets/bubble-skins.css", import.meta.url), "utf8");
const app = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");

function freshStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-skin-"));
  return { store: createStore(dir), dir };
}

test("气泡装扮只认白名单里那几套，认不出的一律回留白", () => {
  assert.deepEqual(BUBBLE_SKINS.map((skin) => skin.id), [
    "plain", "qunqing", "shiqing", "shilv", "zhilv", "tenghuang", "zhusha", "yanzhi",
    "ill-croc", "ill-fox", "ill-berry", "ill-whale",
    "art-rabbit", "art-capybara", "art-chick", "art-jellyfish",
    "art-mossdeer", "art-paperduck", "art-patchbear", "art-pixelcat",
    "art-silldaisy", "art-lilybird", "art-mintlime", "art-mintchime", "art-crochetflower",
    "rainbow", "liuli", "zheguang", "xinghe", "jinbo", "jiguang", "liuying", "zhubei",
  ]);
  // 2026-12-07 下架 px-heart（像素方框）：随包字体授权不符，整款拿掉
  assert.equal(normalizeBubbleSkin("px-heart"), "plain", "像素方框已下架");
  assert.equal(normalizeBubbleSkin("rainbow"), "rainbow");
  // 2026-12-17 下架六款非插画与晴空云糖：非插画只留彩虹糖
  for (const id of ["outline", "sakura", "polka", "holo", "neon", "art-pixel", "art-cloud"]) {
    assert.equal(normalizeBubbleSkin(id), "plain", `${id} 已下架`);
  }
  for (const id of ["celadon", "jelly", "bear", "marshmallow", "star", "rain", "pixel", "art-letter", "art-aquarium"]) {
    assert.equal(normalizeBubbleSkin(id), "plain", `${id} 已下架`);
  }
  // 老数据里手改过的、已经下架的（删掉的磨砂、抑或这轮删的十二套），都回原味，不凭空造一个样式
  assert.equal(normalizeBubbleSkin("glass"), "plain");
  assert.equal(normalizeBubbleSkin("cream"), "plain");
  assert.equal(normalizeBubbleSkin("ribbon"), "plain");
  assert.equal(normalizeBubbleSkin("unknown-skin"), "plain");
  assert.equal(normalizeBubbleSkin(""), "plain");
  assert.equal(normalizeBubbleSkin(undefined), "plain");
  assert.equal(normalizeBubbleSkin(null), "plain");
});

test("分组只给设置页分段用，每套都得落在已有的那个组里", () => {
  const ids = new Set(BUBBLE_SKIN_GROUPS.map((group) => group.id));
  for (const skin of BUBBLE_SKINS) {
    assert.ok(ids.has(skin.group), `${skin.id} 的分组 ${skin.group} 不在清单里`);
    assert.ok(skin.label && skin.hint, `${skin.id} 缺名字或说明`);
  }
  // 三个组都得有人，空组在设置页上就是一行多余的小标题
  for (const group of BUBBLE_SKIN_GROUPS) {
    assert.ok(BUBBLE_SKINS.some((skin) => skin.group === group.id), `${group.id} 组是空的`);
  }
});

test("插画装饰的细分类齐全，每款插画落在有名字的小类里", () => {
  const group = BUBBLE_SKIN_GROUPS.find((row) => row.id === "illustrated");
  assert.deepEqual(group?.subs?.map((sub) => sub.label), ["小动物", "水边小景", "花草风物", "吃喝"]);
  const ids = new Set((group?.subs ?? []).map((sub) => sub.id));
  const illustrated = BUBBLE_SKINS.filter((skin) => skin.group === "illustrated");
  for (const skin of illustrated) {
    assert.ok(ids.has(skin.sub), `${skin.id} 的小类 ${skin.sub} 不在清单里`);
  }
  for (const sub of group?.subs ?? []) {
    assert.ok(illustrated.some((skin) => skin.sub === sub.id), `${sub.id} 小类是空的`);
  }
  // 非插画款不凑小类；小类只给设置页筛选用，不改分组
  for (const skin of BUBBLE_SKINS.filter((row) => row.group !== "illustrated")) {
    assert.equal(skin.sub, undefined, `${skin.id} 不该带插画小类`);
  }
});

test("最近上新的气泡有标记，14 天内给伙伴提示、过期自动不提", () => {
  const fresh = freshBubbleSkins(new Date(2026, 11, 18, 10));
  assert.deepEqual(fresh.map((skin) => skin.id), [
    "qunqing", "shiqing", "shilv", "zhilv", "tenghuang", "zhusha", "yanzhi",
    "liuli", "zheguang", "xinghe", "jinbo", "jiguang", "liuying", "zhubei",
  ]);
  assert.ok(fresh.every((skin) => Array.isArray(skin.moods) && skin.moods.length), "上新的款得是伙伴能挑的");
  assert.equal(freshBubbleSkins(new Date(2026, 10, 18, 10)).length, 0, "上新之前不该算在内");
  assert.equal(freshBubbleSkins(new Date(2027, 0, 1, 10)).length, 14, "第 14 天还在窗口里");
  assert.equal(freshBubbleSkins(new Date(2027, 0, 2, 10)).length, 0, "满 15 天自动过期");
});

test("装扮存进全局设置，读出来还是认得的那套", () => {
  const { store } = freshStore();
  assert.equal(store.getGlobalSettings().bubbleSkin, "plain");
  store.setGlobalSettings({ bubbleSkin: "art-jellyfish" });
  assert.equal(store.getGlobalSettings().bubbleSkin, "art-jellyfish");
  store.setGlobalSettings({ bubbleSkin: "star" });
  assert.equal(store.getGlobalSettings().bubbleSkin, "plain");
  // 手改的坏值：读的时候归一回原味，不让它带着走进界面
  store.setGlobalSettings({ bubbleSkin: "nope" });
  assert.equal(store.getGlobalSettings().bubbleSkin, "plain");
});

test("设置页写装扮时先把关卡过一遍，不认得的当场说清楚", () => {
  assert.match(app, /"bubbleSkin",/);
  assert.match(app, /if \(!BUBBLE_SKINS\.some\(\(row\) => row\.id === skin\)\) throw new Error\("气泡装扮没有这一套"\);/);
  assert.match(app, /patch\.bubbleSkin = normalizeBubbleSkin\(skin\);/);
});

test("清单由后端发给设置页，前端不自己拄一份", () => {
  assert.match(app, /bubbleSkins: BUBBLE_SKINS,/);
  assert.match(app, /bubbleSkinGroups: BUBBLE_SKIN_GROUPS,/);
  assert.match(settings, /bubbleSkinCatalog = data\.bubbleSkins \?\? \[\];/);
  assert.match(settings, /bubbleSkinGroups = data\.bubbleSkinGroups \?\? \[\];/);
  assert.match(settings, /saveGlobal\(\{ bubbleSkin: skin\.id \}/);
  // 去掉一列长长的横卡：大类标签 + 插画小类 + 紧凑样张网格
  assert.match(settings, /tabs\.className = "skin-tabs";/);
  assert.match(settings, /subTabs\.className = "skin-subtabs";/);
  assert.match(settings, /grid\.className = "skin-grid";/);
  assert.match(settings, /detail\.className = "skin-detail";/);
  assert.match(settings, /let bubbleSkinActiveGroup = null;/);
});

test("设置页只让自己挑：预览只画「我」那一枚，不画 ta 的", () => {
  // 画两枚会让人以为 ta 那侧也能在这里设，那正是这一版要改掉的旧行为
  assert.doesNotMatch(settings, /skin-sample-bubble ta/);
  assert.match(settings, /me\.dataset\.meSkin = skin\.id;/);
  // 伙伴那侧只写一句「ta 现在戴着 xx」，不给按钮、不给点选
  assert.match(settings, /function paintPartnerSkinNote\(\)/);
  assert.match(settings, /ta 那边按当天心情自己换，你挑不到/);
});

test("下架的皮肤不再在样式表里留一组没人用的变量", () => {
  // 变量留着但清单里没了：设置页画不出来，样式表白变一大截。
  for (const gone of ["paper", "rice", "linen", "ribbon", "candy", "cream", "paw", "cloud", "chrome", "planet", "aurora", "flame"]) {
    assert.doesNotMatch(skinsCss, new RegExp(`\\[data-(?:me|ta)-skin="${gone}"\\]`), `样式表里还留着 ${gone}`);
  }
});

test("两侧各挂各的：内容页给两枚属性，缺哪枚哪侧就回原样", () => {
  // 属性名换了：以前一枚 data-bubble-skin 管两个人，现在分 me / ta
  assert.doesNotMatch(skinsCss, /\[data-bubble-skin="/, "旧的单枚属性不该再出现在样式表里");
  assert.match(panel, /el\.chat\.dataset\.meSkin = me;/);
  assert.match(panel, /el\.chat\.dataset\.taSkin = ta;/);
  assert.match(panel, /delete el\.chat\.dataset\.meSkin;/);
  assert.match(panel, /delete el\.chat\.dataset\.taSkin;/);
  // 原味等于没打扮：摘属性，不靠一份空皮肤块假装
  assert.match(panel, /if \(me && me !== "plain"\) el\.chat\.dataset\.meSkin = me;/);
  assert.match(panel, /if \(ta && ta !== "plain"\) el\.chat\.dataset\.taSkin = ta;/);
});

test("伙伴那侧由后端给，跟人走，不跟好友轮询走", () => {
  // 好友轮询只知道自己那侧，拿它去覆盖会把 ta 的壳冲掉
  assert.match(panel, /applyBubbleSkin\(data\.bubbleSkin, lastPartnerSkin\);/);
  assert.match(panel, /let lastPartnerSkin = null;/);
  // 拉线程那一页带着 partnerSkin，合并时跟着换
  assert.match(panel, /if \(data && Object\.prototype\.hasOwnProperty\.call\(data, "partnerSkin"\)\)/);
  assert.match(app, /partnerSkin: partnerSkinFor\(agentId\),/);
});

test("换人时先摘掉上一位的壳，新人的头几条不顶着别人的颜色", () => {
  assert.match(panel, /换人时先把上一位那侧的壳摘掉/);
  assert.match(panel, /lastPartnerSkin = null;\n\s*applyPartnerSkin\(null\);/);
});

test("聊天页不再拄第二份皮肤白名单，名单只留在后端那一份", () => {
  // 两份名单一定会跑偏：加了一套皮肤忘了往前端补，那套就静默变成原味。
  assert.doesNotMatch(panel, /const BUBBLE_SKIN_IDS = \[/);
  for (const skin of BUBBLE_SKINS.filter((row) => row.id !== "plain")) {
    assert.doesNotMatch(panel, new RegExp(`"${skin.id}"`), `panel.html 不该出现皮肤 id ${skin.id}`);
  }
});

test("每套皮肤两侧都自带完整配色，各在自己的属性块里", () => {
  // 新画廊那八款在另一份样式表里（bubble-gallery.css），这里只管旧那几套。
  const legacy = BUBBLE_SKINS.filter((row) => row.id !== "plain" && !row.id.startsWith("art-"));
  for (const skin of legacy) {
    const meBlock = skinsCss.match(new RegExp(`\\[data-me-skin="${skin.id}"\\] \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? "";
    const taBlock = skinsCss.match(new RegExp(`\\[data-ta-skin="${skin.id}"\\] \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? "";
    assert.ok(meBlock, `${skin.id} 得有一组「我」这侧的变量`);
    assert.ok(taBlock, `${skin.id} 得有一组伙伴那侧的变量`);
    for (const key of ["--skin-me-bg", "--skin-me-border-color", "--skin-me-fg"]) {
      assert.match(meBlock, new RegExp(`${key}:`), `${skin.id} 的我侧少 ${key}`);
      assert.doesNotMatch(meBlock, /--skin-ta-/, `${skin.id} 的我侧块里不该有 ta 的变量`);
    }
    for (const key of ["--skin-ta-bg", "--skin-ta-border-color", "--skin-ta-fg"]) {
      assert.match(taBlock, new RegExp(`${key}:`), `${skin.id} 的 ta 侧少 ${key}`);
      assert.doesNotMatch(taBlock, /--skin-me-/, `${skin.id} 的 ta 侧块里不该有我的变量`);
    }
  }
});

test("皮肤没给的那一项回落到原来的取色逻辑，原味等于什么都没改", () => {
  assert.match(skinsCss, /background: var\(--skin-me-bg, var\(--bubble-me-bg, #dff0e8\)\);/);
  assert.match(skinsCss, /background: var\(--skin-ta-bg, var\(--bubble-ta-bg, #fff\)\);/);
  assert.match(skinsCss, /border-color: var\(--skin-me-border-color, var\(--bubble-me-border, #c5e4d6\)\);/);
  // 原味那一套不定义任何变量：挂着它等于没挂
  assert.doesNotMatch(skinsCss, /\[data-me-skin="plain"\] \{/);
  assert.doesNotMatch(skinsCss, /\[data-ta-skin="plain"\] \{/);
});

test("彩虹糖的光边会转、糖光会扫、紫晕会呼吸，减少动态时停成静态彩边", () => {
  assert.match(skinsCss, /@property --rainbow-angle \{[^}]*syntax: "<angle>";/);
  assert.match(skinsCss, /conic-gradient\(from var\(--rainbow-angle\),/);
  const turn = skinsCss.match(/@keyframes rainbow-candy-turn \{([\s\S]*?)\n\}/)?.[1] ?? "";
  assert.match(turn, /--rainbow-angle: 0deg/);
  assert.match(turn, /--rainbow-angle: 360deg/);
  const rule = skinsCss.match(/\[data-me-skin="rainbow"\] \.row\.me \.bubble,[\s\S]*?\n\}/)?.[0] ?? "";
  assert.ok(rule, "彩虹糖聊天里的气泡得挂动画");
  assert.match(rule, /rainbow-candy-turn 9s linear infinite/);
  assert.match(rule, /rainbow-candy-sheen 5\.8s ease-in-out infinite/);
  assert.match(rule, /rainbow-candy-breathe 4\.6s ease-in-out infinite/);
  assert.match(rule, /border-width: 2px;[\s\S]*?padding: 7px 16px;/, "主气泡缩到跟光效组其他款同高同宽");
  const sampleRule = skinsCss.match(/\.skin-sample-bubble\[data-me-skin="rainbow"\]\.me,\n\.skin-sample-bubble\[data-ta-skin="rainbow"\]\.ta \{[^}]*\}/)?.[0] ?? "";
  assert.match(sampleRule, /border-width: 2px;[\s\S]*?padding: 3px 11px;/, "设置样张小气泡同步缩小");
  // 彩边的 conic-gradient 必须直接写在气泡 background 上，不能只藏在容器继承的 --skin-*-bg 里，
  // 否则 var(--rainbow-angle) 会在容器那层冻成 0deg，动画白跑（2026-12-18 实机反馈）。
  assert.match(skinsCss, /\[data-me-skin="rainbow"\] \.row\.me \.bubble,\n\.skin-sample-bubble\[data-me-skin="rainbow"\]\.me \{\n  background:[\s\S]*?conic-gradient\(from var\(--rainbow-angle\), #ff9a9a,[\s\S]*?border-box;/);
  assert.match(skinsCss, /\[data-ta-skin="rainbow"\] \.row\.ta \.bubble,\n\.skin-sample-bubble\[data-ta-skin="rainbow"\]\.ta \{\n  background:[\s\S]*?conic-gradient\(from var\(--rainbow-angle\), #7cc7ff,[\s\S]*?border-box;/);
  assert.match(skinsCss, /@media \(prefers-reduced-motion: reduce\) \{\n\s*\/\* 彩虹糖：减少动态时只留一圈静态七色边[\s\S]*?animation: none;/);
});

test("国画淡彩七款只换颜色，两侧变量齐全、不挂动画", () => {
  const ids = ["qunqing", "shiqing", "shilv", "zhilv", "tenghuang", "zhusha", "yanzhi"];
  for (const id of ids) {
    const skin = BUBBLE_SKINS.find((row) => row.id === id);
    assert.equal(skin?.group, "everyday", `${id} 得在日常简约组`);
    assert.equal(BUBBLE_SKIN_GROUPS.find((g) => g.id === "everyday")?.label, "日常简约");
    assert.doesNotMatch(skinsCss, new RegExp(`\\[data-(?:me|ta)-skin="${id}"\\] \\{[^}]*animation:`), `${id} 不该挂动画`);
  }
  // 花青、赭石这轮没选，别混进清单里
  assert.equal(normalizeBubbleSkin("huaqing"), "plain");
  assert.equal(normalizeBubbleSkin("zheshi"), "plain");
});

test("水光、星河金箔极光、流萤珠贝都走生图壳九切片，各有动画和减少动态回退", () => {
  for (const id of ["liuli", "zheguang", "xinghe", "jinbo", "jiguang", "liuying", "zhubei"]) {
    const skin = BUBBLE_SKINS.find((row) => row.id === id);
    assert.equal(skin?.group, "effects", `${id} 得在光效组`);
    assert.ok(skin?.moods?.length, `${id} 得给伙伴留心情`);
  }
  for (const file of ["liuli-me.webp", "liuli-ta.webp", "zheguang.webp", "xinghe-me.webp", "xinghe-ta.webp", "jinbo-me.webp", "jinbo-ta.webp", "jiguang.webp", "jiguang-ribbons.webp", "jiguang-ribbons-still.png", "liuying-me.webp", "liuying-ta.webp", "zhubei-me.webp", "zhubei-ta.webp", "zhubei-glitter.webp", "zhubei-glitter-still.png", "zhubei-dust.png", "jinbo-bright-me.webp", "jinbo-bright-ta.webp"]) {
    const p = new URL(`../ui/assets/light-bubbles/${file}`, import.meta.url);
    assert.ok(fs.existsSync(p), `缺素材 ${file}`);
  }
  for (const url of ["liuli-me.webp", "liuli-ta.webp", "zheguang.webp", "xinghe-me.webp", "xinghe-ta.webp", "jinbo-me.webp", "jinbo-ta.webp", "jiguang.webp", "jiguang-ribbons.webp", "jiguang-ribbons-still.png", "liuying-me.webp", "liuying-ta.webp", "zhubei-me.webp", "zhubei-ta.webp", "zhubei-glitter.webp", "zhubei-glitter-still.png", "zhubei-dust.png", "jinbo-bright-me.webp", "jinbo-bright-ta.webp"]) {
    assert.ok(skinsCss.includes(`url("light-bubbles/${url}")`), `样式表没引用 ${url}`);
  }
  assert.match(skinsCss, /border-image-slice: 78 124 88 156 fill;/);
  assert.match(skinsCss, /border-image-slice: 53 110 53 110 fill;/);
  assert.match(skinsCss, /border-image-slice: 45 124 47 124 fill;/);
  assert.match(skinsCss, /border-image-slice: 53 113 73 146 fill;/);
  assert.match(skinsCss, /border-image-slice: 79 233 140 121 fill;/);
  assert.match(skinsCss, /border-image-slice: 96 176 112 142 fill;/);
  assert.match(skinsCss, /border-image-slice: 68 122 78 124 fill;/);
  for (const name of ["water-liuli-sweep", "water-zheguang-sweep", "xinghe-twinkle-a", "xinghe-twinkle-b", "xinghe-twinkle-c", "xinghe-twinkle-d", "jinbo-glint-a", "jinbo-glint-b", "jinbo-glint-c", "jinbo-glint-d", "liuying-firefly-a", "liuying-firefly-b", "liuying-firefly-c", "liuying-firefly-d", "liuying-firefly-e", "liuying-wander", "zhubei-sheen-a", "zhubei-sheen-b"]) {
    assert.match(skinsCss, new RegExp(`@keyframes ${name} \\{`), `缺动画 ${name}`);
  }
});

test("琉璃和折光的扫光首尾都在气泡外，不在边上留圆弧", () => {
  assert.match(skinsCss, /transparent 41%, rgba\(255, 255, 255, \.82\) 45%[^\n]*\/ 400% 100% no-repeat/);
  assert.match(skinsCss, /transparent 40%, rgba\(255, 255, 255, \.9\) 44\.5%[^\n]*\/ 400% 100% no-repeat/);
  // 2026-12-18：扫光层不再用胶囊圆角裁切，改用柔边遮罩淡出，铺到气泡两端。
  assert.match(skinsCss, /inset: calc\(42 \* var\(--water-unit\) \* 1px\) calc\(54 \* var\(--water-unit\) \* 1px\);/);
  assert.match(skinsCss, /mask-image: radial-gradient\(ellipse 100% 100% at 50% 50%, #000 0%, #000 60%, rgba\(0, 0, 0, \.5\) 85%, transparent 100%\)/);
  // 满屏不再同时闪；按行轮换相位/周期，单次扫光也放慢。
  assert.match(skinsCss, /\.chat \.row \{\n\s*--sweep-delay: -1\.2s;\n\s*--sweep-duration: 10\.5s;/);
  assert.match(skinsCss, /\.chat \.row:nth-child\(9n\+5\) \{ --sweep-delay: -6\.8s; --sweep-duration: 9\.2s; --fx-delay: -5\.8s; --fx-shift: -68px; \}/);
  assert.match(skinsCss, /animation:\s+liuying-firefly-a 3\.8s ease-in-out calc\(var\(--fx-delay, 0s\) - 0\.3s\) infinite/);
  assert.match(skinsCss, /animation-delay: 0s, var\(--fx-delay, 0s\), var\(--fx-delay, 0s\), var\(--fx-delay, 0s\);/);
  assert.match(skinsCss, /animation: water-liuli-sweep var\(--sweep-duration, 10\.5s\) ease-in-out var\(--sweep-delay, -1\.2s\) infinite;/);
  assert.match(skinsCss, /animation: water-zheguang-sweep var\(--sweep-duration, 10\.5s\) ease-in-out var\(--sweep-delay, -1\.2s\) infinite;/);
});

test("光效七款文字按壳体主体中心居中，每款单独定上下 padding（2026-12-18）", () => {
  // 规范：文字墨迹中心对准去掉底部尾巴后的壳体主体中心（见 DESIGN-bubble-skins.md）。
  // 壳体的尾巴长短不同（折光/极光几乎平底，金箔/珠贝尾巴长），不能整组套同一个上下边距；
  // 主气泡总上下内边距保持 18px、设置样张小气泡保持 10px，气泡高度不变。
  const mainPad = {
    liuli: "8px 18px 10px",
    zheguang: "10px 18px 8px",
    xinghe: "9px 18px 9px",
    jinbo: "8px 18px 10px",
    jiguang: "10px 18px 8px",
    liuying: "8px 18px 10px",
    zhubei: "8px 18px 10px",
  };
  const samplePad = {
    liuli: "4px 13px 6px",
    zheguang: "5px 13px 5px",
    xinghe: "4.5px 13px 5.5px",
    jinbo: "3px 13px 7px",
    jiguang: "5.5px 13px 4.5px",
    liuying: "4px 13px 6px",
    zhubei: "4px 13px 6px",
  };
  for (const [id, value] of Object.entries(mainPad)) {
    assert.match(skinsCss, new RegExp(`\\[data-me-skin="${id}"\\] \\.row\\.me \\.bubble,\\n\\[data-ta-skin="${id}"\\] \\.row\\.ta \\.bubble \\{[^}]*padding: ${value.replace(/\./g, "\\.")};`), `${id} 主气泡上下边距`);
    const top = parseFloat(value);
    const bottom = parseFloat(value.split(/\s+/)[2] ?? value.split(/\s+/)[0]);
    assert.equal(top + bottom, 18, `${id} 主气泡总上下内边距不变`);
  }
  for (const [id, value] of Object.entries(samplePad)) {
    assert.match(skinsCss, new RegExp(`\\.skin-sample-bubble\\[data-me-skin="${id}"\\]\\.me,\\n\\.skin-sample-bubble\\[data-ta-skin="${id}"\\]\\.ta \\{\\s*padding: ${value.replace(/\./g, "\\.")};`), `${id} 样张上下边距`);
    const top = parseFloat(value);
    const bottom = parseFloat(value.split(/\s+/)[2] ?? value.split(/\s+/)[0]);
    assert.equal(top + bottom, 10, `${id} 样张总上下内边距不变`);
  }
  assert.doesNotMatch(skinsCss, /padding: (?:9px 18px|5px 13px|2px 13px 8px|5px 18px 13px);/, "不再用统一对称或整组上移的旧值");
  assert.match(skinsCss, /--jinbo-turn-on: 1/);
  assert.match(skinsCss, /\[data-me-skin="jinbo"\] \.row\.me \.bubble,\n\[data-ta-skin="jinbo"\] \.row\.ta \.bubble \{\n  padding: 8px 18px 10px;\n  --jinbo-turn-on: 1;/);
});

test("珠贝的手电筒珠光和金箔金边翻箔共用一枚跟随光层，面板里不抄皮肤名单", () => {
  assert.match(skinsCss, /--pearl-beam-on: 1;/);
  assert.match(skinsCss, /\.pearl-beam \{ display: none; \}/);
  assert.match(skinsCss, /mask-image: linear-gradient\(90deg, transparent calc\(var\(--pearl-x, 50%\) - 38px\)/);
  assert.match(skinsCss, /\[data-me-skin="zhubei"\] \.row\.me \.bubble \.pearl-beam/);
  assert.match(panel, /el\.stream\.addEventListener\("pointermove", updateBeam/);
  assert.match(panel, /--pearl-x/);
  assert.match(panel, /--pearl-beam-on/);
  assert.match(panel, /--jinbo-turn-on/);
  assert.match(panel, /className: "jinbo-turn"/);
  assert.doesNotMatch(panel, /"zhubei"/, "面板只认 CSS 开关，皮肤名单归 CSS");
});

test("珠贝的边沿珠光与悬停珠光铺到气泡两端，不再内缩裁出圆弧", () => {
  // 2026-12-18：右侧蓝珠光之前左右各缩 68*unit、圆角 86*unit，会在右端提前收成一道内圆弧
  assert.match(skinsCss, /\) \{\n  display: block;\n  position: absolute;\n  inset: calc\(14 \* var\(--water-unit\) \* 1px\) 0;\n  border-radius: calc\(112 \* var\(--water-unit\) \* 1px\);\n  z-index: -1;\n  pointer-events: none;\n  background:/);
  assert.match(skinsCss, /\)::after \{\n  inset: calc\(14 \* var\(--water-unit\) \* 1px\) 0;\n  border-radius: calc\(112 \* var\(--water-unit\) \* 1px\);\n  mix-blend-mode: normal;\n  background:\n    url\("light-bubbles\/zhubei-glitter\.webp"\)/);
  assert.doesNotMatch(skinsCss, /inset: calc\(14 \* var\(--water-unit\) \* 1px\) calc\(68 \* var\(--water-unit\) \* 1px\);/);
  assert.doesNotMatch(skinsCss, /border-radius: calc\(86 \* var\(--water-unit\) \* 1px\);/);
});

test("金箔文字居中，金边翻箔沿用悬停光层且面板不抄皮肤名单", () => {
  assert.match(skinsCss, /\[data-me-skin="jinbo"\] \.row\.me \.bubble,\n\[data-ta-skin="jinbo"\] \.row\.ta \.bubble \{\n  padding: 8px 18px 10px;\n  --jinbo-turn-on: 1;/);
  assert.match(skinsCss, /\.jinbo-turn \{ display: none; \}/);
  assert.match(skinsCss, /\[data-me-skin="jinbo"\] \.row\.me \.bubble \.jinbo-turn \{ border-image-source: url\("light-bubbles\/jinbo-bright-me\.webp"\); \}/);
  assert.match(skinsCss, /\[data-ta-skin="jinbo"\] \.row\.ta \.bubble \.jinbo-turn \{ border-image-source: url\("light-bubbles\/jinbo-bright-ta\.webp"\); \}/);
  assert.match(skinsCss, /border-image-slice: 53 113 73 146 fill;/);
  assert.match(skinsCss, /mask-image: radial-gradient\(ellipse 82px 118% at var\(--jinbo-x, 50%\) var\(--jinbo-y, 50%\)/);
  assert.match(skinsCss, /filter: brightness\(1\.72\) saturate\(1\.24\) drop-shadow\(0 0 5px rgba\(255, 226, 157, \.7\)\);/);
  assert.doesNotMatch(skinsCss, /jinbo-sweep|jinbo-dust|--jinbo-dust-on/);
  assert.match(panel, /--jinbo-turn-on/);
  assert.match(panel, /className: "jinbo-turn"/);
  assert.match(panel, /--jinbo-x/);
  assert.match(panel, /--jinbo-y/);
  assert.doesNotMatch(panel, /goldDust|GoldDust|jinbo-dust|updateGoldDust/);
  assert.doesNotMatch(panel, /"jinbo"/, "面板只认 CSS 开关，皮肤名单归 CSS");
});

test("小熊的耳朵长在气泡上沿，短气泡也不飞出去", () => {
  // 耳朵是这套唯一的重活：一个换了形状的房子，不能只靠颜色认。
  const block = skinsCss.match(/\[data-me-skin="bear"\] \.row\.me \.bubble::before,[\s\S]*?\n\}/)?.[0] ?? "";
  assert.ok(block, "bear 得有一段画耳朵的伪元素规则（我这一侧）");
  const taBlock = skinsCss.match(/\[data-ta-skin="bear"\] \.row\.ta \.bubble::before,[\s\S]*?\n\}/)?.[0] ?? "";
  assert.ok(taBlock, "bear 得有一段画耳朵的伪元素规则（伙伴那侧）");
  // 半椭圆：底边落在气泡顶边，底部那 1px 描边与气泡的边框线重合，所以看着是一体的
  assert.match(block, /aspect-ratio: 10 \/ 5\.5;/);
  assert.match(block, /border-radius: 50% 50% 0 0 \/ 100% 100% 0 0;/);
  assert.match(block, /inset 0 0 0 1px rgba\(198, 152, 96, \.5\)/);
  assert.match(block, /transform: translateY\(-100%\);/);
  // 尺寸跟气泡宽度走，并且让过 16px 的圆角：「嗯」那种短气泡里自己缩一圈，不会溢出去
  assert.match(block, /--ear-w: min\(36px, max\(0px, calc\(\(100% - 32px\) \/ 2\)\)\);/);
  assert.match(block, /width: var\(--ear-w\);/);
  assert.match(block, /right: calc\(16px \+ var\(--ear-w\)\);/);
});

test("小熊的耳朵会动，而且根部钉死、只动形状", () => {
  // 耳朵的位置是 transform: translateY(-100%) 定住的。动画里要是写了 transform，
  // 位置会被扯掉，所以只能碰不改元素框底边的属性：aspect-ratio / translate / border-radius。
  const shove = skinsCss.match(/@keyframes bear-ear-shove \{([\s\S]*?)\n\}/)?.[1] ?? "";
  const idle = skinsCss.match(/@keyframes bear-ear-idle \{([\s\S]*?)\n\}/)?.[1] ?? "";
  assert.ok(shove && idle, "两个耳朵动画都得在");
  for (const [name, body] of [["shove", shove], ["idle", idle]]) {
    assert.doesNotMatch(body, /transform:/, `${name} 不能写 transform，会把耳朵从位置上扯下来`);
    assert.doesNotMatch(body, /[^-](scale|rotate):/, `${name} 不能靠 scale/rotate 变形：绕原点转会把底边两端一抬一压，根部就露到气泡框外了`);
    assert.match(body, /aspect-ratio: 10 \//, `${name} 得用 aspect-ratio 做高度变化`);
    assert.match(body, /translate: calc\(var\(--ear-dir, 1\)/, `${name} 的水平惯性得分左右方向`);
    assert.match(body, /border-radius: calc\(50% [-+] var\(--ear-dir, 1\)/, `${name} 的歪也得跟方向走`);
  }
  // 动画的触发条件得两侧都能命中：属性现在挂在 row 上，写成 .chat[data-me-skin] 就只认我这边了
  assert.match(skinsCss, /:is\(\.chat\[data-me-skin="bear"\], \.chat\[data-ta-skin="bear"\]\)/);
  // 左右两只耳朵分居两侧，方向变量反了会往外倒变成往里夹
  assert.match(skinsCss, /\.row\.me \.bubble::after \{ --ear-dir: 1; \}/);
  assert.match(skinsCss, /\.row\.ta \.bubble::after \{ --ear-dir: -1; \}/);
  // 被顶的那一下只给最后几条挂，上面几十条跟着动就成扇子了
  assert.match(skinsCss, /\.stream\.is-shoving \.row:nth-last-child\(-n\+4\) \.bubble::before/);
  // 减动效的人不该被动画追着跑
  assert.match(skinsCss, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?bear[\s\S]*?animation: none;/);
});

test("新画廊那八款不挤进旧样式表，两边互不覆盖", () => {
  for (const skin of BUBBLE_SKINS.filter((row) => row.id.startsWith("art-"))) {
    assert.doesNotMatch(skinsCss, new RegExp(`\\[data-(?:me|ta)-skin="${skin.id}"\\]`), `${skin.id} 不该定义在旧样式表里`);
  }
});

test("样式表挂在聊天页和设置页两边，预览跟实况同一份", () => {
  assert.match(panel, /"assets\/panel\.css", "assets\/state-badge\.css", "assets\/bubble-skins\.css"/);
  assert.match(settings, /"assets\/bubble-skins\.css"/);
});

// ── 伙伴自己那侧（2026-10-28 晚）──────────────────────────

test("伙伴只能挑写了心情的那几套，原味不在池子里", () => {
  // 原味不是一种打扮，是「没打扮」；让它进池子等于「ta 今天决定不换」
  assert.ok(!PARTNER_SKIN_IDS.includes("plain"));
  assert.ok(PARTNER_SKIN_IDS.length > 0);
  for (const id of PARTNER_SKIN_IDS) {
    const skin = bubbleSkinById(id);
    assert.ok(skin, `${id} 得在清单里`);
    assert.ok(Array.isArray(skin.moods) && skin.moods.length, `${id} 得写清楚什么心情下成立`);
  }
});

test("心情查得到对应的皮肤，查不到就回空——不硬塞", () => {
  assert.ok(skinsForMood("happy").includes("ill-berry"));
  assert.ok(skinsForMood("calm").includes("ill-fox"));
  // 「委屈」「生气」「无聊」等格子都由插画款认领回来了：十三格心情都有能穿上的款。
  assert.ok(skinsForMood("hurt").includes("art-rabbit"));
  assert.ok(skinsForMood("angry").includes("art-pixelcat"));
  assert.ok(skinsForMood("bored").includes("art-paperduck"));
  assert.ok(skinsForMood("anxious").includes("art-mossdeer"));
  assert.ok(skinsForMood("annoyed").includes("art-pixelcat"));
  assert.deepEqual(skinsForMood("nope"), []);
  assert.deepEqual(skinsForMood(""), []);
  assert.deepEqual(skinsForMood(undefined), []);
});

test("moods 里写的都得是心情日盘里真有的格子", async () => {
  const { MOOD_GRID } = await import("../lib/mood-daily.js");
  const known = new Set(MOOD_GRID.map((m) => m.id));
  for (const skin of BUBBLE_SKINS) {
    for (const mood of skin.moods ?? []) {
      assert.ok(known.has(mood), `${skin.id} 写了不存在的心情 ${mood}`);
    }
  }
});

test("伙伴的皮肤账单独存一本，不混进心情账", () => {
  const { store } = freshStore();
  assert.equal(store.getPartnerSkinBook("agent-a").skin, null);
  store.savePartnerSkinBook("agent-a", { skin: "art-chick", moodId: "excited", dayKey: "2026-10-28", pickedAt: "2026-10-28T12:00:00.000Z" });
  assert.equal(store.getPartnerSkinBook("agent-a").skin, "art-chick");
  store.savePartnerSkinBook("agent-a", { skin: "star", moodId: "calm", dayKey: "2026-10-28" });
  assert.equal(store.getPartnerSkinBook("agent-a").skin, null);
  // 坏值读的时候归一，不带着走进界面
  store.savePartnerSkinBook("agent-a", { skin: "nope", moodId: "calm", dayKey: "2026-10-28" });
  assert.equal(store.getPartnerSkinBook("agent-a").skin, null);
  // 别的伙伴不受影响
  assert.equal(store.getPartnerSkinBook("agent-b").skin, null);
});
