/**
 * 看大图（2026-11-28）。
 *
 * 实机反馈：伙伴发来的自拍点不开，她自己贴的图点开了也放不大。
 * 这一轮钉住四件事：聊天里的图能点开、滚轮以光标为锚缩放、放大后能拖动看局部、
 * 双击与关闭都会把缩放归位。
 */

import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

const panel = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../ui/assets/panel.css", import.meta.url), "utf8");
const mobileHtml = fs.readFileSync(new URL("../ui/mobile.html", import.meta.url), "utf8");
const mobileJs = fs.readFileSync(new URL("../ui/assets/mobile-client.js", import.meta.url), "utf8");

test("聊天里的图点一下就看大图，且先于气泡自己的点击", () => {
  assert.match(panel, /closest\?\.\("img\.message-image"\)/u);
  assert.match(panel, /showImageLightbox\(src, img\.alt/u);
  // 捕获阶段：否则点图会同时触发「打开往返对话」，图先弹菜单去了。
  assert.match(panel, /\}, true\);/u);
  assert.match(panel, /const src = img\.currentSrc \|\| img\.getAttribute\("src"\)/u, "还没加载出来的图不能点开一个空框");
});

test("滚轮缩放以光标为锚点，缩到 1 就归位", () => {
  assert.match(panel, /zoomLightboxAt\(event\.clientX, event\.clientY, Math\.exp\(-event\.deltaY/u);
  assert.match(panel, /\{ passive: false \}/u, "滚轮要能拦住页面滚动");
  assert.match(panel, /const cx = box\.left \+ box\.width \/ 2 - lightboxView\.x;/u, "锚点得换回未变换的中心");
  assert.match(panel, /if \(next <= 1\.001\) \{\s*lightboxView\.x = 0;\s*lightboxView\.y = 0;/u);
  assert.match(panel, /const LIGHTBOX_MAX_SCALE = 6;/u);
});

test("放大之后能拖动、双击能复位，手机上两指能捏合", () => {
  assert.match(panel, /lightboxView\.drag = \{ id: event\.pointerId/u);
  assert.match(panel, /lightboxView\.x = drag\.ox \+ \(event\.clientX - drag\.x\);/u);
  assert.match(panel, /if \(lightboxView\.scale > 1\.01\) resetLightboxView\(\);\s*else zoomLightboxAt\(event\.clientX, event\.clientY, 2\);/u);
  assert.match(panel, /event\.touches\.length !== 2/u);
  assert.match(panel, /pinch\.scale \* \(dist \/ pinch\.dist\)/u);
});

test("关闭时缩放归位：下次打开还是原来的大小", () => {
  assert.match(panel, /function closeImageLightbox\(\) \{[\s\S]{0,200}resetLightboxView\(\);/u);
  assert.match(panel, /function showImageLightbox\(src, alt = "图片预览"\) \{\s*if \(!src\) return;\s*resetLightboxView\(\);/u);
});

test("手机上同一套手感：两指捻合、放大后单指拖、双击复位", () => {
  assert.match(mobileJs, /overlayView\.pinch = \{ dist: Math\.hypot/u, "两指间距算缩放比");
  assert.match(mobileJs, /if \(event\.touches\.length === 1 && overlayView\.scale > 1\.01\)/u, "没放大时单指不抢手势");
  assert.match(mobileJs, /const target = Math\.min\(OVERLAY_MAX_SCALE, Math\.max\(1, pinch\.scale \* \(dist \/ pinch\.dist\)\)\);/u);
  assert.match(mobileJs, /if \(overlayView\.scale > 1\.01\) resetOverlayView\(\);\s*else zoomOverlayAt\(event\.clientX, event\.clientY, 2\);/u);
  assert.match(mobileJs, /overlayImg\.style\.transform = `translate\(\$\{overlayView\.x\}px, \$\{overlayView\.y\}px\) scale\(\$\{overlayView\.scale\}\)`;/u);
});

test("手机端关闭归位、样式不贴手", () => {
  assert.match(mobileJs, /function closeOverlay\(\) \{[\s\S]{0,200}resetOverlayView\(\);/u);
  assert.match(mobileJs, /function openOverlay\(src\) \{\s*if \(!overlay \|\| !overlayImg\) return;\s*resetOverlayView\(\);/u);
  assert.match(mobileHtml, /touch-action: none;/u);
  assert.match(mobileHtml, /\.ch-overlay\.is-zoomed \.ch-overlay-hint \{ opacity: 0; \}/u);
  assert.match(mobileHtml, /两指放大 · 拖动看局部 · 双击复位/u);
});

test("样式的分寸：没放大是放大镜，放大了是抓手，提示字只在没放大时露", () => {
  assert.match(css, /\.image-lightbox img \{[\s\S]{0,600}cursor: zoom-in;/u);
  assert.match(css, /\.image-lightbox\.is-zoomed img \{ cursor: grab; \}/u);
  assert.match(css, /\.image-lightbox\.is-zoomed \.image-lightbox-hint \{ opacity: 0; \}/u);
  assert.match(css, /touch-action: none;/u, "手机上自己接管手势，别再让页面缩放");
  assert.match(panel, /滚轮缩放 · 拖动看局部 · 双击复位/u);
});