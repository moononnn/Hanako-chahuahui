/**
 * 设置页这一轮拍板的改动（2026-11-25）：
 *
 * 1. 辅助识图全局唯一：聊天模型自己看得懂图的照旧；看不懂图的和生成后审图用全局那一份；
 *    伙伴页不再有单独的识图控件，只留「ta 说话用哪个模型」。
 * 2. B站分享只在主设置里管：伙伴页的跳转和那句回写都没了；主设置显示实际生效上限。
 * 3. 「给你递小东西」集中到主设置「主动联系」，伙伴页只留一句指路的话。
 * 4. 语音：伙伴页写清全局总闸关了不会自动发，手动点播照旧。
 * 5. 照片：全局与单伙伴的额度、备稿的审图门槛都写清楚。
 *
 * 只读源码，不跑页面、不连服务。
 */
import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

const settings = fs.readFileSync(new URL("../ui/settings.html", import.meta.url), "utf8");
const imageSettings = fs.readFileSync(new URL("../ui/assets/image-settings.js", import.meta.url), "utf8");

test("辅助识图全局唯一：原生能看图的照旧，辅助与审图用这一份", () => {
  // 全局那张卡：说明写清了三种用法。
  const card = settings.slice(settings.indexOf('id="global-vision-host"') - 800, settings.indexOf('id="global-vision-host"'));
  assert.match(card, /全局辅助识图/);
  assert.match(card, /聊天优先使用原生识图/);
  assert.match(card, /不支持图片的模型和生图复核/);
  // 全局测试按钮留着。
  assert.match(settings, /id="global-vision-test"/);
  // 伙伴页不再有单独的识图控件：那张卡、那个下拉、那次伙伴自己的测试都没了。
  assert.doesNotMatch(settings, /ta 的识图模型/);
  assert.doesNotMatch(settings, /buildVisionSelect\(visionKeyOf\(s\.vision\)/);
  assert.doesNotMatch(settings, /vision\/test", \{ agentId, model: s\.vision\.model \}/);
  // 伙伴页只留说话用的模型。
  assert.match(settings, /ta 说话用哪个模型/);
  assert.match(settings, /未指定时跟随 ta 在 Hana 的模型；无法读取时用茶话会默认模型。图片识别与生成后复核由全局辅助识图处理/);
});

test("目录里那一行改叫「聊天模型」", () => {
  assert.match(settings, /\["model", "聊天模型"\]/);
  assert.doesNotMatch(settings, /\["model", "模型与识图"\]/);
});

test("B站只在主设置里管：伙伴页的跳转和过时回写都没了", () => {
  assert.doesNotMatch(settings, /function partnerVideoField\(/);
  assert.doesNotMatch(settings, /前往主设置管理B站分享/);
  assert.doesNotMatch(settings, /data-video-partner-id/);
  assert.doesNotMatch(settings, /video-partner-note/);
  // 主设置那张卡自己管名单。
  assert.match(settings, /id="video-share-card"/);
  assert.match(settings, /id="video-share-partners"/);
});

test("主设置显示实际生效上限：读不到就说读不到，不拿0顶替", () => {
  assert.match(settings, /id="video-share-effective"/);
  assert.match(settings, /globalSettings\.videoShareEffectiveMaxPerDay/);
  assert.match(settings, /未获取生效上限/);
  assert.match(settings, /当前生效：\$\{limitWord\(VIDEO_SHARE_CHOICES, effective\)\}/);
  // 暂停是一种状态，不等于“没读到”。
  assert.match(settings, /已暂停，保留参与名单/);
});

test("递小东西不再是设置项：主设置和伙伴页都不再提供入口", () => {
  // 2026-11-29 整条撤了：这是伙伴自己的动作，不该由她勾选谁能做。
  assert.doesNotMatch(settings, /id="partner-feed-card"/);
  assert.doesNotMatch(settings, /id="partner-feed-partners"/);
  assert.doesNotMatch(settings, /id="partner-feed-save"/);
  assert.doesNotMatch(settings, /settings\/partner-feed/);
  assert.doesNotMatch(settings, /partnerFeedDraft|paintPartnerFeed|savePartnerFeed/);
  // 伙伴页也不再留指路话（没地方可指了）。
  assert.doesNotMatch(settings, /在主设置的「主动联系」里统一管/);
  assert.doesNotMatch(settings, /const feedSw = document\.createElement\("button"\)/);
  assert.doesNotMatch(settings, /savePartner\(agentId, \{ partnerFeedEnabled: next \}/);
});

test("语音：伙伴页写清全局总闸关了不会自动发，手动点播照旧", () => {
  assert.match(settings, /putSwitchInHeader\(voiceCard, voiceSwitch\)/);
  assert.match(settings, /全局语音已关闭，仅可手动点播/);
  assert.match(settings, /全局语音已开启，短回复可用语音/);
});

test("照片：全局与单伙伴的额度、备稿的审图门槛都写清了", () => {
  // 全局：生效档位按现有生效态说出来，不摆条数（2026-11-26 改）。
  assert.match(settings, /id="image-global-tier-note"/);
  assert.match(settings, /IMAGE_TIER_LABELS\[tier\] \|\| tier/);
  assert.match(settings, /现在生效：关闭，所有伙伴都不发聊天照片/);
  assert.doesNotMatch(settings, /每天最多\$\{limit\}张/, "档位不摆条数，数字只留后端");
  assert.match(settings, /档位越高，每日可出越多，本地零点更新。全体共用，需与伙伴自己的档位同时有余额才出图/);
  // 审图用全局那一份。
  assert.match(settings, /每张图额外调用一次全局辅助识图/);
  // 备稿的门槛。
  assert.match(settings, /用生图额度提前准备[\s\S]{0,180}需开启「生成后先自查一遍」并配置辅助识图/);
  // 伙伴自己那一档。
  assert.match(imageSettings, /全局总上限关闭或额度用完就不发，档位仍保留/);
  assert.match(imageSettings, /审不过或审图不可用只发文字/);
});
