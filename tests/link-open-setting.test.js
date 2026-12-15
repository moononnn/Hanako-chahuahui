/**
 * 「打开她发的链接」这个总开关（2026-11-28）。
 *
 * 她自己的原话：她倒不介意，但要给别的用户留个选择。
 * 所以这一项必须满足三件事：默认是开的、关掉之后工具真的不挂、说明里把边界写清楚
 * （独立档案、不带登录态、内网不碰、网页文字只当材料）。
 *
 * 只读源码，不跑页面。
 */
import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

const settings = fs.readFileSync(new URL("../ui/settings.html", import.meta.url), "utf8");
const app = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");

test("设置里有这个开关，默认是开的", () => {
  assert.match(settings, /id="link-open-switch"/u);
  assert.match(settings, /aria-checked="true"/u);
  // 没写过这个设置时算开：不能默认把能力收走
  assert.match(settings, /const linkOpenOn = globalSettings\.linkOpenEnabled !== false;/u);
  assert.match(settings, /linkOpenSwitch\.querySelector\("\.switch-label"\)\.textContent = linkOpenOn \? "打开" : "关闭";/u);
});

test("点一下就存进全局设置，刷新后还是这个样子", () => {
  assert.match(settings, /document\.getElementById\("link-open-switch"\)\?\.addEventListener\("click"/u);
  assert.match(settings, /saveGlobal\(\{ linkOpenEnabled: next \}/u);
});

test("关掉之后工具真的不挂，而不是挂着不用", () => {
  // 关键点：判断要在「造工具」之前，关掉就一个都不创建。
  assert.match(app, /const linkOpenEnabled = \(\) => store\.getGlobalSettings\(\)\.linkOpenEnabled !== false;/u);
  assert.match(app, /const canOpenPage = \(\) => linkOpenEnabled\(\) && allowedPageUrls\.length > 0;/u);
  assert.match(app, /const canSubmitTest = \(\) => linkOpenEnabled\(\) && hasPendingTest\(agentId\)/u);
  assert.match(app, /const pageTools = canOpenPage\(\) \|\| canSubmitTest\(\)/u);
});

test("说明里写清它做什么、不碰什么，别让别的用户靠猜", () => {
  const card = settings.slice(settings.indexOf('id="link-open-switch"') - 900, settings.indexOf('id="link-open-switch"'));
  assert.match(card, /允许伙伴打开我发的链接/u);
  assert.match(card, /独立档案/u);
  assert.match(card, /不带你的登录状态/u);
  assert.match(card, /不访问内网和本机地址/u);
  assert.match(card, /只当材料/u);
  assert.match(settings, /id="link-open-switch"[^>]*role="switch"[^>]*aria-label="允许伙伴打开我发的链接"/u);
});