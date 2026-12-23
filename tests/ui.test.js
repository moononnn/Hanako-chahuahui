import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_GLOBAL_GATE, GATE_MAX_CHOICES } from "../lib/proactive.js";

const panel = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");
const navigation = fs.readFileSync(new URL("../ui/navigation.html", import.meta.url), "utf8");
const settings = fs.readFileSync(new URL("../ui/settings.html", import.meta.url), "utf8");
const app = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");

test("这一轮真出不了图：不许先答应再看（2026-12-07）", () => {
  // 实机 09:22：她一句「你拍张照嘛」，这边答「要得 我拍」，后台生图撞上限额，
  // 兜底又抽了一张《惊蛰无声》影评改画的城市画面，配文却写着「雾里拍出来白糊糊一片」。
  assert.match(app, /const imageOutlook = imageDeliveryOutlook\(agentId, \{ text: currentText \}\);/);
  assert.match(app, /canDeliver: imageOutlook\.canDeliver/);
  assert.match(app, /if \(imageChannelCoolingDown\(agentId\)\) \{[\s\S]{0,160}photo\.commission\.refused/);
  assert.match(app, /if \(preparedImage\.imageUnavailable\) \{[\s\S]{0,220}stripImagePromises\(cleanedText\)/);
  assert.match(app, /draftMeta\?\.pendingDraft[\s\S]{0,160}pendingDraft: false/);
  // 兜底选图必须有题材门槛：一张都对不上就不顶。
  assert.match(app, /\.filter\(\(item\) => item\.score > 0\)/);
  assert.match(app, /photo\.commission\.stock\.none/);
});

test("它答应了要做一张就真的去做（不写标记也替它拍）", () => {  // 2026-12-02 实机：它回「我这就去弄一张来 你等着」，一个标记没写，额度也充足，
  // 那句话就悬在那儿。现在普通回复里认到承诺就补一次真正生成。
  const at = app.indexOf("chat.image.promise.captured");
  assert.ok(at > 0, "接线要在普通回复里");
  assert.match(app, /!photoRequest && imageEnabled && !askingSticker && !wantsSelfSticker && !openStickerCommission && hasImagePromise\(cleanedText\) && !hasStickerPromise\(cleanedText\)/, "认承诺、表情话题不拿照片顶、要表情时不走照片承诺、表情单在挂时不再开相机");
  const chunk = app.slice(Math.max(0, at - 120), at + 40);
  assert.match(chunk, /chat\.image\.promise\.captured/);
});

test("发图窗口的「刚发过图」只算伙伴自己发的（她发图不该把窗口顶死）", () => {
  // 2026-12-02 实机：她连着发截图、OC 图，最近四条里总有她一张，伙伴的发图窗口就一直关着。
  const start = app.indexOf("const recentPhotoSent = ");
  assert.ok(start >= 0, "普通回复里要能找到发图窗口那个判定");
  const chunk = app.slice(start, start + 400);
  assert.match(chunk, /row\?\.role === "assistant"/, "只认伙伴自己发出的图");
  assert.match(chunk, /attachment\?\.id/);
  // 主动消息那条一直是对的，两处不能又叉回去
  assert.match(app, /photoRecent3[\s\S]{0,200}row\.role === "assistant"/);
});

test("单发图不套气泡壳，图文混排才带框（她定的规则，两边一样）", () => {
  // 2026-12-02：她说两张图一张有框一张没框看着乱，定规则：只有图/表情就不盖壳。
  assert.match(panel, /if \(isBareImageMarker\(m\.text\) \|\| !String\(m\.text \?\? ""\)\.trim\(\)\) regular\.bubble\.classList\.add\("bare-media"\)/, "她单发一张图时不套壳");
  assert.match(panel, /if \(!m\.text \|\| isBareImageMarker\(m\.text\)\) lastBubble\.classList\.add\("bare-media"\)/, "表情那条带图也不套壳");
  assert.match(panel, /if \(isBareImageMarker\(piece\) \|\| !String\(piece \?\? ""\)\.trim\(\)\) rendered\.bubble\.classList\.add\("bare-media"\)/, "伙伴单发图片时不套壳");
  assert.match(panelCss, /\.stream \.row\.me \.bubble\.bubble\.bare-media,[\s\S]{0,200}background: none/, "无壳样式要能赢过气泡皮肤");
  assert.match(panelCss, /:has\(> \.message-image:only-child\)[\s\S]{0,120}background: none/, "就算 JS 没给类，只有一张图的气泡也不该带壳");
  assert.match(panelCss, /\.bubble\.bubble\.bare-media::before[\s\S]{0,600}display: none/, "插画角也得一起收");
});

test("伙伴做的表情也能右键：收进表情包、另存为", () => {
  // 2026-12-02 她要的：伙伴生图那张不只是看着，得能存。
  // 自制表情的气泡里用的是附件编号（img_），图库表情（stk_）只给另存。
  assert.match(panel, /event\.target\.closest\?\.\("img\.message-image, img\.sticker"\)/, "表情气泡里的图也得能右键");
  assert.match(panel, /\/\^img_\/u\.test\(stickerId\)/, "自制表情（img_）可以收，图库表情（stk_）不乱收");
  assert.match(panel, /stickerMenuButton\("另存为图片"/, "多一个另存入口");
  assert.match(panel, /function saveChatImageAs\(img, id\)/, "另存要真把字节拿出来写成文件");
  // 2026-12-11：她点另存直接被回「已另存」、没处选位置（link.download 静默落下载目录）。
  // 正路改成宿主的保存对话框，她挑好位置才写盘。
  assert.match(panel, /hana\.resources\.saveFile\(\{ suggestedName: name, mimeType: type, contentBase64 \}\)/, "另存走宿主保存框");
  assert.match(panel, /const contentBase64 = await blobToBase64\(blob\)/, "字节要转成 base64 交给宿主");
  assert.match(panel, /if \(kind === "saved"\) \{ setStatus\("已另存"\); return; \}/, "saved 才报已另存");
  assert.match(panel, /if \(kind === "canceled"\)/, "取消不是失败，也不当成存好了");
  assert.match(panel, /function saveChatImageByDownload\(blob, name\)/, "宿主没这条路才退回下载");
  assert.match(panel, /link\.download = name/, "退路仍用下载的方式落地");
  // 伙伴生的图不需要「允许参考」：它本身就是参考别的表情做出来的。
  assert.match(panel, /!String\(img\?\.dataset\?\.chatSticker \|\| ""\)\.trim\(\) && String\(img\?\.dataset\?\.senderRole \|\| ""\) === "user"/, "参考授权只给她自己发的图");
});

test("右键图时：投喂那套还在，图片动件接在后面", () => {
  // 2026-12-02：先把投喂让给图片菜单，她说投喂/引用被吞了；正解是一张菜单里两套都能用。
  assert.match(panel, /const img = event\.target\?\.closest\?\.\("img\.message-image, img\.sticker"\) \?\? null;/, "图上的右键也走消息菜单");
  assert.match(panel, /openMessageFeed\(row, message, agentId, row\.__feedText, img\)/, "把图一起带进去");
  assert.match(panel, /if \(collectId\) actionRow\.append\(menuActionButton\("收进表情包"/, "收图接在消息动作后面");
  assert.match(panel, /actionRow\.append\(menuActionButton\("另存为图片"/, "另存也是");
  assert.match(panel, /async function paintStickerCorrectionAction\(row, agentId, stickerId\)/, "同步纠正改成按需");
  assert.match(panel, /if \(!meaning \|\| messageFeedMenu\.hidden \|\| feedRow !== row\) return;/, "没可同步的就不摆那一项");
});

test("点歌使用带授权的同源媒体地址，不等整首下载", () => {
  const start = panel.indexOf("    function musicMediaUrl(");
  const end = panel.indexOf("    function musicFmtTime(", start);
  assert.ok(start >= 0 && end > start);
  const create = new Function("hana", "location", `${panel.slice(start, end)}\nreturn musicMediaUrl;`);
  const location = { origin: "https://hana.example", search: "?appSurfaceSession=test-ticket" };
  const local = create({ api: { url: (route) => `${location.origin}/api/apps/chahuahui/routes/${route}` } }, location);
  const media = new URL(local("song&r=other"));
  assert.equal(media.pathname, "/api/apps/chahuahui/routes/music/stream");
  assert.equal(media.searchParams.get("playbackId"), "song&r=other");
  assert.equal(media.searchParams.get("appSurfaceSession"), "test-ticket");
  assert.throws(() => create({ api: { url: () => "https://external.example/" } }, location)("song"), /不在茶话会/u);
  const play = panel.slice(panel.indexOf("    async function startTrack("), panel.indexOf("    function playFromList("));
  assert.match(play, /music\/prepare/u);
  assert.match(play, /musicIsPreview = source\.full === false/u);
  const paint = panel.slice(panel.indexOf("    function paintMusicBar("), panel.indexOf("    function reportMusicPlayback("));
  assert.match(paint, /setMarqueeText\(el\.musicBarTitle, shownTrackTitle, \{ always: true \}\)/u);
  assert.match(play, /audio\.src = musicMediaUrl\(source\.playbackId\)/u);
  assert.doesNotMatch(play, /\.blob\(|createObjectURL/u);
});

test("识图也有第二条路：首选真挂了才换，备用通道看不了图才轮提示", () => {
  // 首选识图失败后走 describeImageWithFallback，成功则带出 via
  assert.match(app, /async function describeImageWithFallback\(modelRef, attachment, context = ""[\s\S]{0,40}?\) \{/);
  assert.match(app, /return \{ note: await describeImage\(ref, attachment, context, \{ appearance \}\), via: `\$\{ref\.provider\}\/\$\{ref\.model\}` \}/);
  assert.match(app, /if \(!shouldTryVisionFallback\(kind\)\) throw firstError/);
  // 备用通道用哪个模型猜不出来（目录里 isCurrent 的是宿主焦点模型，不是 utility 那个），
  // 所以不预判「它看不了图」，直接问一次：能看就拿回说明。
  assert.doesNotMatch(app, /visionFallbackModel|备用通道模型看不了图/);
  assert.match(app, /diagnostics\(\{ event: "vision\.fallback\.try", kind \}\);\s*\n\s*let note = "";/);
  assert.match(app, /async function describeImageViaUtility\(attachment, appearance = ""\)/);
  assert.match(app, /run: \(\) => ctx\.models\.utility\(\{/);
  // 走备用通道识图成功，就不再挂提示（visionNotice 只在真没识出来时才有）
  assert.match(app, /const described = await describeImageWithFallback\(vision\.model, attachment, text, \{ appearance: await visionIdentityHint\(agentId\) \}\);[\s\S]{0,200}?visionNote = described\.note;[\s\S]{0,120}?visionVia = described\.via;/);
  // 这次是用哪条路看的，记在这条消息上（刷新后也查得到）
  assert.match(app, /\.\.\.\(visionVia \? \{ visionVia \} : \{\}\)/);
});

test("模型调不动：先顺着降级链换下一档，全换完才挂提示、慢速重试有上限", () => {
  // 聊天回复那条：provider/配额类错误先试下一档；链走完才算这一轮没模型可用。
  // 2026-11-02 改：以前一律「不拿别的模型顶嘴」，实机结果是全局明明还配着一个能用的，
  // 她这边一句也不回。现在换档由降级链负责，认输的还是同一处。
  assert.match(app, /const modelChain = resolveModelChain\(modelCatalog, \{/);
  assert.match(app, /if \(error\?\.code !== "MODEL_UNAVAILABLE"\) throw error;/);
  assert.match(app, /event: "chat\.model\.degrade"/);
  assert.match(app, /modelCoolingDown\(candidate\)\) \{/);
  assert.match(app, /return \{ ok: false, reason: "unavailable", kind: generated\.kind, generationMs/);
  assert.match(app, /chat\.model\.unavailable/);
  // 实时回合：挂提示、清待答、return，不进五分钟重试
  assert.match(app, /if \(made\.reason === "unavailable"\) \{[\s\S]{0,900}?attachOfflineNotice\(turn\.agentId, turn\.userMessageId, made\.kind\)[\s\S]{0,400}?return;/);
  // 排队回复：同一套处理
  assert.match(app, /if \(made\.reason === "unavailable"\) \{[\s\S]{0,400}?attachOfflineNotice\(agentId, target, made\.kind\)/);
  // 提示是挂在那条触发消息上（跟「未读」指同一件事），不是伪造 ta 说的话
  assert.match(app, /async function attachOfflineNotice\(agentId, messageId, kind\)/);
  assert.match(app, /store\.patchMessage\(agentId, target, \{\s*\n\s*notice: \{ code: "MODEL_UNAVAILABLE"/);
  // 回头看要有上限：45 分钟一次、最多八次（5 小时限额得跨得过去）
  assert.match(app, /const MODEL_RETRY_DELAY_MS = 45 \* 60 \* 1000;/);
  assert.match(app, /const MODEL_RETRY_LIMIT = 8;/);
  assert.match(app, /const retryScheduled = tries <= MODEL_RETRY_LIMIT;/);
  assert.match(app, /modelRetryCount: tries/);
});

test("模型没接上就不算已读，排上的回头看不能被清掉，接上了再摘告示", () => {
  // 2026-10-25 实机：11:42 盖了已读、模型 5 小时限额回不了，12:31 直接发了条 B 站视频，
  // 中间那句「辛苦做了那么久」悬着没人接。三处都得卡住。
  //
  // ① 挂提示就把已读退回去：界面上不能是「已读」加一个字没有。
  assert.match(app, /notice: \{ code: "MODEL_UNAVAILABLE", kind: kind \|\| "provider", text \},\s*\n\s*modelRetryCount: tries,[\s\S]{0,400}?readAt: null,/);
  // ② 已经排上「慢速回头看」就不能再一把清掉（清了等于到点无事发生）。
  assert.match(app, /const retryScheduled = tries <= MODEL_RETRY_LIMIT;/);
  assert.match(app, /if \(!patched\.retryScheduled\) store\.clearPendingReplyIf\(turn\.agentId, turn\.userMessageId\);/);
  assert.match(app, /if \(!patched\.retryScheduled\) store\.clearPendingReply\(agentId\);/);
  assert.doesNotMatch(app, /attachOfflineNotice\(agentId, target, made\.kind\);\s*\n\s*store\.clearPendingReply\(agentId\);/);
  // ③ 真接上了要把那张过期告示摘掉，否则一直挂着“这会儿说不出话”，已读也永远盖不上。
  assert.match(app, /function clearOfflineNotice\(agentId, throughId\)/);
  assert.match(app, /clearOfflineNotice\(agentId, made\.repliedTo \?\? pending\?\.messageId \?\? null\)/);
  assert.match(app, /clearOfflineNotice\(turn\.agentId, made\.repliedTo \?\? turn\.readTargetId \?\? turn\.userMessageId\)/);
  assert.match(app, /store\.patchMessage\(agentId, row\.id, \{ notice: null \}\)/);
});

test("挂着不可用提示的消息不得被「末尾未读就重试」那条兼容逻辑再捡起来", () => {
  // 实测事故（2026-10-02 23:13~23:29）：这类消息按设计永不标已读，
  // 兼容逻辑见末尾未读就每五分钟重试一轮，凌晨刷了四轮。
  assert.match(app, /!row\.recalled && !row\.notice\)\)/);
  assert.match(app, /!row\.unreadResetAt && !row\.recalled && !row\.notice\)\?\.id/);
  assert.doesNotMatch(app, /tail\.some\(\(row\) => !row\.readAt && !row\.unreadResetAt && !row\.recalled\)\)/);
});

test("ta 回话前先把上次没看清的图补上", () => {
  assert.match(app, /async function backfillVisionNote\(agentId, messages\)/);
  // 只补真缺说明的：已经有 visionNote 的不重复花钱
  assert.match(app, /row\?\.attachment\?\.id && !row\.visionNote && !row\.recalled/);
  // 补不上不阻断这一轮
  assert.match(app, /diagnostics\(\{ event: "vision\.backfill\.failed"/);
  // 补完要重取上下文，否则这轮拿的还是那份没说明的旧消息
  assert.match(app, /await backfillVisionNote\(agentId, store\.pendingMessages\(agentId\)\);[\s\S]{0,300}?const windowed = selectReplyContext\(/);
});

test("模型不可用：消息照落、保持未读、只弹一条提示", () => {
  // 后端：识图挂掉不再整条 502，附件留下，消息落下并带上 notice，这一轮不安排回复
  assert.match(app, /visionNotice = \{ code: "MODEL_UNAVAILABLE", kind, text: visionUnavailableNotice\(kind, partnerRow\?\.name \?\? ""\) \}/);
  assert.match(app, /\.\.\.\(visionNotice \? \{ notice: visionNotice \} : \{\}\)/);
  assert.match(app, /if \(visionNotice\) \{[\s\S]{0,400}mode: "unavailable", notice: visionNotice/);
  // 落消息前那一步的失败（图片存不下）才回错误，两类失败不能混为一谈
  assert.match(app, /code: "ATTACHMENT_REJECTED"/);
  assert.doesNotMatch(app, /code: "VISION_FAILED"/);
  // 界面：历史重开摆得出来，发出去那一刻也摆得出来
  assert.match(panel, /function noticeBubble\(text\)/);
  assert.match(panel, /row\.className = "row notice"/);
  assert.match(panel, /if \(m\.notice\?\.text\) row\.insertAdjacentElement\("afterend", noticeBubble\(m\.notice\.text\)\)/);
  assert.match(panel, /if \(started\.notice\?\.text\) row\.insertAdjacentElement\("afterend", noticeBubble\(started\.notice\.text\)\)/);
});

test("伙伴投喂：只画在 ta 读过的那条上，只读没菜单，轮询能补挂件", () => {
  assert.match(panel, /function renderPartnerFeed\(col, message\)/);
  assert.match(panel, /function visiblePartnerFeedItems\(message\)/);
  assert.match(panel, /row\.repliedTo === message\?\.id/);
  assert.match(panel, /replyAt <= fedAt/, "已经先回复、后投喂的旧挂件要从界面收起");
  assert.match(panel, /String\(item\?\.kind \?\? ""\) === "liked"[\s\S]{0,80}?return true/, "回复后顺手贴的 kind:liked 要保留");
  assert.match(panel, /if \(col\) userCols\.set\(started\.messageId, col\)/, "发出去后得记下这条的挂件落点，不然后来回贴找不到位置");
  // 未读、撤回或已回复后才递的都不画
  assert.match(panel, /const items = message\.readAt && !message\.recalled \? visiblePartnerFeedItems\(message\) : \[\]/);
  assert.match(panel, /formatMessageFeed\(\{ items: visiblePartnerFeedItems\(message\) \}\)/);
  assert.match(panel, /feed\.className = "message-feed from-partner"/);
  // 只读展示，不挂右键菜单（那是用户投 ta 那份才有的）
  assert.doesNotMatch(panel, /bindPartnerFeed/);
  // 轮询发现新投喂时只补那一处
  assert.match(panel, /function syncPartnerFeed\(message\)/);
  assert.match(panel, /for \(const m of currentMessages\) syncPartnerFeed\(m\)/);
  assert.match(panel, /partnerFeedNodes\.clear\(\)/);
});

test("伙伴投喂：后端也卡已读、卡一天两次、走信号不走定时", () => {
  assert.match(app, /async function runFeedTickInternal\(\)/);
  assert.match(app, /const signal = detectFeedSignal\(\{/);
  assert.match(app, /if \(!target \|\| !isFeedableTarget\(target\) \|\| target\.partnerFeed\?\.items\?\.length\)/);
  assert.match(app, /const gate = gateFeed\(\{/);
  assert.match(app, /store\.patchMessage\(agentId, signal\.messageId, \{ partnerFeed: nextFeed \}\)/);
  assert.match(app, /runProactiveTick\(\)\s*\n\s*\.then\(\(\) => runAwaitingTick\(\)\)\s*\n\s*\.then\(\(\) => runFeedTick\(\)\)/);
  assert.match(app, /feedAssetText\(\{/);
  // 撤回时顺手把挂件摘掉
  assert.match(app, /recallMode: "hard",\s*\n\s*recalledAt: new Date\(\)\.toISOString\(\),\s*\n\s*partnerFeed: null,/);
});

test("伙伴投喂：撤回的 message 不进模型上下文", () => {
  assert.match(app, /recalled: true,\s*\n\s*recalledAt: new Date\(\)\.toISOString\(\),\s*\n\s*\/\/ 撤回的消息上不该还挂着她递的小东西\s*\n\s*partnerFeed: null,/);
  const prompt = fs.readFileSync(new URL("../lib/prompt.js", import.meta.url), "utf8");
  assert.match(prompt, /replyTimes\.some\(\(replyAt\) => replyAt <= fedAt\)/, "回复早于投喂时，模型上下文也不能把它说成没接话");
  assert.match(prompt, /const feedLines = row\.recalled \? \[\] : \[/, "撤回的消息不进模型上下文");
  // 顺手点一下（回话时贴的那一下）按它自己的说法注入，不套「没有要接话」那句。
  assert.match(prompt, /顺手点了一下/);
  assert.match(prompt, /String\(item\?\.kind \?\? ""\) === "liked"/, "两种投喂在上下文里分开说");
});

test("伙伴投喂：不是设置项，后端不再读旧开关", () => {
  // 2026-11-29 撤销：投喂是伙伴自己的动作，跟发表情、主动开口一样，不由她勾选。
  assert.doesNotMatch(settings, /id="partner-feed-card"/);
  assert.doesNotMatch(settings, /settings\/partner-feed/);
  assert.doesNotMatch(app, /settings\/partner-feed/);
  // 后端两处短路都拆了：巡检与回话时顺手点一下都不再读旧字段。
  assert.doesNotMatch(app, /settings\.partnerFeedEnabled === false/);
  assert.doesNotMatch(app, /getPartnerSettings\(agentId\)\.partnerFeedEnabled/);
  // 字段名还留在设置白名单里：旧账残留的那个键不该把整次保存打成非法。
  assert.match(app, /"partnerFeedEnabled"/);
});

test("伙伴列表支持拖动排序，并通过后端持久化", () => {
  assert.match(app, /app\.post\("\/partner-order"/);
  assert.match(app, /store\.setPartnerOrder\(ids\)/);
  assert.match(app, /const rank = new Map\(store\.partnerOrder\(\)/);
  assert.match(panel, /li\.draggable = true/);
  assert.match(panel, /api\("POST", "partner-order", \{ ids: partners\.map/);
  assert.match(panel, /addEventListener\("drop", async/);
  assert.match(panel, /setDragImage\(ghost/);
  assert.match(panel, /li\.style\.opacity = "0\.04"/);
  assert.match(panel, /dragOriginIds/);
  assert.match(panel, /insertBefore\(draggedPartnerNode/);
  assert.match(panel, /orderRevision !== partnerOrderRevision \|\| draggedPartnerId \|\| orderSavePending/, "旧轮询结果不能覆盖拖动期间或刚保存的顺序");
  assert.match(panel, /partnerOrderRevision \+= 1;[\s\S]*?orderSavePending = true;/, "排序提交期间锁住旧列表回包");
  assert.doesNotMatch(panel, /suppressPartnerClick/, "拖完不能靠下一次点击清掉残留拦截状态");
  assert.match(navigation, /item\.draggable = true/);
  assert.match(navigation, /api\("partner-order", "POST", \{ ids: partners\.map/);
  assert.match(navigation, /setDragImage\(ghost/);
  assert.match(navigation, /item\.style\.opacity = "0\.04"/);
  assert.match(navigation, /insertBefore\(draggedPartnerNode/);
  assert.match(navigation, /orderRevision !== partnerOrderRevision \|\| draggedPartnerId \|\| orderSavePending/, "旧轮询结果不能覆盖拖动期间或刚保存的顺序");
  assert.match(navigation, /partnerOrderRevision \+= 1;[\s\S]*?orderSavePending = true;/, "排序提交期间锁住旧列表回包");
  assert.doesNotMatch(navigation, /suppressPartnerClick/, "拖完不能靠下一次点击清掉残留拦截状态");
});

test("表情包先放进待发送区，与文字共用一条发送链", () => {
  assert.match(panel, /function selectSticker\(row\) \{[\s\S]*?pendingSticker =/);
  assert.doesNotMatch(panel, /let stickerBusy =/);
  assert.match(panel, /const sticker = pendingSticker;/);
  assert.match(panel, /\.\.\.\(sticker \? \{ stickerId: sticker\.id \} : \{\}\)/);
  assert.match(panel, /if \(pendingSticker === sticker\) clearPendingSticker\(\);/);
  assert.match(panel, /for \(const optimisticRow of optimisticRows\) optimisticRow\.remove\(\)/);
  assert.match(panel, /if \(!manageMode\) selectSticker\(row\)/);
});

test("聊天流打开到底部、上翻后可一键回到底部", () => {
  assert.match(panel, /id="jump-bottom"[^>]*title="回到底部"/, "要有明确的回到底部入口");
  assert.match(panel, /function isAtBottom\(\)/, "要能判断当前是否已经在底部");
  assert.match(panel, /const shouldShow = el\.stream\.scrollHeight > el\.stream\.clientHeight && !isAtBottom\(\)/, "只在确实离开底部时显示按钮");
  assert.match(panel, /el\.jumpBottom\.addEventListener\("click"[\s\S]*?scrollDown\(true\)/, "点击后直接回到底部");
  assert.match(panel, /el\.stream\.addEventListener\("wheel"[\s\S]*?event\.deltaY > 0 && isAtBottom\(\)[\s\S]*?playBottomFeedback\(event\.deltaY\)/, "到底后继续向下滚轮要触发反馈");
  assert.match(panel, /const maxPull = Math\.max\(1, Math\.round\(el\.stream\.clientHeight \/ 3\)\)/, "底部拉伸上限跟随聊天区域高度的三分之一");
  assert.match(panel, /Math\.min\(maxPull[\s\S]*?bottomPull/, "连续向下滚轮会累积底部拉伸且有上限");
  assert.match(panelCss, /\.stream::after \{[^}]*height: var\(--bottom-pull, 0px\)/, "到底反馈靠末尾占位长高，不挪滚动容器");
  assert.doesNotMatch(panelCss, /\.stream\.bottom-feedback \{[^}]*transform: translateY/, "滚动容器本身不再位移，滚动条才不会跟着往上跑");
  assert.match(panel, /el\.stream\.scrollTop = el\.stream\.scrollHeight/, "占位变长后把滚动位置贴到底");
  assert.match(panelCss, /\.stream::after \{ transition: none; \}/, "减少动态效果时不强行拉伸");
  assert.match(panel, /const stickToBottom = isAtBottom\(\)/, "增量消息先记住用户是否在底部");
  assert.match(panel, /autoScrollAllowed = stickToBottom/, "用户上翻时不被新消息拽回去");
  assert.match(panel, /async function stickerBubble\([\s\S]*?img\.classList\.remove\("loading"\);\s*\/\/ 表情包是异步插入的：[\s\S]*?scrollDown\(\);/, "异步表情包加载后仍会补到底部定位");
  assert.match(panelCss, /\.jump-bottom \{[\s\S]*?position: absolute;[\s\S]*?border-radius: 50%;/, "按钮是聊天区里的轻量悬浮圆按钮");
  assert.match(panel, /<div class="composer-row"[^>]*>[\s\S]*?<button class="jump-bottom" id="jump-bottom"[\s\S]*?<\/button>[\s\S]*?<button class="emoji-btn image-btn"/, "回到底部按钮要锚定输入行，随输入框增高一起上移");
  assert.match(panelCss, /\.composer-row \{[^}]*position: relative;/s, "输入行提供回到底部按钮的定位基准");
  assert.match(panelCss, /\.jump-bottom \{[\s\S]*?bottom: calc\(100% \+ 24px \+ var\(--jump-lift, 0px\)\);/, "回到底部按钮悬浮在输入行上方，不再固定在聊天区底部");
});

test("回复只有一条路能画：正在演的那轮归演出，剩下的归轮询", () => {
  assert.match(app, /replyMessageId: turn\.replyMessageId \?\? null/);
  assert.match(panel, /async function appendNewOnce\(agentId, viewSeq\)/);
  assert.match(panel, /if \(paintedWithAvatars !== showMessageAvatars\)/);
  assert.match(panel, /seenIds\.has\(m\.id\)/);
  assert.match(panel, /generation !== renderGeneration/);
  // 面对面那轮（后端给了 turnId）由 playLiveTurn 按读写节奏一条条摆出来，
  // 轮询见着它在演就绕开；她切走或换了伙伴就停，不往别人的窗口里塞气泡。
  assert.match(panel, /if \(started\.turnId\) void playLiveTurn\(agentId, turnSeq, started, tickEl\);/);
  assert.match(panel, /async function playLiveTurn\(agentId, viewSeq, started, tickEl\)/);
  assert.match(panel, /const state = await api\("GET", `turns\/\$\{encodeURIComponent\(started\.turnId\)\}`\)/);
  assert.match(panel, /await sleep\(Math\.max\(120, Number\(item\.gapMs\) \|\| 700\)\)/);
  assert.match(panel, /renderMessage\(payload\.message, \{[\s\S]*?assistantPieces: \[item\.text\][\s\S]*?bindAssistantActions: index === payload\.items\.length - 1/);
  assert.match(panel, /const liveSkipRepliedTo = new Set\(\)/);
  assert.match(panel, /liveSkipRepliedTo\.has\(m\.repliedTo\)\) continue;/);
  assert.match(panel, /liveSkipRepliedTo\.delete\(repliedTo\)/);
  assert.match(panel, /if \(payload\.replyMessageId\) seenIds\.add\(payload\.replyMessageId\)/);
  // 等待态不能跑到新消息头上去：三个点靠 raise 挪到末尾，桌角那杯本来就不在流里
  assert.match(panel, /dots\?\.raise\?\.\(\);/);
  assert.match(panel, /raise\(\) \{ el\.stream\.appendChild\(row\); \}/);
  assert.match(panel, /const alive = \(\) => current === agentId && viewSeq === threadViewSeq/);
});

test("同一句话不会被画成两个气泡：每片气泡只画一次", () => {
  // 每条消息记下「哪几片已经在屏上」：两条路（逐段显现、实时演出）撞上时，谁来画都只画缺的那片。
  assert.match(panel, /const drawnPieces = new Map\(\)/);
  assert.match(panel, /function drawnPiecesFor\(messageId\)/);
  assert.match(panel, /if \(index >= 0 && drawn\.has\(index\)\) continue;/);
  assert.match(panel, /if \(index >= 0\) drawn\.add\(index\);/);
  // 屏幕清空（整段重画）时这本账得跟着清：不然重画之后会把该画的片漏掉。
  assert.match(panel, /el\.stream\.innerHTML = "";[\s\S]*?drawnPieces\.clear\(\);/);
  // 两条逐片画的路都要报出自己画的是第几片。
  assert.match(panel, /renderMessage\(payload\.message, \{[\s\S]*?pieceIndex: index,[\s\S]*?assistantPieces: \[item\.text\]/);
  assert.match(panel, /renderMessage\(m, \{[\s\S]*?pieceIndex: index,[\s\S]*?assistantPieces: \[m\.bubbles\[index\]\]/);
  // 按文字画的那一条也照记语音状态：否则下一轮会误判「语音变了」而整段重画，
  // 整段重画撞上正在演的那一趟，同一句就被画成两泡（2026-11-01 实机）。
  assert.match(panel, /if \(m\.voice\) \{\s*voiceStates\.set\(m\.id, voiceStateKey\(m\)\);/);
  assert.doesNotMatch(panel, /if \(m\.voice && !Array\.isArray\(opts\.assistantPieces\)\)/, "按文字画的那一条也得记语音状态");
  // 实时演出发现屏幕被整段重画过就收手：别再往上面补泡。
  assert.match(panel, /const generation = renderGeneration;/);
  assert.match(panel, /const alive = \(\) => current === agentId && viewSeq === threadViewSeq && generation === renderGeneration;/);
  assert.match(panel, /generation !== renderGeneration && !hasVoiceBubble\(payload\.message\)/);
});

test("茶话会在场心跳不被取数轮询冒充", () => {
  assert.match(panel, /async function loadPartners\(\)\s*\{[\s\S]*?api\("GET", "partners"\)/);
  assert.doesNotMatch(app, /app\.get\("\/partners"[\s\S]{0,500}panelSeenAt = Date\.now\(\)/);
  assert.match(app, /app\.post\("\/presence"/);
  assert.match(panel, /document\.hasFocus\(\)/);
  assert.match(panel, /postPresence\(false\)/);
  assert.match(panel, /presenceToken/);
  assert.match(panel, /presenceSeq\+\+/);
  assert.match(panel, /window\.addEventListener\("blur", stopPresence\)/);
  assert.match(panel, /window\.addEventListener\("pagehide", stopPresence\)/);
});

test("聊天头部不暴露人格读取来源", () => {
  assert.doesNotMatch(panel, /人格读于|人格没读到|chat-meta/, "人格读取状态属于内部信息，不放在聊天现场");
  assert.doesNotMatch(panelCss, /\.chat-head \.meta/, "移除对应的无意义占位样式");
});

test("消息操作与投喂入口分开：操作悬停，投喂右键", () => {
  assert.match(panel, /event\.preventDefault\(\);[\s\S]{0,220}?openMessageFeed\(row, message, agentId, row\.__feedText, img\)/, "右键伙伴消息只打开投喂浮层（带图时多挂一排图片动件）");
  assert.match(panel, /const FEED_FOODS = \[/);
  assert.match(panel, /const FEED_MOODS = \[/);
  assert.match(panel, /const FEED_EMOJIS = \[\.\.\.FEED_FOODS, \.\.\.FEED_MOODS\]\.map\(\(row\) => row\.emoji\)/);
  assert.match(panel, /messageFeedMenu\.className = "message-feed-menu"/);
  assert.match(panel, /messageFeedMenu\.append\(groupLabel, emojiRow\)/, "投喂、心情、轻踩分成三排");
  assert.match(panel, /messageFeedMenu\.append\(divider, actionRow\)/, "消息操作放在最后");
  assert.match(panel, /menuActionButton\("复制"/);
  assert.match(panel, /menuActionButton\("引用"/);
  assert.match(panel, /menuActionButton\("收藏"/);
  assert.match(panel, /thread\/\$\{encodeURIComponent\(agentId\)\}\/feed\/\$\{encodeURIComponent\(messageId\)\}/, "投喂走独立消息接口");
  assert.match(panel, /thread\/\$\{encodeURIComponent\(agentId\)\}\/favorite\/\$\{encodeURIComponent\(messageId\)\}/, "收藏走独立消息接口");
  assert.match(panel, /renderMessageFeed\(lastRow\.querySelector\("\.msg-col"\), m\)/, "投喂挂在原消息下面");
  assert.match(panel, /pendingQuote: document\.getElementById\("pending-quote"\)/);
  assert.match(panel, /function quoteMessage\(message, selectedText = ""\)/);
  assert.match(panel, /showPendingQuote\(\{ messageId: message\.id, text/);
  // 引的是自制表情（2026-12-14 她截图）：内部哨兵串不能当头字摆出来，得换成一句人话 + 那张图。
  // 关键是它可能在那条消息的分段气泡里，不在整条正文上——传进来的 selectedText 就是那一段。
  assert.match(panel, /if \(stickerIdOf\(picked\)\) return "\[表情包\]"/, "分段气泡里的表情也不露哨兵串");
  assert.match(panel, /if \(stickerIdOf\(raw\)\) return picked \|\| "\[表情包\]"/, "整条正文就是表情时同理");
  assert.match(panel, /const quoteStickerId = stickerIdOf\(String\(selectedText \?\? ""\)\) \|\| stickerIdOf\(String\(message\?\.text \?\? ""\)\)/, "引用表情要认出那一片里的图");
  assert.match(panel, /loadStickerImage\(quoteStickerId, \{ agentId: current \}\)/, "引用条读原图，GIF 才会动（缩略图是静态 PNG）");
  assert.match(panelCss, /\.pending-quote-thumb \{/, "缩略图有自己的样式");
  // 只摆图时居中、不写「表情包」三个字（2026-12-14 她要的）。
  assert.match(panel, /classList\.toggle\("is-sticker", Boolean\(quoteStickerId\)\)/);
  assert.match(panelCss, /\.pending-quote-body\.is-sticker \{ justify-content: center; \}/);
  assert.match(panelCss, /\.pending-quote-body\.is-sticker > span \{ display: none; \}/);
  // 引用条、待发图片/表情包展开时「回到底部」不藏，抬到那几块上面（2026-12-14 晚她要的：圆钮得在、得能点）。
  assert.match(panel, /el\.jumpBottom\.style\.setProperty\("--jump-lift"/);
  assert.match(panel, /jumpLiftObserver\.observe\(el\.pendingQuote\)/);
  assert.match(panel, /jumpLiftObserver\.observe\(el\.pendingImage\)/);
  assert.match(panel, /jumpLiftObserver\.observe\(el\.pendingSticker\)/);
  assert.match(panel, /jumpLiftObserver\.observe\(el\.musicStage\)/);
  assert.match(panel, /for \(const panel of \[el\.pendingQuote, el\.pendingImage, el\.pendingSticker\]\)/, "待发图片与待发表情包也要参与抬升");
  assert.doesNotMatch(panel, /quoteHidesJump/, "引用条不再把按钮藏掉");
  assert.match(panel, /el\.jumpBottom\.hidden = !shouldShow;/);
  assert.doesNotMatch(panel, /el\.input\.value = existing \? `\$\{quote\}/, "引用不能把原文塞进输入框");
  assert.match(panel, /bindMessageFeed\(rendered\.row, m, current, piece\)/, "每个伙伴气泡都要绑定具体引用文本");
  assert.match(panel, /favorites-view/);
  assert.match(panel, /GET", "favorites"/);
  assert.match(app, /app\.get\("\/favorites"/);
  assert.match(app, /app\.get\("\/favorites\/:favoriteId\/voice"/);
  assert.match(panel, /pointerenter/);
  assert.match(panel, /撤回消息/);
  assert.match(panel, /重新生成/);
  assert.match(panel, /调整这条回复/);
  assert.match(panel, /function placeMessageActions\([\s\S]*?getBoundingClientRect\(\)[\s\S]*?messageActions\.style\.left/);
  assert.match(panel, /row\.classList\.add\("actions-open"\)/, "悬停中的消息要有轻微反馈");
  assert.match(panel, /actionRow\?\.classList\.remove\("actions-open"\)/, "收起来要还原");
  assert.match(panel, /event\.key === "Escape"/);
  assert.match(panel, /isLatestUserMessage\(m\).*bindMessageActions\(row, m\)/s, "撤回入口只挂最新一条用户消息");
  assert.match(panel, /function isLatestUserMessage\(message, agentId = current\)/);
  assert.match(panel, /function isLatestAssistantMessage\(message, agentId = current\)/);
  assert.match(panel, /messageRefineEnabled && isLatestAssistantMessage\(message, agentId\)/, "修整与删除入口只给最后一条伙伴回复");
  assert.match(panel, /actionButton\("删除这条回复", "删除", icon\.trash/);
  assert.match(panel, /actionButton\("删除这条戳一戳", "删除", icon\.trash/, "戳一戳也要能删");
  assert.match(panel, /isPoke && message\.role === "assistant"/, "戳一戳只给删除，不给重新生成和调整");
  assert.match(panel, /if \(m\.role === "assistant"\) bindMessageActions\(row, m\)/, "动作行也要能长出操作条");
  assert.match(panel, /戳一戳不进 ta 的记忆/, "删戳的确认窗要说清不碰记忆");
  assert.match(panel, /回复当天的日账也会整份清掉，再从剩余聊天重建，重建失败时会暂时缺这一天的日账/, "回复删除要披露整日日账重建及失败后的缺口");
  assert.match(app, /store\.removeActionMessage\(agentId, messageId\)/, "戳一戳走轻量删除，不碰摘要与日账");
  assert.match(panel, /async function deleteAssistantMessage\([\s\S]*?message-delete-copy[\s\S]*?全部气泡[\s\S]*?话题本里由多条消息综合提炼的主题可能仍留有概括[\s\S]*?回到未读状态，ta 会在正常节奏里重新看到你的话/);
  assert.match(panelCss, /\.msg-actions button\.danger[\s\S]*?\.message-editor-delete[\s\S]*?\.message-delete-copy/s);
  assert.match(panel, /thread\/\$\{encodeURIComponent\(agentId\)\}\/refine\/\$\{encodeURIComponent\(messageId\)\}/, "删除按钮走后端硬删除路由");
  assert.match(app, /app\.delete\("\/thread\/:agentId\/refine\/:messageId"/);
  assert.match(app, /store\.removeAssistantReply\(agentId, messageId\)/, "回复归属由存储层统一判断，避免调用方给主动消息误绑原话");
  assert.match(app, /new Set\(\["pending", "generating"\]\)/, "完成回合 ready 不该锁住删除入口");
  const deleteStart = app.indexOf('app.delete("/thread/:agentId/refine/:messageId"');
  const deleteEnd = app.indexOf('app.post("/thread/:agentId/retract/:messageId"', deleteStart);
  assert.ok(deleteStart >= 0 && deleteEnd > deleteStart);
  assert.doesNotMatch(app.slice(deleteStart, deleteEnd), /composeReply\(|deliverScheduledReply\(/, "删完不当场生成，只按正常节奏排一次");
  assert.match(app.slice(deleteStart, deleteEnd), /scheduleReply\(agentId, \{ plan, messageId: result\.repliedTo \}\)/, "退回未读后照正常节奏重新看到");
  assert.match(app, /hasUnseenUserMessage\(store\.getThread\(agentId\)\.messages\)/, "她的话还没被看到时先读掉再让路");
  assert.match(app, /proactive\.saw-user/, "读到她的未读要留个记录");
  assert.match(app.slice(deleteStart, deleteEnd), /voiceCleanupFailed: result\.voiceCleanupFailed/, "语音文件清理状态必须传到前端显示");
  assert.match(app.slice(deleteStart, deleteEnd), /voiceCleanupFailed/, "语音文件确实删不掉时不能假装没有残留");
  assert.match(panel, /result\.voiceCleanupFailed \? "回复已删除，但关联语音文件暂未清理/);
  assert.match(panel, /result\.voiceCleanupFailed \? "回复已删除，但语音文件暂未清理，且聊天窗口刷新失败/);
  assert.match(app.slice(deleteStart, deleteEnd), /removeTopicAngleByMessage/, "话题延伸里留存的回复短句也要一起剪掉");
  assert.match(app, /markTopicUsed\(store\.getTopicBook\(agentId\), topic\.id, new Date\(\), \{ angle: text, messageId: stored\.id \}\)/, "新写的话题延伸必须绑定产生它的回复编号");
  assert.match(app, /message\.role !== "assistant"/);
  assert.match(panel, /lastRow && opts\.bindAssistantActions !== false[\s\S]*isLatestAssistantMessage\(m\)/, "历史伙伴回复不挂修整入口");
  assert.match(panel, /thread\/\$\{encodeURIComponent\(agentId\)\}\/refine\/\$\{encodeURIComponent\(messageId\)\}\/regenerate/);
  assert.match(panel, /thread\/\$\{encodeURIComponent\(agentId\)\}\/refine\/\$\{encodeURIComponent\(message\.id\)\}\/edit/);
  assert.match(panelCss, /\.msg-actions\[hidden\] \{ display: none; \}/);
  assert.match(panelCss, /\.msg-actions \{[^}]*position: fixed;/s);
  assert.match(panelCss, /\.row\.actions-open \.bubble \{/);
  assert.match(settings, /id="msg-refine-switch"/);
  assert.match(settings, /重新生成、调整或删除最新一轮回复/);
  assert.match(settings, /messageRefine/);
  assert.match(app, /messageRefine: Boolean\(globalSettings\.messageRefine\)/);
  assert.match(app, /lastAssistant\?\.id !== messageId[\s\S]*只能调整最后一条伙伴回复/, "后端也要挡住旧回复编辑");
});

test("伙伴戳一戳删除跟随修正开关，关闭时也收起已打开的菜单", () => {
  const start = panel.indexOf("    function openMessageActions(");
  const end = panel.indexOf("    function bindMessageActions(", start);
  assert.ok(start >= 0 && end > start);
  const menu = {
    hidden: true, style: {}, buttons: [],
    replaceChildren() { this.buttons = []; },
    appendChild(button) { this.buttons.push(button); },
    append(...buttons) { this.buttons.push(...buttons); },
  };
  const makeRow = () => ({ classList: { add() {}, remove() {} } });
  const controls = new Function("messageActions", `
    let current = "partner", threadViewSeq = 1, messageRefineEnabled = false;
    let actionRow = null, actionMessage = null;
    function keepActions() {}
    function closeMessageActions() { messageActions.hidden = true; actionRow = null; actionMessage = null; }
    function placeMessageActions() {}
    function isLatestAssistantMessage(message) { return message.latest === true; }
    function actionButton(title, label) { return { title, label, classList: { add() {} } }; }
    ${panel.slice(start, end)}
    return { open: openMessageActions, setEnabled(value) { messageRefineEnabled = value; } };
  `)(menu);
  for (const kind of ["poke", "action"]) {
    const row = makeRow();
    const message = { id: kind, kind, role: "assistant", latest: false };
    controls.setEnabled(false);
    controls.open(row, message);
    assert.equal(menu.hidden, true, `${kind} 关着时没有删除菜单`);
    controls.setEnabled(true);
    controls.open(row, message);
    assert.equal(menu.hidden, false);
    assert.deepEqual(menu.buttons.map((button) => button.label), ["删除"], "历史戳也可删，但不提供编辑和重新生成");
    controls.setEnabled(false);
    controls.open(row, message);
    assert.equal(menu.hidden, true, "同一行已打开的旧菜单也要收掉");
  }
  controls.open(makeRow(), { id: "mine", kind: "action", role: "user" });
  assert.equal(menu.hidden, false, "用户撤回不受修正伙伴开关影响");
  assert.deepEqual(menu.buttons.map((button) => button.label), ["撤回消息"]);
  controls.open(makeRow(), { id: "reply", role: "assistant", latest: true });
  assert.equal(menu.hidden, true, "普通伙伴回复关着时也无菜单");
  controls.setEnabled(true);
  controls.open(makeRow(), { id: "old-reply", role: "assistant", latest: false });
  assert.equal(menu.hidden, true, "普通旧回复仍不提供修正");
  controls.open(makeRow(), { id: "reply", role: "assistant", latest: true });
  assert.deepEqual(menu.buttons.map((button) => button.label), ["重新生成", "编辑", "删除"]);
  assert.match(panel, /messageRefineEnabled = Boolean\(data\.messageRefine\);\s*if \(!messageRefineEnabled && actionMessage\?\.role === "assistant"\) closeMessageActions\(\);/, "设置轮询关闭开关时立即收旧菜单");
});

test("删除确认入口和后台都遵守修正开关", async () => {
  const start = panel.indexOf("    async function deleteAssistantMessage(");
  const end = panel.indexOf("    function openMessageEditor(", start);
  assert.ok(start >= 0 && end > start);
  let status = "";
  const remove = new Function("setStatus", `
    const current = "partner", threadViewSeq = 1, messageRefineEnabled = false;
    function closeMessageActions() {}
    ${panel.slice(start, end)}
    return deleteAssistantMessage;
  `)((text) => { status = text; });
  await remove("partner", "poke");
  assert.match(status, /修正伙伴回复/, "关闭时直接停下，不创建确认窗或发送删除请求");
  const startRoute = app.indexOf('app.delete("/thread/:agentId/refine/:messageId"');
  const endRoute = app.indexOf('app.post("/thread/:agentId/retract/:messageId"', startRoute);
  assert.ok(startRoute >= 0 && endRoute > startRoute);
  const route = app.slice(startRoute, endRoute);
  assert.match(route, /if \(!store\.getGlobalSettings\(\)\.messageRefine\)/);
  assert.match(panel.slice(start, end), /message-editor-delete"\)\.addEventListener\("click", async \(event\) => \{\s*if \(!messageRefineEnabled\)/, "确认窗已打开后关闭开关，确认按钮也不能发删除请求");
  assert.ok(route.indexOf("if (!store.getGlobalSettings().messageRefine)") < route.indexOf("store.removeActionMessage"), "后台开关校验必须先于删除动作");
});

test("表情包导入：点击添加后立即进入导入页，来源读不到要讲明白并给重试", () => {
  assert.match(panel, /async function openStickerImport\(\)\s*\{[\s\S]*?el\.stickerImport\.hidden = false;/);
  assert.match(panel, /el\.stickerSourceGrid\.appendChild\(note\)/);
  assert.match(panel, /sourceProblemText\(\)/);
  assert.match(panel, /el\.stickerImportRetry\.hidden = false;/);
  assert.doesNotMatch(panel, /请确认表情包插件已启动/, "别再把锅甩给「插件没启动」，快照不在跟插件开着没是两回事");
  assert.doesNotMatch(panel, /el\.stickerTab\.hidden/, "来源没了也不能把整个表情包栏藏掉");
});

test("认识 ta：场景建议沿用页面按钮语言，保存回执不完整时不冒进", () => {
  assert.match(panel, /obNode\("button", "ob-suggest"/);
  assert.match(panel, /给我几个具体场景/);
  assert.doesNotMatch(panel, /想不到？给我几个方向/);
  assert.match(panel, /obNode\("strong", "ob-custom-title", "写一点只属于 ta 的东西"/);
  assert.match(panel, /suggest\.setAttribute\("aria-busy"/);
  assert.match(panel, /Array\.isArray\(draft\.selected\) \? draft\.selected : \[\]/);
  assert.match(panel, /if \(!result\?\.recognition\) throw new Error/);
  assert.match(panel, /下面是设想的情境，不是真实经历过的事/);
  assert.match(panel, /ob-suggestion-reaction/);
  assert.ok(panel.indexOf('obNode("button", "ob-suggest"') < panel.indexOf('const text = document.createElement("textarea")'), "场景建议要出现在输入框之前");
  assert.match(panelCss, /\.ob-suggestions \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/s);
  assert.match(panelCss, /\.ob-suggestion:hover \{[^}]*transform: translateY\(-1px\)/s);
});

test("输入框：空着就一行，写多了自己长，长到头就在框里滚", () => {
  assert.match(panel, /<textarea id="input" rows="1" placeholder="说点什么…"/, "提示语别长到自己换行");
  assert.match(panel, /<textarea id="input"[^>]*maxlength="12000"/, "前端输入框也要有长度提示");
  assert.match(panel, /title="Enter 发送，Shift\+Enter 换行"/, "Enter 的说明挪到悬停提示上");
  assert.match(panelCss, /textarea \{[^}]*min-height: 42px;/s, "空着也要有稳定的单行底高");
  assert.match(panelCss, /textarea \{[^}]*padding: 8px 12px;[^}]*line-height: 24px;/s, "单行提示和光标要在输入框视觉中线附近");
  assert.match(panelCss, /textarea\.is-multiline \{ padding: 8px 12px; line-height: 1\.5; \}/, "多行输入恢复正常的上边距");
  assert.match(panel, /classList\.toggle\("is-multiline", el\.input\.value\.includes\("\\n"\)\)/, "输入行数变化时切换对应排版");
  assert.match(panelCss, /textarea \{[^}]*max-height: 88px;/s, "封顶以后框里滚，不把输入区抻大");
  assert.match(panelCss, /\.composer-row \{[^}]*align-items: center;[^}]*\}/s, "发送按钮要在输入框旁垂直居中");
  assert.match(panelCss, /button\.send \{[^}]*width: 38px;[^}]*height: 38px;[^}]*border-radius: var\(--r-sm\);/s, "发送按钮要和左侧工具按钮统一成精致的小方件");
  assert.match(panel, /class="send-icon"[\s\S]*class="send-confirm"/, "发送按钮要有发送与已送达两种图标状态");
  assert.match(panel, /function autosizeInput\(\)/, "长高这套只写一处");
  assert.match(panel, /el\.input\.addEventListener\("input", \(\) => \{[\s\S]{0,220}?autosizeInput\(\);/, "输入时要继续自动调整高度并记录代次");
  assert.doesNotMatch(panel, /Math\.min\(120,/, "上限交给 CSS，别在 JS 里再写一份数字");
});

test("首次打开及宿主窗口尺寸恢复后重新测量输入框", () => {
  assert.match(panel, /function settleComposerAfterLayout\(\) \{\s*requestAnimationFrame\(\(\) => requestAnimationFrame\(autosizeInput\)\);\s*\}\s*window\.addEventListener\("load", settleComposerAfterLayout, \{ once: true \}\);\s*window\.addEventListener\("resize", settleComposerAfterLayout\);/);
});

test("聊天入口拒绝超长消息和非法伙伴 ID", () => {
  assert.match(app, /code: "INVALID_PARTNER_ID", message: "伙伴 ID 不合法"/);
  assert.match(app, /text\.length > 12000/);
  assert.match(app, /code: "MESSAGE_TOO_LONG"/);
  assert.match(app, /\}, 413\)/);
});

test("设置接口只接受用户设置字段", () => {
  assert.match(app, /app\.use\("\*", async \(c, next\) =>/);
  assert.match(app, /INVALID_PARTNER_ID/);
  assert.match(app, /const GLOBAL_SETTING_KEYS = new Set\(\[/);
  const partnerKeys = app.match(/const PARTNER_SETTING_KEYS = new Set\(\[([^\]]*)\]\)/)?.[1] ?? "";
  assert.match(partnerKeys, /"videoSharingEnabled"/);
  assert.match(partnerKeys, /"lifeCityCode"|\.\.\.PARTNER_CITY_KEYS/);
  assert.match(app, /code = "UNKNOWN_SETTING"/);
  assert.match(app, /pickSettingsPatch\(body, PARTNER_SETTING_KEYS, "伙伴设置"\)/);
  assert.doesNotMatch(app, /function normalizePartnerSettingsPatch\(body\) \{\n\s*const patch = \{ \.\.\.\(body/);
});

test("输入提示：浮在输入框上方并自动收起，颜色跟背景适配但和发送按钮错开", () => {
  assert.match(panel, /<div class="status-line" id="status" role="status" aria-live="polite"><\/div>/);
  assert.match(panel, /<div class="pending-quote" id="pending-quote" hidden>/);
  // 2026-11-01：这一行多了 id，长文换排要按整行宽度量（composer-row 是量宽度的锚点）。
  assert.match(panel, /<div class="composer-row" id="composer-row">/);
  assert.match(panel, /function setStatus\(text\) \{[\s\S]*?setTimeout\(\(\) => \{[\s\S]*?3200/);
  assert.match(panelCss, /\.status-line \{[\s\S]*?position: absolute;[\s\S]*?left: 50%;[\s\S]*?bottom: calc\(100% - 2px\);[\s\S]*?transform: translateX\(-50%\);/);
  assert.doesNotMatch(panelCss, /\.status-line::after/, "提示就是干净的气泡，不画弹出尖角");
  assert.match(panel, /--status-bg/);
  assert.match(panel, /theme\.noticeBackground/);
});

test("发送时间：气泡保留悬停精确时间，长间隔在消息流中显示刻度", () => {
  assert.match(panel, /function bubbleTimeText\(at\)/, "时间要按今天 / 昨天 / 更早分档说");
  assert.match(panel, /sameDay\(d, new Date\(now\.getTime\(\) - 86400000\)\)/, "昨天得认出来");
  assert.match(panel, /function messageTime\(at\)/);
  assert.match(panel, /function timeDividerText\(at\)/);
  assert.match(panel, /const TIME_DIVIDER_GAP_MS = 10 \* 60 \* 1000/);
  assert.match(panel, /let lastRenderedConversationAt = null/);
  assert.match(panel, /parsedAt - lastRenderedConversationAt >= TIME_DIVIDER_GAP_MS/);
  assert.match(panelCss, /\.time-divider::before,[\s\S]*?background: var\(--line-soft\)/, "时间刻度用极浅实线，不用虚框");
  assert.match(panel, /line\.className = "msg-line"/, "时间跟气泡并排站一层");
  assert.match(panel, /line\.append\(b, time\)/, "时间贴在气泡外侧，不叠在别的消息上");
  assert.match(panel, /bubble\("user", isBareImageMarker\(m\.text\) \? "" : m\.text, null, m\.at\)/, "画历史消息时把 at 递进去");
  assert.match(panel, /bubble\("assistant", piece, null, m\.at\)/);
  assert.match(panelCss, /\.row:hover \.msg-time \{ opacity: 1; \}/, "平时不显示，hover 才出");
  assert.match(panelCss, /\.msg-time \{[^}]*opacity: 0;/s, "平时是隐的但仍占位，hover 不跳");
  assert.doesNotMatch(panelCss, /@media \(max-width: 600px\)[\s\S]*?\.msg-time \{ display: none; \}/, "窄窗也保留时间，不能整块隐藏");
  assert.match(panelCss, /\.row\.me \.msg-line \{ flex-direction: row-reverse; \}/, "她那条时间在气泡左边");
  assert.match(panelCss, /\.msg-line \{ display: flex; align-items: flex-end;/, "跟气泡底部对齐，不是跟「已读」那行");
  assert.doesNotMatch(panel, /data-time/, "不再用浮层那套");
  assert.doesNotMatch(panelCss, /bottom: calc\(100% \+ 6px\)/, "不再浮在上方挡消息");
});

test("戳一下只留伙伴头像双击入口，自己的头像与按钮都不会触发", () => {
  assert.match(panel, /el\.chatAvatar\.addEventListener\("dblclick",[\s\S]*?doAction\(current\)/);
  assert.match(
    panel,
    /if \(role === "user"\) return messageAvatar\("__user", "我"\);[\s\S]*?box\.classList\.add\("poke-target"\);[\s\S]*?box\.addEventListener\("dblclick",[\s\S]*?doAction\(current\)/,
  );
  assert.doesNotMatch(panel, /btn-actions|poke-back|戳回去|还回去/);
});

test("设置从聊天卡内部打开，不再占一个独立卡片入口", () => {
  assert.match(panel, /id="settings-view"/);
  assert.match(panel, /settings\.html\?embedded=1/);
  assert.match(panel, /chahuahui:close-settings/);
  assert.doesNotMatch(panel, /hana\.cards\.open\("settings"\)/);
  assert.equal(manifest.contributes.cards.some((card) => card.id === "settings"), false);
});

test("设置页跳转认识流程时保留宿主会话，不把 iframe 票据弄丢", () => {
  assert.match(settings, /chahuahui:open-panel-action/);
  assert.match(settings, /window\.parent !== window/);
  assert.match(settings, /appSurfaceSession/);
  assert.match(panel, /event\.data\?\.type !== "chahuahui:open-panel-action"/);
  assert.match(panel, /void obPick\(partner\)/);
});

test("设置页小动作改成好友固定前缀加填空，并随叫法换动作词", () => {
  assert.match(settings, /好友[\s\S]*class="action-emoji"[^>]*>👉[\s\S]*id="action-preview-verb"[\s\S]*>我的/);
  assert.match(settings, /emojiHost[\s\S]*?selectedStyle\?\.emoji/, "填空行前面的表情要跟着叫法换");
  assert.match(settings, /style\.emoji[\s\S]*?style\.label/, "叫法胶囊各自带自己的表情");
  assert.match(app, /emoji: s\.emoji/, "叫法表要把 emoji 传给设置页");
  assert.match(app, /actionStyles: ACTION_STYLES\.map/, "聊天窗的表情要跟叫法表同源");
  assert.match(panel, /actionEmoji\.get\(m\.actionId\)/, "聊天窗的动作也要带上自己的表情");
  assert.doesNotMatch(panel, /actionLabel/, "聊天窗不能把「拍一拍」这种叫法当正文");
  assert.match(app, /renderActionLine\(styleId, readMyTemplateEntry\(globalSettings\)\?\.text, partnerName\)/, "伙伴做给她：用她写的那句，「你」就是她");
  assert.match(app, /renderMyActionLine\(styleId, readTemplateEntry\(settings\)\?\.text, partnerName\)/, "她做给伙伴：人称对调，「你」得是她自己，伙伴才是被戳的那个");
  assert.match(app, /iDoIt: renderMyActionLine\(styleId, theirs\?\.text, partnerName\)/, "设置页预览「你做的」也跟着对调");
  assert.match(settings, /myActionTail/);
  assert.match(settings, /maxlength="34"/);
  assert.doesNotMatch(settings, /\{name\}|\{verb\}/);
  assert.match(settings, /selectedStyle\?\.verb/);
  assert.match(settings, /myActionTail: text/);
  assert.match(app, /actionTemplateFromTail/);
  assert.match(app, /actionTailFromTemplate/);
  assert.match(app, /verb: s\.verb/);
});

test("左侧点当前伙伴不重载聊天现场", () => {
  assert.match(panel, /async function openPartner\(agentId\) \{[\s\S]*?if \(current === agentId\) \{[\s\S]*?foldAfterPick\(\);[\s\S]*?return;[\s\S]*?\}[\s\S]*?rememberComposerDraft\(\);/);
  assert.match(panel, /当前伙伴只收起列表，不重拉线程、不清输入框/);
});

test("认识 ta：完成后回到刚认识的伙伴，不被上次伙伴覆盖", () => {
  assert.match(panel, /const preferredPartnerId = obState\.partner\?\.id;[\s\S]*?void bootChat\(preferredPartnerId\)/);
  assert.match(panel, /async function bootChat\(preferredPartnerId = null\)/);
  assert.match(panel, /preferredPartnerId && partners\.some\(\(p\) => p\.id === preferredPartnerId && !obPending\.has\(p\.id\)\)/);
  assert.match(panel, /const preferredPartnerId = obState\.partner\?\.id;[\s\S]*?await bootChat\(preferredPartnerId\)/);
});

test("跟我聊着捏：三条路里的第三条，能聊、能看实时画像、能成型", () => {
  const css = fs.readFileSync(new URL("../ui/assets/panel.css", import.meta.url), "utf8");
  assert.match(panel, /obChooseMode\("talk"\)/);
  assert.match(panel, /const talk = obNode\("button", "ob-pick", "跟我聊着捏"\)/);
  assert.match(panel, /async function obStartTalk\(partner\)/);
  assert.match(panel, /function obRenderTalk\(\)/);
  // 2026-10-08：发送键原来写「说」，一个字孤零零杵在输入框边上，
  // 白底细边又长得跟通栏的「就这样，成型」像兄弟，没有主次。
  assert.match(panel, /const send = obNode\("button", "ob-pick ob-talk-send", obState\.talkSending \? "递过去…" : "递过去"\)/, "发送键改叫「递过去」，别再写「说」");
  assert.doesNotMatch(panel, /obNode\("button", "ob-pick", obState\.talkSending \? "说着…" : "说"\)/, "旧的「说」按钮不许留在原地");
  assert.match(css, /\.ob-talk-send \{[\s\S]{0,240}?background: var\(--send-bg, var\(--primary-ink\)\)/, "发送键要实心深绿，跟白底的成型键分出主次");
  // 三个接口都接上：开一场 / 说一句 / 成型
  assert.match(panel, /co-create\/\$\{encodeURIComponent\(partner\.id\)\}\/open/);
  assert.match(panel, /co-create\/\$\{encodeURIComponent\(partnerId\)\}\/say/);
  assert.match(panel, /co-create\/\$\{encodeURIComponent\(partnerId\)\}\/commit/);
  // 回包带代次：她收了层、或者又说了新的一句，回来的那份不能盖回去
  assert.match(panel, /obState\.talkSeq !== seq/);
  assert.match(panel, /obState\.talkInput = ""/);
  // 草稿全程挂在 obState 上，重建界面不丢
  assert.match(panel, /obState\.talkDraft = data\?\.session\?\.draft/);
  // 定稿那道门跟后端同一把尺：有色配活行为，或者至少一段自画像
  assert.match(panel, /function canCommitTalk\(\)/);
  assert.match(panel, /colors\.length > 0 && live\) \|\| portrait/);
  // 从对谈里点「先放着」是收层，会话留在盘上，下次进来接着聊
  assert.match(panel, /obState\.modeChoice \|\| obState\.running \|\| obState\.loadingDraft \|\| obState\.mode === "talk"/);
  assert.match(panel, /obEl\.back\.textContent = "先放着"/);
  // 对谈那一屏左边聊天右边画像，卡片得宽一点
  assert.match(panel, /classList\.toggle\("ob-card-wide", obState\.mode === "talk"\)/);
  assert.match(css, /grid-template-columns: minmax\(0, 1fr\) minmax\(0, 300px\)/);
  assert.match(css, /\.ob-card-wide/);
});

test("认识 ta：快速路线和认真采访都能进，认真路线支持多选与自由输入", () => {
  assert.match(panel, /先聊个大概/);
  assert.match(panel, /认真认识 ta/);
  assert.match(panel, /recognition\/\$\{encodeURIComponent\(partnerId\)\}\/answer/);
  assert.match(panel, /recognition\/\$\{encodeURIComponent\(partnerId\)\}\/suggestions/);
  assert.match(panel, /给我几个具体场景/);
  assert.doesNotMatch(panel, /想不到？给我几个方向/);
  assert.match(panel, /recognitionSuggestSeq/);
  assert.match(panel, /recognitionSaveSeq/);
  assert.match(panel, /const firstUnanswered = questions\.findIndex\(\(question\) => !recognition\.answers\?\.\[question\.id\]\)/);
  assert.match(panel, /const savedIndex = questions\.findIndex\(\(question\) => question\.id === recognition\.current\)/);
  assert.match(panel, /const draftIndex = questions\.findIndex\(\(question\) => recognition\.answers\?\.\[question\.id\]\?\.draft === true\)/);
  assert.match(panel, /const legacyResumeIndex = savedIndex >= 0/);
  assert.match(panel, /const index = draftIndex >= 0 \? draftIndex : legacyResumeIndex >= 0 \? legacyResumeIndex : firstUnanswered >= 0 \? firstUnanswered : 0/);
  assert.match(panel, /draft\.selected/);
  assert.match(panel, /写一点只属于 ta 的东西/);
  assert.match(panel, /可以补充一点自己的话，也可以留空/);
  assert.match(panel, /下面是设想的情境，不是真实经历过的事/);
  assert.match(panel, /recognitionDraft\.origin = scenarios\.length \? "scenario" : "user"/);
  assert.match(panel, /recognitionDraft\.scenarios = scenarios/);
  assert.match(panel, /一个场景挑一条就行/);
  assert.match(panel, /question\.id === "boundaries"/);
  assert.match(panel, /question\.intent === "avoid"/);
  assert.match(panel, /要避开的方向/);
  assert.match(panel, /ob-suggestion-reaction\$\{selected \? " is-selected" : ""\}/);
  assert.match(app, /app\.get\("\/recognition\/:agentId"/);
  assert.match(app, /app\.post\("\/recognition\/:agentId\/answer"/);
  assert.match(app, /scenarios: body\?\.scenarios/);
  assert.match(
    app,
    /isPaletteDone\(knowing\.palette\)[\s\S]{0,180}?hasPersonality\(knowing\.personality\)[\s\S]{0,120}?knowing\.recognition\?\.status === "complete"/,
    "认真认识完成后不能再被快速路线门禁拦回去",
  );
  assert.match(panel, /新增角色/);
  assert.doesNotMatch(panel, /btn-recognize|chat-recognize/, "聊天栏不放建档入口");
  assert.match(panel, /local-partners/);
  assert.match(settings, /新增茶话会角色/);
  assert.match(settings, /action: "create", value: "1"/);
  assert.match(panel, /launchAction/);
  assert.match(panel, /history\.replaceState/);
  assert.match(panel, /searchParams\.delete\("create"\)/);
  assert.match(panel, /searchParams\.delete\("recognize"\)/);
  assert.match(panel, /searchParams\.delete\("reshape"\)/);
  assert.match(panel, /action\?\.recognize/);
  assert.match(panel, /action\?\.reshape/);
  assert.match(app, /store\.clearPaletteDraft\(agentId\)/);
});

test("没入住的伙伴不被主动联系，也不进后台补全", () => {
  assert.match(app, /if \(!isSettled\(agentId\)\) continue;/, "主动与等回音两条巡逻都要先过入住门禁");
  assert.match(app, /if \(!isSettled\(partner\.id\)\) continue;/, "后台补动作文案、作息、性格草稿也要过入住门禁");
  assert.match(app, /hasPersonality\(knowing\.personality\)/, "已有旧性格档案的伙伴不能被新版采访门禁拦住");
  assert.match(app, /\.filter\(\(row\) => !isSettled\(row\.id\)\)/, "/onboarding 的门禁跟后台用同一把尺");
});

test("设置页完全不展示伙伴爱好", () => {
  const executableSettings = settings.replace(/\/\/.*$/gmu, "");
  assert.doesNotMatch(executableSettings, /爱好|hobbies/, "伙伴爱好只能从聊天里慢慢了解");
  assert.match(app, /app\.get\("\/knowing\/:agentId"/);
  assert.doesNotMatch(app, /return c\.json\(\{[\s\S]{0,1200}hobbies:/, "用户可见的 knowing 回包不能带爱好");
});

test("选模型：没单独指定时跟伙伴在 Hana 里的默认模型，设置页要把实际用的写出来", () => {
  // 2026-09-28：以前没这一档，第二档之后直接退到宿主的“当前焦点模型”，
  // 结果每位伙伴在 Hana 里各配各的，茶话会里却全员同一个模型。
  assert.match(app, /agentRef: await agentDefaultModel\(agentId\)/, "四处定模型都要带伙伴在 Hana 里的默认模型");
  assert.match(app, /ctx\.bus\.request\("agent:profile", \{ agentId, scope: "all" \}\)/, "读伙伴默认模型走宿主正门，不绕沙箱去翻文件");
  assert.match(app, /effectiveModel: choice \? \{ provider: choice\.provider, model: choice\.model, source: choice\.source \}/, "设置页回包要带上实际生效的模型和来源");
  assert.match(settings, /现在实际用 \$\{eff\.model\}/, "设置页要把“实际跟的是谁”写出来，不能继续一片空白");
  assert.match(settings, /跟随 ta 在 Hana 里的模型/, "不单独指定时那句说法也要改对");
});

test("伙伴语音设置分成表达方式与全局朗读模型", () => {
  assert.match(settings, /id="voice-model-host"/, "通用设置要有朗读模型配置入口");
  assert.match(settings, /id="voice-model-test"/, "通用设置要有模型连通测试");
  assert.match(settings, /id="voice-model-test-note"/, "模型测试要有单独的结果提示");
  assert.match(settings, /试听这位伙伴的声音/, "伙伴联系页要有针对当前音色的试听");
  assert.match(settings, /voicePresets = data\.voicePresets/, "朗读模板要从后端读取");
  assert.match(settings, /已保存的朗读模型/, "朗读设置要能选择已保存的条目");
  assert.match(settings, /＋ 新建一条朗读模型/, "朗读设置要能新建条目");
  assert.match(settings, /voice-model-presets/, "新建时要给出开箱模板按钮");
  assert.match(settings, /custom-\$\{Date\.now\(\)/, "新建条目要拿得到自己的编号");
  assert.match(settings, /list\.addEventListener\("change", async/, "切换已保存朗读模型要等保存回包再重画表单");
  assert.match(settings, /保存这条朗读模型/, "新建态和编辑态的保存按钮要分开");
  assert.match(settings, /voiceFormReader/, "测试模型连接要能读还没保存的草稿");
  assert.match(settings, /keyBadge\.className = "field-state saved"/, "存过 Key 要明确标出来");
  assert.match(settings, /keyBadge\.className = "field-state missing"/, "没填 Key 也要明确标出来");
  assert.match(settingsCss, /input\[type="password"\]/, "API Key 输入框要跟其它字段同一套样式");
  assert.match(settingsCss, /\.field-state\.saved/, "状态胶囊要有自己的配色");
  assert.match(settingsCss, /\.voice-model-presets button/, "模板按钮要有自己的轻量样式，不能是原生按钮");
  assert.match(settings, /remove\.className = "remove-link"/, "删除按钮跟随设置页已有的轻量危险样式");
  assert.doesNotMatch(settings, /选择已配置朗读模型|voiceModelCatalog|hana-\$\{/, "分享版不再从 Hana 目录拉朗读模型");
  assert.match(app, /voicePresets: VOICE_PRESETS/, "后端回包要给朗读模板");
  assert.doesNotMatch(app, /listConfiguredVoices/, "后端不再拉 Hana 朗读目录");
  assert.doesNotMatch(app, /GLOBAL_SETTING_KEYS[\s\S]{0,400}?"voiceModel"/, "全局设置不再单独收 voiceModel");
  assert.match(settings, /const pickedVoice = voiceChoices\.some/, "试听要使用当前模型下的合法音色");
  assert.match(settings, /这条朗读模型还没给 ta 选过声音/, "没给这条模型选过音色时要说明白");
  assert.match(settings, /body: JSON\.stringify\(\{ voiceId: savedVoiceId \|\| voiceId, modelConfig: globalSettings\.voiceModel/, "试听请求要带当前选中的音色");
  assert.match(settings, /voiceGroups = data\.voiceGroups/, "音色目录要按语言分组下发");
  assert.match(settings, /粘贴自己克隆\/设计的音色 ID/, "自己克隆或设计的音色要能直接填 ID");
  assert.match(settings, /warn.textContent = "请在「模型与搜索」补全朗读模型。"/, "朗读配置缺项时要当场说清楚，不能等没声音才发现");
  assert.match(settings, /id="voice-ready-hint"/, "全局语音开关旁要有缺项提示");
  assert.match(settings, /id="voice-delivery-switch"/, "声音里的情绪要能开关");
  assert.match(settingsCss, /\.voice-group > summary/, "音色分组要能折叠");
  assert.match(settingsCss, /\.voice-chip\.on/, "选中的音色要有明确的选中样式");
  assert.match(panelCss, /\.voice-mark\.on/, "跟着播放点亮的原话要有样式");
});

test("语音消息采用播放胶囊，转文字独立成普通气泡", () => {
  assert.match(panel, /main\.className = "voice-main"/);
  assert.match(panel, /wave\.className = "voice-wave"/);
  assert.match(panel, /transcriptLine\.className = "msg-line voice-transcript-line"/);
  assert.match(panel, /messageLine\.insertBefore\(transcript, messageLine\.querySelector\("\.msg-time"\)\)/);
  assert.match(panel, /rendered\.col\.appendChild\(transcriptLine\)/);
  assert.match(panel, /function formatVoiceDuration/);
  assert.match(panel, /voice-unplayed-dot/);
  assert.match(panel, /playedAt/);
  assert.match(panel, /voice\/[\s\S]*\/played/);
  assert.match(panel, /el\.chat\.style\.setProperty\("--voice-bg", theme\.background\)/);
  assert.match(panelCss, /background: var\(--voice-bg, var\(--primary-ink\)\)/);
  assert.match(panelCss, /\.voice-play:hover \{[^}]*background: var\(--voice-bg/);
  assert.match(panelCss, /\.voice-play \{[\s\S]*border-radius: 50%/);
  assert.match(panelCss, /\.voice-wave \{/);
  assert.match(panelCss, /\.voice-transcript-line \{ margin-top: 6px; \}/);
  assert.doesNotMatch(panel, /main\.append\(play, wave, duration, transcript\)/, "转文字按钮不能继续塞进语音胶囊");
});

test("语音胶囊在窄卡里跟着容器收，转文字不跟它挤同一行", () => {
  // 2026-11-03 实机：茶话会拼进主页面小窗，拉到最窄时时长数字被顶出气泡、
  // 「收起文字」压在气泡边上。根子是 max-width 用了 78vw（认宿主视口不认小卡），
  // 再加上胶囊和那颗按钮硬挤同一行。
  assert.match(panel, /rendered\.row\.classList\.add\("voice-row"\)/, "语音行要单独标出来，普通文字气泡不吃这条");
  assert.match(panelCss, /\.voice-bubble \{\s*min-width: 0;\s*max-width: min\(330px, 100%\);/, "胶囊宽度要跟着父容器，不再写死视口单位");
  assert.doesNotMatch(panelCss, /\.voice-bubble \{[\s\S]{0,60}?vw/, "胶囊与胶囊同级的宽度里不能用视口单位");
  assert.match(panelCss, /\.row\.voice-row \{ max-width: 100%; \}/);
  assert.match(panelCss, /\.row\.voice-row \.msg-line \{ width: 100%; flex-wrap: wrap; row-gap: 4px; \}/, "放不下时转文字要能折到下一行");
  assert.match(panelCss, /\.voice-wave \{[\s\S]*?min-width: 40px;[\s\S]*?overflow: hidden;/, "波形要先让位，不把胶囊撑破");
  assert.match(panelCss, /\.voice-transcript \{\s*max-width: min\(330px, 100%\);/);
});

test("带语音的新消息不会先演成文字气泡再变语音条", () => {
  // 2026-10-22 实测：轮询补画多气泡消息时走逐条演出，整条绕过了语音分支，
  // 屏幕上先出现普通气泡，下一轮发现语音状态变了才整段重画成语音条。
  assert.match(panel, /function hasVoiceBubble\(message\)/);
  assert.match(panel, /const status = message\?\.voice\?\.status;[\s\S]{0,60}?status === "ready" \|\| status === "pending"/);
  assert.match(panel, /const voice = hasVoiceBubble\(m\);/);
  assert.match(panel, /m\.bubbles\.length > 1 && !seenIds\.has\(m\.id\) && !hasVoiceBubble\(m\)/, "带语音的那条不逐条演文字");
  assert.match(panel, /if \(hasVoiceBubble\(payload\.message\)\)/, "实时演出也要按语音那条画");
});

test("带语音的消息不能把念不出来的气泡一起吞掉", () => {
  // 2026-10-21 实测：视频分享带语音时，第三个气泡里的 b23 链接整段没画出来，
  // 屏幕上只剩语音胶囊和转文字（转文字本来就只收能念的那几句）。
  assert.match(panel, /function voiceLeftoverBubbles\(m\)/);
  assert.match(panel, /const spoken = String\(m\.voice\?\.text \?\? m\.text \?\? ""\)/, "以语音实际念的那段为基准");
  assert.match(panel, /!spoken\.includes\(piece\.replace\(\/\\s\+\/gu, ""\)\)/, "念过的气泡不重复画");
  assert.match(panel, /for \(const piece of voiceLeftoverBubbles\(m\)\) \{[\s\S]{0,120}?bubble\("assistant", piece, null, m\.at\)/, "念不出来的气泡要照常画在语音下面");
});

test("语音中途暂停看得出按了停，波形兼做进度", () => {
  // 2026-10-19 实测：以前 pause 只在播完或还停在 0 秒时才复位，
  // 中途按停跟还在放长得一模一样，看不出「我按了停」。
  assert.match(panel, /const setPlaying = \(on\) => \{/, "播放/暂停两态要由一处统管");
  assert.match(panel, /const held = !on && !audio\.ended && audio\.currentTime > 0;/, "中途停下要认得出来");
  assert.match(panel, /box\.classList\.toggle\("is-paused", held\)/);
  assert.match(panel, /icon\.textContent = on \? "Ⅱ" : "▶"/, "停下后图标要退回播放");
  assert.match(panel, /bar\.classList\.toggle\("done", index < done\)/, "波形要兼做进度");
  assert.match(panelCss, /\.voice-bubble\.is-paused \.voice-play \{/, "暂停态要有自己的样式");
  assert.match(panelCss, /\.voice-wave i\.done \{ background: currentColor; opacity: \.9; \}/);
});

test("播语音时转文字不能被轮询重画收走", () => {
  // 2026-10-05 实测：点播放 → POST /played → 5 秒轮询见 playedAt 变了 → 整段重画 →
  // 新 DOM 里转文字默认 hidden，正在播的 Audio 元素也一起被丢掉。
  // 修法两层：重画判据不含 playedAt；重画时把展开态记下来再摆回去。
  assert.match(panel, /function voiceStateKey\(message\) \{\s*\n\s*return `\$\{message\?\.voice\?\.status \|\| ""\}:\$\{message\?\.voice\?\.format \|\| ""\}:\$\{message\?\.voice\?\.durationMs \|\| ""\}`;/);
  assert.doesNotMatch(panel, /voiceStateKey[\s\S]{0,200}playedAt/, "重画判据里不能带 playedAt");
  assert.match(panel, /const voiceChanged = currentMessages\.some\(\(message\) => \{\s*\n\s*if \(!message\?\.id \|\| !message\.voice\) return false;\s*\n\s*return seenIds\.has\(message\.id\) && voiceStates\.get\(message\.id\) !== voiceStateKey\(message\);/);
  assert.match(panel, /const transcriptOpen = new Map\(\)/);
  assert.match(panel, /rendered\.row\.dataset\.voiceId = m\.id;/);
  assert.match(panel, /function rememberTranscriptOpen\(\)[\s\S]{0,400}el\.stream\.querySelectorAll\("\[data-voice-id\]"\)/);
  assert.match(panel, /invalidateRendering\(\);\s*\n\s*rememberTranscriptOpen\(\);\s*\n\s*el\.stream\.innerHTML = "";/, "清空 DOM 之前得先把展开态记下来");
  assert.match(panel, /if \(transcriptOpen\.get\(m\.id\)\) \{\s*\n\s*transcriptText\.hidden = false;\s*\n\s*transcript\.textContent = "收起文字";/);
  assert.match(panel, /transcriptOpen\.set\(m\.id, !transcriptText\.hidden\);/);
  // 2026-10-05：展开原话只能她自己点，播放不许替她掀开（点亮在收着时照跑）
  assert.doesNotMatch(panel, /autoOpened/);
  assert.doesNotMatch(panel, /play\.addEventListener\("click"[\s\S]{0,900}?transcriptText\.hidden = false/);
  // 换人 / 清空时这份记录不能跟着串到下一位伙伴身上
  assert.match(panel, /voiceStates\.clear\(\);\s*\n\s*transcriptOpen\.clear\(\);/);
});

test("判定发语音时先在后台合成，实时回合直接摆最终语音条", () => {
  assert.match(app, /async function prepareVoice\(/, "语音要有独立的后台准备阶段");
  assert.match(app, /let preparedVoice = await prepareVoice\(agentId, cleanedText/, "普通回复要在落消息前准备语音");
  assert.match(app, /let preparedVoice = await prepareVoice\(agentId, text, \{ kind: "proactive", hasPhoto: Boolean\(replyAttachment\) \}\)/, "主动联系也要先准备语音，照片不能并发生成语音");
  assert.match(app, /let preparedVoice = await prepareVoice\(agentId, bubbles\.join\("\\n"\), \{ kind: "awaiting" \}\)/, "等回音也要先准备语音");
  assert.match(app, /const stored = appendPartnerMessage\(agentId, reply, preparedVoice, replaceMessageId\)/, "消息和语音要走同一提交点");
  assert.doesNotMatch(app, /void maybeGenerateVoice\(/, "不能再先落文字再异步补语音");
  assert.match(app, /turn\.message = made\.message/, "实时回合要把最终消息带给前端");
  assert.match(app, /app\.post\("\/thread\/:agentId\/clear"[\s\S]{0,500}voiceGenerations/, "清空聊天时要取消尚未落消息的语音合成");
  assert.match(panel, /if \(hasVoiceBubble\(payload\.message\)\)/, "实时回合识别已准备好的语音消息（合成中也算）");
  assert.match(panel, /renderMessage\(payload\.message, \{ bindAssistantActions: true \}\)/, "实时回合直接渲染语音消息");
  assert.match(app, /voice: null,\s*editedAt: new Date\(\)\.toISOString\(\),\s*userRefined: true/, "手动编辑文字时要清掉旧语音");
  assert.match(app, /event: "voice\.commit\.failed"/, "语音已送出后账本异常不能触发整轮重试");
});

test("茶话会用户名称只有一个入口：关于我里那个输入框，清空后跟随 Hana", () => {
  // 2026-11-27 合并：原来「聊天显示」里那个也写 userNameOverride，两边各一个容易改错。
  assert.match(settings, /id="profile-nickname"/);
  assert.doesNotMatch(settings, /id="user-name-override"/, "旧入口得撒掉，不留两份");
  assert.match(settings, /userNameOverride/);
  assert.match(settings, /effectiveUserName/);
  assert.match(app, /effectiveUserName: USER_NAME/);
  // 落盘只有一份：/profile 的称呼写回 userNameOverride，不往 userProfile 里再存一份
  assert.match(app, /settingsPatch\.userNameOverride = patch\.nickname/);
  assert.match(app, /profile\.nickname = String\(settings\.userNameOverride/);
});

test("设置页操作按钮和上方控件之间保留呼吸感", () => {
  assert.match(settingsCss, /\.detail-actions \{[^}]*margin-top: 12px;/s);
  assert.match(settingsCss, /\.user-name-field \.soft-button \{[^}]*margin-top: 12px;/s);
});

test("设置页提供伙伴移出和放回入口", () => {
  assert.match(settings, /id="panel-partners"[^>]*hidden/);
  assert.match(settings, /data-tab-target="partners"/);
  assert.match(settings, /id="removed-entry"/);
  assert.match(settings, /只移出，内容留着/);
  assert.match(settings, /放回列表/);
  assert.match(settings, /settings\/partner\/\$\{encodeURIComponent\(agentId\)\}\/hide/);
  assert.match(settings, /settings\/partner\/\$\{encodeURIComponent\(partner\.id\)\}\/unhide/);
  assert.match(settings, /settings\/partner\/\$\{encodeURIComponent\(agentId\)\}\/purge/);
  assert.match(app, /filter\(\(row\) => !store\.isPartnerHidden\(row\.id\)\)/);
  assert.match(app, /hiddenPartners: hidden/);
  assert.match(app, /unavailable = false/);
  assert.match(app, /app\.post\("\/settings\/partner\/:agentId\/hide"/);
  assert.match(app, /app\.post\("\/settings\/partner\/:agentId\/unhide"/);
  assert.match(app, /app\.post\("\/settings\/partner\/:agentId\/purge"/);
  assert.match(app, /purgePartnerAttachments/);
  assert.match(app, /pruneStickerUsage/);
  assert.match(panel, /currentWasRemoved[\s\S]*?partners\[0\]\?\.id[\s\S]*?showNoPartner\(\)/, "聊天窗开着时移出当前伙伴，也要立刻切走");
  assert.match(settings, /globalSaveChain[\s\S]*?patch\.globalGate[\s\S]*?globalSettings\.globalGate/, "全局设置要串行保存并在执行时合并嵌套字段");
  assert.match(settings, /if \(currentId === agentId\) openPartner\(agentId, "contact"\)/, "旧伙伴的保存回包不能切走当前选择");
  assert.match(settings, /partner\.unavailable \? "已解除隐藏，等伙伴恢复活动后会出现"/, "不活跃伙伴解除隐藏后不能假报已回到列表");
});

test("作息不摆上页面了：ta是伙伴的内在状态，跟隐性爱好一个待遇", () => {
  assert.doesNotMatch(settings, /s\.sleep\?\.start \?\?/, "设置页不能再出现作息输入框");
  assert.doesNotMatch(settings, /请 ta 重新定/, "也不再摆那个重定按钮");
  assert.doesNotMatch(settings, /sleep\/\$\{encodeURIComponent/, "设置页不再碰作息那条路");
  assert.doesNotMatch(settings, /sleep-readout|sleep-hours|sleep-why|sleep-empty/, "那些展示作息的小组件也不留");
  assert.doesNotMatch(settings, /ta 自己的作息|ta 的作息/, "正文里不再提");
  assert.doesNotMatch(settings, /["“`]作息/, "不放引号里当文案");
  assert.doesNotMatch(app, /app\.post\("\/sleep\/:agentId\/rewrite"/, "连路由也拆了");
  // ta自己还是得有一份，只是不上页面：没定过的要能补上
  assert.match(app, /async function rollSleep/);
  assert.match(app, /isSleepSet/);
});

test("设置页内联脚本语法可解析，关键元素 id 都存在", () => {
  const match = settings.match(/<script type="module">([\s\S]*?)<\/script>/);
  assert.ok(match, "应有 module 脚本");
  const script = match[1].replace(/^\s*import[^\n]*\n/gm, "");
  assert.doesNotThrow(() => new Function(script));
  for (const id of ["status", "partner-list", "partner-body", "removed-list", "remove-modal", "removed-modal"]) {
    assert.match(settings, new RegExp(`id="${id}"`));
  }
  assert.doesNotMatch(settings, /data-close-modal="(?:recognize-modal|history-modal|remove-modal|removed-modal|workfeed-modal)"[^>]*>[^<]*(?:先不重来|先看看，不回退|先不移出|关闭)/, "弹窗不再同时摆底部关闭按钮");
  assert.doesNotMatch(settings, /const (?:cancel|back) = rNode\("button", "remove-link", "(?:先不聊了|先回设置)"\)/, "聊聊弹窗只保留右上角叉关闭");
  assert.doesNotMatch(panel, /class="message-editor-cancel"/, "调整回复弹窗只保留右上角叉关闭");
});

/** 从设置页的某个选项常量里抠出数字档位。 */
function readChoiceValues(name) {
  const block = new RegExp(`${name}\\s*=\\s*\\[([\\s\\S]*?)\\];`).exec(settings);
  assert.ok(block, `设置页应有 ${name}`);
  return [...block[1].matchAll(/\[\s*(\d+)\s*,/g)].map((m) => Number(m[1]));
}

test("设置页的档位数字跟主动那层保持一份", () => {
  // 两边各存一份就容易走散，这里钉住。
  assert.deepEqual(readChoiceValues("MAX_CHOICES"), GATE_MAX_CHOICES);
  assert.deepEqual(readChoiceValues("GAP_CHOICES"), [15, 30, 60]);
});

test("设置页的日上限兜底值跟主动那层的默认一致", () => {
  const match = /globalGate\?\.maxPerDay \?\? (\d+)/.exec(settings);
  assert.ok(match, "设置页应给总闸一个兜底值");
  assert.equal(Number(match[1]), DEFAULT_GLOBAL_GATE.maxPerDay);
});

test("性格页收束为只读伙伴档案，不把关系账和爱好带上页面", () => {
  assert.match(settings, /\["relation", "关系与性格"\]/, "伙伴目录里要有关系与性格这一行");
  assert.match(settings, /knowing\/\$\{encodeURIComponent\(agentId\)\}/, "预设要从后端读，不能在页面里写死一份");
  assert.match(settings, /ta 在茶话会里的样子/, "页面标题要回到伙伴档案");
  assert.match(settings, /现在的 ta/, "要展示当前画像");
  assert.match(settings, /画像里的具体线索/, "要展示画像形成线索");
  assert.match(settings, /性格画像代表当前倾向/, "要说明画像会继续变化");
  assert.match(settings, /还没看出 ta 的样子/, "无画像时要给一个明确空状态");
  assert.match(settings, /重新认识 ta/, "要给老伙伴一个重新走新版认识流程的入口");
  assert.match(settings, /会从第一题重新问一遍，之前答的内容会被清掉/, "重新认识是重做一遍，得先把后果说清");
  assert.doesNotMatch(settings, /重新整理 ta 的性格|内测|微调|重新看一次 ta 的样子|回到自动那份/, "旧的测试、调参和旧重做入口不回到性格页");
  assert.doesNotMatch(settings, /knowing\/\$\{encodeURIComponent\(agentId\)\}\/personality/, "正式页面不再提供人格调参写入口");
  assert.doesNotMatch(settings, /本来的样子|真实的样子|真正的 ta/, "不把任何一份说成“真的”");
  assert.match(settings, /只在这里生效|茶话会里/, "要跟她说清这是茶话会里才有的一层");
  assert.doesNotMatch(settings, /intimacy|familiarity|hobbies|关系账/, "关系走到哪一步、ta自己长了什么爱好，都不能露给她看");
  assert.match(app, /app\.get\("\/knowing\/:agentId"/);
  assert.match(app, /app\.put\("\/knowing\/:agentId\/personality"/);
  assert.doesNotMatch(
    app,
    /app\.get\("\/knowing\/:agentId"[\s\S]{0,400}?relationship:/,
    "GET /knowing 不能把关系账发出去",
  );
});

test("性格分析仍由后端持续生成，页面只读展示", () => {
  assert.match(app, /async function maybeDraftPersonality/);
  assert.match(app, /personalityAuto/, "自动画像仍需保留在后端，供提示词使用");
  assert.match(app, /personalityFrom/, "后端仍需知道画像来源");
  assert.match(settings, /正在看 ta 的样子/);
  assert.match(settings, /personDraftTimer/);
  assert.doesNotMatch(settings, /tagPicker|preset-list|tone-pick|person-advanced|knowing\.tags/, "页面不再暴露标签库和微调控件");
  assert.doesNotMatch(settings, /knowing\/\$\{encodeURIComponent\(agentId\)\}\/personality/, "页面不再写回性格档案");
  assert.match(
    app,
    /disclosure: disclosureRatio\(effectiveRelationship\(knowing\)\)/,
    "披露系数仍喂给提示词，而且要带上起跑线那份",
  );
});

test("性格页只提供新版重新认识入口，不暴露旧调参和内测", () => {
  assert.match(settings, /personality-overview/, "要有当前画像容器");
  assert.match(settings, /personality-growth/, "要有形成线索容器");
  assert.match(settings, /profile\.hidden = true/, "生成中只显示加载状态，不展示半成品画像");
  assert.doesNotMatch(settings, /personCard\.appendChild\(presetHead\)|personCard\.appendChild\(presetWrap\)|advanced\.appendChild\(toneWrap\)/);
  assert.match(settings, /openPanelAction\("reshape", agentId\)/, "重新认识要进入新版认识流程");
  assert.match(settings, /url\.searchParams\.set\("t", Date\.now\(\)\.toString\(\)\)/, "独立打开 panel 时要避开旧缓存");
  assert.match(panel, /action === "reshape"[\s\S]{0,500}?obStartRecognition\(partner, \{ restart: true \}\)/, "重新认识必须进入新版采访流程，并先把旧的清掉");
  assert.match(panel, /async function obStartRecognition\(partner, options = \{\}\) \{[\s\S]{0,120}?obOpen\(\)/, "新版采访流程要先打开流程层");
  assert.match(panel, /obRenderRecognition\(\)/, "重新认识要渲染新版采访内容，不得回到旧调色盘");
  // 2026-10-08：「重新认识 ta」以前清完直接落到七题页，把三档选择跳过去了。
  // 她想去「跟我聊着捏」还得先退出来重选一趟。清完必须退回三档。
  assert.match(
    panel,
    /if \(options\.restart\) \{[\s\S]{0,900}?modeChoice: true, notice: "之前答的已经清掉了，重新挑一条路。"\s*\};\s*\n\s*obRender\(\);\s*\n\s*return;/,
    "重新认识清完要退回三档选择，不直接把人塞进七题",
  );
  assert.match(panel, /obEl\.sub\.textContent = obState\.notice \|\| "想省事一点，还是自己捏？/);
  assert.match(panel, /query\.get\("reshape"\)/, "独立设置页打开时要识别 reshape 参数");
  assert.doesNotMatch(settings, /probe\/taste|analyze\/personality|重新看一次 ta 的样子|回到自动那份/);
  assert.match(app, /body\?\.restore === true/, "后端旧数据恢复接口仍保留，避免历史数据失效");
  assert.match(app, /personalityAuto/, "自动画像仍单独留底");
  assert.match(app, /personalityFrom/, "后端仍记得画像来源");
});

test("设置页：整个页面的选项都不许把页面抽回最上面（2026-10-08）", () => {
  // 不只是音色。设置页每一个选项保存后都会重画一块，
  // 重画的瞬间内容塌下去，浏览器就把文档滚动收回到 0。
  // 在两个保存出口统一按住视口，比逐个选项打补丁靠得住。
  assert.match(
    settings,
    /function holdViewport\(\) \{\s*\n\s*const y = window\.scrollY;\s*\n\s*if \(y <= 0\) return;/,
    "已经在页首就不用拦",
  );
  assert.match(
    settings,
    /if \(window\.scrollY === 0\) window\.scrollTo\(0, y\);/,
    "只拦「被拽回页首」这一种，别的滚动不碰",
  );
  assert.match(settings, /const VIEWPORT_HOLD_EVENTS = \["wheel", "touchstart", "keydown"\];/, "人一动手就得松手，不能跟人抢滚动");
  assert.match(settings, /window\.removeEventListener\(name, viewportHold\.release, true\);/, "松手时要把监听摘干净");
  assert.match(settings, /window\.holdViewport = holdViewport;\s*\n\s*window\.releaseViewport = releaseViewport;/, "暴露给自定义下拉用");
  // 两个保存出口都要挂上：全局设置和单个伙伴的设置
  assert.match(settings, /say\(successText, "ok"\);\s*\n\s*holdViewport\(\);\s*\n\s*return true;/, "保存全局设置后要按住视口");
  assert.match(settings, /say\(successText, "ok"\);\s*\n\s*holdViewport\(\);\s*\n\s*return data\.settings;/, "保存伙伴设置后要按住视口");
  // 移出 / 彻底删除之后回到名单，焦点落到还剩下的伙伴上；这时守卫得先让位
  assert.match(settings, /paintRemovedPartners\(\);[\s\S]{0,120}?releaseViewport\(\);/);
  assert.match(settings, /releaseViewport\(\);\s*\n\s*showPartnerList\(\{ focusPartnerId: partners\[0\]\?\.id \?\? null \}\);/, "移出/删除后回名单，不自动替她打开下一位");
  // 自定义下拉收起面板时也要叫一下：面板占的那块高度瞬间没了
  const dd = fs.readFileSync(new URL("../ui/assets/beautify-select.js", import.meta.url), "utf8");
  assert.match(dd, /typeof window\.holdViewport === "function"\) window\.holdViewport\(\);/, "下拉收起也要按住视口");
  assert.match(dd, /typeof window\.holdViewport === "function"/, "页面没挂守卫时不能报错");
});

test("模型下拉：按厂商分组，还得标出同一家下的不同通道", () => {
  // 2026-10-31：同一个模型名可能挂在好几家名下，光看模型名挑不出是哪家，
  // 选下去才发现走错了通道。分法抄知意：组标题是厂商名，同一家多条通道再标通道名。
  assert.match(app, /modelGroups: groupModelsByProvider\(models\)/, "后端要把模型按厂商分组发下来");
  assert.match(app, /visionModelGroups: groupModelsByProvider\(visionModels\)/, "识图模型也按厂商分组");
  assert.match(settings, /modelGroups = data\.modelGroups \?\? \[\]/, "设置页要用后端分好的组");
  assert.match(settings, /groupEl\.label = group\.label/, "厂商名进 optgroup，自定义下拉会渲染成分组标题");
  assert.match(settings, /const channel = showChannel \? \(item\.providerChannel \|\| ""\) : "";/, "只有同一家有多条通道时才标通道名");
  const dd = fs.readFileSync(new URL("../ui/assets/beautify-select.js", import.meta.url), "utf8");
  assert.match(dd, /dd-group-title/, "自定义下拉要认 optgroup，画出分组标题");
  assert.match(dd, /tagEl\.textContent = groupLabel/, "触发栏上要标出选中项属于哪一家");
});

test("设置页：保存后重开同一页不许把页面抽回最上面（2026-10-08）", () => {
  // 在大页面里给伙伴换音色，每选一次整页就被抽回顶部。
  // 根因：saveVoiceId 保存成功后调 openPartner 重开，而 openPartner 会先把
  // partnerBody 换成一行「正在翻 ta 的小本子…」，内容塌到零高，
  // 文档滚动当场被 clamp 回 0，内容回来时人已经站在页首了。
  assert.match(
    settings,
    /const reopenSame = currentId === agentId && currentDetailTab === detailTab;\s*\n\s*const keepScrollY = reopenSame \? window\.scrollY : 0;/,
    "重开前先记住是不是同一位伙伴的同一页",
  );
  assert.match(
    settings,
    /if \(activePanel\) activePanel\.hidden = false;\s*if \(activeSetting !== "partners"\) return;\s*if \(keepScrollY > 0\) \{\s*requestAnimationFrame\(\(\) => \{\s*if \(activeSetting === "partners" && requestSeq === partnerRequestSeq\) window\.scrollTo\(0, keepScrollY\);/,
    "内容挂回去后把滚动位置还回来",
  );
  // 音色能局部改就局部改，根本不用重开这一页
  assert.match(
    settings,
    /for \(const chip of picker\.querySelectorAll\("\.voice-chip"\)\) \{[\s\S]{0,200}chip\.parentElement\?\.classList\.toggle\("on", isOn\)/,
    "换音色只挪高亮，不重开整页",
  );
  assert.doesNotMatch(
    settings,
    /"音色已保存"\)\)\) \{\s*\n\s*if \(currentId === agentId\) openPartner\(agentId, "contact"\);/,
    "旧的换音色就重开整页的路不许留在原地",
  );
});

test("起跑线：自动量那边的痕迹，也能自己定从哪儿算，只抬相处史", () => {
  assert.match(settings, /你们的起跑线/, "伙伴详情里要有个放起跑线的地方");
  assert.match(settings, /默认按 Hana 那边留下的痕迹自动算，也可以自己定/, "要说清这是干嘛的");
  assert.match(settings, /从这儿开始/, "要能选「就当刚认识」");
  assert.match(settings, /seedChoices/, "自动、从零、各档摆成一列选项，不再是开关");
  assert.doesNotMatch(settings, /seedSwitch/, "旧的开关整个删掉，不留半截");
  assert.match(settings, /knowing\.seedTiers/, "档位清单由后端发下来，页面里不写死一份");
  assert.match(app, /seedTiers: SEED_PICK_TIERS\.map/, "GET /knowing 要把档位清单带上（从低到高）");
  assert.doesNotMatch(settings, /seed\.turns|seed\.trace|activeDays/, "不摆数字、不摆进度");
  assert.match(settings, /knowing\/\$\{encodeURIComponent\(agentId\)\}\/seed/, "选项要能存回去");
  assert.match(app, /app\.put\("\/knowing\/:agentId\/seed"/);
  assert.match(app, /seedByPick/, "她自己锁的那一档");
  assert.match(app, /zeroSeed/, "「从这儿开始」要能清掉起点");
  assert.match(app, /SEED_TIER_IDS/, "不认识的档位拦下来");
  assert.match(app, /traceSizeFromFiles\(persona\?\.files\)/, "只量痕迹的份量，不把内容带过来");
  assert.match(app, /seedStale\(knowing\.relationSeed, seedLastTry\)/, "该重量的就重量一份（量不出东西也有节流）");
  assert.doesNotMatch(app, /session:list/, "量会话那条路 v2 应用走不通，别写");
  assert.match(app, /note: relationshipNote\(effectiveRelationship\(knowing\), knowing\.relationSeed\)/, "回复那一句也要带上起跑线");
  // 2026-10-20：主动拼装多带了一路新闻素材（news），意图不变：只带当前消息类型真正用得上的那一份。
  assert.match(app, /proactiveSpec\(\{ partnerName, userName: USER_NAME, personaText, hobby: shareableHobby, discovery: shareableDiscovery, seed: shareableSeed, interestHistory, video: shareableVideo, news: shareableNews, videoLoginNotice, memoryText, relationNote, adaptationText, searchContext, currentTimeText, followup, wakeEcho, sceneEcho, contextText, todoNudge, stickerText, userRhythmText: userRhythm, workfeedText, greetingOnly, morningFirst: morningFirstScene, askBudgetSpent: askSpent, reason: sendReason, introducedText, moodText: moodLineFor\(agentId\), bubbleText \}\)/, "主动消息只带与当前消息类型相符的兴趣发现，同时带上本人人格、电脑那边的近况、「纯招呼」标志、晨间首次这层、关系式由头、已经介绍过什么、当日心情和气泡那一段");
  assert.match(app, /const morningFirstScene = morningFirst && isFirstProactiveOfLifeDay\(store\.getProactiveState\(agentId\)\.lastSentAt, now\)/, "晨间首次在出站按当前已发送时刻复核一次");
  assert.match(app, /const historyWindow = splitForContext\(conversationMessages\(threadRows\)\)\.recent/, "主动开口复用同一份上下文预算");
  assert.match(app, /isFirstProactiveOfLifeDay\(state\.lastSentAt, now\)/, "首条联系按四点生活日计算");
  assert.match(app, /const morningFirst = firstOfLifeDay && isMorningPart\(now\)/, "晨间开口只由生活日首条且实际时段决定");
  assert.ok(app.includes("&& !proactiveHasFollowup(followup) && !wakeEcho && !greetingOnly"), "无论已读还是未读的续话都不混入新闻素材");
  assert.match(app, /const greetingOnly = !photoMoment && morningFirst\s+&& !todoHere\s+&& !wakeEcho\s+&& !followup\s+&& !farewellSend\s+&& !seed\s+&& !discovery\s+&& !video\s+&& !news\s+&& !videoLoginNotice\s+&& !gate\.exception/u, "有待办、回声、等回音、视频、新闻或兴趣素材时不走纯招呼抽签；照片主动到点也不走");
  assert.ok(app.includes('if (!exception && kind === "proactive" && !String(todoNudge ?? "").trim() && isNighttimeSleepQuestion(text, now))'), "只拦普通闲聊主动消息，不丢到点提醒或晚安/夜间例外");
  // 锚点门（2026-10-06）：内容型开口先看她那边有没有真凭据，免得又出一条她插不进嘴的自说自话
  assert.match(app, /const anchor = proactiveAnchor\(\{/, "内容型开口要过锚点门");
  // 关系式由头（2026-10-12）：多一条不用兴趣也能开口的路，但频率、护栏、老规矩一样不动
  assert.match(app, /const reasonEligible = !todoHere\s+&& !farewellSend\s+&& !wakeEcho\s+&& !followup\s+&& !gate\.exception[\s\S]{0,320}?&& !video\s+&& !news/u, "待办、回声、未回复跟进、晚安、夜间例外优先；有新闻或视频时也不抽关系式由头（抽中会把素材吞掉）");
  assert.match(app, /const reasonPick = \(?[\s\S]{0,1000}?reasonEligible\s+\? pickReason\(\{[\s\S]{0,320}?interestAvailable: Boolean\(anchor\.ok && \(seed \|\| discovery \|\| video \|\| news\)\)[\s\S]{0,160}?hasContext: Boolean\(sceneEcho\) \|\| workActivity\.active === true/u, "种子与探索发现仍过锚点门；共同经历和吐槽只认真凭据");
  assert.match(app, /const reasonForSend = greetingOnly \? null : reason/, "纯招呼占住这一轮时不叠关系式由头");
  assert.match(app, /: reasonForSend\s+\? "word"\s+: decideForm\(/u, "挑到关系式由头就走文字出口，不再退回去要话题");
  assert.match(app, /&& !\(reasonAllowed && reason && reason\.kind !== "interest"\)/, "非兴趣那几种由头不带兴趣素材，也不消耗种子和发现");
  assert.match(app, /const reasonAllowed = kind === "proactive"\s+&& !exception\s+&& !String\(todoNudge \?\? ""\)\.trim\(\)\s+&& !followup\s+&& !wakeEcho\s+&& !greetingOnly/u, "待办、跟进、回声、夜间例外这一轮不启用由头，低信号放行也不会跟着误开");
  assert.match(app, /const introducedText = introducedTextFrom\(threadRows\)/, "已经介绍过什么只认实际送出的正文");
  // 公共事件（2026-10-24）：节日与天气那两种由头不走 enrichReasonContext，
  // 它手上的事实是拾光记摊的事件，让凭据重拼一遍会把事实换掉。
  assert.match(app, /const reasonResolved = publicEvent\s+\? \{ reason: publicEvent\.reason, dropped: false \}\s+: enrichReasonContext\(reasonAllowed \? reason : null, \{ sceneEcho, workfeedText, sentTexts: recentSentTexts \}\)/, "由头凭据在出站那一步才拼全，且只在真正用得上的那一轮拼；公共事件不经重拼");
  // 防重清单（2026-10-30）：她说过的话不止主动消息，普通回复也算；撤回的不算、动作/戳/酒馆开场不算。
  assert.match(app, /const recentSentTexts = threadRows\s+\.filter\(\(row\) => row\.role === "assistant" && !row\.recalled && isSpeechMessage\(row\) && String\(row\.text \?\? ""\)\.trim\(\)\)\s+\.slice\(-3\)/, "提示词里的防重清单取最近三条实际正文，含普通回复");
  assert.match(app, /const recentAsks = threadRows\s+\.filter\(\(row\) => row\.proactive && row\.text\)\s+\.slice\(-3\)/, "问句额度仍只数主动消息，不被普通回复里的问句占掉");
  assert.match(app, /const saidRecently = store\.getThread\(agentId\)\.messages\s+\.filter\(\(row\) => row\.role === "assistant" && !row\.recalled && isSpeechMessage\(row\) && String\(row\.text \?\? ""\)\.trim\(\)\)\s+\.slice\(-6\)/, "出口防重同样认普通回复，取最近六条");
  assert.match(app, /isLowSignalProactive\(text, \{ reason: sendReason \}\)/, "低信号那一关由 compose 按由头种类放行");
  assert.match(app, /const proactiveContext = followupContext/u, "由头种类记在已有的 proactiveContext 里，不另立 schema");
  assert.match(app, /reason: "reason-context-empty", preserveIntent: true/, "由头缺凭据不算时机不合适，暂存意图得留着");
  assert.match(app, /const keepIntent = Boolean\(sent\.gateBlocked \|\| sent\.preserveIntent\) && Boolean\(pending\.intent\)/u, "通用失败分支不吞掉「想找你」");
  assert.doesNotMatch(app, /nextDueFor\([^)]*reason/u, "排点那一层不因由头改频率");
  assert.match(app, /(?:const|let) seed = gate\.exception \|\| !anchor\.ok \? null : cappedSeed/, "没过锚点门的种子不发，留着下次");
  assert.match(app, /dropUnansweredProactive\(conversationMessages\(store\.getThread\(agentId\)\.messages\)\)/, "画像素材里剔掉她没接住的主动独白");
  assert.doesNotMatch(app, /isSeedKindVoiceMismatch/, "词法那一关已经交给语义核查，不再拦首次介绍");
  // 到点待办是「这次为什么开口」，不是可以捎带的背景：混进情境块就会被写成尾巴
  assert.doesNotMatch(app, /if \(todoNudge\) contextText = /, "待办由头不再拼进共享情境块");
  assert.match(app, /const sendKind = farewellSend && !todoHere/, "到点待办优先于睡前收尾，别被 farewell 占掉");
  assert.match(app, /const carriedTodo = todoHere && sendKind === "proactive" && !Boolean\(finalGate\.exception\)/, "真把由头带出去的那一轮才算说过");
  assert.match(app, /if \(todoHere && sent\.carriedTodo\)/, "没带出去不许记账，否则这件事今天不会再来");
  assert.match(app, /async function maybeExploreInterest[\s\S]*?searchWeb\(fetcher, \{ query: plan\.searchQuery, enhancement, privateTerms: \[USER_NAME, partnerName\] \}\)/, "探索由稳定兴趣生成新角度；已知称呼外发前过滤（2026-10-20：换引擎后仍走同一道隐私门）");
  assert.match(app, /const seedCandidate = followup\?\.read[\s\S]{0,220}?pickSeed\(seedBook, \{[\s\S]{0,220}?mutedIds: mutedMotifIds\(moodBook\)[\s\S]{0,160}?perMotifCooldown: cooldownByMotif\(moodBook\)/, "主动话题先用手上的种子，她冷掉的方向也一并排除");
  // 2026-10-28 配比实验，2026-10-29 来源交错接进来：种子优先先看交错指派，没指派时看 seedFirst，最后过当天兴趣配额。
  // 2026-11-26 起 seedFirst 不再受视频新闻压额开关控制。
  assert.match(app, /const seedPriority = [\s\S]{0,320}?Boolean\(LAB_BUDGET\.seedFirst\);/, "种子优先不再被压额开关卡住");
  assert.match(app, /const seedFirst = Boolean\(seedPriority && seedCandidate && interestRoom\);/, "配比实验：当天兴趣没发够时种子先挑这一轮");
  assert.match(app, /const mooded = recomputeMood\(revived\.book, thread\.messages/, "话题温度每轮从消息流重算（她后来才回话也要算得进去）");
  assert.match(app, /const motif = pickMotifForSeeds\(motifs, book, \{ mutedIds \}\)/, "冷掉的方向不再长新种子");
  assert.match(app, /const starved = live\.filter\(/, "还有方向空仓就继续补货，后备库才叫充足");
  assert.match(app, /const candidateDiscovery = followup\?\.read \|\| candidateSeed[\s\S]{0,90}?: discoveryReady;/, "种子在手时不再另找时效发现");
  assert.match(app, /discoveryForProactiveMessage\(cappedDiscovery, \{ exception: gate\.exception \}\)/, "夜间例外不得绑定或消耗兴趣发现");
  assert.match(app, /const interestContent = \(?[\s\S]{0,400}?!videoLoginNotice && !exception && kind === "proactive"/, "夜间例外与登录提醒不使用兴趣素材");
  // 2026-10-20：新闻、视频、发现三者只挑一份带出去，意图不变：问候、回声、提醒与例外都不消耗候选发现。
  assert.match(app, /const shareableDiscovery = interestContent(?: && !shareableVideo)?(?: && !shareableNews)? \? discoveryForProactiveMessage\(discovery, \{ exception \}\) : null/, "问候、回声、提醒与例外都不消耗候选发现");
  assert.match(app, /if \(shareableDiscovery\) \{[\s\S]{0,250}?markDiscoveryShared\(current\.interestLearning, shareableDiscovery\.id/, "只在实际采用兴趣分享消息后消耗发现");
  assert.match(app, /主动联系不能等用户先说话才有兴趣/);
  assert.match(app, /const personaText = renderPersona\(persona/);
  assert.match(app, /knowing\.hobbies\.born\.no-material/);
  assert.match(app, /hobbyGrowTryAt/);
  assert.match(app, /nightSpec\(\{[\s\S]{0,120}?personaText/, "半夜那条也是 ta 本人在说，得带人格");
  assert.match(app, /nudgeSpec\(\{[\s\S]{0,120}?personaText/, "等回音催问也得带人格，不能只给处境");
  assert.match(app, /const persona = await getPersona\(agentId\)[\s\S]{0,200}?nameFallback: true/, "主动开口前先取本人人格，没写过人设的只锤名字");
});

test("同一个兴趣方向的历史只在真有种子那一轮算一次，同一份同时交给成文与核查", () => {
  // 2026-10-30：母题歇一天就又能轮到，成文那一步以前看不到这个方向以前说过什么，
  // 于是同一个意思换配料重说；这里只把历史接成一条现成的活，不另发请求。
  assert.match(app, /seedHistoryFor,/u, "从 topic-seeds 取现成的选择函数，不在 index 里重写一遍筛选");
  assert.match(app, /const interestHistory = shareableSeed\s+\? seedHistoryFor\(store\.getProactiveState\(agentId\)\.topicSeeds, shareableSeed, \{ now, messages: threadRows \}\)\s+: \[\];/u, "没有种子就是空数组；有种子时拿同一个伙伴的线程去对出处");
  assert.match(app, /proactiveSpec\(\{[^)]*interestHistory,/u, "成文拿到它");
  assert.match(app, /news: shareableNews, interestHistory,/u, "核查拿的是同一份");
  assert.equal((app.match(/await reviewProactiveClarity\(/gu) ?? []).length, 1, "核查仍然只有一处调用：不因为多了历史而多发一轮");
  assert.equal((app.match(/seedHistoryFor\(/gu) ?? []).length, 1, "全局只算一次，不另外重算一遍");
});

test("分享版地基：用户的名字从这台机器的配置读，不写死", () => {
  // 换个人装茶话会，伙伴要叫的是那个人自己的名字；写死过，实机就只认一个人
  assert.doesNotMatch(app, /const USER_NAME = "/, "名字不能钉死在代码里");
  assert.match(app, /resolveUserDisplayName/, "要从配置里读回来");
  assert.match(app, /USER_NAME_FALLBACK/, "读不到时给一个中性称呼兜底，不硬编一个名字顶上");
});

test("分享版地基：撤回占位不许写死某个人的名字", () => {
  // 硬撤回的占位文案以前写死了某个伙伴名，别人装了这个应用会在自己屏幕上看到那个名字。
  // 断言写成形状匹配（引号里直接跟名字），这样它自己不会因为批量替换而失效。
  assert.match(app, /recallLabel/, "撤回文案要用运行时取到的伙伴名");
  assert.doesNotMatch(app, /text:\s*"(?!你)[^"]{1,10}撤回了一条消息"/, "不能把固定名字拼进撤回文案");
});

test("设置页有 Hana 主对话近况的开关和记录查看入口", () => {
  const settingsHtml = fs.readFileSync(new URL("../ui/settings.html", import.meta.url), "utf8");
  assert.match(settingsHtml, /<h3>Hana 主对话近况<\/h3>/, "标题要说明来源是 Hana 主对话");
  assert.match(settingsHtml, /id="workfeed-switch"/, "要有个开关");
  assert.match(settingsHtml, /id="workfeed-view"/, "要能查看已经收的");
  assert.match(settingsHtml, /id="workfeed-list"/, "查看窗要有记录列表");
  assert.match(settingsHtml, /workfeedPartnerName/, "记录要能显示伙伴名");
  assert.match(settingsHtml, /workfeed\/\$\{encodeURIComponent\(event\.id\)\}/, "要能单条删除");
  assert.match(app, /function workfeedOn\(\)/, "收集之前先看开关");
  assert.match(app, /app\.get\("\/workfeed"/, "查看要有读取路由");
  assert.match(app, /app\.delete\("\/workfeed\/:eventId"/, "单条删除要有路由");
  assert.match(app, /app\.post\("\/workfeed\/clear"/, "清空要有路由");
});

test("生活节拍设置可见、可开关、可查看并能重新开始积累", () => {
  const settingsHtml = fs.readFileSync(new URL("../ui/settings.html", import.meta.url), "utf8");
  assert.match(settingsHtml, /生活节拍分析/);
  assert.match(settingsHtml, /id="rhythm-switch"/);
  assert.match(settingsHtml, /id="rhythm-style-switch"/);
  assert.match(settingsHtml, /id="rhythm-proactive-switch"/);
  assert.match(settingsHtml, /id="rhythm-view"/);
  assert.match(settingsHtml, /id="rhythm-clear"/);
  assert.match(settingsHtml, /id="rhythm-list"/);
  assert.match(app, /app\.get\("\/user-rhythm"/);
  assert.match(app, /app\.post\("\/user-rhythm\/clear"/);
  assert.match(app, /rhythmResetAt/);
  assert.match(app, /userRhythmText/);
});

test("聊天输入框防中文输入法回车（选字时回车不能当发送）", () => {
  const panelHtml = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");
  assert.match(panelHtml, /event\.isComposing/, "主聊天框要判断输入法合成态");
});

test("面向用户开口的几条路都先发名牌，后台整理活儿不掺这层", () => {
  assert.match(app, /withNamePlate\(spec\.systemPrompt, partnerName\)/, "主动来找 / 半夜留言要挂名牌");
  assert.match(app, /withNamePlate\(spec\.systemPrompt, partner\.name\)/, "等回音的催问也要挂");
});

const manifest = JSON.parse(fs.readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const settingsCss = fs.readFileSync(new URL("../ui/assets/settings.css", import.meta.url), "utf8");
const panelCss = fs.readFileSync(new URL("../ui/assets/panel.css", import.meta.url), "utf8");

test("性格档案使用温和的只读层次", () => {
  assert.match(settingsCss, /\.personality-overview \{[^}]*border:/s, "当前画像要有独立承载面");
  assert.match(settingsCss, /\.personality-traits \{[^}]*display: flex;/s, "当前倾向要能自然换行");
  assert.match(settingsCss, /\.personality-growth \{[^}]*border:/s, "形成线索要和当前画像有层次区别");
  assert.match(settingsCss, /\.personality-footnote/, "底部要有画像会继续变化的说明");
});

test("提醒只走输入框上方的横幅：不再声明输入栏那一格，点了也真的摘下来", () => {
  assert.equal(
    manifest.capabilities.includes("app/input.status"),
    false,
    "撤了输入栏那一格，能力词也不该留着（留着会让权限页多一个没用的问票）",
  );
  assert.equal(Boolean(manifest.contributes.ui?.inputStatus), false, "清单里不该再有输入栏那一格");
  assert.doesNotMatch(app, /ctx\.inputStatus/, "应用不该再碰输入栏工具条");
  assert.match(
    app,
    /function acknowledgeBatch[\s\S]{0,500}?banner\?\.sessionPath \|\| eventSessionPath[\s\S]{0,180}?dismissBanner\(sessionPath\)/,
    "点了「知道了」或手动关，要把条子真摘下来；只翻篇不摘，看着就像点不动",
  );
  assert.match(app, /sessionPath,[\s\S]{0,90}?bannerId: BANNER_ID/, "横幅还是挂在会话上、跟着人走");
  assert.match(app, /handleBannerBusEvent\(event, sessionPath\)/, "横幅事件要把宿主回传的会话路径交给关闭逻辑");
});

test("好友列表名字下面只放最后一句：没聊过的那位就空着，不拿人格设定垫", () => {
  assert.match(
    panel,
    /const preview = String\(p\.lastMessage\?\.text \?\? ""\)[\s\S]*?if \(li\.__friendSignature !== signature\)[\s\S]*?li\.querySelector\("\.hint"\)\.textContent = preview;/,
    "有消息才写预览，没有就留空",
  );
  assert.doesNotMatch(panel, /\.identity/, "前端别再把伙伴的人格设定写进列表");
  assert.doesNotMatch(app, /identity: typeof row\.identity/, "伙伴清单也别把这个字段往页面上带");
  assert.match(
    panelCss,
    /\.friend \.hint \{[^}]*min-height:/s,
    "空着也得占一行高，不然列表高低不齐",
  );
});

test("戳一下不马上接、也不摆「正在回复」的姿态", () => {
  assert.match(app, /const ACTION_REPLY_MIN_MS = 15 \* 1000;/);
  assert.match(app, /const ACTION_REPLY_MAX_MS = 75 \* 1000;/);
  assert.match(app, /function scheduleActionReply\(agentId, \{ partnerName \}\)/);
  assert.match(
    app,
    /if \(pendingActionReplies\.has\(agentId\)\)[\s\S]{0,200}?action\.answer\.coalesced/,
    "连戳几下只算一次：不叠加、也不把时间一直往后推",
  );
  assert.match(app, /scheduleActionReply\(agentId, \{ partnerName \}\);/, "收到动作后排期，不当场展开");
  const actionRoute = app.slice(
    app.indexOf('app.post("/action/:agentId", async'),
    app.indexOf("// ── 茶话会里多加的那层"),
  );
  assert.ok(actionRoute.length > 0, "动作那条路由还得在");
  assert.match(actionRoute, /setPartnerSettings\(agentId, \{ awaiting: null \}\)/, "新的动作互动要清掉旧的等回音");
  assert.doesNotMatch(
    actionRoute,
    /queueMemoryJob/,
    "动作的活不能还当场干，不然她又能看到「已读」那道影子",
  );
  assert.match(
    app,
    /async function answerAction\(agentId, \{ partnerName \}\)[\s\S]{0,600}?deliverAction\(agentId, \{ partnerName, from: "partner" \}\)/,
    "戳完只用动作回一个，不再出话",
  );
  assert.match(
    app,
    /async function answerAction\(agentId, \{ partnerName \}\)[\s\S]{0,400}?if \(!readyToPoke\(agentId\)\) return \{ answered: false, reason: "unseen" \};[\s\S]{0,300}?deliverAction/,
    "回戳之前先问 ta 看没看到她的消息（QQ 那套：不看就戳等于隔空敲窗）",
  );
  assert.match(
    app,
    /function readyToPoke\(agentId\)[\s\S]{0,900}?hasUnseenUserMessage[\s\S]{0,900}?markUserMessagesRead/,
    "盖不到已读（ta 压根没接上话那句话）时就不戳",
  );
  assert.doesNotMatch(
    actionRoute,
    /markUserMessagesRead/,
    "戳的那条路由不替ta 签收未读：收未读是 ta 读到才做的事",
  );
  assert.doesNotMatch(app, /ACTION_WORD_CHANCE/, "顺口应那句已经拆了，动作不再用话接");

  const at = panel.indexOf("async function doAction(agentId)");
  assert.ok(at > 0, "戳一下的入口还在");
  const body = panel.slice(at, panel.indexOf("\n    }\n", at));
  assert.doesNotMatch(body, /typingIndicator|for \(let i = 0; i < 22/, "戳完不亮那三个点，也不在那儿干等回应");
  assert.doesNotMatch(body, /setStatus\(sent\.line\)|await sleep\(2600\)/, "成功动作只留聊天流里的那一条，不在输入框下重复提示");
  assert.match(body, /await loadPartners\(\)/, "动作完成后仍刷新伙伴列表状态");
});

test("醒来还是睡着都是ta自己的事，不看她打不打开窗口", () => {
  assert.match(app, /import \{ DOZE_SLOWDOWN, mergeDueAt, planReply \} from "\.\/lib\/reply\.js";/);
  assert.match(app, /const sleepValue = directReplyToProactive \? null : settings\.sleep/, "直接回复主动消息时沿用醒着的场景");
  assert.match(app, /const directReplyToProactive = isDirectReplyToProactive\(threadBeforeMessage\.messages\)/, "主动消息后的回复不再重复算作被吵醒");
  assert.match(
    app,
    /store\.setPartnerSettings\(agentId, \{ phone: plan\.phone \}\)/,
    "推进后的状态要存回去，下次接着算",
  );
  assert.match(app, /const watching = body\?\.watching === true/);
  assert.match(
    app,
    /const live = plan\.mode === "hand" \|\| \(plan\.mode === "dozing" && plan\.wakeDecision !== "deferred"\)/,
    "面对面和打盹都演实时那套——打盹只是演得慢",
  );
  assert.match(
    app,
    /if \(!live \|\| !watching\) \{[\s\S]{0,240}?scheduleReply\(agentId, \{ plan, messageId: stored\.id \}\)/,
    "递出去不演的那些（手机不在手）才只记一个时刻；skip 那套已经删了",
  );
  assert.doesNotMatch(app, /plan\.skip/, "不再有「掷骰子决定理不理」这回事");
  // 不再量「几千字符以内」：函数一变长就误报。改用函数边界，只要在同一个函数里喊人就算数。
  const deliverAt = app.indexOf("async function deliverScheduledReply");
  const deliverNext = app.indexOf("\n  async function ", deliverAt + 10);
  const deliverFn = app.slice(deliverAt, deliverNext > deliverAt ? deliverNext : deliverAt + 20000);
  assert.ok(deliverAt > 0, "deliverScheduledReply 得在");
  assert.match(deliverFn, /announceArrival/, "到点落库后要喊她一声");
  assert.match(app, /if \(plan\.mode === "hand"\) \{/, "已读延迟只有醒着那条还按老节奏算");
  assert.doesNotMatch(
    app,
    /markSeen|PRESENCE_WINDOW_MS|isHere\(|presence:/,
    "不许拿她的状态去推对方在不在线，也不许再摆出一个她看不到的「屋」",
  );

  assert.match(panel, /watching: document\.visibilityState === "visible"/, "她看不看只影响要不要演实时那套");
  assert.match(panel, /消息一旦被后端接收，发送门立刻打开/, "伙伴回复慢时也不能锁住发送框");
  assert.doesNotMatch(panel, /发出去了|等ta看到|正在输入…/, "发出去之后不摆进度小字，她那儿只看「未读」");
  assert.equal(panel.split('tick(col, "未读")').length - 1, 1, "只能建一次，别在分支里又建一个");
  assert.match(panel, /\}, 5000\)/, "轮询快一点，才跟得上「面对面」那一档");
});

test("异步回复在当前窗口逐条显形，不因戳一戳整段刷出来", () => {
  assert.match(panel, /const ASYNC_BUBBLE_GAP_MS = 680;/, "异步多段回复要留一点显形间隔");
  const start = panel.indexOf("const ASYNC_BUBBLE_GAP_MS");
  const end = panel.indexOf("\n    /**", start + 1);
  const block = panel.slice(start, end > start ? end : start + 1800);
  assert.match(block, /assistantPieces: \[m\.bubbles\[index\]\]/, "每次只画一段，不要整条回复一口气画完");
  assert.match(block, /await sleep\(ASYNC_BUBBLE_GAP_MS\)/, "多段之间要有轻微间隔");
  assert.match(block, /if \(current !== agentId \|\| viewSeq !== threadViewSeq \|\| generation !== renderGeneration\) return (?:restoreScroll\(added\)|added);/, "切换伙伴后停止旧窗口的显形");
  assert.match(block, /const run = appendNewQueue\.then\(\(\) => appendNewOnce\(agentId, viewSeq\)\)/, "轮询和动作刷新不能并发抢同一条消息");
  assert.match(block, /if \(current !== agentId \|\| viewSeq !== threadViewSeq \|\| generation !== renderGeneration\) return (?:restoreScroll\(0\)|0);/, "请求回包先核对窗口代次");
  assert.match(panel, /async function openPartner\(agentId\) \{[\s\S]{0,520}?\+\+threadViewSeq;[\s\S]{0,100}?closeMessageActions\(\);/, "切窗时收掉旧消息操作条");
  assert.match(panel, /function reloadCurrentThread\(agentId = current, viewSeq = threadViewSeq\)/, "历史重画使用固定伙伴和窗口代次");
});

test("自己的话只突出未读，已读收起且状态仍查得到", () => {
  const start = panel.indexOf("function readUserIds(");
  assert.ok(start > 0, "panel.html 里要有 readUserIds");
  const end = panel.indexOf("\n    }", start);
  const fn = new Function(`${panel.slice(start, end + 6)}; return readUserIds;`)();

  const u = (id, extra = {}) => ({ id, role: "user", text: "在吗", ...extra });
  const a = (id, repliedTo = null) => ({ id, role: "assistant", text: "在", ...(repliedTo ? { repliedTo } : {}) });

  assert.deepEqual([...fn([])], [], "空的不出错");
  assert.deepEqual([...fn([u("u1")])], [], "刚发出去、ta还没看：未读");
  assert.deepEqual(
    [...fn([u("u1", { readAt: "2026-09-13T00:30:00Z" })])],
    ["u1"],
    "后端落了 readAt 才算已读（刷新也在）",
  );
  assert.deepEqual([...fn([u("u1"), a("a1")])], ["u1"], "旧记录没有 repliedTo 时按最近一条用户消息兼容");
  assert.deepEqual(
    [...fn([u("u1", { unreadResetAt: "2026-09-30T14:00:00.000Z" }), a("a1")])],
    [],
    "删除后恢复未读，不能被其他旧式助手气泡误盖回已读",
  );
  assert.deepEqual(
    [...fn([u("u1"), u("u2"), a("a2", "u2")])],
    ["u2"],
    "新记录按 repliedTo 精确对应，后一句的回复不能把前一句盖成已读",
  );
  assert.deepEqual([...fn([u("u1"), a("a1"), u("u2")])], ["u1"], "后一句还搁着，不能跟着前一句一起算已读");
  assert.deepEqual(
    [...fn([u("u1"), { id: "p1", role: "assistant", kind: "poke", text: "戳了戳你" }, u("u2"), a("a2")])].sort(),
    ["u1", "u2"],
    "回一个戳也算接住了",
  );

  assert.match(panel, /if \(!read\) registerTick\(m\.id, tick\(col\)\)/, "只有未读才摆小字，且走统一登记（同一个 id 不许挂两个）");
  assert.match(panel, /const tickEl = tick\(col, "未读"\)/, "送出去那一刻先摆未读");
  assert.match(panel, /function paintTick\(node, read\)[\s\S]{0,120}?node\.remove\(\)/, "读到后收掉未读小字");
  assert.match(panelCss, /\.tick \{[\s\S]*?color: var\(--blossom\)/, "未读要用通知色突出");
  assert.doesNotMatch(panelCss, /\.tick\.read/, "已读不再单独占一个绿色状态");
  assert.match(panel, /registerTick\(started\.messageId, tickEl\)/, "刚发出去那条要把小字记上");
  assert.match(
    panel,
    /if \(started\.messageId\) \{\s*\n\s*seenIds\.add\(started\.messageId\);\s*\n\s*registerTick\(started\.messageId, tickEl\);/,
    "刚发出去那条要记一笔（已画 + 小字），不然轮询会再画一遍",
  );
  assert.doesNotMatch(panel, /answeredUserIds|opts\.answered/, "旧的只看「被没被接住」那套要换掉");

  // 后端：ta真看到那一刻要落盘（只靠屏幕上演一遍是不算数的）
  // 已读只盖到这轮真正读进去的目标上界：盖到没读的那句就是替 ta 签收。
  const storeSrc = fs.readFileSync(new URL("../lib/store.js", import.meta.url), "utf8");
  assert.match(storeSrc, /const markUserMessagesRead = \(agentId, at = new Date\(\)\.toISOString\(\), \{ throughId = null \} = \{\}\) =>/);
  assert.match(storeSrc, /boundSeq = throughId \? Number\(thread\.messages\.find\(\(row\) => row\.id === throughId\)\?\.seq \?\? -1\) : null/);
  assert.match(storeSrc, /if \(boundSeq !== null && !\(Number\(row\.seq \?\? 0\) <= boundSeq\)\) break;/);
  assert.match(storeSrc, /markUserMessagesRead,/, "store 要把ta导出");
  assert.match(app, /const readThroughId = turn\.readTargetId \?\? turn\.userMessageId;/);
  assert.match(app, /markUserMessagesRead\(agentId, new Date\(\)\.toISOString\(\), \{ throughId: readThroughId \}\)/);
  assert.match(app, /store\.markUserMessagesRead\(agentId, new Date\(\)\.toISOString\(\), \{ throughId: pending\?\.messageId \?\? null \}\)/);
  assert.match(app, /event: "turn\.read"/);
  assert.match(app, /event: "reply\.read"/);

  // 日志里别再把新形状写成 undefined（之前写成 03:30-undefined）
  assert.match(app, /sleep: `\$\{sleep\.start\} \+\$\{sleep\.hours\}h`/);
  assert.doesNotMatch(app, /sleep\.start\}-\$\{sleep\.end/, "新作息没有 end，日志别再拄它");
});

test("已读靠她真看到才盖章：拉一次记录不再顺手标已读", () => {
  // 以前 GET /thread 里有一句 store.markRead()，而轮询也走这条路——
  // 窗口开着、人跑去忙别的，消息照样被标成已读，伙伴拿着假收据来问「你咋不回我」。
  const getRoute = app.slice(
    app.indexOf('app.get("/thread/:agentId"'),
    app.indexOf('app.post("/thread/:agentId/read"'),
  );
  assert.ok(getRoute.length > 0, "要把 GET thread 那段切出来");
  assert.doesNotMatch(getRoute, /markRead/, "拉一次记录不等于她看过");

  assert.match(app, /app\.post\("\/thread\/:agentId\/read"/, "要有显式的已读上报口子");
  assert.match(app, /store\.markRead\(agentId, throughId \? \{ throughId \} : \{\}\)/, "上报要能指定她读到哪条");

  assert.match(panel, /function reportRead\(agentId = current\)/, "前端要有上报");
  assert.match(panel, /document\.visibilityState !== "visible" \|\| !document\.hasFocus\(\)/, "窗口没焦点不算看过");
  assert.match(panel, /lastReportedReadId/, "同一条不用重复报");
  assert.match(panel, /reportRead\(agentId\);[\s\S]{0,180}?void loadPartners\(\)\.catch\(/, "打开会话这一刻才算读到");
  assert.match(panel, /reportRead\(\);/, "盯回窗口时补一次");

  // 她能在窗口里打字，就说明前面那些话她看到了：发消息时把水位顺手补上
  assert.match(app, /store\.markRead\(agentId\);\s*\n\s*const stored = store\.appendMessage/);
});

test("戳一戳不再拿话去接，聊天窗里也不加解释性小字", () => {
  assert.doesNotMatch(app, /answeredAction/, "没有「用话回那一下」这条路了");
  assert.doesNotMatch(app, /actionReplySpec|tryActionWord/, "顺口应那句连同提示词一起拆干净");
  assert.doesNotMatch(panel, /接你那一下/, "聊天窗里只留正常内容，不摆这种解释性小字");
});

test("气泡看得出是两张纸：伙伴那条也改成实线边加淡影", () => {
  const css = fs.readFileSync(new URL("../ui/assets/panel.css", import.meta.url), "utf8");
  const ta = css.match(/\.row\.ta \.bubble \{[\s\S]*?\}/);
  const me = css.match(/\.row\.me \.bubble \{[\s\S]*?\}/);
  assert.ok(ta && me, "两边的气泡样式都要在");
  for (const [name, block] of [["伙伴", ta[0]], ["自己", me[0]]]) {
    assert.match(block, /border: 1px solid/, `${name}那条要实线边`);
    assert.match(block, /box-shadow:/, `${name}那条要有淡影`);
    assert.doesNotMatch(block, /dashed/, `${name}那条不用虚线`);
  }
  assert.match(ta[0], /background: var\(--bubble-ta-bg, #fff\)/, "伙伴那条有背景自适应兜底");
  assert.match(me[0], /background: var\(--bubble-me-bg, #dff0e8\)/, "自己那条有背景自适应兜底");
  assert.match(css, /\.typing \{[\s\S]{0,260}?background: var\(--bubble-ta-bg, #fff\)[\s\S]{0,120}?border: 1px solid var\(--bubble-ta-border, var\(--line\)\)/, "正在输入那三个点跟伙伴气泡同一样式");
});

test("窄页面不靠撑出横向滚动：输入区收紧后仍保住发送按钮", () => {
  assert.match(panelCss, /html, body \{[\s\S]{0,180}?overflow-x: hidden;/);
  assert.match(panelCss, /\.stream \{[\s\S]{0,140}?overflow-x: hidden;/, "聊天流只保留竖向历史滚动，不显示无意义的横向滚动条");
  assert.match(panelCss, /\.message-image \{[^}]*max-width: min\(320px, 100%\)[^}]*box-sizing: border-box;/s, "消息图片宽度受气泡可用宽度约束，不能按视口宽度溢出气泡");
  assert.match(panelCss, /@media \(max-width: 380px\)[\s\S]{0,260}?\.composer-row \{ gap: 4px; \}/);
  assert.match(panelCss, /@media \(max-width: 380px\)[\s\S]{0,360}?button\.send \{ width: 34px; height: 34px; \}/);
  assert.doesNotMatch(panelCss, /html, body \{[\s\S]{0,180}?min-width: 420px;/, "不能再用页面最小宽度把右侧控件撑出视口");
});

test("左边展板能收能展：窄了先自己收着，她的选择记住", () => {
  const match = panel.match(/<script type="module">([\s\S]*?)<\/script>/);
  assert.ok(match, "panel.html 里要有那段脚本");
  const script = match[1].replace(/^\s*import[^\n]*\n/gm, "");
  assert.doesNotThrow(() => new Function(script), "面板脚本要能解析（写错一个字整个页面白屏）");

  assert.match(panel, /class="icon-btn" id="btn-fold"/, "展板头上有收起按钮");
  assert.match(
    panel,
    /<button class="rail-btn" id="btn-unfold"[\s\S]{0,120}?<svg class="ico"[\s\S]{0,300}?hidden>/,
    "展开那个是左侧一条把手，里面是描边图标",
  );
  assert.ok(
    panel.indexOf('id="btn-unfold"') < panel.indexOf('<aside class="friends">'),
    "把手要挂在展板外面（挂进聊天头就成了那个框的设置）",
  );
  assert.doesNotMatch(panel, /unfold-btn|fold-btn/, "旧那两个式子不能留");
  assert.match(panel, /<svg class="ico" viewBox="0 0 16 16"/, "图标走 svg，不用字符");
  assert.match(panel, /<span class="rail-dot" id="rail-dot" hidden><\/span>/, "保留把手节点，方便以后恢复提醒");
  assert.match(panel, /const SHOW_UNREAD_BADGES = true/, "好友列表未读红点跟着未读数显示");
  assert.match(panel, /if \(el\.railDot\) el\.railDot\.hidden = !\(total > 0\)/, "收起把手上的未读红点跟着总未读数显示");
  assert.match(panel, /const FOLD_KEY = "chahuahui\.listCollapsed"/);
  assert.match(panel, /window\.innerWidth < FOLD_AUTO_WIDTH/, "没选过时窗口窄就先收着");
  assert.match(panel, /const autoFolds = \(\) => window\.innerWidth < FOLD_AUTO_WIDTH/, "只有窗口太窄时自动收起伙伴展板");
  assert.doesNotMatch(panel, /surfaceKind|surfaceId|page-chat/, "不再依赖宿主无法提供的页面位置字段");
  assert.match(panel, /el\.shell\.classList\.toggle\("list-collapsed", fold\)/);
  assert.match(panel, /el\.unfold\.hidden = !fold/);
  assert.doesNotMatch(panel, /el\.fold\.hidden = isPrimaryPage\(\)/, "应用内展板始终保留自己的收起入口");  assert.match(panel, /localStorage\.setItem\(foldStorageKey\(\)/, "她的选择要记住");
  assert.match(panel, /el\.fold\.addEventListener\("click", \(\) => foldByHand\(true\)\)/);
  assert.match(panel, /el\.unfold\.addEventListener\("click", \(\) => foldByHand\(false\)\)/);
  assert.match(panel, /伙伴展板收起来了/, "收着的时候空状态别还写着「左边点一位伙伴」");
  assert.match(panel, /window\.addEventListener\("resize"/, "窗口宽窄一变就要重新判，不能只在开场判一次");
  assert.match(panel, /if \(nowAuto !== foldAutoLast\)[\s\S]{0,140}?foldManual = null/, "跨过宽度档位就把手动那笔让开");  assert.match(panel, /function foldAfterPick\(\)/, "窄窗下选完伙伴要把浮层展板收回去");
  assert.match(panel, /isNarrow\(\) && !el\.shell\.classList\.contains\("list-collapsed"\)/, "窄窗选完伙伴自动收回展板");  assert.match(panel, /foldAfterPick\(\);/, "openPartner 里得真的调用它");

  const css = fs.readFileSync(new URL("../ui/assets/panel.css", import.meta.url), "utf8");
  assert.match(css, /\.shell\.list-collapsed \.friends \{ display: none; \}/, "收起来展板要让位");
  assert.match(css, /\.shell \{[\s\S]{0,180}?position: relative/, "浮层展板得有定位锚");
  assert.match(css, /@media \(max-width: 600px\)/, "要有一条窄窗断点");
  assert.match(css, /@media \(max-width: 600px\)[\s\S]{0,400}?\.friends \{[\s\S]{0,140}?position: absolute/, "窄窗下展板改成盖上去，不再挤聊天区");
  assert.match(css, /@media \(max-width: 600px\)[\s\S]{0,500}?\.row \{ max-width: 92%; \}/, "窄窗下长消息要有上限");
  assert.doesNotMatch(css, /@media \(max-width: 600px\)[\s\S]{0,500}?\.row \{ width:/, "窄窗不能用固定或 max-content 宽度撑开消息行");
  assert.match(css, /@media \(max-width: 600px\)[\s\S]{0,700}?\.msg-col, \.msg-line, \.msg-line > \.bubble \{ max-width: 100%; \}/, "窄窗下长消息不能溢出消息行");
  assert.match(css, /@media \(max-width: 600px\)[\s\S]{0,900}?\.msg-line \{ position: relative; \}/, "窄窗下时间要脱离消息宽度计算");
  assert.match(css, /@media \(max-width: 600px\)[\s\S]{0,1100}?\.msg-time \{ position: absolute; bottom: 0; \}/, "窄窗下时间不能参与挤压气泡");
  assert.match(css, /\.rail-btn\[hidden\] \{ display: none; \}/, "display:grid 会盖掉 [hidden]，得自己关一道");
  assert.match(css, /\.rail-btn \{[\s\S]{0,240}?position: absolute/, "把手贴在窗口边缘浮着，不占排版的位子");
  assert.match(css, /\.rail-btn \{[\s\S]{0,280}?top: 50%/, "竖直居中");
  assert.match(css, /\.rail-btn \{[\s\S]{0,400}?border-radius: 0 var\(--r-md\) var\(--r-md\) 0/, "只圆右边，像从边缘长出来的");
  assert.match(css, /\.rail-btn \{[\s\S]{0,560}?opacity: \.5/, "平时半透明，鼠标搭上去才亮");
  assert.match(css, /\.rail-btn:hover[\s\S]{0,160}?opacity: 1/, "hover 要真的亮起来");
  assert.match(css, /\.ico \{[\s\S]{0,160}?stroke: currentColor/, "图标颜色跟着按钮走");
  assert.match(css, /\.rail-dot \{[\s\S]{0,160}?background: var\(--blossom\)/, "小点用那朵花的粉");
});

test("伙伴列表只保留茶话会自己的展板，不注册 Hana 左侧功能面板", () => {
  const card = manifest.contributes.cards.find((row) => row.id === "panel");
  assert.equal(card.functionPanel, undefined, "不再注册 Hana 左侧伙伴栏");
  assert.equal(card.fpFullPanel, undefined, "不再声明完整功能面板");
  assert.doesNotMatch(panel, /chahuahui\.navigation\.selected|bindNavigationSelection|publishNavigationSelection/, "不再保留跨文档伙伴切换同步");
  assert.doesNotMatch(panelCss, /data-surface-mode="page"/, "任何挂载形态都保留茶话会自己的伙伴展板");
});

test("茶话会额外贡献一张画布小卡，跟主对话框并排用", () => {
  const page = manifest.contributes.cards.find((row) => row.id === "panel");
  const canvas = manifest.contributes.cards.find((row) => row.id === "canvas");
  assert.ok(canvas, "要有一张能拖到画布上的普通卡");
  assert.equal(page.realization, "page", "整页那张不动，还是独占一整页");
  assert.equal(page.siteNavEntry, true, "整页那张照旧进导航");
  assert.equal(canvas.route, "/panel.html", "两张卡共用同一份聊天账和同一个页面");
  assert.equal(canvas.realization, undefined, "画布卡不声明整页（缺省就是画布卡）");
  assert.equal(typeof canvas.face?.image, "string", "每张卡都得有封面");
  assert.ok(fs.existsSync(new URL(`../ui/${canvas.face.image}`, import.meta.url)), "封面文件要真的在 ui/ 下");
  assert.equal(canvas.siteNavEntry, undefined, "画布卡不占整页导航位");

  assert.match(panel, /const HOST_SLOT = \(\(\) => \{[\s\S]{0,220}?hana\.lifecycle\?\.getSnapshot\?\.\(\)\.slot/, "页面要认宿主把自己放在整页还是画布卡上");
  assert.match(panel, /const FOLD_KEY_CANVAS = "chahuahui\.listCollapsed\.canvas"/, "画布卡用自己那份折叠偏好");
  assert.match(panel, /const foldStorageKey = \(\) => \(isCanvasSlot\(\) \? FOLD_KEY_CANVAS : FOLD_KEY\)/, "两份页面各记各的收/展，别互相顶掉");
  assert.match(panel, /el\.shell\.dataset\.slot = HOST_SLOT/, "外壳上标出形态，样式要按形态分开时认这个");
});

test("关系破例只在真实成功提交点落账，并使用稳定幂等键", () => {
  assert.match(app, /id: `sleep\.wake\|\$\{triggerMessageId\}`/);
  assert.match(app, /id: `voice\.frequency\|\$\{stored\.id\}`/);
  assert.match(app, /id: `sticker\.permission\|\$\{stored\.id\}`/);
  assert.match(app, /id: `reply\.advice-style\|\$\{stored\.id\}`/);
  assert.match(app, /if \(prepared\.decision\.layer === "exception"\)/, "普通语音不能记成破例");
  assert.match(app, /if \(pending\?\.wakeDecision !== "exception" \|\| pending\?\.wakeOutcome !== "committed"\) return null/);
  assert.match(app, /if \(composed\.stickerException\)/, "普通图库表情不能记成关系破例");
  assert.match(app, /observeAdviceStyle\(text, "comfort-first"\)\.observed/, "文本行为必须观察真实输出，不能只凭提示词落账");
  assert.match(app, /wakeDecision: sleepPolicy\.wakeDecision\?\.decision \?\? sleepPolicy\.wakeDecision/, "睡眠策略对象必须把真实 decision 交给回复排期");
});

test("相处理解放进现有记忆页，纠错失败会保留聊天、预览和确认按钮", () => {
  assert.match(settings, /我们相处出来的理解/);
  assert.match(settings, /只在你和 \$\{partner\.name\} 之间/);
  assert.match(settings, /所有伙伴都这样理解/);
  assert.match(settings, /没写进去：[\s\S]*?上面的聊天和建议都还在，可以重试/);
  assert.match(settings, /apply\.disabled = false;\s*apply\.textContent = "确认修改"/);
  assert.doesNotMatch(settings, /exception 次数|emerging|settled 阈值|confidence/);
});

test("旧 facts 迁移在启动后异步运行，完成后才进入主动巡检", () => {
  assert.match(app, /async function migrateLegacyFactsOnce\(\)[\s\S]*?partners = await listAllPartners\(\)/, "隐藏伙伴也要迁移，不能等再次重启");
  assert.match(app, /ensureLegacyFactsMigration\(\)\.catch\(\(\) => \{\}\)\.finally/);
  assert.match(app, /async function runProactiveTick\(options = \{\}\) \{\s*await ensureLegacyFactsMigration\(\)/, "定时与手动主动巡检都必须先过迁移硬屏障");
  assert.match(app, /async function runAwaitingTick\(\) \{\s*await ensureLegacyFactsMigration\(\)/, "等回音也不能抢在迁移前发送");
  assert.match(app, /existingGuides: \[\.\.\.userBook\.guides, \.\.\.book\.guides\]/, "迁移要同时检查 user-wide 与伙伴级同源 guide");
});

test("等回音也过主动硬门并在真实发送后记配额，暂存意图被拦时显式留住", () => {
  const awaitingAt = app.indexOf("async function runAwaitingTickInternal");
  const awaitingEnd = app.indexOf("async function deliverNudge", awaitingAt);
  const awaitingBody = app.slice(awaitingAt, awaitingEnd);
  assert.match(awaitingBody, /gateCheck\(\{[\s\S]*?relationalPolicy: contactPolicy/);
  const deliverAt = app.indexOf("async function deliverNudge");
  const deliverEnd = app.indexOf("function recordWatch", deliverAt);
  const deliverBody = app.slice(deliverAt, deliverEnd);
  assert.match(deliverBody, /noteAwaitingSent/);
  assert.match(deliverBody, /noteSent\(/);
  assert.match(app, /function withGlobalAutonomousLane/);
  assert.match(app, /withAutonomousLane\(agentId, \(\) => withGlobalAutonomousLane/);
  assert.match(app, /const finalGate = autonomousGateNow\(agentId, "proactive"\)[\s\S]{0,1200}?noteSent\(/, "proactive 必须在全局锁内二次过门并记账");
  assert.match(awaitingBody, /withGlobalAutonomousLane[\s\S]{0,700}?autonomousGateNow\(agentId, "awaiting"\)/, "awaiting 必须在全局锁内二次过门");
  assert.match(app, /staged: \[pending\.intent, \.\.\.pending\.rest\]/, "gate 拦住时旧暂存意图要显式写回");
  assert.match(app, /const seedCandidate = followup\?\.read[\s\S]{0,220}?pickSeed\(seedBook, \{[\s\S]{0,220}?mutedIds: mutedMotifIds\(moodBook\)/, "临门先端手上的种子，种子也就那一份");
  // 2026-10-29 来源交错：发现先算一份「有没有」，候选那一步只取用，不再重算。
  assert.match(app, /const discoveryReady = followup\?\.read \? null : nextDiscovery\(state\.interestLearning, now\)/, "时效发现只算一次");
  assert.match(app, /const candidateDiscovery = followup\?\.read \|\| candidateSeed[\s\S]{0,90}?: discoveryReady;/, "临门只剩种子或时效发现二选一");
  // 2026-10-20：种子与发现先过「观察式每日一条」的闸，出站那一步取的是闸后的候选（cappedSeed/cappedDiscovery）。
  assert.match(app, /discoveryForProactiveMessage\(cappedDiscovery, \{ exception: gate\.exception \}\)/, "夜间例外不得消耗兴趣发现");
  assert.match(app, /const shareableDiscovery = interestContent(?: && !shareableVideo && !shareableNews)? \? discoveryForProactiveMessage\(discovery, \{ exception \}\) : null/, "发送阶段只使用实际需要的兴趣素材");
  assert.match(app, /if \(shareableDiscovery\) \{[\s\S]{0,250}?markDiscoveryShared\(current\.interestLearning, shareableDiscovery\.id/, "例外和未采用发现都不落已分享状态");
  assert.doesNotMatch(app, /sent\.gateBlocked && readyTopic/, "用户旧话题不能再从暂存旁路进入主动话题");
});

test("被吵醒那一段：先有脾气再回正事，脾气还是ta自己的", () => {
  assert.match(app, /function wakeBlockFor\(agentId, now = new Date\(\)\)/, "被吵醒那段要现算：排期时在睡、写的时候可能已经醒了");
  assert.match(app, /dozingNow\(now, settings\.sleep\)/);
  assert.match(app, /【你正睡着，被吵醒了】/);
  assert.match(app, /不要写「抱歉在睡觉」这种客套/, "不要写成客服话术");
  assert.match(app, /困倦不等于每次都要说「再睡五分钟」/, "再睡五分钟不能成为固定台词");
  assert.match(app, /每次先有一个符合当下状态的醒来反应，再接她的话/, "不能为了避免重复而跳过醒来反应");
  assert.match(app, /含糊确认是谁在叫、带起床气抱怨、先问时间或发生了什么、嘴硬说自己已经醒了，或短暂撒娇/, "唤醒反应要给伙伴留出性格差异");
  assert.match(app, /回完接着睡/, "不用装精神");
  assert.match(app, /count >= 3/, "同一觉里被吵醒多次，脾气要升级");
  assert.match(app, /wakeNight,/);
  assert.match(app, /wakeCount:/);
  // 她那边也演得慢：睡着时整段节奏往后拖
  assert.match(app, /if \(turn\.mode === "dozing"\) rhythm\.speed = /);
  assert.match(app, /wakeText: wakeBlockFor\(agentId\)/);
  assert.match(
    panel,
    /const started = await api\("POST", "turns"/,
    "她那边不用改：慢不慢都是后端算好的 readAfterMs",
  );
});

test("排期回复生成中时，恢复巡检不会重复调度", () => {
  assert.match(app, /const deliveringReplies = new Set/);
  assert.match(app, /deliveringReplies\.add\(agentId\)/);
  assert.match(app, /pendingReplies\.has\(partner\.id\) \|\| deliveringReplies\.has\(partner\.id\)/);
});

test("她一口气说了好几条：全看到、挑着回、剩下的话头进话题本", () => {
  // 撤掉那句没意义的「顺口应一句」
  assert.match(app, /function cancelPendingActionReply\(agentId\)/);
  assert.match(app, /if \(cancelPendingActionReply\(agentId\)\)/);
  assert.match(app, /event: "action\.answer\.cancelled"/);
  assert.match(
    app,
    /if \(pendingReplies\.has\(agentId\)\) \{[\s\S]{0,140}?action\.answer\.skipped/,
    "已经有一句实在话要回了，就不要再补一句顺口应",
  );
  // 她一口气好几条 → 马上过一遍话题本（没接住的话头以后当由头）
  assert.match(app, /function scheduleMemoryWork\(agentId, \{ burst = 0 \} = \{\}\)/);
  assert.match(app, /maybeExtractTopics\(agentId, \{ force: burst >= 2 \}\)/);
  assert.match(app, /burst: made\.burst \?\? 0/);
  assert.match(app, /let burst = 0;[\s\S]{0,220}?burst \+= 1;/, "数的是她连着说的那几条");

  // 提示词里允许只接一两个话头
  const promptSrc = fs.readFileSync(new URL("../lib/prompt.js", import.meta.url), "utf8");
  assert.match(promptSrc, /客服清工单/);
  assert.match(promptSrc, /挑你自己最想接的一两个说/);
  assert.match(promptSrc, /别硬凑/);
});

test("时间感是茶话会自己带的，不靠别的插件", () => {
  const promptSrc = fs.readFileSync(new URL("../lib/prompt.js", import.meta.url), "utf8");
  assert.match(app, /import \{[^}]*\bspokenClock\b[^}]*\btimeBlock\b[^}]*\} from "\.\/lib\/clock\.js"/, "自己有一块表");
  assert.match(app, /currentMessageId: currentMessageId \|\| repliedTo/, "普通回复要锚定正在接的话");
  assert.match(app, /messages: store\.getThread\(agentId\)\.messages/, "拿的是这个人自己的聊天记录");
  assert.match(app, /timeText,/, "得递进提示词");
  assert.match(promptSrc, /if \(timeText && timeText\.trim\(\)\) live\.push/, "时间算「当下」，收在易变段末尾");
  // 时间不是一个数字报出来就行，得把「距上次多久、今天她说没说话」一并递过去
  assert.match(app, /userName: USER_NAME/);
  // 困不困按ta自己那份作息算，不另设一套
  assert.match(app, /sleep: store\.getPartnerSettings\(agentId\)\.sleep/);
});

test("连续发送时不再被回复动画占住发送门", () => {
  const sendStart = panel.indexOf("async function send()");
  const sendEnd = panel.indexOf("el.send.addEventListener", sendStart);
  const sendBody = panel.slice(sendStart, sendEnd);
  assert.match(sendBody, /accepted = true/);
  assert.match(sendBody, /消息一旦被后端接收，发送门立刻打开/);
  assert.doesNotMatch(sendBody, /typingIndicator\(\)|turns\/\$\{started\.turnId\}/, "发送回合不再独占输入框或单独播放回复");
  assert.match(panel, /async function appendNewOnce\(agentId, viewSeq\)[\s\S]{0,2600}?ASYNC_BUBBLE_GAP_MS/, "回复仍由轮询按分条节奏显形");
});

test("表情包没发出来，日志里分得清是「没想甩」还是「想甩没对上」", () => {
  assert.match(app, /marker: composed\.marker \|\| null/, "诊断要记下ta这回自己想甩的词");
  assert.match(app, /return \{ bubbles, sentSticker: Boolean\(stickerBubble\), stickerId, stickerException, marker: mark\.keyword \|\| "" \}/);
});

test("聊天窗头部那个头像是反复用的节点：换到没头像的伙伴不能挂着上一位的脸", () => {
  const at = panel.indexOf("async function paintAvatar(");
  assert.ok(at > 0, "panel.html 里要有 paintAvatar");
  const body = panel.slice(at, panel.indexOf("\n    }", at));
  assert.match(body, /box\.dataset\.avatarWant = want/, "每一笔都记下这次是替谁要的图");
  assert.match(
    body,
    /box\.dataset\.avatarWant !== want\) return/,
    "图回来时已经换成别人了，这笔就作废，不许盖上去",
  );
  assert.match(body, /box\.dataset\.avatarWant !== want\) applyAvatarImage\(box, null\)/, "换伙伴先摘掉上一位的图，不等网络回包");
  const applyAt = panel.indexOf("function applyAvatarImage(");
  const applyBody = panel.slice(applyAt, panel.indexOf("\n    }", applyAt));
  assert.match(applyBody, /im\.removeAttribute\("src"\)/, "清图统一摘掉 src");
  assert.match(applyBody, /ph\.hidden = false/, "摘完得把首字露出来，不是留个空框");
  assert.match(
    panelCss,
    /\.chat-av \.im\[hidden\][\s\S]{0,90}?display: none/,
    "display:block 会盖掉 [hidden]，藏图得自己关一道",
  );
});

test("动作文案写成「隐晦」那种要重写一次，两次都不行才换兜底", () => {
  assert.match(app, /const tryWrite = async \(\) =>/, "写一句、判一句");
  assert.match(
    app,
    /ok: isValidActionTemplate\(styleId, cleaned\) && isSafeActionText\(cleaned\)/,
    "合格 = 格式对 + 不踩线",
  );
  assert.match(app, /written = await tryWrite\(\);/, "不合格就当场重来一次");
  assert.match(app, /event: "action\.template\.retry"/, "重写这件事要留一笔");
  assert.match(app, /fallbackActionTemplate\(styleId\)/, "两次都不行才上兜底句");
  assert.match(app, /const oldOk = isValidActionTemplate\(styleId, oldText\) && isSafeActionText\(oldText\)/, "旧句子好好的就别动它");
  assert.match(app, /tone: current\?\.tone \?\? null/, "上次挑的哪一档要接着用");
  assert.match(app, /const picked = parseToneReply\(attempt\)/, "ta挑的调子要认出来");
  assert.match(app, /tone: written\.tone \?\? null/, "挑的调子要存下来");
  assert.match(app, /knowingText: buildKnowingText\(/, "挑哪一档跟熟到哪一步有关（表里那套账）");
});

test("已完成的回合不再锁死下一次发送，失败消息会留在输入框", () => {
  assert.match(
    app,
    /turn\.agentId === agentId && \["pending", "generating"\]\.includes\(turn\.status\)/,
    "只有尚未完成的回合能挡发送",
  );
  assert.match(app, /\|\| pendingReplies\.has\(agentId\)/, "已排队的异步回复也不能和实时回合并行");
  assert.match(app, /const COMPLETED_TURN_TTL_MS = 10 \* 60 \* 1000/, "完成回合要定期回收");
  assert.doesNotMatch(
    app,
    /turn\.agentId === agentId && \["pending", "generating", "ready"\]\.includes\(turn\.status\)/,
    "ready 不能继续占发送锁",
  );
  assert.match(panel, /const pendingDrafts = new Map\(\)/, "失败原话要按伙伴暂存");
  assert.match(panel, /pendingDrafts\.set\(agentId, \{ text, revision: inputVersion \}\)/, "请求失败要留下原话");
  assert.match(panel, /const draft = pendingDrafts\.get\(agentId\)/, "切回来要取回原话");
  assert.match(panel, /const edited = inputOwner === agentId && inputRevision !== inputVersion/, "用户改过新文字时不能覆盖");
  assert.match(panel, /let accepted = false/, "区分发送是否已被后端接受");
  assert.match(panel, /accepted = true/, "POST 成功后不再把轮询失败当成未发送");
  assert.match(panel, /没送出去，已经替你留着了/, "恢复时要让用户知道原话还在");
  assert.match(panel, /busy = false;[\s\S]{0,120}?if \(current !== agentId \|\| turnSeq !== threadViewSeq\) return;/, "旧窗口请求只释放内部锁，不改新窗口按钮");
});

test("明显聊天收尾先经过本地句号护栏，模型不再被迫接话", () => {
  assert.match(app, /shouldQuietClose\(windowed, currentMessageId \|\| repliedTo\)/);
  assert.match(app, /obvious-closing-signal/);
  assert.match(app, /reason: "silent"/);
});

test("伙伴每轮都能按性格安静收尾，且异步排期不把这个结果当失败", () => {
  assert.match(app, /replyText: replyChoiceBlock\(\{ userName: USER_NAME \}\)/, "回应出口每轮都给到模型");
  assert.match(app, /isNoReply\(cleanedText\)/, "只认整条不回标记");
  assert.match(app, /event: "reply\.silent"/, "安静收尾要和模型失败区分开");
  assert.match(app, /if \(made\.reason === "silent" \|\| made\.reason === "passed"\)/, "异步排期不因安静收尾重试");
  assert.match(app, /turn\.status = "ready";[\s\S]{0,100}?turn\.bubbles = \[\]/, "实时回合空气泡也正常结束");
  assert.match(app, /store\.setPendingReply\(agentId, \{[\s\S]{0,180}?dueAt: new Date\(merged\)\.toISOString\(\),[\s\S]{0,80}?mode/, "待回复的到点要落盘");
  assert.match(app, /store\.setPendingReply\(agentId, \{[\s\S]{0,160}?mode: `live-\$\{plan\.mode\}`[\s\S]{0,160}?messageId: stored\.id/, "实时生成启动前也要落恢复凭证");
  assert.match(app, /async function recoverPendingReplies\(\)/, "重启后要恢复挂起的回复");
  assert.match(app, /const tail = messages\.slice\(lastAssistant \+ 1\)\.filter\(\(row\) => row\?\.role === "user" && isSpeechMessage\(row\)\s*&& !isEndedIncomingInvite\(partner\.id, row\)\)/, "旧排期找最近回复后的真消息，不把已结束的邀请重新当作待回的话");
  // 候选条件后来多了一道「挂着不可用提示的不算」（防每五分钟重试刷屏），
  // 这里守的还是原意：unreadResetAt（删除后恢复未读）必须被排除在外。
  assert.match(app, /tail\.find\(\(row\) => !row\.readAt && !row\.unreadResetAt && !row\.recalled[^)]*\)/, "删除后明确恢复未读的原话不能被旧账恢复流程自动重回");
  assert.match(app, /reply\.recovered\.unread-reset/, "旧排期如果还指着被删除的原话，要清掉而不是重发");
  assert.match(panel, /\|\| m\.proactive \|\| m\.nudge \|\| \["action", "tavern-opening"\]\.includes\(m\.kind\)/, "主动消息、戳一戳和动作不算接住原话");
  assert.match(panel, /if \(m\.repliedTo\) answered\.add\(String\(m\.repliedTo\)\)/, "脏 repliedTo 不能把用户原话算已读：先过本轮的静默判定");
  assert.match(app, /repliedTo === targetMessageId/, "恢复前要识别已落盘的同一条回复，避免关机时重复生成");
  assert.match(app, /repliedTo: pending\?\.messageId \?\? null/, "异步恢复落盘时要保留回复目标，幂等判断才有依据");
  assert.match(app, /threadGenerations\.set\(agentId, threadGeneration\(agentId\) \+ 1\)/, "清空聊天要让旧回包失效");
  assert.match(app, /cancelScheduledReply\(agentId\)/, "清空聊天要取消旧的排期定时器");
  assert.match(app, /if \(made\.reason === "stale"\) return/, "清空后旧投递不能重新排出一条待办");
  assert.match(app, /const responseInFlight = /, "回复进行中仍允许新消息进入队列");
  assert.match(app, /mode: "queued", queued: true/, "进行中的新消息要明确记为待回应");
  assert.match(app, /const replyTargetId = \[\.\.\.windowed\]\.reverse\(\)\.find/, "回复要记录本轮实际覆盖的最后一条用户消息");
  assert.match(app, /repliedTo: replyTargetId/, "回复目标要落到实际覆盖边界，避免队列重复回应");
  assert.match(app, /function scheduleQueuedReply\(agentId, repliedTo\)/, "当前回复结束后要接住生成期间的新消息");
});

test("输入框有内置 Emoji 与现有表情包页，表情包先加入待发送区", () => {
  assert.match(panel, /id="btn-emoji"/);
  assert.match(panel, /id="emoji-grid"/);
  assert.match(panel, /id="emoji-tabs"/);
  assert.match(panel, /id="sticker-grid"/);
  assert.match(panel, /id="sticker-search"/);
  assert.match(panel, /const BUILTIN_EMOJI = \[/);
  assert.match(panel, /library\/stickers/);
  assert.match(panel, /stickerId,/);
  assert.match(panel, /selectSticker\(row\)/);
  assert.match(panel, /renderStickerTabs/);
  assert.match(panel, /renderStickerRows/);
  assert.match(panel, /library\/stickers/);
  assert.match(panel, /sticker-source/);
  assert.match(panel, /library\/import/);
  assert.match(app, /app\.get\("\/library\/stickers"/);
  assert.match(app, /app\.get\("\/sticker-source"/);
  assert.match(app, /app\.post\("\/library\/import"/);
  assert.match(app, /app\.post\("\/turns"[\s\S]{0,1400}?body\?\.stickerId/);
  assert.match(app, /const userBubbles = \[/);
  assert.match(app, /kind: "sticker"/);
  assert.match(app, /app\.get\("\/sticker\/:agentId\/:id"/);
});

test("表情包：分组升格成顶层 tab，加号在后面，管理态才能删", () => {
  // 两个固定 tab：Emoji 和表情包（也就是全部），分组排在他俩后面
  assert.match(panel, /put\("Emoji", \{ active: emojiPage === "emoji"/);
  assert.match(panel, /put\("表情包", \{[\s\S]{0,120}?pickStickerGroup\("__all"\)/);
  assert.match(panel, /for \(const group of stickerGroups\) \{[\s\S]{0,200}?put\(group\.name/);
  assert.match(panel, /put\("＋", \{\s*extra: "add",\s*title: "新建分组",\s*onClick: \(\) => \(el\.stickerNewGroup\.hidden \? openNewGroupRow\(\) : closeNewGroupRow\(\)\),/);
  // 第二层那排分组 tab 不能再有
  assert.doesNotMatch(panel, /sticker-group-tabs/);
  assert.doesNotMatch(panelCss, /\.sticker-group-tab/);
  // 删图要两步：先变「再点」，第二下才真发请求
  assert.match(panel, /async function armOrRemoveSticker\(stickerId\) \{[\s\S]{0,200}?if \(armedStickerId !== stickerId\)/);
  assert.match(panel, /api\("DELETE", `library\/stickers\/\$\{encodeURIComponent\(stickerId\)\}`\)/);
  assert.match(panel, /api\("DELETE", `library\/groups\/\$\{encodeURIComponent\(group\.id\)\}`\)/);
  assert.match(app, /app\.delete\("\/library\/stickers\/:id"/);
  assert.match(app, /app\.delete\("\/library\/groups\/:id"/);
  // 管理态下点图不该加入待发送区
  assert.match(panel, /if \(!manageMode\) selectSticker\(row\)/);
});

test("表情包：管理态能改分组名，改不成就留在原地让她重试", () => {
  assert.match(panel, /id="sticker-group-rename"[^>]*>改名</);
  assert.match(panel, /id="sticker-rename-row"[\s\S]{0,300}?id="sticker-rename-ok"/, "改名是就地一行，不弹窗");
  assert.match(panel, /function openRenameRow\(group\) \{[\s\S]{0,300}?el\.stickerRenameName\.value = group\.name;/, "打开就把现在的名字摆进去，改的是同一个不是空白");
  assert.match(panel, /async function submitRenameGroup\(\)[\s\S]{0,1400}?await api\("PATCH", `library\/groups\/\$\{encodeURIComponent\(group\.id\)\}`, \{ name \}\)/);
  assert.match(panel, /catch \(error\) \{\s*setStatus\(`名字没改成：\$\{error\.message\}`\);/, "没改成不收起输入框");
  assert.doesNotMatch(panel, /async function submitRenameGroup\(\)[\s\S]{0,1400}?catch \(error\) \{[\s\S]{0,200}?closeRenameRow\(\)/, "失败时把改名行收掉就等于把她填的字吞了");
  assert.match(panel, /el\.stickerRenameName\.addEventListener\("keydown"[\s\S]{0,300}?event\.key === "Enter"/);
  assert.match(panel, /event\.key === "Escape"[\s\S]{0,120}?closeRenameRow\(\)/, "Esc 能退出，不逼她");
  // 改名和删分组一样，只在管理态、且停在自定义分组上时出现
  assert.match(panel, /el\.stickerGroupRename\.hidden = !\(manageMode && activeStickerGroup !== "__all"\)/);
  assert.match(panel, /if \(el\.stickerGroupRename\.hidden\) closeRenameRow\(\);/);
  assert.match(app, /app\.patch\("\/library\/groups\/:id"/);
  assert.match(app, /renameStickerGroup\(ctx\.dataDir, String\(c\.req\.param\("id"\) \?\? ""\), body\?\.name\)/);
  // 名字里不能留「它」指伙伴
  assert.doesNotMatch(panel, /sticker-[a-z-]*(group|rename)[a-z-]*[\s\S]{0,60}?它/);
});

test("表情包图库：图片能拖着换位置，右键能置顶", () => {
  // 盘上记住顺序：拖动和置顶都落在同一本账上，刷新后不跑回去
  assert.match(app, /app\.post\("\/library\/stickers\/order"/);
  assert.match(app, /app\.post\("\/library\/stickers\/:id\/pin"/);
  assert.match(panel, /cell\.dataset\.stickerId = row\.id;/);
  assert.match(panel, /cell\.draggable = canDrag;/, "管理态和正在搜图的时候不给拖");
  assert.match(panel, /img\.draggable = false;/, "图片别抢拖动，抢了拖出来的是一张幽灵图，格子排不动");
  assert.match(panel, /api\("POST", "library\/stickers\/order", \{ ids \}\)/);
  assert.match(panel, /api\("POST", `library\/stickers\/\$\{encodeURIComponent\(row\.id\)\}\/pin`, \{ position \}\)/);
  // 拖动只动这一屏可见的那些图的坑位，别的图不能跟着跳
  assert.match(panel, /const moving = new Set\(ordered\);/, "只重排看得见的这一屏");
  assert.match(panel, /slots\.forEach\(\(slot, i\) => \{ full\[slot\] = ordered\[i\]; \}\);/, "按原来那几个坑位对齐");
  // 右键菜单挂在 body 上，跟着鼠标开
  assert.match(panel, /stickerMenu\.className = "sticker-menu"/);
  assert.match(panel, /document\.body\.appendChild\(stickerMenu\)/);
  assert.match(panel, /stickerMenuButton\("置顶"/);
  assert.match(panel, /stickerMenuButton\("放到最后"/);
  assert.match(panelCss, /\.sticker-menu \{[^}]*position: fixed;/s);
  // 没存上就退回原来的顺序，别让屏幕上的和盘上的不一样
  assert.match(panel, /catch \(error\) \{\s*if \(seq !== stickerOrderSeq\) return;\s*applyStickerOrder\(previous\);\s*setStatus\(`位置没存上/);
  // 连着拖的时候只让最新那份回包改屏幕
  assert.match(panel, /const seq = \+\+stickerOrderSeq;/);
});

test("表情包面板：[hidden] 要有样式兜底，不然两块会同时冒出来", () => {
  assert.match(panelCss, /\.emoji-grid\[hidden\], \.sticker-grid\[hidden\], \.sticker-picker\[hidden\] \{ display: none; \}/);
  assert.match(panelCss, /\.sticker-import\[hidden\]/);
  assert.match(panelCss, /\.emoji-drawer\[hidden\]/);
  assert.match(panelCss, /\.sticker-tools\[hidden\]/);
});

test("表情包图库：图少的时候不摆搜索那一行（一屏能看完就不用找）", () => {
  assert.match(panel, /id="sticker-search-row"/);
  // 格子缩到五十来像素之后一屏能放开四十来张，阈值跟着往上抬
  assert.match(panel, /const SEARCH_FROM = 20;/);
  assert.match(panel, /const wantSearch = stickerRows\.length > SEARCH_FROM;/);
  assert.match(panel, /el\.stickerSearchRow\.hidden = !wantSearch;/);
  assert.match(panel, /if \(!wantSearch && el\.stickerSearch\.value\) el\.stickerSearch\.value = ""/, "藏起来的时候顺手清掉关键词，免得看不到框但结果被筛了");
  assert.match(panel, /stickerSearchRow: document\.getElementById\("sticker-search-row"\)/);
});

test("表情包网格：列数跟着窗口走，不写死四列", () => {
  // 写死 4 列的时候，宽窗口会把四个格子扯成三百多像素见方，抽屉装不下，一行都露不全
  assert.match(panelCss, /\.sticker-grid \{ grid-template-columns: repeat\(auto-fill, minmax\(50px, 1fr\)\); gap: 8px; \}/);
  assert.match(panelCss, /\.sticker-source-grid \{[^}]*repeat\(auto-fill, minmax\(50px, 1fr\)\)/s);
  assert.doesNotMatch(panelCss, /\.sticker-grid \{ grid-template-columns: repeat\(4,/);
  assert.doesNotMatch(panelCss, /\.sticker-source-grid \{[^}]*repeat\(4,/s);
  // 抽屉抬高一档，一屏多看半行
  assert.match(panelCss, /\.emoji-drawer \{[^}]*max-height: min\(460px, 58vh\);/s);
});

test("表情包悬浮预览：节点挂在 body 上，才躲得开滚动容器的裁剪", () => {
  assert.match(panel, /hoverPreview\.className = "sticker-hover-preview"/);
  assert.match(panel, /document\.body\.appendChild\(hoverPreview\)/, "挂 body，不能挂抽屉里：抽屉和网格两层都 overflow，放大出来的部分会被裁");
  assert.match(panelCss, /\.sticker-hover-preview \{[^}]*position: fixed;/s);
  assert.match(panel, /\.sticker-pick, \.sticker-source-choice/, "两个网格共用一套委托");
  assert.match(panel, /function hideStickerPreview\(\)/);
  // 抽屉收起、切页、滚动都要收掉，不能留在屏幕上
  assert.match(panel, /function closeEmojiDrawer\(\) \{[\s\S]{0,160}?hideStickerPreview\(\);/);
  assert.match(panel, /if \(!stickers\) imageJobs\.length = 0;\s*clearSourceSentinel\(\);\s*hideStickerPreview\(\);/);
  assert.match(panel, /grid\.addEventListener\("scroll", hideStickerPreview/);
});

// 网格里曾经为了显示五十像素的格子去驮一兆多的原图，两百多张铺满一屏就是几百 MB，
// 她那边看到的是「等半天 + 一堆空格子」。现在：后端缩到 256 再发，屏幕外的等露脸才取。
test("表情包网格只取缩略图，屏幕外的等露脸再取", () => {
  assert.match(app, /app\.get\("\/sticker-thumb\/:agentId\/:id"/, "缩略图要走自己的路由");
  assert.match(app, /app\.get\("\/source-sticker-thumb\/:id"/);
  // 自己图库里的图在来源快照里根本没有：缩不出来时必须退回自己的原图，
  // 不然就掉下去查快照、拿到 404，格子上永远一个破图。
  assert.match(
    app,
    /const ownRow = readStickerRow\(ctx\.dataDir, id\);[\s\S]{0,700}?const own = readStickerBytesOf\(ctx\.dataDir, ownRow\);\s*if \(own\) return c\.body\(own\.bytes/,
    "缩略图缩不出来时要发这张自己的原图",
  );
  assert.match(panel, /const IMAGE_CONCURRENCY = 6;/);
  assert.match(panel, /queueStickerImage\(img, row\.id, \{ thumb: true, root: el\.stickerGrid \}\)/, "图库网格走缩略图");
  assert.match(panel, /queueStickerImage\(img, row\.id, \{ source: true, thumb: true, root: el\.stickerSourceGrid \}\)/, "进货网格也走缩略图");
  assert.match(panel, /const url = await loadSticker\(stickerId\);/, "真发出去的那一张仍然取原图");
  // 排队取图得排在挂进文档之后，不然量不出位置
  assert.match(panel, /el\.stickerGrid\.appendChild\(cell\);\s*\/\/[^\n]*\n\s*queueStickerImage\(/);
  assert.match(panel, /rootMargin: "240px 0px"/, "留一屏左右的提前量，滚上去不用等");
  assert.match(panel, /function dropLazyImages\(\)/);
  assert.match(panel, /el\.stickerGrid\.innerHTML = "";\s*imageJobs\.length = 0;\s*dropLazyImages\(\);/, "重画之前先把等着的那批扔掉");
  // 一次抖动就记成永久没有的话，那个格子以后永远空着
  assert.match(panel, /if \(url\) stickerCache\.set\(key, url\);/);
});

test("表情包抽屉：头尾不许被挤扁，中间那块自己滚（flex + min-height:0）", () => {
  assert.match(panelCss, /\.emoji-tabs, \.sticker-picker-head, \.sticker-tools, \.sticker-note, \.sticker-import-foot \{ flex: none; \}/);
  assert.match(panelCss, /\.emoji-grid, \.sticker-grid, \.sticker-source-grid \{ flex: 1 1 auto; min-height: 0; \}/);
  assert.match(panelCss, /\.sticker-picker \{ flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; \}/);
  assert.match(panelCss, /\.sticker-import \{ flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; \}/);
});

// 踩过的坑：Hana 页面跑在 webview 里，Electron 不实现 window.prompt，
// 调下去既没窗口也不报错，名字永远是空的——表现就是「点了＋没反应」。
// 所以整页不许出现原生弹窗，建分组改成就地摊开一行输入。
test("表情包图库：建分组就地起名，不许用原生弹窗（webview 里 prompt 根本不弹）", () => {
  assert.doesNotMatch(panel, /window\.(prompt|alert|confirm)\(/, "Hana 页面里不许调原生弹窗");
  assert.match(panel, /id="sticker-new-group"/);
  assert.match(panel, /id="sticker-new-group-name"/);
  assert.match(panel, /function openNewGroupRow\(\)/);
  assert.match(panel, /async function submitNewGroup\(\)/);
  assert.match(panel, /el\.stickerNewGroupName\.addEventListener\("keydown"/, "回车也能交");
  assert.match(panel, /stickerNewGroup: document\.getElementById\("sticker-new-group"\)/);
  assert.match(panel, /closeNewGroupRow\(\);/, "关抽屉顺手把这一行收掉");
});

test("表情抽屉：打开时按钮也得回一声，亮法跟图片按钮一样，摇完就停", () => {
  // 高亮：开着的时候跟图片按钮 is-busy 同一套颜色，不然两个按钮两副样子
  assert.match(panelCss, /\.emoji-btn\.is-open \{[^}]*color: var\(--primary-deep\)[^}]*background: var\(--accent-soft\)[^}]*border-color: var\(--primary\)/);
  // 摇：一次性，不是像选文件那样一直转——抽屉常开着，没有结束点
  assert.match(panelCss, /\.emoji-btn\.is-open svg \{[^}]*animation: emoji-open-nudge [^}]*1;/, "只播一遍");
  assert.doesNotMatch(panelCss, /emoji-open-nudge[^}]*infinite/, "不能一直摇，看着像卡住了");
  assert.match(panelCss, /@keyframes emoji-open-nudge \{[\s\S]*?0% \{ transform: rotate\(0deg\); \}[\s\S]*?100% \{ transform: rotate\(0deg\); \}/, "摇完回到原位，不能歪在那儿");
  assert.match(panel, /el\.emojiButton\.classList\.add\("is-open", "is-pop"\);/);
  assert.match(panel, /void el\.emojiButton\.offsetWidth;/, "强制回流，连着开关才看得出又摇了一次");
  assert.match(panel, /animationend", \(\) => el\.emojiButton\.classList\.remove\("is-pop"\), \{ once: true \}/);
  assert.match(panel, /el\.emojiButton\.classList\.remove\("is-open", "is-pop"\);/, "收起就灭掉，别留一块亮在那儿");
});

test("点头像直接去这位伙伴的设置页（2026-12-12）", () => {
  assert.match(panel, /function openSettingsView\(partnerId = ""\)/, "设置页入口能带伙伴");
  assert.match(panel, /settings\.html\?embedded=1&partner=\$\{encodeURIComponent\(wanted\)\}/, "带 partner 参数打开");
  assert.match(panel, /el\.chatAvatar\.addEventListener\("click",[\s\S]{0,160}?openSettingsView\(current\)/, "单击头像走设置");
  assert.match(panel, /let avatarSettingsTimer = 0;/, "单击要等一小会儿，别抢双击的戳一下");
  assert.match(panel, /clearTimeout\(avatarSettingsTimer\);[\s\S]{0,60}?doAction\(current\)/, "双击照旧是戳一下");
  assert.match(settings, /get\("partner"\)/, "设置页认得这个参数");
  // 空降伙伴目录：返回栈重置成只剩聊天，再翻到那位伙伴（2026-12-17）。
  assert.match(settings, /navStack = \[\{ kind: "chat" \}\];\s*navRestoring = true;[\s\S]{0,120}?setTab\("partners"\);[\s\S]{0,120}?navRestoring = false;[\s\S]{0,80}?await openPartner\(wantedPartner\)/, "直接翻到那位伙伴，返回栈里不塞没走过的名单");
  // 顶栏那颗设置不能把点击事件当成伙伴编号：以前直接交了函数引用，
  // URL 里就多出一个 partner=[object PointerEvent]，一进去就落到伙伴名单。
  assert.match(panel, /el\.settingsButton\.addEventListener\("click", \(\) => openSettingsView\(\)\)/, "顶栏设置进索引页，不收事件当参数");
  // 标题外面那圈描边：程序 focus 是给读屏的，视觉上不该画框。
  assert.match(settingsCss, /#settings-page-title:focus \{ outline: none; \}/, "标题聚焦不画框");
});

test("工具栏收纳：录音那颗点完不收，图片和音乐收（2026-12-12）", () => {
  // 录一句得点两下：开始、结束。第一下就把那格收回去，她就得重新展开才能停——
  // 实机试一次就碰上了。所以只有图片、音乐这两颗点完自动收回。
  assert.match(
    panel,
    /for \(const button of \[el\.imageButton, el\.musicButton\]\) \{[\s\S]*?setComposerMore\(false\)/,
    "只有图片和音乐点完自动收",
  );
  assert.doesNotMatch(
    panel,
    /\[el\.imageButton, el\.musicButton, el\.voiceButton\][\s\S]{0,80}setComposerMore\(false\)/,
    "录音不收：她还得再点一下结束",
  );
  // 录制时的红底不能再靠外扩阴影：那排按钮装在 overflow:hidden 里，阴影会被裁成偏心的红块。
  assert.match(panelCss, /\.emoji-btn\.voice-btn\.is-recording \{[\s\S]*?box-shadow: inset/, "录制态用内圈描边");
  assert.doesNotMatch(panelCss, /\.emoji-btn\.voice-btn\.is-recording \{[^{]*?box-shadow: 0 0 0 4px/, "不能用会被裁的外扩阴影");
});

test("表情包抽屉：点外面就收，不再挂「收起」按钮", () => {
  assert.doesNotMatch(panel, /put\("收起"/, "那个按钮去掉了");
  assert.doesNotMatch(panelCss, /\.emoji-close/, "样式也别留半截死代码");
  assert.match(panel, /el\.emojiButton\.addEventListener\("click", \(\) => \{\s*if \(el\.emojiDrawer\.hidden\) openEmojiDrawer\(\);\s*else closeEmojiDrawer\(\);/, "那个按钮改成开关");
  assert.match(panel, /document\.addEventListener\("click", \(event\) => \{\s*if \(el\.emojiDrawer\.hidden\) return;/);
  assert.match(panel, /if \(el\.input\.contains\(target\)\) return;/, "点输入框不算走开，只是想打字");
  assert.match(panel, /const inDrawer = path\.length \? path\.includes\(el\.emojiDrawer\) : el\.emojiDrawer\.contains\(target\);/, "在不在抽屉里看事件路径");
  assert.match(panel, /const inButton = path\.length \? path\.includes\(el\.emojiButton\) : el\.emojiButton\.contains\(target\);/);
  assert.match(panel, /if \(inDrawer \|\| inButton\) return;\s*\n\s*closeEmojiDrawer\(\);/, "开抽屉那颗要排掉，不然一关一开像闪了一下");
});

// 她实机撞的：点「添加到图库」后要等好一会，界面没任何动静，她就怀疑卡死、连点好几下。
// 两层都要有：一层锁住按钮（挡重复提交），一层报数字（等待看得见）。
test("表情包导入：添加时要锁按钮、报进度，不许让她干等还连点", () => {
  assert.match(panel, /let importing = false;/);
  assert.match(panel, /async function confirmStickerImport\(\) \{\s*if \(importing\) return;/, "连点不能再进一次");
  assert.match(panel, /el\.stickerImportConfirm\.disabled = true;/);
  assert.match(panel, /el\.stickerImportConfirm\.textContent = "正在添加…";/);
  assert.match(panel, /const IMPORT_CHUNK = 8;/);
  assert.match(panel, /for \(let at = 0; at < ids\.length; at \+= IMPORT_CHUNK\)/, "分趟送才报得出数字");
  assert.match(panel, /正在添加 \$\{Math\.min\(at \+ slice\.length, ids\.length\)\}\/\$\{ids\.length\}…/);
  assert.match(panel, /finally \{[\s\S]*?importing = false;[\s\S]*?el\.stickerImportConfirm\.disabled = false;[\s\S]*?el\.stickerImportConfirm\.textContent = "添加到图库";/);
  assert.match(panelCss, /\.sticker-import-foot button\[disabled\] \{ opacity: \.55;/);
});

// 一张一张读是一张一次宿主往返（实测 160~190ms），一百张排着队就是十几秒。
test("表情包导入：取字节要并行分批，不能让她的等待排成一条长队", () => {
  assert.match(app, /const IMPORT_READ_CONCURRENCY = 6;/);
  assert.match(app, /for \(let at = 0; at < ids\.length; at \+= IMPORT_READ_CONCURRENCY\) \{\s*\n\s*const batch = await Promise\.all\(/);
  assert.doesNotMatch(app, /for \(const id of ids\) \{\s*\n\s*const row = rows\.get\(id\);/);
});

// 踩过的坑：把「切到表情包这一页就拉图库」去掉之后，点 tab 进去的是空数据，
// 添加页拿初始值把「还没拉」当成了「拉不到」。
test("表情包图库：进这一页必须先拉一次，不能拿初始值当成「读不到」", () => {
  assert.match(panel, /let stickerLoadedFor = null;/);
  assert.match(panel, /async function ensureStickerLibrary\(\) \{\s*if \(stickerLoadedFor === current\) return;\s*await loadStickerLibrary\(\);/);
  assert.match(panel, /function openEmojiDrawer\(page = "emoji"\) \{[\s\S]{0,260}?void loadStickerLibrary\(\);/, "打开抽屉就得拉：那排 tab 里装着她建的分组，等点了 tab 才拉就晚了");
  assert.match(panel, /function renderStickerRows\(\) \{[\s\S]{0,220}?if \(el\.emojiDrawer\.hidden \|\| el\.stickerPicker\.hidden\) return;/, "图库页没露脸别画，不然会顺带把整库的图都拉一遍");
  assert.match(panel, /stickerLoadedFor = agentId;/);
  assert.match(panel, /await Promise\.all\(\[ensureStickerLibrary\(\), loadStickerSource\(current\)\]\);\s*if \(!sourceAvailable\)/, "添加页要两边都等齐再判");
  assert.match(panel, /void ensureStickerLibrary\(\);/, "点分组 tab 也把图库拉起来");
  assert.match(panel, /stickerLoadedFor = null;\n\s*manageMode = false;/, "换伙伴要重拉");
  assert.match(panel, /if \(!sourceReason\) return "表情包图库没读到/, "没拿到原因不能糊成一句笼统话");
});

// 踩过的坑（第二轮）：图库和来源用 Promise.all 绑在一起等。
// 分组 tab 和网格只靠图库，却要陪着等那份三百多张的来源清单——
// 她看到的现象是「刚打开一片空白，自定义分组也不出来，过一会儿才齐」。
test("表情包图库：不等来源就先画自己的，别拿一个假空库糊住她", () => {
  assert.match(panel, /async function loadStickerLibrary\(\) \{\s*const agentId = current;\s*loadStickerSource\(agentId\);/, "来源单独拉，不挡图库");
  assert.doesNotMatch(panel, /await Promise\.all\(\[\s*api\("GET", "library\/stickers"\),\s*api\("GET", "sticker-source"\),?\s*\]\)/, "两个请求不能再绑成一个");
  assert.match(panel, /if \(sourceTask\) return sourceTask;/, "连点别打两次来源请求");
  assert.match(panel, /void ensureStickerLibrary\(\)\.catch/, "打开聊天时就在后台拉，等她点笑脸时已经是现成的");
  assert.match(panel, /"正在读图库…"/, "还没拉到要说正在读，别摆「图库还空着」");
  assert.match(panel, /el\.stickerAddEmpty\.hidden = loading;/, "读的时候别摆「去挑几张你喜欢的」");
  assert.match(panel, /sourceReady = false;[\s\S]{0,260}?"正在读来源图库…"/, "添加页现读现用，先说正在读");
  assert.match(panel, /el\.stickerSourceGrid\.innerHTML = ""; \/\/ 把那句「正在读」收掉/, "读不出来时别把两句话挤在一块");
});

test("表情包来源：导入页看全库，不受伙伴白名单影响；没标签的不给选", () => {
  assert.match(app, /app\.get\("\/source-sticker\/:id"/);
  assert.match(app, /const row = sourceRowById\(index, id\)/);
  assert.match(app, /const usable = rows\.filter\(\(row\) => hasUsableTags\(row\)\)/);
  assert.match(app, /hiddenUntagged: rows\.length - usable\.length/);
  assert.match(app, /readCatalogWithReason\(ctx\)/);
  assert.match(app, /available: false, reason/);
  assert.match(panel, /source: true/);
});

test("表情包来源：批次留着，但不用再点「再看」——滑到底自己补", () => {
  // 每张图都是一次请求加一次解码，一次铺三百张卡的是宿主；
  // 但格子小了之后一屏能放开八九十张，只画一批她得滑到半路发现底下是空的。
  assert.match(panel, /const SOURCE_BATCH = 40;/);
  assert.doesNotMatch(panel, /SOURCE_QUERY_LIMIT/, "搜索别再一次铺两百张，走同一条自动续");
  assert.match(panel, /new IntersectionObserver\(/, "哨兵进视野就补下一批");
  assert.match(panel, /root: el\.stickerSourceGrid/);
  assert.match(panel, /function clearSourceSentinel\(\)/);
  assert.match(panel, /clearSourceSentinel\(\);\s*el\.stickerSourceGrid\.innerHTML = "";/, "重画前先断开旧的观察，不然会盯看一个已经不在页面上的节点");
  assert.match(panel, /if \(!stickers\) imageJobs\.length = 0;\s*clearSourceSentinel\(\);/);
  assert.doesNotMatch(panel, /sticker-source-more/, "那个要点一下的按钮拿掉了");
  assert.match(panelCss, /\.sticker-source-sentinel \{ grid-column: 1 \/ -1;/);
});

test("表情包进上下文：靠本地标签翻成人话，不靠看图", () => {
  assert.match(app, /stickerLabelMap\(\{/);
  assert.match(app, /describeSticker: \(id\) => stickerLabels\.get\(id\) \?\? null/);
});

test("图片发送门禁：附件校验、伙伴归属和识图协议都在服务端", () => {
  assert.match(app, /isStrictBase64\(raw\)/);
  // 收图按字节认格式：浏览器给的 mime 跟着扩展名走，改名后的图会带着错类型过来。
  assert.match(app, /const detectedType = detectImageType\(bytes\);/);
  assert.match(app, /const cleanType = detectedType \?\? claimedType;/);
  assert.match(app, /imageBytesMatchMime\(bytes, cleanType\)/);
  assert.match(app, /saveAttachment\(\{ \.\.\.imageInput, agentId \}\)/);
  assert.match(app, /app\.get\("\/attachment\/:agentId\/:id"/);
  assert.match(app, /readAttachment\(c\.req\.param\("id"\), agentId\)/);
  assert.match(app, /VISION_TEST_UNCONFIRMED/);
});

// 纯图消息的「[图片]」是账本和提示词用的内部标记，图就在它下面，屏幕上不重复摆。
test("纯图消息不显示光杆「[图片]」标记，但账本正文一字不动", () => {
  assert.match(panel, /const BARE_IMAGE_MARKER_RE = /);
  assert.match(panel, /function isBareImageMarker\(text\)/);
  // 历史普通消息：正文是标记时传空文本给气泡。
  assert.match(panel, /bubble\("user", isBareImageMarker\(m\.text\) \? "" : m\.text, null, m\.at\)/);
  // 表情包分片里夹着的标记一并滤掉，真被滤光仍退回原分片。
  assert.match(panel, /m\.bubbles\.filter\(\(piece\) => !isBareImageMarker\(piece\)\)/);
  assert.match(panel, /stickerPieces\.length \? stickerPieces : m\.bubbles/);
  // 乐观发送：纯图留一个空泡挂图，不再推一个「[图片]」分片。
  assert.match(panel, /else if \(image\) optimisticPieces\.push\(""\);/);
  // 撤回一条纯图，显示的是人话而不是三个字。
  assert.match(panel, /m\.text && !isBareImageMarker\(m\.text\) \? m\.text : "你撤回了一条消息"/);
  // 账本侧照旧写这个标记（伙伴靠它认出「这条有图」）。
  assert.match(app, /const messageText = text \|\| \(isSticker \? "\[表情\]" : "\[图片\]"\);/);
  // 纯图不留空行。
  assert.match(panel, /function appendImageToBubble\(bubbleEl, imageNode\)/);
  assert.match(panel, /if \(bubbleEl\?\.textContent\?\.trim\(\)\) bubbleEl\.appendChild\(document\.createElement\("br"\)\);/);
  assert.doesNotMatch(panel, /optimisticPieces\.push\("\[图片\]"\)/);
  assert.doesNotMatch(panel, /appendChild\(document\.createElement\("br"\)\);\s*\r?\n\s*\w+\.appendChild\(imageNode\)/);
});

test("图片选择不会跨伙伴或发送回包误清新图片", () => {
  assert.match(panel, /let imageChoiceSeq = 0/);
  assert.match(panel, /const owner = current;[\s\S]*?const choice = \+\+imageChoiceSeq/);
  assert.match(panel, /if \(current !== owner \|\| choice !== imageChoiceSeq\) return/);
  assert.match(panel, /el\.imageButton\.disabled = true;/);
  assert.match(panel, /pendingImage === image\) clearPendingImage\(\)/);
});

// 待发送条不能等回包才撤：图已经进气泡了还杵着，会看着像没发出去（图片 base64 回包慢一大截）。
test("图进气泡的同时就撤掉待发送条，不等 POST 回包", () => {
  assert.match(
    panel,
    /appendInlineImage\(renderedUser, image\);[\s\S]{0,400}?const sentImage = pendingImage === image \? image : null;[\s\S]{0,200}?if \(pendingImage === image\) clearPendingImage\(\);/,
  );
  // 成功分支不再重复清理：那时已经没有待发送条可清了。
  assert.doesNotMatch(panel, /clearPendingQuote\(\);[\s\S]{0,200}?clearPendingImage\(\)/);
});

test("图片发送回执到手后，原气泡上的图立刻能走右键菜单", () => {
  assert.match(panel, /const sentImageNode = appendInlineImage\(renderedUser, image\);/);
  assert.match(panel, /if \(current !== agentId \|\| turnSeq !== threadViewSeq\) return;\s*if \(started\.messageId\) \{[^{}]*?if \(sentImageNode && started\.attachmentId\) \{\s*sentImageNode\.dataset\.attachmentId = started\.attachmentId;\s*sentImageNode\.dataset\.attachmentOwner = agentId;\s*sentImageNode\.dataset\.senderRole = "user";/);
});

test("POST 没被接受就把图放回待发送区，原样保留 clientMessageId", () => {
  assert.match(panel, /function restorePendingImage\(image\)/);
  assert.match(panel, /if \(!image\?\.data \|\| pendingImage\) return;/);
  // 恢复锁在原窗口：切过伙伴时待发送区已清空，挂回去会写到别人名下。
  assert.match(panel, /if \(sentImage && !pendingImage && current === agentId\) restorePendingImage\(sentImage\);/);
  // 恢复走的是原对象，不重新生成编号，重试仍能对账、不重复落盘。
  assert.doesNotMatch(panel, /restorePendingImage\(\{[\s\S]{0,200}?clientMessageId:/);
});

// 换图期间的新图不能被发送动作清掉，这个护栏不能因为清理时机提前而丢。
test("发送动作只清理本次那张图，不误删发送期间换上的新图片", () => {
  assert.match(panel, /const sentImage = pendingImage === image \? image : null;/);
  assert.doesNotMatch(panel, /imageChoiceVersion/);
});

test("聊天输入框可把剪贴板图片送进待发送图片链路", () => {
  assert.match(panel, /async function chooseImageFile\(file\)/);
  assert.match(panel, /el\.input\.addEventListener\("paste", \(event\) =>/);
  assert.match(panel, /entry\.kind === "file" && entry\.type\.startsWith\("image\/"\)/);
  assert.match(panel, /event\.preventDefault\(\);[\s\S]*?void chooseImageFile\(file\);/);
  // 名字随压缩后的真实格式走：压成 JPEG 还叫 .png，api 那头会当成类型不符。
  assert.match(panel, /name: renameForMime\(file\.name \|\| "剪贴板图片", shrunk\.mimeType\)/);
  assert.match(panel, /const shrunk = await shrinkImage\(rawData, file\.type\)/);
});

test("图片回包延迟或丢失时用请求编号对账，已落盘图片不再留在待发送区", () => {
  assert.match(panel, /clientMessageId: `img_\$\{Date\.now\(\)\.toString\(36\)\}_/);
  assert.match(panel, /image\?\.clientMessageId/);
  assert.match(panel, /function reconcilePendingImage\(messages\)/);
  assert.match(panel, /message\.clientMessageId === requestId/);
  assert.match(panel, /reconcilePendingImage\(currentMessages\)/);
  assert.match(panel, /if \(started\.duplicate\) \{[\s\S]*?optimisticRow\.remove\(\);[\s\S]*?await appendNew\(agentId\);/);
  assert.match(app, /const clientMessageId = String\(body\?\.clientMessageId \?\? ""\)\.trim\(\)/);
  assert.match(app, /existing\) return c\.json\(\{ ok: true, messageId: existing\.id, duplicate: true \}\)/);
  assert.match(app, /\.\.\.\(clientMessageId \? \{ clientMessageId \} : \{\}\)/);
});

// 回执慢过一轮轮询时，同一条消息曾经被画成两个一模一样的气泡。
// 修法是给每条消息一个请求编号：占位气泡先占着，轮询撞见同编号必须让开。
test("回执没回来之前，占位气泡就是那条消息，轮询不许再画一份", () => {
  assert.match(panel, /const pendingClientIds = new Set\(\);/, "要有「还在路上」的消息编号集合");
  assert.match(
    panel,
    /const clientMessageId = image\?\.clientMessageId\s*\n\s*\|\| `msg_\$\{Date\.now\(\)\.toString\(36\)\}_/,
    "纯文字也要有编号，不能只有图片才有",
  );
  assert.match(panel, /pendingClientIds\.add\(clientMessageId\);/, "画完占位气泡就要登记编号");
  assert.match(panel, /optimisticRow\.dataset\.pendingClientId = clientMessageId;/, "占位气泡挂上编号，认得出自己是哪条");
  assert.match(
    panel,
    /if \(m\?\.clientMessageId && pendingClientIds\.has\(m\.clientMessageId\)\) continue;/,
    "轮询撞见还在路上的那条就跳过，不然一条消息画成两个气泡",
  );
  assert.match(panel, /pendingClientIds\.delete\(clientMessageId\);/, "回执落地（或失败）就销号，之后按正式消息画");
  // 拿到回执后占位气泡升级成正式身份，不再是「还在路上」的替身
  assert.match(panel, /delete optimisticRow\.dataset\.pendingClientId;/);
  assert.match(panel, /optimisticRow\.dataset\.messageId = started\.messageId;/);
});

test("同一条消息下面不许同时挂两个「未读」小字", () => {
  assert.match(panel, /function registerTick\(id, node\)/, "未读小字要统一登记");
  assert.match(
    panel,
    /const previous = tickNodes\.get\(id\);\s*\n\s*if \(previous && previous !== node\) previous\.remove\(\);\s*\n\s*tickNodes\.set\(id, node\);/,
    "换人登记前先摘掉上一个，否则老那个从此没人管，永远显示未读",
  );
  assert.match(panel, /for \(const \[id, bound\] of tickNodes\) if \(bound === node\) tickNodes\.delete\(id\);/, "收掉小字时把登记也清掉，别留脏引用");
  assert.match(panel, /tickNodes\.clear\(\);/, "整段重画后 DOM 都清了，登记也要跟着清");
});

test("撤回被拒时也要把线程拉回来，别让她对着一张旧画面猜", () => {
  const start = panel.indexOf("async function recallMessage(");
  assert.ok(start > 0, "panel.html 里要有 recallMessage");
  const block = panel.slice(start, panel.indexOf("\n    }", start) + 6);
  assert.match(block, /catch \(error\) \{[\s\S]*?await reloadCurrentThread\(agentId, viewSeq\);/, "撤不掉也要刷新一次，让她看到线上真实的样子");
  assert.match(block, /setStatus\(error\.message \|\| "这条消息现在不能撤回"\)/, "原因还是照实说，不吞掉");
});

test("待发送图片有缩略图、放大预览和取消入口", () => {
  assert.match(panel, /id="pending-image"/);
  assert.match(panel, /id="pending-image-view"/);
  assert.match(panel, /showImageLightbox\(pendingImage\?\.data/);
  assert.match(panel, /id="image-lightbox"/);
  assert.match(panel, /el\.pendingImageRemove\.addEventListener/);
});

test("历史图片渲染使用当前伙伴，进视口才去取（不再一次性全抓）", () => {
  assert.match(panel, /mountAttachmentImage\(imageNode, m\.attachment\.id, current, Boolean\(opts\.keepBottom\)\)/);
  assert.match(panel, /imageNode\.loading = "lazy"/);
  assert.match(panel, /new IntersectionObserver/, "历史图交给观察器排队，进了视口才去拉");
  assert.match(panel, /if \(keepBottom\) imageNode\.addEventListener\("load", \(\) => \{[\s\S]*?scrollDown\(\);/);
  assert.doesNotMatch(panel, /m\.attachment\.id\).*encodeURIComponent\(agentId\)/);
  assert.match(panel, /hana\.api\.fetch\(`attachment\//);
});

test("每位伙伴一间房：设置页挑图，聊天窗按浓度铺上去", () => {
  // 后端：图落盘 + 设置归一化 + 三条路由 + 元数据跟着轮询下发
  assert.match(app, /import \{ listBackgrounds,[\s\S]*?isBackgroundFile,[\s\S]*?fileTypeOf, detectImageType \} from "\.\/lib\/background\.js"/);
  assert.match(app, /writeBackground\(ctx\.dataDir, bytes\)/, "背景写入共享图库，不再按伙伴分目录");
  assert.match(app, /app\.get\("\/background\/:agentId"/);
  assert.match(app, /app\.post\("\/background\/:agentId"/);
  assert.match(app, /app\.delete\("\/background\/:agentId"/);
  assert.match(app, /removeBackgroundFile\(ctx\.dataDir, file\)/);
  assert.match(app, /affectedPartners/);
  assert.doesNotMatch(app, /这张背景还被其他伙伴使用，先换掉再删/);
  assert.match(app, /app\.get\("\/backgrounds\/:agentId"/);
  assert.match(app, /background: settings\.background/, "背景元数据跟着轮询下发：设置页换完图，聊天窗自己跟上");
  assert.match(app, /const bytes = base64\s*\n\s*\? Buffer\.from\(base64, "base64"\)/, "图直接收字节；本地路径那条留着备用");

  // 设置页：房间 tab；选图走浏览器自带的文件选择框（不欠宿主一个能力声明）
  assert.match(settings, /\["room", "聊天场景"\]/);
  assert.match(settings, /id="back-to-chat"[^>]*>← 返回聊天/);
  assert.match(settings, /hana\.cards\.open\("panel"\)/, "设置页要能回聊天页");
  assert.match(settings, /roomFileInput\.type = "file";/);
  assert.match(settings, /reader\.readAsDataURL\(file\)/);
  assert.match(settings, /\/\/ 选完就清空[^\n]*\n\s*roomFileInput\.value = "";/, "选完清空：同一张图连着挑两次也得能再触发 change");
  assert.doesNotMatch(settings, /hana\.resources\.pick\(/, "别再去绕宿主的选图器：拿回来的东西没有能用的路径，而且是静默失败");
  assert.match(settings, /detailPanels\.room\.appendChild\(roomCard\)/);
  assert.match(settings, /roomOpacityInput\.type|type="range"|className = "room-opacity"/, "透明度用滑块，允许即时视觉微调");
  assert.match(settings, /backgrounds\/\$\{encodeURIComponent\(agentId\)\}/, "设置页沿用伙伴入口读取共享背景图库");
  assert.match(settings, /roomPreview\.style\.setProperty\("--room-veil"/, "透明度滑动时要同步更新预览遮罩");
  assert.match(settingsCss, /\.room-preview\.has-bg::before/, "设置页预览要有和聊天页一致的遮罩");
  assert.match(settings, /applyRoomFile\(item\.file\)/, "点缩略图能切换保留的背景");
  assert.match(settings, /api\("DELETE", `background\/\$\{encodeURIComponent\(agentId\)\}`\)/);
  assert.match(settings, /roomImage\.style\.cssText = .*object-fit:cover/, "示例聊天预览要铺满背景");

  // 聊天窗：顶栏不再管背景（2026-12-12 搬进设置），只留通话与设置，背景铺法仍然在这里
  assert.match(panel, /id="btn-settings"/);
  assert.match(panel, /settings\.html\?embedded=1/);
  assert.doesNotMatch(panel, /id="btn-appearance"/, "聊天背景按钮已搬进设置页");
  assert.doesNotMatch(panel, /id="btn-message-sound"/, "提示音开关只在设置页");
  assert.doesNotMatch(panel, /id="btn-favorites"/, "收藏入口已搬进设置页");
  assert.match(panel, /id="btn-call"/, "电话留在顶栏：它不是设置也不是输入工具");
  assert.doesNotMatch(panel, /appearance-popover/, "聊天页里那层背景面板已经拆掉，不再留死入口");
  assert.doesNotMatch(panel, /background-delete-layer/, "删背景的确认框也归设置页");
  assert.match(panel, /function clearChatBackground\(\)/);
  assert.match(panel, /async function syncChatBackground\(agentId, background\)/);
  assert.match(panel, /if \(chatBgFor === agentId && chatBgStamp === stamp && chatBgUrl\) \{/, "背景还在下载时，重复同步不能提前返回");
  assert.match(panel, /background\/\$\{encodeURIComponent\(agentId\)\}\?file=\$\{encodeURIComponent\(background\.file\)\}/, "重启后按已保存的文件名取图，不依赖当前设置的隐式回读");
  assert.match(panel, /let chatBackgroundSyncSeq = 0;/, "背景请求要有自己的代次");
  assert.match(panel, /if \(syncSeq !== chatBackgroundSyncSeq \|\| chatBgFor !== agentId \|\| chatBgStamp !== stamp\) return/, "回来时已经换人换图，就别把上一张贴上去");
  assert.match(panel, /if \(syncSeq !== chatBackgroundSyncSeq \|\| chatBgFor !== agentId \|\| chatBgStamp !== stamp\) return;\s*el\.chat\.classList\.remove\("has-bg"\)/, "旧背景失败也不能清掉新房间");
  // 收藏：入口在设置索引里，点下去交回聊天页画那张列表
  assert.match(settings, /data-panel-action="favorites"/, "设置索引里留一个收藏入口");
  assert.match(settings, /if \(link\.dataset\.panelAction\) \{[\s\S]*?openPanelAction\(link\.dataset\.panelAction\)/, "收藏不是设置页，点开就走面板动作");
  assert.match(panel, /if \(action === "favorites"\) \{[\s\S]*?openFavoritesView\(\)/, "设置页点收藏回到聊天页画列表");
  assert.match(panel, /let partnersLoadSeq = 0;[\s\S]*?const loadSeq = \+\+partnersLoadSeq;[\s\S]*?if \(loadSeq !== partnersLoadSeq \|\| orderRevision !== partnerOrderRevision/, "切换伙伴时旧的伙伴列表回包不能把新房间背景清掉");
  assert.match(panel, /const currentPartner = partners\.find\(\(p\) => p\.id === current\);[\s\S]*?if \(currentPartner\?\.background\) void syncChatBackground\(current, currentPartner\.background\)/, "旧列表没有背景时不能把当前房间清成默认");
  assert.doesNotMatch(panel, /void syncChatBackground\(current, partners\.find\(\(p\) => p\.id === current\)\?\.background \?\? null\)/, "轮询不能用缺失背景的旧回包清房间");
  assert.match(panelCss, /\.typing i \{[\s\S]{0,220}?background: var\(--bubble-ta-fg, var\(--primary\)\);/, "深色背景下正在输入的小点也要跟着主题");

  // 样式：背景铺满整扇聊天窗，头尾两条工具栏是半透磨砂玻璃，硬缝靠向外化开的雾消掉
  assert.match(panelCss, /\.chat\.has-bg \{ background-size: cover; background-position: center; background-repeat: no-repeat; \}/, "图得铺在整个聊天窗上，不是只铺中间那条滚动带");
  assert.match(panelCss, /\.chat\.has-bg \.chat-head,\s*\n\.chat\.has-bg \.composer \{[\s\S]*?backdrop-filter: blur\(16px\)/, "头尾两条工具栏要磨砂：透出背景的颜色，又压住底下的图");
  assert.match(panelCss, /\.chat\.has-bg \.chat-head \{ box-shadow: 0 14px 20px -12px/, "伙伴栏向下化开一层雾");
  assert.match(panelCss, /\.chat\.has-bg \.composer \{ box-shadow: 0 -14px 20px -12px/, "输入区向上化开一层雾");
  assert.match(panelCss, /background: rgba\(255, 253, 249, var\(--mc-veil, \.5\)\)/, "磨砂条的白度要跟着她的背景明暗走：写死 72% 会把整张图冲成一片纯白");
  assert.match(panel, /el\.chat\.style\.setProperty\("--mc-veil"/, "铺背景时把浓度也传给两条玻璃条");
  assert.match(panel, /el\.chat\.style\.removeProperty\("--mc-veil"\)/, "清背景时连浓度变量一起扫干净，不留半截样式");
  assert.doesNotMatch(panelCss, /\.stream\.has-bg/, "背景已经不在聊天流上了，别留旧伪元素那套");
  assert.match(panel, /el\.chat\.style\.setProperty\("background-image"/, "内联背景铺到聊天窗那层，不赌伪元素");
  assert.match(panel, /el\.chat\.classList\.add\("has-bg"\)/, "磨砂玻璃的开关挂在聊天窗上");
  assert.match(panel, /adaptSendButtonColor\(chatBgUrl\)/, "背景换了以后要重新配发送按钮颜色");
  assert.match(panel, /buttonThemeFromSample/, "发送按钮颜色要从背景主色生成");
  assert.match(panelCss, /--send-bg, var\(--primary-ink\)/, "没有背景时保留默认发送按钮颜色");
});

test("认识 ta：重新认识是从头再来，入口先说清楚再动", () => {
  assert.match(app, /app\.post\("\/recognition\/:agentId\/restart"/, "服务端有一条清空重来的入口");
  assert.match(app, /const recognition = \{\s*\n\s*\.\.\.emptyRecognition\(\),/, "清空重做，同时把「认识过」的痕留着");
  assert.match(panel, /async function obStartRecognition\(partner, options = \{\}\)/);
  assert.match(panel, /if \(options\.restart\) \{[\s\S]{0,240}?recognition\/\$\{encodeURIComponent\(partner\.id\)\}\/restart`\)/, "敢重启就先把旧的草稿掉再去清空");
  assert.match(panel, /void obStartRecognition\(partner, \{ restart: true \}\)/);
  assert.match(panel, /void obStartRecognition\(target, \{ restart: true \}\)/);
  assert.match(panel, /await obStartRecognition\(target, \{ restart: true \}\)/);
  assert.match(settings, /id="recognize-modal"/);
  assert.match(settings, /id="confirm-recognize"/);
  assert.match(settings, /closeModal\("recognize-modal"\); openPanelAction\("reshape", agentId\)/, "确认后才真的走");
  assert.doesNotMatch(settings, /之前的回答可以继续改/, "旧的说法得换掉：重新认识是重做，不是回看");
});

test("认识 ta：审查后补上的几道防护", () => {
  assert.match(app, /everCompleted === true/, "重做后靠这条痕保住入住资格");
  assert.match(app, /everCompleted: knowing\.recognition\?\.everCompleted === true \|\| Boolean\(knowing\.recognition\?\.completedAt\)/, "重做时把痕留下");
  assert.match(panel, /const filled = \(Array\.isArray\(draft\.selected\) && draft\.selected\.length\)/, "空白草稿不发请求");
  assert.match(panel, /if \(!filled\) return;/, "空白草稿直接跳过");
  assert.match(panel, /let notice = ""/, "场景超限的提示不能被后面那行洗掉");
  assert.match(panel, /obState\.recognitionSuggestionError = notice;/, "只有真加上/取消了才清旧提示");
  assert.match(panel, /clearTimeout\(obState\.recognitionDraftSaveTimer\)/, "重做前先掉还在等的那笔旧草稿");
  assert.match(panel, /从头再来一遍，之前答的已经清掉了/, "重做路径不能再说「接着看」");
  assert.match(panel, /if \(stateRef\.recognitionDraftSavePromise === pending\) stateRef\.recognitionDraftSavePromise = null;/, "旧请求不能把还在飞的标记抹掉");
  assert.match(app, /origin: body\?\.origin/, "answer 路由要接住前端传的 origin");
});
test("认识 ta：挑最像的、方向有上限，而且能贴原话", () => {
  assert.match(app, /sanitizeSuggestions\(question, parseRecognitionSuggestions\(raw\)\)/, "候选先过质检再给用户");
  assert.match(app, /async function askRecognition\(/, "认识那条链有单独的模型入口");
  assert.match(app, /recognitionModel = normalizeModelRef\(patch\.recognitionModel\)/, "设置里那一格存得住");
  assert.match(settings, /id="global-recognition-model-host"/);
  assert.match(settings, /function paintGlobalRecognitionModel\(\)/);
  assert.match(panel, /const limit = Number\(question\.maxSelect\) > 0/, "选项上限由后端发下来");
  assert.match(panel, /next = next\.slice\(next\.length - limit\)/, "选满了就把最早那条挤出去");
  assert.match(panel, /ob-rec-count/, "界面上要说清楚最多选几个");
  assert.match(panel, /这个场景已经有一条了，帮你换成了这条/, "同场景换一条得说一声，不能默默丢掉她刚点的");
  assert.match(panel, /原样贴一两句进来/, "打字那题给了一个贴原话的口子");
});
test("和小花聊聊：档案长出来才能点，改前留一版，旧版能退回来", () => {
  assert.match(settings, /id="review-modal"/);
  assert.match(settings, /id="history-modal"/);
  assert.match(settings, /textContent = "和小花聊聊"/);
  assert.match(settings, /reviewButton\.disabled = true/, "档案还没长出来时不能点");
  assert.match(settings, /AbortSignal\.timeout\(120000\)/, "体检和聊天要等模型，不能沿用 8 秒超时");
  assert.match(settings, /"确认修改"/, "要有一个点一下就应用的地方");
  assert.match(settings, /确定换回/, "回退要轻确认，不能点一下就直接换");
  assert.match(settings, /reviewTime\(row\.at\)/, "历史只显示时间和一句摘要，不摆版本号");
  assert.match(app, /app\.get\("\/persona-review\/:agentId"/);
  assert.match(app, /app\.post\("\/persona-review\/:agentId\/start"/);
  assert.match(app, /app\.post\("\/persona-review\/:agentId\/chat"/);
  assert.match(app, /app\.post\("\/persona-review\/:agentId\/apply"/);
  assert.match(app, /app\.post\("\/persona-review\/:agentId\/revert"/);
  assert.match(app, /code: "revision-changed"/, "版本对不上不硬盖");
  assert.match(app, /commitChange\(knowing, after/, "应用前先把旧版存进历史");
  assert.match(app, /advanceAfterApply\(/, "应用完会话要接着留，别把剩下的建议一起销毁");
  assert.doesNotMatch(
    app.slice(app.indexOf('app.post("/persona-review/:agentId/apply"'), app.indexOf('app.post("/persona-review/:agentId/revert"')),
    /clearReviewSession/,
    "应用这条路上不许再销毁会话",
  );
  assert.match(app, /store\.appendReviewLog\(/, "聊过的原话要存档，不能跟着会话一起没了");
  // 改完能接着聊：勾选、逐条落、确认后不停在收尾屏。
  assert.match(settings, /box\.type = "checkbox"/, "建议得能一条一条勾");
  assert.match(settings, /确认修改（\$\{picked\} 条）/, "按钮上要写明这轮会改几条");
  assert.match(settings, /card\.className = "review-suggestion-card";\s*\n\s*const head = document\.createElement\("summary"\)/, "计划卡得是折着的 details，不能一上来就糊一屏");
  assert.match(settings, /这次聊出来的修改计划（\$\{list\.length\} 条）/, "折着也要看得见有几条、是什么");
  assert.match(settings, /review-suggestion-peek/);
  assert.match(settings, /这条没落上，已经从计划里拿掉/, "落不上的当场说，不能留个亮按钮");
  // 结束时说的是事实，不是那句写死的「ta 没有变动」。
  assert.match(app, /const tally = \{\s*\n\s*changed: \(session\?\.applied \?\? \[\]\)\.length/, "结束这轮前得把真实账数读出来");
  assert.match(app, /return c\.json\(\{ ok: true, \.\.\.tally \}\)/);
  assert.doesNotMatch(settings, /这次聊聊结束了，ta 没有变动/, "那句写死的假话不许再出现");
  assert.match(settings, /这回改了 ta \$\{tally\.changed\} 处/, "改了几处要说得出来");
  assert.match(settings, /还有 \$\{state\.session\.suggestions\.length\} 条没落，确定不聊了？/, "还有没落下的建议时，结束要走两步，别一碰就清掉");
  assert.match(app, /if \(live > archived\)/, "点结束时也要归档：最后确认之后又聊的那几句不能跟着会话一起没了");
  assert.match(app, /const archived = store\.getReviewLog\(agentId\)\[0\]\?\.messages\?\.length \?\? 0/, "已经存过的那段别再存一遍");
  assert.match(settings, /syncApplyHint\(state\)/);
  assert.match(settings, /state\.session = data\.session \?\? null/, "落完盘接着用同一个会话，不换屏");
  assert.doesNotMatch(settings, /state\.view = "done"/, "不再有那个一改完就把对话清空的收尾屏");
  assert.match(settings, /reviewNotice\(`已经换上：/, "换上了哪几条要留在对话里");
  assert.match(settings, /review-row \$\{mine \? "me" : "ta"\}/, "气泡得跟小对话框一样分左右");
  // 这一屏得像个聊天框：小花开场先说、明细退到折叠里、输入框跟发送键贴在一起。
  assert.match(settings, /reviewOpenings\(diagnosis\)/, "开场是气泡，不是一张报告卡");
  assert.match(settings, /classList\.add\("stacked"\)/, "输入框要跟发送键搂到一块");
  assert.match(settings, /classList\.remove\("stacked"\)/, "别的屏得把聊天那套版式退回普通弹窗");
  assert.match(settings, /review-detail/, "体检明细要收进折叠里，不抢聊天的位子");
  assert.match(settings, /event\.isComposing/, "中文输入法敲回车不能把话发出去");
  assert.doesNotMatch(settings, /哪儿不对就说/, "占位文案不能再是审阅腔");
  assert.match(settings, /composer\.appendChild\(send\)/, "发送键要跟输入框同一个块");
  // 建议不另开一屏：就长在对话流里，点「确认修改」才落。
  assert.match(settings, /reviewSuggestionCard\(state\)/, "建议卡要内联进对话流");
  assert.match(settings, /stream\.appendChild\(reviewSuggestionCard/, "建议卡的位置在消息流里");
  assert.doesNotMatch(settings, /看看要改的地方/, "不再拿一个按钮把对话切出去");
  assert.doesNotMatch(settings, /state\.view === "preview"/, "不再有单独的预览屏");
  assert.match(settings, /state\.skipped = Array\.isArray\(error\.skipped\)/, "落不上的哪几条要带回界面");
});

test("拾光记今日情境：装了拾光记才有得开，默认关，没装按钮打不开", () => {
  assert.match(settings, /<h3>拾光记今日情境<\/h3>/, "标题要说明来源是拾光记");
  assert.match(settings, /id="daybook-switch"/);
  assert.match(settings, /id="daybook-copy"/);
  assert.match(settings, /daybookSwitch\.disabled = !daybookInstalled/, "没装时开关要禁用");
  assert.match(settings, /daybookInstalled = Boolean\(data\.daybookInstalled\)/);
  assert.match(app, /daybookInstalled: await shiguangjiInstalled\(\)/);
  assert.match(app, /async function shiguangjiInstalled\(\)/);
  assert.match(app, /function daybookOn\(\)/);
  assert.match(app, /if \(daybookOn\(\)\) \{\s*const read = await readDaybookVerbose\(ctx\)/, "没开就不读快照");
  assert.match(app, /if \(daybookOn\(\)\) \{\s*\n\s*const snapshot = await readDaybook\(ctx\);/, "主动消息那条路也要听开关：没开连快照都不读");
  assert.match(app, /patch\.daybookEnabled = patch\.daybookEnabled === true/);
  assert.match(settingsCss, /\.switch:disabled/);
});

test("拾光记今日情境从关到开要当场生效：清掉当天露过的记账", () => {
  assert.match(app, /store\.clearDaybookMarks\(\)/);
  assert.match(app, /const wasDaybookOn = daybookOn\(\)/);
  assert.match(app, /if \(!wasDaybookOn && daybookOn\(\)\)/);
});

test("居中浮层按内容定宽，别被 left:50% 砍成半屏", () => {
  assert.match(settingsCss, /\.toast \{[^}]*width: max-content;/s, "toast 要按内容定宽");
  assert.match(settingsCss, /\.toast \{[^}]*max-width: min\(420px, calc\(100vw - 32px\)\);/s);
  assert.match(settingsCss, /\.toast \{[^}]*text-wrap: balance;/s, "多行时不要让末行只剩一个字");
  assert.match(panelCss, /\.status-line \{[^}]*width: max-content;/s, "聊天窗状态条同一个坑，一起治");
});

test("移出 / 删除：当场选可逆性，彻底删除要再确认一次并写清后果", () => {
  assert.match(settings, /remove\.textContent = "移出 \/ 删除"/);
  assert.match(settings, /选一种方式/);
  assert.match(settings, /id="remove-purge-note"/, "两种方式的后果要同时摆出来让人选");
  assert.match(settings, /id="confirm-remove">只移出，内容留着</);
  assert.match(settings, /id="confirm-purge">彻底删除</);
  assert.match(settings, /id="purge-modal"/);
  assert.match(settings, /id="confirm-purge-final">我确定，删掉</);
  assert.match(settings, /ta 在 Hana 里不会被动到/, "只删茶话会这本账，Hana 本体不动");
  assert.match(settings, /这个动作不能撤回/);
  assert.match(settings, /以后再请同一位，是重新认识/);
  assert.match(settings, /会删掉：聊天记录、记忆/);
  assert.match(settings, /closeModal\("remove-modal", false\);\s*openModal\("purge-modal"\)/, "第二层窗接在第一层之后，不能叠着两层");
  // 弹窗操作栏：两个按钮不同音量、不折行，也不被按钮自己的 margin-auto 拆到两头
  assert.match(settingsCss, /\.modal-foot \.primary-button, \.modal-foot \.soft-button, \.modal-foot \.danger-button \{[^}]*flex: none;[^}]*white-space: nowrap;/s);
});

test("安静时间：关没关一眼看得出来，关掉时时间选择禁用，恢复回原来那一段", () => {
  // 根因：判定「关没关」曾经拿输入框当前的字面比（点完按钮回来时它还留着旧时间，得出相反结论），
  // 于是开关没变色、按钮还是原样、00:00 摆在那儿也看不出是"故意关的"。现在只认存下来的那份。
  assert.match(settings, /const quietOff = Boolean\(quietSaved\.start\) && quietSaved\.start === quietSaved\.end;/,
    "关没关只看存下来的设置，不能看输入框里现在摆着什么");
  assert.doesNotMatch(settings, /const quietOff = Boolean\(quietStart\.value\)/,
    "不许再拿输入框反推开关状态");
  // 开关本身是标准 switch：亮着=全天都能来，暗着=有安静时间，一眼能读
  assert.match(settings, /id="quiet-off-button"[^>]*role="switch"[^>]*aria-checked="false"/);
  assert.match(settings, /quietButton\.classList\.toggle\("on", quietOff\)/);
  assert.match(settings, /quietButton\.querySelector\("\.switch-label"\)\.textContent = quietOff \? "全天都能来" : "有安静时间"/);
  // 关掉时：不摆 00:00（看着像填错），时间选择禁用 + 整行变灰，另有一条明说关掉了
  assert.match(settings, /const back = lastQuietRange \?\? \{ start: "23:00", end: "08:00" \};/);
  assert.match(settings, /quietStart\.disabled = quietOff;\s*quietEnd\.disabled = quietOff;/);
  assert.match(settings, /classList\.toggle\("is-off", quietOff\)/);
  assert.match(settings, /id="quiet-off-flag"[\s\S]*?hidden/);
  assert.match(settings, /quietFlag\.hidden = !quietOff;/);
  assert.match(settings, /安静时间关掉之前的那一段：恢复时原样回去/);
  // 恢复不再硬塞 23:00~08:00，走关之前那一段
  assert.match(settings, /const back = lastQuietRange \?\? \{ start: "23:00", end: "08:00" \};\s*lastQuietRange = back;/);
  // 禁用期间拖时间不算修改；开始=结束也不当成一段有效安静时间
  assert.match(settings, /if \(startEl\.disabled \|\| endEl\.disabled\) return;/);
  assert.match(settings, /if \(start === end\) return say\(/);
  assert.match(settingsCss, /\.time-row\.is-off \{[^}]*opacity: \.42;/s, "关掉时整行时间要能看出是废的");
  assert.match(settingsCss, /\.quiet-off-mark \{[^}]*background: var\(--mint\);/s, "关掉状态要有一个认得出的标记");
});

// ——— 待办确认小窗（v0.7.488）———
test("待办确认：窗在输入框上方，两个按钮，账本动没动只看这两个", () => {
  assert.match(panel, /<div class="todo-proposal-layer" id="todo-proposals" hidden><\/div>/);
  // 浮在输入框上方那一行是定位的根，不能漂到消息流里
  assert.match(panelCss, /\.todo-proposal-layer \{[^}]*position: absolute;[^}]*bottom: calc\(100% \+ 8px\);/s);
  assert.match(panel, /就打上完成/);
  assert.match(panel, /先不用/);
  // 提议是 ta 当面问的：切到别的伙伴那儿就不该看见
  assert.match(panel, /todoProposals\.filter\(\(row\) => !row\.agentId \|\| row\.agentId === current\)/);
  // 轮询顺手带一下，不用单独开一个定时器
  assert.match(panel, /await refreshTodoProposals\(\);/);
});

test("待办确认：没划掉就不许收窗，这是硬规矩", () => {
  // 成功才收：先把「已记下」显示出来，1.6 秒后再撤
  assert.match(panel, /已记下 ✓/);
  assert.match(panel, /setTimeout\(\(\) => el\.remove\(\), 1600\)/);
  // 失败必须留在原地，还给一个能再点的按钮
  assert.match(panel, /const why = error\?\.message \|\| "这次没记上，窗还给你留着，再点一次试试"/);
  assert.match(panel, /data-act="retry">再试一次/);
  // api() 把 ok:false 也当报错抛，失败走 catch 这条路，不许只判 res
  assert.match(panel, /catch \(caught\) \{\s*\n\s*\/\/ api\(\) 把 ok:false 也当报错抛[\s\S]{0,80}?error = caught;/);
  // 唯一允许立刻收走的情况：这条提议真的已经没了
  assert.match(panel, /if \(\/已经不在了\|刚处理过\/\.test\(why\)\) \{[\s\S]{0,200}?el\.remove\(\);/);
});

test("待办确认：待办标题是原样插进去的，先转义", () => {
  assert.match(panel, /const escTodo = \(value\) => String\(value \?\? ""\)\.replace\(\/\[&<>"'\]\/g/);
  assert.match(panel, /escTodo\(when \+ row\.title\)/);
  // 读待确认失败时不清空：宁可这轮不更新，也不能把还挂着的窗误收掉
  assert.match(panel, /catch \{\s*\n\s*\/\/ 读不到就别动现有的[\s\S]{0,120}?return;/);
});

test("待办确认：后端三条路都在，落笔只有确认那一条", () => {
  assert.match(app, /app\.get\("\/todos\/proposals"/);
  assert.match(app, /app\.post\("\/todos\/proposals\/:key\/confirm"/);
  assert.match(app, /app\.post\("\/todos\/proposals\/:key\/dismiss"/);
  // 聊天那一轮只攒提议，不调落笔
  assert.match(app, /const judged = proposeFromMessage\(\{ text: latestUser\?\.text, snapshot: daybookSnapshot, diagnostics \}\);/);
  assert.match(app, /store\.setTodoProposals\(\[\.\.\.pending, made\]\);/);
  // 落笔只在 confirm 路由里发生
  assert.match(app, /const result = await confirmProposal\(ctx, found, \{ diagnostics \}\);/);
  assert.doesNotMatch(app, /completeFromMessage\(ctx/);
});

test("出题资格：母题加被接住过的癖好，冷掉的收回（2026-10-06）", () => {
  assert.match(app, /const motifs = topicSourcesOf\(knowing\.hobbies\)/, "长种子要从「能出题的方向」取，不再只取出生自带的母题");
  assert.match(app, /topic\.warm >= OFFER_WARM_FLOOR && !topic\.mutedAt/, "够热又没有冷掉的方向才放出来出题");
  assert.match(app, /setHobbyOffers\(hobbies, promoted, true, now\)/, "接住过的方向放出来");
  assert.match(app, /setHobbyOffers\(hobbies, demoted, false, now\)/, "冷掉的收回");
  assert.match(app, /sharedMaterial,/, "补母题时带上真实相处素材");
});

test("生理期也能成为主动找我的由头：一个周期只给一次，真送出去才算", () => {
  assert.match(app, /periodNoteDecision,/, "周期判断得用共用那段纯逻辑");
  assert.match(app, /if \(daybookOn\(\)\) \{\s*\n\s*const snapshot = await readDaybook\(ctx\);/, "生理期由头归「拾光记今日情境」这一个开关管，不另开一层");
  assert.match(app, /const decision = periodNoteDecision\(store\.getGlobalSettings\(\)\.proactivePeriodNote, \{\s*\n\s*day: today,\s*\n\s*period: daybookEntry\(snapshot, ""\)\?\.period === true,/, "只认共享快照里的那个布尔，不去猜天数");
  assert.match(app, /buildAmbientContextText\(snapshot, \{\s*\n\s*periodNote: decision\.include,/, "情境文本仍由这次快照拼，带 periodNote");
  // 窗外情境也守三小时冷却（2026-12-12）：她刚说过那边没下雪，下一轮主动又把同一片天摆出去。
  assert.match(app, /const ambientWeather = decideWeatherMention\(\{/, "主动消息的窗外情境要过同一道天气冷却");
  assert.match(app, /includeWeather: ambientWeather\.should,/, "冷却期内不带窗外那块");
  assert.match(app, /weatherLastFactKey: ambientWeather\.factKey,/, "摆过一次要记账，否则下一轮还会再摆");
  assert.match(app, /if \(periodNotePending\) \{\s*\n\s*store\.setGlobalSettings\(\{ proactivePeriodNote: \{ day: dayKey\(now\), noted: true \} \}\)/, "记账得在真的发出去之后，不能在拼提示词时就算数");
  assert.match(app, /periodNotePending = decision\.include;/);
  // 记账必须落在 appendPartnerMessage 之后：前面那些空正文、重复措辞、清楚度复核拦下的都不算。
  const markerAt = app.indexOf("store.setGlobalSettings({ proactivePeriodNote: { day: dayKey(now), noted: true } });");
  assert.ok(markerAt > app.indexOf("const stored = appendPartnerMessage(agentId,"), "记账位置在消息落库之后");
  assert.match(app, /proactive\.period-note\.sent/, "得留一条诊断，方便以后查是不是真发过");
});

test("并排小卡要给宿主那排窗口按钮让位，整页打开时不留空带", () => {
  const css = fs.readFileSync(new URL("../ui/assets/panel.css", import.meta.url), "utf8");
  assert.match(panel, /const EMBEDDED_SLOTS = new Set\(\["card", "widget", "function-panel"\]\)/, "形态只看 lifecycle 的 slot，不写死卡片 id");
  assert.match(panel, /document\.body\.classList\.toggle\("slot-embedded", EMBEDDED_SLOTS\.has\(String\(snapshot\?\.slot \?\? ""\)\)\)/);
  assert.match(panel, /applySlotSafeArea\(hana\.lifecycle\?\.getSnapshot\?\.\(\)\)/, "开页先按当前形态摆一次，不能等下一次快照");
  assert.match(panel, /hana\.lifecycle\?\.subscribe\?\.\(applySlotSafeArea\)/);
  assert.match(css, /body\.slot-embedded \{ --host-safe-top: 36px;/, "顶上要空出一条带，宿主那排按钮才不会盖住我们的控件");
  assert.match(css, /body\.slot-embedded \.shell \{\s*padding: 0;/, "外壳不叠额外间距，安全区由同一个头部提供");
  assert.match(css, /body\.slot-embedded \.chat-head \{ padding-top: calc\(13px \+ var\(--host-safe-top\)\); \}/, "头像控件仍让出36px宿主按钮区");
  assert.match(panel, /<div class="chat-head">\s*<div class="slot-band">/, "标题与头像栏在同一个头部共享磨砂");
  assert.doesNotMatch(css, /\.slot-band[^{}]*::before/, "标题带不再单独画一层不同取景的磨砂");
  assert.match(css, /body\.slot-embedded \.chat \{\s*background-image: none !important;[\s\S]*?background-color: transparent;[\s\S]*?border-radius: 0;/, "嵌入聊天窗不再独立裁背景或切出圆角缺口");
  assert.doesNotMatch(css, /--shell-pad-top|body\.slot-embedded \.friends-head/, "展板标题不重复让出宿主安全区");
  assert.match(css, /body\.slot-embedded \.settings-view,\nbody\.slot-embedded \.favorites-view \{ top: calc\(12px \+ var\(--host-safe-top\)\); \}/, "绝对定位的浮层不跟着 padding 走，得单独挪");
  assert.doesNotMatch(css, /\.shell \{ padding-top: 3\dpx/, "不能让整页也背上这条带");
});

test("并排输入栏柔和收边且最后消息停在清晰区，不裁浮层", () => {
  const css = fs.readFileSync(new URL("../ui/assets/panel.css", import.meta.url), "utf8");
  const bottom = css.match(/body\.slot-embedded \.chat\.has-bg \.composer::before \{([^}]+)\}/)?.[1];
  assert.ok(bottom, "保留底栏柔和收边");
  assert.match(css, /--composer-fade: 48px;/);
  assert.match(css, /body\.slot-embedded \.chat\.has-bg \.stream \{\s*padding-bottom: calc\(var\(--composer-fade\) \+ 12px\);/, "最后消息预留距离大于渐隐范围");
  assert.match(bottom, /inset: calc\(-1 \* var\(--composer-fade\)\) 0 0;/, "雾与安全距离共用同一尺寸");
  assert.match(bottom, /mask-image: linear-gradient/);
  assert.match(bottom, /pointer-events: none;/, "底色不拦截输入控件");
  const composer = css.match(/body\.slot-embedded \.chat\.has-bg \.composer \{([^}]+)\}/)?.[1] ?? "";
  assert.match(composer, /backdrop-filter: none;/);
  assert.doesNotMatch(composer, /overflow:\s*(hidden|clip)/, "表情抽屉和回底按钮仍能向上展开");
});

test("新消息提示音等消息显示后再响，每条回复只响一次", () => {
  const manifest = JSON.parse(fs.readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  const sdk = fs.readFileSync(new URL("../ui/assets/hana-app-sdk-ui.js", import.meta.url), "utf8");
  const sound = fs.readFileSync(new URL("../ui/assets/message-sound.js", import.meta.url), "utf8");
  assert.ok(manifest.capabilities.includes("app/events.emit"), "事件发送能力要由 App 清单明确申请");
  assert.match(panel, /import \{ hana \} from "\.\/assets\/hana-app-sdk-ui\.js"/);
  assert.match(sdk, /appEvents:\s*\{/);
  assert.match(app, /ctx\.appEvents\.emit\("partner-message-arrived", \{ agentId, messageId \}\)/);
  assert.match(app, /if \(!replaceMessageId && entry\.role === "assistant"\) emitPartnerMessageArrived\(agentId, stored\.id\)/);
  assert.match(panel, /hana\.appEvents\?\.on\?\.\(MESSAGE_ARRIVAL_EVENT, receiveMessageArrival\)/);
  assert.match(panel, /import \{ ensureAudio, normalizeSettings, play as playMessageSound, profileFor \} from "\.\/assets\/message-sound\.js"/);
  assert.doesNotMatch(panel, /提示音已开启，但页面没能发出声音/, "开关搬去设置页，聊天页不再报自己的试听结果");
  assert.doesNotMatch(panel, /hana\.storage\.global\.set\(MESSAGE_SOUND_KEY, next\)/, "聊天页不再写提示音设置，只跟着 storage 变");
  assert.match(panel, /playMessageChime\(typeof payload\?\.agentId === "string" \? payload\.agentId : null\)/, "谁来的消息就响 ta 自己那份音色");
  const arrivalHandler = panel.match(/function receiveMessageArrival\(payload\) \{([\s\S]*?)\n    \}/)?.[1] ?? "";
  assert.match(arrivalHandler, /queueMessageSoundUntilVisible\(payload\)/, "到达事件先等对应消息渲染");
  assert.doesNotMatch(arrivalHandler, /playIncomingMessageSound/);
  assert.match(panel, /requestAnimationFrame\(\(\) => requestAnimationFrame\(play\)\)/, "至少让消息经历一次绘制再播声");
  assert.match(panel, /if \(seenMessageSoundIds\.has\(messageId\)\) return;/, "同一条分成多段也只响一次");
  const renderMessage = panel.match(/function renderMessage\(m, opts = \{\}\) \{([\s\S]*?)\n    \}\n\n    function invalidateRendering/)?.[1] ?? "";
  assert.equal((renderMessage.match(/markMessageSoundVisible\(m\)/g) ?? []).length, 2, "文字和语音消息都在渲染后接提醒");
  assert.match(panel, /for \(const payload of pendingMessageSoundEvents\.splice\(0\)\) receiveMessageArrival\(payload\)/, "设置尚未读完时收到的事件也要走延后逻辑");
  assert.match(panel, /if \(keys\.includes\(MESSAGE_SOUND_KEY\)\) void loadMessageSoundPreference\(\)/, "设置页改完，聊天页当场要跟着变");
  assert.match(sound, /new AudioContextType\(\)/);
  assert.match(sound, /gain\.gain\.exponentialRampToValueAtTime\(Math\.max\(0\.0002, peak \* \(note\.level \?\? 1\)\), noteStart \+ attack\)/, "提示音要有实际可听的幅度");
  assert.match(sound, /export const MAX_GAIN = 0\.3/, "音量拉满也不能刺耳");
  assert.doesNotMatch(panel, /new Notification|Notification\.requestPermission/);
});

test("提示音设置页能按伙伴挑音色、调音量，两处共用一份声音模块", () => {
  const settings = fs.readFileSync(new URL("../ui/settings.html", import.meta.url), "utf8");
  const sound = fs.readFileSync(new URL("../ui/assets/message-sound.js", import.meta.url), "utf8");
  assert.match(settings, /id="msg-sound-switch"/, "总开关要有");
  assert.match(settings, /id="msg-sound-volume"/, "音量滑块要有");
  assert.match(settings, /id="msg-sound-profile-cell"/, "默认音色要有");

  // 2026-10-14 实机听感反馈：「清铃」和「木音」听起来差不多。
  // 根因是当时四个音色全是 sine 加同一种 0.012 起音，只换了音高。
  // 现在波形、起音长度、有没有噪声三样一起参与区分，钉住不许退回去。
  const profiles = (() => {
    const json = sound.slice(sound.indexOf("export const PROFILES"), sound.indexOf("export const DEFAULT_PROFILE_ID"))
      .replace(/export const PROFILES\s*=\s*/, "").trim().replace(/;$/, "");
    return new Function(`return ${json}`)();
  })();
  const keys = Object.keys(profiles);
  assert.equal(new Set(keys).size, keys.length, "id 不许重复");
  assert.ok(keys.length >= 6, `提示音不该退回四种，现在 ${keys.length} 种`);
  for (const key of keys) {
    const p = profiles[key];
    assert.equal(p.id, key);
    assert.equal(p.hint, undefined, `${key} 那句音色解释已经不用了，别把它加回来`);
    assert.ok((p.notes ?? []).length + (p.noise ?? []).length > 0, `${key} 总得有点声音`);
  }
  // 同一个「形状」在两个音色里不能重复：波形 + 时长 + 起音 + 有无噪声一起算。
  const shape = (p) => (p.notes ?? []).map((n) => `${n.wave ?? "sine"}/${n.duration}/${n.attack ?? 0.012}/${n.level ?? 1}`).join("+") + (p.noise?.length ? `#noise${p.noise.length}` : "");
  const seen = new Map();
  for (const key of keys) {
    const sig = shape(profiles[key]);
    assert.ok(!seen.has(sig), `${key} 和 ${seen.get(sig)} 的波形包络完全一样，听起来就会像`);
    seen.set(sig, key);
  }
  const chime = profiles.chime;
  const bamboo = profiles.bamboo;
  assert.doesNotMatch(shape(chime), /triangle/, "清铃保持明亮的正弦音，不跟敲的东西混");
  assert.match(shape(bamboo), /triangle/, "木音改走三角波 + 极短起音，做出敲击感");
  assert.ok(bamboo.noise?.length, "木音要带一小段噪声，否则还是像铃");
  assert.ok(!chime.noise?.length, "清铃不该有噪声");
  assert.match(settings, /id="msg-sound-partners"/, "按伙伴分开的音色列表要有");
  assert.match(settings, /hana\.storage\.global\.get\(MESSAGE_SOUND_KEY\)/, "跟聊天页读同一个键");
  assert.match(settings, /hana\.storage\.global\.set\(MESSAGE_SOUND_KEY, next\)/);
  assert.match(settings, /hana\.storage\.global\.get\("messageSoundEnabled"\)/, "旧版那个开关的关闭要接过来");
  assert.match(settings, /soundPreviewButton\(\(\) => \(\{ agentId: partner\.id, volume: messageSound\.volume \}\), `\$\{partner\.name \|\| partner\.id\} 的提示音`\)/, "试听某位伙伴时要听到 ta 自己那份");
  assert.match(settings, /button\.textContent = "▶"/, "试听按钮跟语音那边一样用小三角，别写成两行字");
  assert.match(sound, /export function profileFor\(sound, agentId\)/, "按伙伴取音色的判断得在共用模块里");
  assert.match(sound, /export function normalizeSettings\(raw\)/, "读到的账本形状不对要退回默认");
  assert.doesNotMatch(sound, /Notification/);
});

test("引用要看得见：历史重开和刚发出去的那一刻都画出引用块", () => {
  // 2026-10-21 实机反馈：引用了 ta 发的那条新闻再追问，发出去只看得见自己那句话，
  // 引用不见了。后端一直存着、也一直注进 ta 的上下文，缺的是界面这一层。
  assert.match(panel, /function quoteBlock\(text\)/, "要有引用块这个零件");
  assert.match(panel, /if \(col && m\.quote\?\.text\) attachQuote\(col, m\.quote\)/, "历史消息重画时要摆出引用");
  assert.match(panel, /if \(renderedUser\?\.col && quote\) attachQuote\(renderedUser\.col, quote\)/, "刚发出去那一刻也要摆，不能等回包");
  // 后端：引用要真的存下来，界面才有东西可画
  assert.match(app, /\.\.\.\(quote \? \{ quote \} : \{\}\)/);
  assert.match(app, /const quote = rawQuote && String\(rawQuote\.text \?\? ""\)\.trim\(\)/);
  // 后端：ta 那边也得收到引用（不然引用只是个装饰）；历史接口也要把 quote 带回来，界面才有东西可画
  assert.match(app, /return \{ \.\.\.message, recall: verdict \};/);
});

test("引用不能被当成指令：它只是被引用的那句话", () => {
  const prompt = fs.readFileSync(new URL("../lib/prompt.js", import.meta.url), "utf8");
  assert.match(prompt, /if \(row\?\.role === "user" && row\?\.quote\?\.text\)/, "引用要进模型上下文");
  assert.match(prompt, /引用了你之前的一条消息/, "要说得清她指的是哪一条");
  assert.match(prompt, /const quoted = String\(row\.quote\.text\)\.trim\(\)\.slice\(0, 4000\)/, "引用原文有上限，别把整篇新闻塞进去");
});

test("复制要真的进剪贴板：先走宿主那条，一层不行就往下退", () => {
  // 2026-10-21 实机反馈：点「复制」没进剪贴板。
  // 根因：iframe 里 navigator.clipboard 被浏览器策略拒，而旧代码 navigator 一存在就走它，
  // 一被拒就直接收工，连 execCommand 那层都没试。
  const manifest = JSON.parse(fs.readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.ok(manifest.capabilities.includes("app/ui.clipboard-write"), "宿主那条剪贴板能力要先声明");
  assert.match(panel, /async function writeClipboard\(text\)/);
  assert.match(panel, /await hana\.clipboard\.writeText\(text\)/, "先走宿主进程侧那条");
  assert.match(panel, /await navigator\.clipboard\.writeText\(text\)/, "再退到浏览器原生");
  assert.match(panel, /document\.execCommand\("copy"\)/, "最后退到老办法");
  // 一层失败要记下来继续退，不能一被拒就报错收工
  assert.match(panel, /catch \(error\) \{ failures\.push\(error\?\.code \|\| "host-failed"\); \}/);
  assert.match(panel, /catch \(error\) \{ failures\.push\(error\?\.name \|\| "navigator-failed"\); \}/);
  // 只有真写进去才敢说「复制好了」
  assert.match(panel, /await writeClipboard\(text\);\s*\n\s*closeMessageFeed\(\);\s*\n\s*setStatus\("复制好了"\)/);
});

test("复制表情包放进输入框待发区，可以接着打字一起发（2026-12-16）", () => {
  assert.match(panel, /function stageCopiedSticker\(stickerId, name = "表情包"\)/);
  assert.match(panel, /pendingSticker = \{ id: stickerId, name: name \|\| "表情包" \};/);
  assert.match(panel, /renderPendingSticker\(\);\s*\n\s*setStatus\("表情包已放好，可以继续打字一起发"\);\s*\n\s*el\.input\.focus\(\)/);
  assert.match(panel, /if \(stickerId\) \{[\s\S]{0,300}?if \(\/\^img_\/u\.test\(stickerId\)\) return stageCopiedImage\(img, stickerId, name\);\s*\n\s*return stageCopiedSticker\(stickerId, name\)/);
  assert.match(panel, /await chooseImageFile\(file\)/, "附件图也放进待发送区，跟正文一起发");
  assert.doesNotMatch(panel, /clipboard\/image|ClipboardItem/, "不再依赖写不进图片的剪贴板");
  assert.match(panel, /stickerMenuButton\("复制到输入框", \(\) => \{[\s\S]{0,260}?stageCopiedSticker\(stickerId/, "右键表情图菜单也能放进输入框");
  assert.match(panel, /menuActionButton\("复制", \(\) => void copyMessage\(message, selectedText, img\)\)/, "消息菜单的复制要把图节点传进去");
});

test("一起听两头都能开：谁发起听谁的，谁都能退（2026-12-02）", () => {
  const tool = fs.readFileSync(new URL("../lib/listen-together-tool.js", import.meta.url), "utf8");
  // 2026-12-03 把动作规则抽到核心，两个入口（宿主 / 聊天内）共用一份。
  const togetherCore = fs.readFileSync(new URL("../lib/listen-together-core.js", import.meta.url), "utf8");
  // 她定的规矩：随时切、随时退；歌单归属看谁发起。
  // 前端：主按钮按状态分四路（退 / 接倒过来的邀 / 接「能不能一起听」的请求 / 发邀请）。
  // 最后一路是 2026-12-14 加的：她放歌时 ta 只问不打，她点头才能进。
  assert.match(panel, /async function onMusicInviteClick\(\)/);
  assert.match(panel, /if \(mine\?\.state === "joined"\) return leaveListenTogether\(\)/, "在一起听时主按钮是退出");
  assert.match(panel, /if \(mine\?\.by === "partner" && \(mine\?\.state === "invited" \|\| mine\?\.state === "asked"\)\) \{/, "ta 邀的、ta 问的，都要能接下");
  assert.match(panel, /acceptTogetherInvite\(\{/, "接下走同一个入口");
  assert.match(panel, /asked: mine\.state === "asked"/, "但「问」那一场要告诉后端是 join，不是切歌");
  assert.match(panel, /action: "leave"/, "退出不走 decline 那一条，得让后端知道是「不听了」");
  assert.match(panel, /el\.musicDecline\?\.addEventListener\("click"/, "「算了」得接上");

  // 接下邀请之后队列要换成 ta 那份，并真的开声
  assert.match(panel, /async function acceptTogetherInvite\(\{ expectInviteId = "", expectTrackId = "", asked = false \} = \{\}\)/);
  assert.match(panel, /if \(data\?\.queue\) applyMusicQueue\(data\.queue\)/);
  assert.match(panel, /await startTrack\(track\)/);

  // 邀请走消息流，所以聊天里得有那张能点的卡
  assert.match(panel, /const row = noticeBubble\(musicInviteNoteText\(m\)\)/);
  assert.match(panel, /renderMusicInviteCard\(row, m\)/);
  assert.match(panel, /void acceptTogetherInvite\(\{ expectInviteId: expectedId, expectTrackId: track\.id \}\)/);
  assert.match(panelCss, /\.music-invite-card \{/);
  assert.match(panelCss, /\.music-invite-go \{/);

  // 后端：记住是谁发起的、听哪份歌单；接受时拿它建队列
  assert.match(app, /const queue = musicQueue\.fromList\(list, inList\.id\)/, "接受时精确找回冻结的那首");
  assert.match(app, /by: "user"/);
  assert.match(togetherCore, /by: "partner"/, "工具发起的那一场要标出是谁开的");
  assert.match(app, /kind: "music-invite"/, "邀请要落进消息流，不能只在面板上亮牌");
  assert.match(app, /registerListenTogetherTool\(\{?\s*[\s\S]{0,120}musicLists/, "工具要拿到歌单仓库才能挑歌");

  // ta 的歌单：切到某位伙伴时后台预热，失败也别挡路
  assert.match(app, /if \(who\) kickMusicTaste\(who\)/);
  // 2026-12-03：catch 不再吞错，改成记一笔（以前断了连痕都没有）。
  // 后来那一步改成先取 task 再统一 catch（生歌单/长歌单两条路共用），断言跟着走。
  assert.match(app, /function kickMusicTaste\(agentId\)[\s\S]{0,480}void task\.catch\(\(error\) => \{/);
});

test("一起听：入口单独立一条，散场不分谁发起（2026-12-04）", () => {
  /*
   * 两件事一起钉住。
   * ① 入口太小：以前只是标题行里一行 11.5px 小字加一颗透明按钮，她说找不着。
   *    现在单独一条带，有图标有实心按钮；收面板时跟着收，不在浏览列表时占一行。
   * ② 散不掉：她发起的那一场重载后 ta 那边断了，点「不听了」被「等她回话」挡了 409，
   *    一场会只能看着。leave 必须提到发起人守卫前面，而且幂等。
   */
  assert.match(panel, /id="music-together-bar"/, "一起听得有独立一条");
  assert.match(panel, /class="music-together-mark"/, "条带上得有图标，不再是一行小字");
  assert.match(panelCss, /\.music-together-bar \{/, "条带得有自己的样式");
  assert.match(panelCss, /\.music-stage\.compact \.music-together-bar \{ display: none; \}/, "收面板时整条让位");
  assert.match(panel, /const showBar = joined \|\| theirs \|\| asking \|\| mineSent \|\| Boolean\(musicTrack\) \|\| musicLists\.length > 0;/);
  assert.match(panel, /if \(bar\) \{\s*bar\.hidden = !showBar;\s*bar\.classList\.toggle\("is-shared", joined\);\s*\}/);
  // 一起听时文字带歌名，她一眼知道在跟 ta 听哪首
  assert.match(panel, /\["一起听", musicPlayback\?\.playing === false \? "已暂停" : "", liveTitle \? `《\$\{liveTitle\}》`/);
  // 合听时播放器只显示状态，退出留在聊天栏。
  assert.match(panel, /invite\.hidden = joined \|\| !showBar/);
  assert.equal(panel.match(/>退出一起听<\/button>/gu)?.length, 1);

  // 后端：leave 必须排在「这一场是你在邀 ta」之前，已散过的再点也回成功
  const start = app.indexOf('app.post("/music/together"');
  assert.ok(start > 0, "得找到 /music/together 那条路由");
  const route = app.slice(start, start + 9000);
  const leaveAt = route.indexOf('if (action === "leave")');
  const byGuardAt = route.indexOf('if (together.by !== "partner")');
  assert.ok(leaveAt > 0, "leave 得单独一条路");
  assert.ok(byGuardAt > 0, "发起人守卫还在（accept/decline 用）");
  assert.ok(leaveAt < byGuardAt, "leave 不能被「等她回话」挡在后面");
  assert.match(route.slice(leaveAt, leaveAt + 700), /idle: true/, "已散过的再点一下也得回成功，不能报错把她堵住");

  /*
   * 第三件（2026-12-04 改）：不再弹歌单选择，直接邀此刻在放的那首；
   * 邀请消息里要写清是哪张单。
   */
  assert.doesNotMatch(panel, /function pickTogetherList\(\)/, "不挑歌单");
  assert.match(app, /我的歌单《\$\{fromList\}》/, "她发起的邀请得写上是哪张歌单");
  assert.match(app, /ta 的《\$\{fromList\}》/, "ta 邀她时默认句也得带单名");

  /*
   * 开机收场（同日第三次）：重载后上一场还挂着，她得先点「不听了」才邀得了下一次。
   * 一起听本来就是两端同时在才算数，App 起来先清。
   */
  const bootAt = app.indexOf("const musicPlayback = createMusicPlayback(ctx.dataDir);");
  const clearAt = app.indexOf("musicPlayback.set({ together: null })");
  assert.ok(bootAt > 0 && clearAt > bootAt, "开机得把上一场一起听收掉");
  assert.ok(clearAt - bootAt < 1200, "就在建完那一行后面清，别埋到别处去");
});

test("歌词只给一起听的那一场；分别听、路过搭话各走各的（2026-12-04）", () => {
  /*
   * 她定的三件事：
   * ① 没在一起听时，最多知道她在听哪首，不给歌词——不然说着说着就像坐在旁边；
   * ② 她在听歌时 ta 可以路过搭一句（歌在自己歌单里的能说一起听，不在的就问好不好听），不用太勤；
   * ③ ta 自己也在听，她能看到、能点「我也要听」——那是分别听，不是一起听。
   */
  assert.match(app, /const base = state === "joined"[\s\S]{0,160}\? playbackLine/, "只有 joined 才给完整坐标");
  assert.match(app, /function herListeningLine\(track, playback, playingNow\)/, "没在一起听只报歌名");

  /*
   * 停着的不叫在听（2026-12-04 实机）：
   * 她下午听过《大裂缝》就停了，队列里还留着这首，晚上 ta 忽然问「你这会儿在听陈粒的《大裂缝》？」。
   * 病根是只要队列有 current 就写成「正在听」。现在以播放器上报的 playing、trackId、更新时间三样为准。
   */
  assert.match(app, /const playingNow = fresh[\s\S]{0,80}playback\.playing === true/, "在听要以播放器上报为准");
  assert.match(app, /String\(playback\.trackId \|\| ""\) === String\(reported\?\.id \?\? ""\)/, "歌对不上也不算在听");
  assert.match(app, /if \(!playingNow && !invited && state !== "invited" && !fresh\) return "";/, "停久了整段不给");
  assert.match(app, /停在播放器里，这会儿没在放/, "刚停下的要明说没在放");
  /*
   * 同一个病根的旁边两处（2026-12-04 一并收）：
   * 伙伴对照自己听的那首时误以为「她那边也在放同一首」；路过搭话把停了的歌当在放。
   * 三处统一走 herListeningNow()，不再各自拿队列、拿 dropby 的旧账当当前状态。
   */
  assert.match(app, /function herListeningNow\(\)/, "在不在听只能有一个口");
  assert.match(app, /const hers = herListeningNow\(\);/, "对照要认真正在放的那首");
  assert.match(app, /const herPlaying = herListeningNow\(\)\.playing;/, "要不要邀她也得辨真假");
  assert.match(app, /if \(!seen\?\.trackId \|\| !now\.playing \|\| now\.trackId !== String\(seen\.trackId\)\)/, "停了就不该再凑上来搭话");

  // 标题旁那条：ta 在听 + 我也要听 / 加进歌单
  assert.match(panel, /id="chat-music"/);
  assert.match(panel, /function paintChatMusic\(\)/);
  assert.match(panel, /function onClickChatMusic\(\)/);
  assert.match(panel, /openMusicStage\("", \{ skipQueueLoad: true \}\)/, "点它要真进播放页");
  assert.match(panel, /playOneTrack\(track\);\s*\n\s*setStatus\(`你也在听/, "我也要听只换自己那台播放器");
  assert.match(panel, /id="music-stage-addtoset"/, "不默认进歌单，但面板里要有入口");
  assert.match(panel, /function paintAddToSet\(\)/);
  const goAt = panel.indexOf("function onClickChatMusic");
  assert.ok(goAt > 0);
  assert.doesNotMatch(
    panel.slice(goAt, goAt + 520), // 不能一拍就变成一起听
    /acceptTogetherInvite|music\/together/,
    "分别听不许写成一起听",
  );
  assert.match(panelCss, /\.chat-music-bar \{/);
  // 头部那圈白雾是 z-index:3，这一条得压上去，否则深绿字看着像淡灰绿
  assert.match(panelCss, /\.chat-music-bar \{[\s\S]{0,400}z-index: 4/, "不许被头顶白雾盖住");
  // 单开一行，别再挤回标题行（2026-12-04 她第三次截图的结论）
  const headEnd = panel.indexOf('id="chat-state-badge"');
  const barAt = panel.indexOf('id="chat-music"');
  assert.ok(barAt > headEnd, "那条不在标题行里");
  assert.match(panelCss, /\.chat-music-text\.is-marquee/, "文字放不下得能滚");
  assert.match(panel, /setMarqueeText\(el\.chatMusicText/, "滚起来用现成那一套");
  assert.match(panel, /function playingTitleText\(/, "投稿标题的方括号噪音得先去掉");
  assert.match(app, /const playing = partnerPlayingFor\(row\.id\);/, "ta 在听什么要随 /partners 下发");
  // 伙伴得知道自己当前在听什么（2026-12-04），不然“我也在听”是凭空编的
  assert.match(app, /function selfMusicContextText\(agentId\)/);
  assert.match(app, /musicSelfText: selfMusicContextText\(agentId\)/);
  const promptSrc = fs.readFileSync(new URL("../lib/prompt.js", import.meta.url), "utf8");
  assert.match(promptSrc, /musicSelfText/, "提示词得真的接住这一段");
  assert.match(app, /不用主动报幕/, "知道归知道，别每轮挂在嘴上");

  // 路过搭话：换歌就记一笔，巡检时再决定说不上
  assert.match(app, /if \(queueNow\?\.current\?\.id\) musicDropby\.saw\(queueNow\.current\)/);
  assert.match(app, /kind: "music"/, "搭话得有自己的由头，别拿兴趣话题凑");
  assert.match(app, /\.then\(\(\) => runMusicDropbyTick\(\)\)/, "摆进主动巡检链");
  assert.match(app, /async function runMusicDropbyTickInternal\(\)/);
});

test("一行装不下的长标题：鼠标停上去才滚，正在放的那条一直滚（2026-12-02）", () => {
  // 她选的方案 A。三件事必须同时成立，少一件就变成「满屏字在抽搐」：
  // 只有真溢出的才滚、鼠标停在那一条才走、正在播放的那一首不用停。
  assert.match(panel, /function marqueeLine\(className, text\)/);
  assert.match(panel, /function armMarquees\(root\)/);
  assert.match(panel, /const fits = !need \|\| need <= box\.clientWidth \+ 2;/, "放得下的不许滚");
  assert.match(panel, /if \(fits\) continue;/);
  // 结论没变就别动正在跑的动画：多调一次 armMarquees 就把那行拽回开头，看着就是在抽
  assert.match(panel, /const steady = box\.classList\.contains\("is-marquee"\)[\s\S]{0,220}if \(steady\) \{/, "同样的结论不许重置动画");
  // 循环靠复制一份接在后面，不然走到头会跳回去闪一下
  assert.match(panel, /const copy = first\.cloneNode\(true\);[\s\S]{0,80}run\.appendChild\(copy\)/);
  // 动画时长用内联、播放状态交给 CSS：一个 animation 简写会把 paused 又拉回 running
  assert.match(panel, /run\.style\.animationName = "music-marquee"/);
  assert.doesNotMatch(panel, /run\.style\.animation = `music-marquee/, "别用简写，会冲掉暂停状态");
  assert.match(panelCss, /\.music-run \{ display: inline-flex; column-gap: 40px; animation-play-state: paused; \}/);
  for (const cls of ["chat-shared-title", "music-together-text", "music-bar-title"]) {
    const rule = panelCss.match(/\.music-row:hover \.is-marquee \.music-run,[\s\S]*?animation-play-state: running;/u)?.[0] ?? "";
    assert.ok(rule.includes(`.${cls}.is-now-playing .music-run`), `${cls} 必须真的自动滚动`);
  }
  assert.match(panelCss, /\.music-row:hover \.is-marquee \.music-run,[^{]+\{ animation-play-state: running/u, "鼠标停那一条才走");
  assert.match(panelCss, /\.music-stage-sub\.is-now-playing \.music-run,[^{]+\{ animation-play-state: running;/u, "正在放的那首一直滚");
  assert.match(panelCss, /@keyframes music-marquee/);
  // 同一句话不重建节点，否则播放条每几秒重画一次就把滚动拉回开头
  assert.match(panel, /if \(first && first\.textContent === value\) \{/);
  // 宽度变了要重量
  assert.match(panel, /window\.addEventListener\("resize"[\s\S]{0,260}armMarquees\(el\.musicTracks\)/);
});

test("去 B 站看：不用箭头，用小电视机；分 P 的链接要带 p（2026-12-02）", () => {
  // 她明确说箭头丑。换成一个圆角矩形加两个小眼，且平时不占宽度。
  assert.match(panel, /const BILI_OPEN_ICON = `<svg viewBox="0 0 20 20"/);
  assert.doesNotMatch(panel, /↗/u, "界面上不许再出现箭头那个字符");
  assert.match(panelCss, /\.music-row-open \{[\s\S]{0,160}width: 22px;/, "宽度常驻，hover 时行内一重排就抖");
  assert.match(panelCss, /\.music-row:hover \.music-row-open \{ opacity: 1; \}/, "只淡入淡出，布局不动");

  // 地址要能拼对：分 P 必须带 p，不然点开只回到第一 P
  assert.match(panel, /function biliVideoUrlOf\(track\)/);
  assert.match(panel, /page > 1 \? `\?p=\$\{page\}` : ""/);
  // 走宿主那条能力，没有宿主才退到普通链接
  assert.match(panel, /opened = !\(result && result\.ok === false\)/);

  // 歌单里那条「B站」标签本身就是入口，不新增占位
  assert.match(panel, /const tag = document\.createElement\("button"\);[\s\S]{0,120}tag\.className = "music-src-tag"/);
  assert.match(panel, /tag\.dataset\.tip = "在 B 站打开这个视频"/);
  // B 站搜索结果行：图标按钮挂在行尾
  assert.match(panel, /open\.className = "music-row-open";[\s\S]{0,80}open\.innerHTML = BILI_OPEN_ICON/);
});

test("api 调用不许塞第五个参数（那个坑把三个按钮一起弄哑）", () => {
  // 2026-12-02 实机：写成了 api("POST", url, body, null, { timeoutMs })，
  // 而签名是 (method, sub, body, { timeoutMs }) —— 第四个 null 解构当场抛
  // TypeError，播放、加入歌单、去 B 站三个按钮全哑，提示只闪三秒没人看得见。
  assert.match(panel, /async function api\(method, sub, body, \{ timeoutMs = 30000, keepalive = false \} = \{\}\)/);
  assert.match(panel, /const data = await api\("POST", "music\/bili\/tracks", \{ bvid, page \}, \{ timeoutMs: 35000 \}\);/);
  assert.doesNotMatch(panel, /api\("POST"[^\n]{0,200}?,\s*null\s*,/, "POST 不要给 api 塞第五个参数");
});

test("打开原视频要一层一层退，不许点了跟没点一样", () => {
  assert.match(panel, /opened = !\(result && result\.ok === false\)/);
  assert.match(panel, /const win = window\.open\(url, "_blank", "noopener"\)/);
  assert.match(panel, /await writeClipboard\(url\)/, "两层都不行就把地址给她");
  assert.match(panel, /setStatus\(`没打开，地址已复制：\$\{url\}`\)/);
});

test("副行不进滚动结构：套一层包裹会让父级的省略号失效", () => {
  // 2026-12-02 实机：副行也包了 music-run，于是 text-overflow: ellipsis 不生效，
  // 字直接硬裁，末尾连省略号都没有。
  assert.doesNotMatch(panel, /marqueeLine\("music-row-sub"/);
  assert.match(panel, /const sub = document\.createElement\("div"\);\s*\n\s*sub\.className = "music-row-sub";/);
  assert.doesNotMatch(panel, /querySelectorAll\("\.music-row-title, \.music-row-sub/);
});

test("提示条要压在听歌面板上面（不然点加入歌单看着像没反应）", () => {
  // 2026-12-02 实机：她点了加入歌单，气泡是弹出来了，但被听歌面板盖住看不见。
  // 面板 z-index 6，提示条原来是 4，正好在它底下。
  assert.match(panelCss, /\.status-line \{\s*position: absolute;\s*z-index: 12;/);
  const stage = /\.music-stage \{[\s\S]{0,400}?z-index: (\d+);/.exec(panelCss);
  assert.ok(stage, "听歌面板的层级要能读到");
  assert.ok(Number(stage[1]) < 12, "提示条必须比面板高");
});

test("播放中的那一行：三角变暂停，不再是个死三角（2026-12-02）", () => {
  assert.match(panel, /function paintMusicRowStates\(\)/);
  assert.match(panel, /button\.textContent = isNow && !paused \? "❚❚" : "▶"/);
  assert.match(panel, /if \(isCurrent && musicReady\) \{ toggleMusicPlay\(\); return; \}/, "点当前那首就是暂停");
  assert.match(panel, /row\.dataset\.trackId = track\.id/);
  assert.match(panelCss, /\.music-row\.on \.music-act\.is-play \{/);
  // 播放状态一变就得重画按钮，不然暂停了图标不回来
  assert.match(panel, /function paintMusicBar\(\) \{[\s\S]{0,140}paintMusicRowStates\(\)/);
});

test("自绘提示：原生 title 全部迁走，不再弹系统灰框", () => {
  assert.match(panel, /function setupTooltips\(\)/);
  assert.match(panel, /document\.addEventListener\("mouseover"[\s\S]{0,260}data-tip/, "鼠标移上去认 data-tip");
  assert.match(panel, /node\.removeAttribute\("title"\)/, "搬完要把原生 title 删掉，不然两种提示一起弹");
  assert.match(panelCss, /\.app-tip \{/);
  assert.match(panel, /^    setupTooltips\(\);$/m);
  // 音乐面板里的几处都要走 data-tip
  assert.match(panel, /open\.dataset\.tip = "在 B 站打开这个视频"/);
});

test("切走再切回歌单，滚动还得在（看不见的时候别量宽）", () => {
  // 2026-12-02 实机：搜索页切回歌单，字不滚了。
  // 原因是切走那一页 display:none，clientWidth 是 0，一量就把动画和类全清了。
  assert.match(panel, /if \(!box\.clientWidth\) continue;/);
  assert.match(panel, /if \(wanted === "list"\) armMarquees\(el\.musicTracks\);/);
});

test("搜索按钮用放大镜，不写字", () => {
  assert.match(panel, /<button id="music-search-go" type="button" aria-label="搜索" data-tip="搜索"><svg viewBox="0 0 20 20"/);
  assert.doesNotMatch(panel, /<button id="music-search-go"[^>]*>搜<\/button>/);
  assert.match(panelCss, /\.music-search button svg \{/);
});

test("专注浏览：列表往下滚就收起上面那几块，滚回顶部再放回来（2026-12-02）", () => {
  // 她的原话：浏览搜索结果时只有下半部分能滚，很别扭；滚轮往下滑就自动缩放。
  assert.match(panel, /function bindFocusScroll\(box\)/);
  // 2026-12-03：改成滚轮驱动，不再听 scroll —— 收起会改容器高度，高度变就改 scrollTop，
  // scrollTop 又触发下一轮判断，自己推自己，滚一下能抽半天。
  assert.match(panel, /box\.addEventListener\("wheel"/, "用滚轮驱动");
  assert.match(panel, /if \(!compact && dy > 0 && box\.scrollTop > 44\) \{[\s\S]{0,80}classList\.add\("compact"\)/);
  assert.match(panel, /else if \(compact && dy < 0 && box\.scrollTop < 10\) \{[\s\S]{0,80}classList\.remove\("compact"\)/, "两个阀值要分开，还要看方向");
  assert.match(panel, /lockedUntil = now \+ 420/, "切完锁一下，布局动画期间不再响应");
  assert.doesNotMatch(panel, /box\.addEventListener\("scroll", \(\) => \{\s*const compact/, "不许再用 scroll 驱状态");
  assert.match(panelCss, /overflow-anchor: none/, "别让浏览器在高度变化时挪内容");
  assert.match(panel, /bindFocusScroll\(el\.musicTracks\)/);
  assert.match(panel, /bindFocusScroll\(el\.musicResultsRows\)/);
  // 队列那一页已经拆了（2026-12-03），第三个列表自然也跟着没了
  assert.doesNotMatch(panel, /bindFocusScroll\(el\.musicQueueList\)/);
  // 换页要还原，不然收起状态被带到新那一页
  assert.match(panel, /el\.musicStage\.classList\.remove\("compact"\)/);

  assert.match(panelCss, /\.music-stage\.compact \.music-stage-player,/, "收起时封面那一块要跟着收");
  // 2026-12-03：音源切换（网易云/B站）不收 —— 它在搜索页，收成 0 之后只剩一条绿线
  assert.doesNotMatch(panelCss, /\.music-stage\.compact \.music-source/, "音源切换不许跟着收");
  assert.doesNotMatch(panelCss, /\.music-source \{ max-height: 40px; \}/, "它也不该有收起用的 max-height");
  assert.match(panelCss, /max-height: 0;/);
  assert.match(panelCss, /cubic-bezier\(\.22, \.61, \.36, 1\)/, "要丝滑过渡，不要匀速");
  // 初始 max-height 要贴着真实高度，给 200 那种会让收起时卡一下才动
  assert.match(panelCss, /\.music-stage-player \{ max-height: 84px; \}/);
});

test("滚动暂停要回起点，不能停在半截看着像错位（2026-12-02）", () => {
  // 实机截图：第二行的标题停在「Cinder Gwyn, Lo」，两份复制内容前后接不上。
  // 光靠 animation-play-state: paused 会停在当前进度，必须显式回位。
  assert.match(panel, /function bindRunReset\(row\)/);
  assert.match(panel, /row\.addEventListener\("mouseleave"/, "只在真正离开这一行时回位");
  assert.match(panel, /run\.style\.animationName = "none";/);
  assert.match(panel, /run\.style\.animationName = "music-marquee";/);
  // 回位不能是“啪”一下弹回去：读当前位移，再用短过渡滑回起点
  assert.match(panel, /new DOMMatrixReadOnly\(getComputedStyle\(run\)\.transform/, "要读当前位移");
  assert.match(panel, /run\.style\.transition = "transform \.18s ease-out"/, "用短过渡滑回去，不要瞬跳");
  // 千万不能用 document 上的 mouseout 委托：那行字自己在滑，鼠标压在字上时
  // 每滑一步就换一个垫在下面的子元素，mouseout 会不停触发，动画反复归零重启，看着就是一直在抽。
  assert.doesNotMatch(panel, /document\.addEventListener\("mouseout"[\s\S]{0,300}animationName = "none"/, "别用 mouseout 委托");
});

test("标题不再能被横向推走：overflow: hidden 是个坑（2026-12-03）", () => {
  // 只写 overflow-y: auto 时，另一个方向的 visible 会被规范算成 auto，
  // 于是列表和标题行其实一直是可以横向滚的；行里装着比容器宽的那串字，
  // 触控板横向惯性一推，整块内容就横移，看着就是莫名其妙的抖。
  assert.match(panelCss, /\.music-tracks \{[^}]*overflow-x: clip;/, "歌单列表不许横滚");
  assert.match(panelCss, /\.music-results-rows \{[^}]*overflow-x: clip;/, "搜索结果不许横滚");
  assert.match(panelCss, /\.music-queue-list \{[^}]*overflow-x: clip;/, "队列不许横滚");
  assert.match(panelCss, /\.music-row-title\.is-marquee,[\s\S]{0,320}overflow: clip;/, "标题容器不是滚动容器");
});

test("自制表情就是正常表情包：进池、带标签、同场景优先（2026-12-03）", () => {
  // 她定的：做出来就当成正常表情包日常发，只不过是做出来那一下显摆一次。
  // 以前它们只在被点名时才发，平时挑不到，等于压在箱底。
  assert.ok(app.includes("function withSelfMadeStickers(agentId, catalog)"));
  assert.ok(app.includes('String(meta?.source?.kind ?? "") === "self-made-sticker"'), "只并自己做的");
  assert.ok(app.includes("preferred.add(id)"), "同一档里自制的排前面");
  assert.ok(app.includes("withSelfMadeStickers(agentId, learnedStickerCatalog(agentId, buildCatalog(stickerIndex, agentId)))"), "组装挑图池时要并进来");
  // 标签：视觉模型打，后台跑，不挡她看图
  assert.ok(app.includes("async function labelSelfMadeSticker(agentId, attachmentId)"));
  assert.ok(app.includes("stickerLabelPrompt({ partnerName })"));
  assert.ok(app.includes("void labelSelfMadeSticker(agentId, prepared.attachment.id)"), "发出去之后后台补标签");
  // 我上一版自作主张加的库存复用和 12 小时时效，全撤
  assert.ok(!app.includes("stockStickerBubble"), "库存复用那层撤掉");
  assert.ok(!app.includes("SELF_STICKER_STOCK_FRESH_MS"), "不许给表情包加保质期");
});

test("音色选择：名字和试听是一整块，选中时不许露出中间那道白缝（2026-12-03）", () => {
  // 实机截图：选中「温暖少女」再点试听，深绿块右边露出一条白缝加一个白块，像按钮被切开。
  // 根因是 chip 自带 1px 透明边框、play 又用 border 描边，两块一拼就露底色。
  assert.match(settingsCss, /\.voice-picker \.voice-cell \{[^}]*overflow: hidden/, "外框要裁圆角，不留缝");
  assert.match(settingsCss, /\.voice-picker \.voice-cell \.voice-chip,\s*\n\.voice-picker \.voice-cell \.voice-play \{ border: 0;/, "两半都不要自己的边框");
  assert.match(settingsCss, /\.voice-picker \.voice-cell\.on \{ background: var\(--mint\)/, "选中时整块变深绿");
  assert.match(settingsCss, /\.voice-picker \.voice-cell\.on \.voice-play \{ box-shadow: inset 1px 0 0 rgba\(255, 255, 255, \.3\)/, "分隔线用内阴影，不靠边框");
  // 提示音那页的 .voice-cell 装的是下拉框，不能被这套样式波及
  assert.match(settingsCss, /\.voice-cell \{ display: inline-flex; align-items: stretch; \}/);
  assert.match(settingsCss, /#panel-sound \.voice-play/);
  // 选中态要挂在整块上，不能只亮名字那一半
  assert.match(settings, /cell\.className = `voice-cell\$\{item\.id === voiceId \? " on" : ""\}`/);
});

test("朗读模型归到模型页：配置模型只在一个地方（2026-12-03）", () => {
  // 她的原话：配置模型不应该统一在一个配置页里嘛。以前朗读模型藏在「提示音与语音」里，
  // 按用途分，但找的时候会先去模型页找个遍，找不到。
  const modelPanel = settings.slice(settings.indexOf('id="panel-model"'), settings.indexOf('id="panel-usage"'));
  const voicePanel = settings.slice(settings.indexOf('id="panel-voice"'), settings.indexOf('id="panel-image"'));
  assert.ok(modelPanel.includes('id="voice-model-card"'), "朗读模型卡片要在模型页里");
  assert.ok(modelPanel.indexOf('id="voice-model-card"') < modelPanel.indexOf("<h3>网易云</h3>"), "排在听音和网易云之间");
  assert.ok(!voicePanel.includes('id="voice-model-card"'), "语音页不该再留着它");
  assert.match(voicePanel, /data-model-target="voice-model-card"/, "语音页直达朗读配置");
  assert.match(settings, /getElementById\(button.dataset.modelTarget\)[\s\S]{0,150}setTab\("model"\)/);
});

test("搜索不闪、提示不被面板盖（2026-12-03）", () => {
  // 她说的两件事：换词点搜索，列表先白一下才出内容；加了歌之后那条提示被听歌面板挡住。
  assert.match(panel, /if \(!box\.querySelector\("\.music-row"\)\) \{[\s\S]{0,200}正在找…/, "有旧结果就留着，别先抹白");
  assert.doesNotMatch(panel, /setMusicPane\("search"\);\s*\n\s*const box = el\.musicResultsRows;\s*\n\s*box\.innerHTML = "";/, "开头不许清空");
  assert.match(panel, /el\.musicSearchGo\.classList\.add\("is-busy"\)/);
  assert.match(panel, /finally \{[\s\S]{0,120}classList\.remove\("is-busy"\)/, "不管成不成都要把转圈停下");
  // 输入框那一层要压过听歌面板（z-index 6），不然从它顶上冒出来的提示会被盖
  assert.match(panelCss, /\.composer \{[\s\S]{0,400}z-index: 7;/, "composer 要高于听歌面板");
});

test("回到底部按钮不许浮在听歌面板上（2026-12-03）：改成抬到面板上面", () => {
  // 实机截图：它挡住搜索结果里的一行「加入歌单」。
  // 根因是我为了让提示不被面板盖住，把输入框整层提到 z-index 7，它跟着上去了。
  // 2026-12-14 晚：跟引用条一样不藏按钮，量面板顶的位置把它抬到面板上方 12px。
  assert.match(panel, /const rowTop = el\.composerRow\.getBoundingClientRect\(\)\.top;/);
  assert.match(panel, /const stageTop = el\.musicStage\.getBoundingClientRect\(\)\.top;/);
  assert.match(panel, /const musicLift = rowTop - stageTop - 12;/);
  assert.doesNotMatch(panel, /musicHidesJump/, "听歌面板不再把按钮藏没");
  assert.match(panel, /el\.musicStage\.hidden = false;[\s\S]{0,120}updateJumpBottom\(\)/, "打开面板后立刻重算位置");
  assert.match(panel, /el\.musicStage\.hidden = true;[\s\S]{0,120}updateJumpBottom\(\)/, "收起后落回原位");
});

test("点搜索直接进列表大屏，换音源自动重搜（2026-12-03）", () => {
  // 她的两条：点了搜索就该直接是下拉列表页；同一个词切 B站/网易云，别还要再点一次放大镜。
  // 2026-12-04 补：收面板得等结果真回来。以前一点搜索就先收，没搜到又缩回来，
  // 页面先小一下再撑满，她说看着就是错的。
  const fnStart = panel.indexOf("async function searchMusicSongs()");
  assert.ok(fnStart > 0, "得找到搜索那一支");
  const fnBody = panel.slice(fnStart, fnStart + 6000);
  const firstAdd = fnBody.indexOf('el.musicStage.classList.add("compact")');
  const firstRows = fnBody.indexOf("box.appendChild(row);");
  assert.ok(firstAdd > firstRows, "先画出结果，再收上面那几块");
  // 没结果 / 出错要退回来，别把她卡在一整屏一句话里
  assert.match(panel, /什么都没搜到，换个说法试试。[\s\S]{0,240}classList\.remove\("compact"\)/);
  assert.match(panel, /搜索没成：\$\{error\.message\}[\s\S]{0,160}classList\.remove\("compact"\)/);
  assert.match(panel, /if \(el\.musicSearch\.value\.trim\(\)\) void searchMusicSongs\(\);/, "切源就重搜");
});

test("我邀 ta 听歌：落进消息流，不许只闪一句（2026-12-03）", () => {
  // 她的原话：应该在消息框里做一个邀请，而不是现在这种一下悬浮气泡，一会就消失了。
  assert.match(app, /kind: "music-invite"/, "她发起的邀请也要落消息");
  assert.match(app, /appendMusicInvite\(agentId, \{ by: "user"/, "两个方向共用同一个落法");
  assert.match(app, /diagnostics\(\{ event: "music\.together\.invite\.user"/);
  // 卡片要分两种：ta 邀她有按钮，她邀 ta 只摆状态
  assert.match(panel, /const byUser = m\.musicInvite\.by === "user";/);
  assert.match(panel, /music-invite-card\$\{byUser \? " is-mine" : ""\}/);
  assert.match(panel, /function togetherInviteStateText\(m\)/);
  assert.match(panel, /ta 来了，一起听着呢/);
  assert.match(panel, /ta 这回没来/);
  // 邀完要当场出现在聊天里
  assert.match(panel, /action: "invite",[\s\S]{0,700}await reloadCurrentThread\(\)/);
  assert.match(panelCss, /\.music-invite-card\.is-mine/);
  assert.match(panelCss, /\.music-invite-state/);
});

test("两个方向的邀请直接用系统通知，不先生成像素气泡", () => {
  const start = panel.indexOf("    function renderMessage(m, opts = {}) {");
  const end = panel.indexOf("\n    /**", start);
  assert.ok(start >= 0 && end > start);
  const seenIds = new Set();
  const rows = [];
  const render = new Function("seenIds", "el", "noticeBubble", "musicInviteNoteText", "renderMusicInviteCard", "markMessageSoundVisible", "bubble",
    `${panel.slice(start, end)}\nreturn renderMessage;`)(
    seenIds, { stream: { appendChild: (row) => rows.push(row) } },
    (text) => ({ text, dataset: {}, classList: new Set(["notice"]) }),
    (m) => m.musicInvite.track.title,
    (row) => { row.hasCard = true; }, () => {},
    () => assert.fail("邀请不应生成任何聊天气泡或皮肤层"),
  );
  for (const [id, role, by] of [["a", "user", "user"], ["b", "assistant", "partner"]]) {
    assert.equal(render({ id, role, kind: "music-invite", musicInvite: { by, track: { id: "12", title: "长歌名".repeat(18) } } }), true);
  }
  assert.deepEqual(rows.map((row) => [row.dataset.messageId, [...row.classList], row.hasCard]), [
    ["a", ["notice", "invite-row"], true], ["b", ["notice", "invite-row"], true],
  ]);
  assert.match(panelCss, /\.row\.notice\.invite-row \{[^}]+align-items: center/u);
  assert.match(panelCss, /\.invite-row \.notice-bubble \{[^}]+overflow-wrap: anywhere/u);
});

test("邀请卡没有封面时用音符占位（2026-12-03）", () => {
  // 没封面摆音符，不要留空白框
  assert.match(panel, /cover\.classList\.add\("is-empty"\)/);
  assert.match(panelCss, /\.music-invite-cover\.is-empty \{ display: grid/);
  // 卡片底色用纸色，别跟系统条和自己的气泡撞脸
  assert.match(panelCss, /\.music-invite-card\.is-mine \{[\s\S]{0,120}background: var\(--paper\)/);
});

test("自定义歌单：跟表情包同一套，＋ 就地输入（2026-12-03）", () => {
  // 她的原话：参考表情包的新建逻辑，都是在茶话会里，用同一套 UI 更统一。
  assert.match(panel, /add\.className = "music-picker-row is-add"/);
  assert.match(panel, /id="music-new-list"[\s\S]{0,220}music-new-list-ok/u, "新建是就地一行，不弹框");
  assert.match(panel, /class="sticker-new-group" id="music-new-list"/, "跟表情包共用同一套输入行样式");
  assert.match(panel, /await api\("POST", "music\/lists", \{ agentId: "", name \}\)/);
  assert.match(panel, /music\/lists\/\$\{encodeURIComponent\(list\.id\)\}\/rename/);
  assert.match(panel, /music\/lists\/\$\{encodeURIComponent\(list\.id\)\}\/delete/);
  // 删要两下，跟表情包删分组一个手感
  assert.match(panel, /musicDeleteArmed \? "再点一下就删" : "删掉"/);
});

test("管理态里能把一首歌复制到另一张歌单（2026-12-03）", () => {
  // 她要的：把「我喜欢的」里那几首放到新建的那张去。复制，不挪。
  assert.match(panel, /if \(musicManageMode\) \{[\s\S]{0,260}copy\.textContent = "复制到…"/);
  assert.match(panel, /openListPickFor\(track, \{ excludeId: list\.id, verb: "复制到", anchor: event\.currentTarget \}\)/);
  assert.match(panel, /addTrackToLists\(targets, track, \{ copying: verb === "复制到" \}\)/);
  // 复制到哪张不该把当前这张也列进去
  assert.match(panel, /const mine = myLists\(\)\.filter\(\(one\) => one\.id !== excludeId\)/);
  // 切管理态要重画行，不然那颗按钮不会出现
  assert.match(panel, /el\.musicListManage\.classList\.toggle\("is-on", musicManageMode\);\s*\n\s*paintListTools\(\);\s*\n\s*\/\/[^\n]*\n\s*paintMusicTracks\(\);/);
});

test("歌单管理要有个「管理」：平常不摆改名删掉（2026-12-03）", () => {
  // 她的原话：应该有个类似管理的按钮，点一下才出来改名、删掉，平时不显示。
  assert.match(panel, /id="music-list-manage" type="button">管理</);
  assert.match(panel, /function toggleListManage\(\)/);
  assert.match(panel, /el\.musicListManage\.textContent = musicManageMode \? "完成" : "管理"/);
  // 摆不摆只认管理态 + 是否为默认那张
  assert.match(panel, /const show = Boolean\(musicManageMode && list && !list\.isDefault\)/);
  assert.match(panelCss, /\.music-manage \{/);
  assert.match(panelCss, /\.music-picker \{ position: relative; flex: 1 1 auto; min-width: 0; \}/);
});

test("默认那张不给改名也不给删：面板不摆按钮，后端也拦着", () => {
  assert.match(panel, /const show = Boolean\(musicManageMode && list && !list\.isDefault\)/);
  assert.match(panel, /el\.musicListTools\.hidden = !show/);
  const listsSrc = fs.readFileSync(new URL("../lib/music-lists.js", import.meta.url), "utf8");
  assert.match(listsSrc, /默认那张歌单不能改名/u);
  assert.match(listsSrc, /默认那张歌单不能删/u);
  assert.match(listsSrc, /isDefault: src\.isDefault === true/);
  // 路由得把拒绝理由说出来，不能报 500
  assert.match(app, /music\/lists\/:id\/rename[\s\S]{0,600}describeError\(error\)/);
});

test("el.xxx 必须先登记：漏登记的事件不报错、也不会响", () => {
  // 2026-12-03 实机踩到：`el.musicNewListOk?.addEventListener(...)` 里的元素根本没登记，
  // `?.` 把 undefined 吞了，于是「好」那颗按钮点下去什么都不发生。
  const mapStart = panel.indexOf("const el = {");
  const mapPart = panel.slice(mapStart, panel.indexOf("};", mapStart));
  const defined = new Set([...mapPart.matchAll(/^\s*([A-Za-z][A-Za-z0-9]*):/gm)].map((m) => m[1]));
  const skip = new Set(["dataset", "classList", "style"]);
  const missing = [...new Set([...panel.matchAll(/\bel\.([A-Za-z][A-Za-z0-9]*)\??\./g)].map((m) => m[1]))]
    .filter((name) => !skip.has(name) && !defined.has(name));
  assert.deepEqual(missing, [], `这些元素没登记，事件会默默不生效：${missing.join("、")}`);
});

test("空卡片不该悬在那儿：is-float 会把 hidden 盖掉", () => {
  // 2026-12-03 实机：一个白框框一直浮在歌单面板上，里面什么都没有。
  // 原因是 .music-list-sheet.is-float 的 display: flex 跟 [hidden] 同特异度，后定义的赢了。
  assert.match(panelCss, /\.music-list-sheet\[hidden\] \{ display: none !important; \}/);
});

test("小卡的主操作不能看着像禁用", () => {
  // 她的原话：这个「加进这两张」的按钮有点丑、简陋，说不上哪里不对。
  assert.match(panelCss, /\.music-sheet-go \{[\s\S]{0,320}background: linear-gradient\(180deg, #e8f5ec/u);
  assert.match(panelCss, /\.music-sheet-go \{[\s\S]{0,400}box-shadow/u);
  assert.match(panelCss, /\.music-sheet-go \{[\s\S]{0,400}color: #3f6b39/u);
  assert.match(panelCss, /\.music-sheet-actions \{/);
});

test("选歌单的小卡必须挂在 body 上：听歌面板会把它裁掉", () => {
  // 2026-12-03 实机：.music-stage 带 will-change: transform，会给 fixed 子元素另建包含块，
  // 外层 .music-stage-body 又是 overflow: hidden，卡片被裁在面板里，看着就是点了没反应。
  assert.match(panel, /if \(box\.parentElement !== document\.body\) document\.body\.appendChild\(box\);/);
  assert.match(panelCss, /\.music-stage \{[\s\S]{0,400}will-change: transform/);
});

test("选歌单的小卡浮在按钮旁边，歌单行和动作品级分开（2026-12-03）", () => {
  // 她截图的三个意见：放顶头奇怪、歌单与按钮长得一样、都紧贴左侧没空隙。
  assert.match(panel, /classList\.add\("is-float"\)/);
  assert.match(panel, /function placeListPopover\(box, anchor\)/);
  assert.match(panel, /openListPickFor\(song, \{ anchor: event\.currentTarget \}\)/);
  assert.match(panel, /openListPickFor\(track, \{ excludeId: list\.id, verb: "复制到", anchor: event\.currentTarget \}\)/);
  // 歌单是可勾的行，动作是另一行
  assert.match(panel, /opt\.className = `music-sheet-opt\$\{picked\.has\(one\.id\) \? " on" : ""\}`/);
  assert.match(panel, /go\.className = "music-sheet-go"/);
  assert.match(panelCss, /\.music-list-sheet\.is-float \{/);
  assert.match(panelCss, /position: fixed;/);
  assert.match(panelCss, /\.music-sheet-opt\.on \.music-sheet-tick \{/);
  assert.match(panelCss, /\.music-sheet-go \{[\s\S]{0,120}flex: 1\.5 1 0/);
  assert.match(panelCss, /\.music-sheet-cancel \{[\s\S]{0,80}flex: 1 1 0/);
});

test("加歌时弹多选：默认勾上「我喜欢的」，能同时勾好几张（2026-12-03）", () => {
  // 她的原话：默认就加入我喜欢的，点加入歌单弹出来让我选，还能同时勾好几个。
  assert.match(panel, /function openListPickFor\(track, \{ excludeId = "", verb = "加进", onPick = null, anchor = null \} = \{\}\)/);
  assert.match(panel, /const fallback = mine\.find\(\(one\) => one\.isDefault\) \?\? mine\[0\];/);
  assert.match(panel, /picked\.add\(fallback\.id\)/, "默认那张先替她勾上");
  assert.match(panel, /opt\.className = `music-sheet-opt\$\{picked\.has\(one\.id\) \? " on" : ""\}`/);
  assert.match(panel, /go\.className = "music-sheet-go"/);
  assert.match(panelCss, /\.music-sheet-opt\.on \.music-sheet-tick \{/);
});

test("选歌单的浮层放在两个页都能看到的位置：搜索页点加入不能没反应", () => {
  // 2026-12-03 实机：那会它埋在歌单页里，从搜索页点「加入歌单」弹在看不见的容器里，就是没反应。
  const stageBody = panel.indexOf('class="music-stage-body"');
  const sheet = panel.indexOf('id="music-list-sheet"');
  const firstPane = panel.indexOf('id="music-pane-list"');
  assert.ok(sheet > stageBody && sheet < firstPane, "浮层必须在两个页的外面、顶上");
  assert.equal(panel.split('id="music-list-sheet"').length - 1, 1, "只能有一份容器");
});

test("搜索结果里那颗播放键能暂停：再点不是重放", () => {
  assert.match(panel, /if \(musicTrack && musicTrack\.id === song\.id && musicReady\) \{ toggleMusicPlay\(\); return; \}/);
  assert.match(panel, /searchPlayMarks\.push\(\{ id: song\.id, button: play \}\)/);
  assert.match(panel, /function paintSearchPlayMarks\(\)/);
});

test("加歌时能选目标歌单：从搜索页点就能弹出来", () => {
  assert.match(panel, /openListPickFor\(song, \{ anchor: event\.currentTarget \}\)/);
  assert.match(panel, /await addTrackToLists\(targets, track, \{ copying: verb === "复制到" \}\)/);
});

test("歌单改成下拉：窄框里再多几张也装得下（2026-12-03）", () => {
  // 她的原话：窄框里再加一张就装不下了，能不能优雅点。药丸平铺到第三张就顶出框、只剩滚条。
  assert.match(panel, /class="music-picker" id="music-picker"/);
  assert.match(panel, /id="music-picker-btn"/);
  assert.match(panel, /class="music-picker-menu" id="music-tabs"/);
  assert.match(panel, /function toggleListPicker\(\)/);
  assert.match(panel, /function closeListPicker\(\)/);
  // 点外面、按 Esc 都要收
  assert.match(panel, /if \(el\.musicPicker\?\.contains\(event\.target\)\) return;\s*\n\s*closeListPicker\(\);/);
  assert.match(panel, /if \(event\.key === "Escape"\) \{[\s\S]{0,200}closeListPicker\(\);/);
  // 新建放在下拉底部，行里不再挤 ＋
  assert.match(panel, /add\.className = "music-picker-row is-add"/);
  // 药丸那套样式彻底拆了
  assert.doesNotMatch(panelCss, /\.music-tabs \{[^}]*overflow-x: auto/);
  assert.match(panelCss, /\.music-picker-menu \{/);
  assert.match(panelCss, /\.music-picker-row\.on \{/);
});

test("队列那一页拆了：听的直接就是歌单本身，没有临时排队", () => {
  // 她拍的：不做临时歌单，直接在列表里循环/随机就行。
  assert.doesNotMatch(panel, /data-pane="queue"/, "「接下来」那个页签不该还在");
  assert.doesNotMatch(panel, /function enqueueTrack/, "「排进队列」那个动作也拆了");
  assert.doesNotMatch(panel, /music-queue-list/, "队列那一页的容器也没了");
});

test("随机播放洗一轮：切到随机就重排，放完再洗", () => {
  assert.match(panel, /shuffle: musicMode === "shuffle"/);
  assert.match(panel, /if \(musicTrack && musicQueue\.source\.listId\) playFromList\(musicQueue\.source\.listId, musicTrack\)/);
  const queueSrc = fs.readFileSync(new URL("../lib/music-queue.js", import.meta.url), "utf8");
  assert.match(queueSrc, /if \(shuffle && tracks\.length > 1\)/);
  assert.match(queueSrc, /reshuffled: true/, "一轮走完得重洗，不然随机只是个固定顺序在转");
});

test("邀 ta 听歌：直接邀此刻在放的那首，不挑歌单（2026-12-04）", () => {
  assert.doesNotMatch(panel, /function pickTogetherList\(\)/, "不再弹歌单选择");
  assert.match(panel, /return inviteToListenTogether\(\);/);
  assert.match(panel, /action: "invite", agentId, trackId: track\.id/, "只发当前曲 ID，曲目详情由后端确认");
  assert.match(panel, /await reportMusicPlayback\(true, \{ followStale: false \}\)/, "先强制上报，避开刚切歌的竞态");
  assert.match(app, /!listening\.playing \|\| !track \|\| listening\.trackId !== String\(track\.id\)/);
  assert.match(app, /queue: musicQueue\.get\(\)/);
  assert.doesNotMatch(app, /switched: Boolean\(picked\)/);
});

test("自己发出的邀请能撤回：不许一直卡在「邀请已发出」（2026-12-03）", () => {
  // 她的原话：还是邀请已发出的状态，你后台关一下。ta 一直不回，她既撤不掉也重发不了。
  assert.match(panel, /decline\.textContent = mineSent \? "撤回" : "算了"/, "副按钮在她发邀请时要变成撤回");
  assert.match(panel, /decline\.hidden = !theirs && !asking && !mineSent/);
  assert.match(
    panel,
    /if \(mine\?\.by !== "partner" && mine\?\.state === "invited"\) return void cancelListenInvite\(\)/,
    "副按钮要分得清「算了」和「撤回」",
  );
  assert.match(panel, /async function cancelListenInvite\(\)/);
  assert.match(panel, /action: "end"/, "撤回走后端已有的 end，不自己编状态");
  assert.match(app, /if \(action === "end"\) \{[\s\S]{0,160}together: null/, "后端 end 真的清场");
  // 整场没了就别再挂「等 ta 回话」，那是没影的事
  assert.match(panel, /if \(!mine \|\| mine\.by !== "user"\) return "这一场已经结束了"/);
  // 加入之后按场次认卡，不拿变化中的歌曲认场次。
  assert.match(panel, /if \(!togetherInviteSameAsLive\(m\.musicInvite, mine\)\) return "这一场已经结束了"/);
  assert.match(panel, /if \(mine\.state === "joined"\) \{[\s\S]{0,200}ta 来了，在听/u);
  assert.doesNotMatch(
    panel,
    /const same = together && together\.by === "user" && String\(together\.trackId/u,
    "别再拿卡片那首跟状态里那首比：一换歌就全错",
  );

  // 真入口在聊天里：伙伴说话走的是 App 自己的模型调用，只看得见 chatTools
  assert.match(app, /schema: TOGETHER_TOOL,/, "聊天内得真的有这件工具，不然它只能嘴上应");
  assert.match(app, /row\.schema\?\.name === payload\?\.name/, "执行前先认是不是给过的工具");
  // 依赖抽成一份了（2026-12-14）：tick 与聊天都走 togetherToolDeps，不各写一遍。
  assert.match(app, /function togetherToolDeps\(agentId\)[\s\S]{0,400}agentId,/);
  assert.match(app, /createTogetherChatTool\(togetherToolDeps\(agentId\)\)/);
  // 两个入口共一份规则，不各写一遭
  const togetherCoreSrc = fs.readFileSync(new URL("../lib/listen-together-core.js", import.meta.url), "utf8");
  assert.match(togetherCoreSrc, /export async function performTogetherAction\(/);
  assert.match(fs.readFileSync(new URL("../lib/listen-together-tool.js", import.meta.url), "utf8"), /performTogetherAction\(/, "宿主那层壳也得走核心");
});

test("通话页的头像跟聊天头一个结构：能贴图，也能露出首字", () => {
  // 2026-12-12 现场：通话页那个 .call-avatar 是个空 div，paintAvatar/applyAvatarImage
  // 找的 .ph 和 .im 一个都没有，头像那块永远是空的。
  const box = panel.match(/<div class="call-avatar" id="call-avatar">([\s\S]*?)<\/div>/);
  assert.ok(box, "通话页上该有个头像容器");
  assert.match(box[1], /<span class="ph">/, "首字那块（.ph）得在容器里");
  assert.match(box[1], /<img class="im"[^>]*\shidden(\s|>)/, "贴图那块（.im）也得在，默认收着");

  const css = panelCss.match(/\.call-avatar \{[\s\S]*?\n\}/);
  assert.ok(css, "头像样式得在");
  assert.match(css[0], /width: 92px;/, "尺寸照原样，不趁机改版");
  assert.match(css[0], /height: 92px;/);
  assert.match(css[0], /display: grid;[\s\S]*?place-items: center;/, "拉不到图时首字要居中");
  assert.match(panelCss, /\.call-avatar \.im\[hidden\][^{]*\{[^}]*display: none;/, "display:block 会盖掉 [hidden]：没头像时得真收起来");
});

test("通话记录：折叠真能收起来，按钮的 aria-expanded 跟着状态走", () => {
  // 同一批问题：.call-receipt-body 的 display:flex 盖掉了 UA 的 [hidden]，
  // 「查看/收起」点了半天正文一直摊着。
  assert.match(panelCss, /\.call-receipt-body\[hidden\][^{]*\{[^}]*display: none;/, "display:flex 会盖掉 [hidden]，得单独兜一条");
  const start = panel.indexOf("function renderCallReceipt(");
  const end = panel.indexOf("function renderVoiceMessage(");
  assert.ok(start > 0 && end > start, "面板里该有通话记录那张卡");
  const block = panel.slice(start, end);
  assert.match(block, /head\.setAttribute\("aria-expanded", "false"\)/, "一上来是收着的，读屏也得知道");
  assert.match(
    block,
    /body\.hidden = !body\.hidden;[\s\S]{0,120}?head\.setAttribute\("aria-expanded", String\(!body\.hidden\)\)/,
    "点一下 aria-expanded 跟着翻",
  );
  assert.match(block, /toggle\.textContent = body\.hidden \? "查看" : "收起"/, "字还是原来的查看/收起");
});

test("窄面板播放条：控制键先精简，点「更多」再展开，把宽度让给歌名和歌词（2026-12-15）", () => {
  const bar = panel.match(/<div class="music-bar" id="music-bar" hidden>([\s\S]*?)<div class="status-line"/);
  assert.ok(bar, "播放条那块得在");
  const left = bar[1].match(/<div class="music-bar-extra music-bar-extra-left" id="music-bar-extra-left">([\s\S]*?)<\/div>\s*<button[^>]*id="music-toggle"/);
  assert.ok(left, "播放键左边的控制块得在（加歌单/模式/音量/上一首）");
  for (const id of ["music-bar-add", "music-bar-mode", "music-bar-vol", "music-vol-bar", "music-prev"]) {
    assert.ok(left[1].includes(`id="${id}"`), `${id} 应该在看左组里`);
  }
  assert.ok(bar[1].includes('id="music-toggle"'), "播放/暂停常驻");
  const right = bar[1].match(/<div class="music-bar-extra music-bar-extra-right" id="music-bar-extra-right">([\s\S]*?)<\/div>\s*<button[^>]*id="music-bar-more"/);
  assert.ok(right, "播放键右边那组（下一首/关掉）紧跟在「更多」前");
  for (const id of ["music-next", "music-hide"]) assert.ok(right[1].includes(`id="${id}"`), `${id} 应该在看右组里`);
  assert.match(bar[1], /id="music-bar-more"[^>]*aria-expanded="false"[^>]*aria-controls="music-bar-extra-left music-bar-extra-right"/, "更多按钮得带上展开态与对应区域");
  assert.match(bar[1], /id="music-bar-more"[^>]*>\s*<svg[^>]*>.*?<\/svg>\s*<\/button>/s, "「更多」只有三点图标，不换成向上箭头");
  assert.doesNotMatch(bar[1], /music-more-collapse/, "收起不再用向上箭头");

  // 宽面板照旧一行：两组控制块自然摊开；更多按钮用 id 压过 .music-ctrl.is-icon 的 inline-flex。
  assert.match(panelCss, /\.music-bar-extra \{\s*display: flex;[\s\S]*?max-width: 100px;[\s\S]*?overflow: hidden;[\s\S]*?transition: max-width \.28s/);
  assert.match(panelCss, /\.music-bar-extra-right \{ max-width: 50px; \}/);
  assert.match(panelCss, /\.music-bar-extra:has\(#music-vol-bar\.open\) \{ max-width: 184px; \}/, "音量条展开时左组封顶要能放宽");
  assert.match(panelCss, /#music-bar-more \{ display: none; \}/, "宽面板不摆更多按钮（用 id 压过 .music-ctrl.is-icon）");
  assert.doesNotMatch(panelCss, /\.music-bar-extra \{ display: contents; \}/, "不再用 display 硬切，宽度要能过渡");

  // 窄面板：宽度过渡收起/展开（不 display:none），点更多并回原版同一排，不往下多长一排。
  const narrow = panelCss.match(/@media \(max-width: 480px\) \{[\s\S]*?\n\}/)?.[0] ?? "";
  assert.ok(narrow, "480px 以下要有窄面板规则");
  assert.match(narrow, /\.music-bar \{ gap: 8px; padding: 7px 8px 8px; \}/);
  assert.doesNotMatch(narrow, /flex-wrap: wrap/, "不许再另起一行");
  assert.match(narrow, /\.music-bar-ctrl \.music-ctrl \{ width: 24px; height: 24px;/, "控制键跟着缩一档");
  assert.match(narrow, /#music-bar-more \{ display: inline-flex; \}/);
  assert.match(narrow, /\.music-bar-extra \{\s*max-width: 0;[\s\S]*?opacity: 0;[\s\S]*?visibility: hidden;[\s\S]*?transition: max-width \.28s/, "精简时靠宽度过渡收起，不硬切");
  assert.match(narrow, /\.music-bar\.more-open \.music-bar-extra \{\s*max-width: 100px;[\s\S]*?opacity: 1;[\s\S]*?visibility: visible;[\s\S]*?transition: max-width \.28s/, "展开也走同一条宽度过渡");
  assert.match(narrow, /\.music-bar\.more-open \.music-bar-extra-right \{ max-width: 50px; \}/);
  assert.doesNotMatch(narrow, /display: none/, "窄面板控制块不能用 display:none 硬切");
  assert.doesNotMatch(narrow, /display: contents/, "展开后仍在一排，靠宽度张开");
  assert.doesNotMatch(narrow, /flex: 1 0 100%/, "展开后不占整行");
  assert.match(narrow, /-webkit-line-clamp: 2;[\s\S]*?white-space: normal;/, "窄条歌词最多两行，不再一截就没了");
  assert.match(narrow, /\.music-bar-cover \{[^}]*width: 34px; height: 34px;/, "封面略缩一点让位");

  // 点一下展开 / 再点收起；点别处、按 Esc、关掉或展开大面板都收起。
  assert.match(panel, /function setMusicBarMoreOpen\(open\)/);
  const fn = panel.slice(panel.indexOf("function setMusicBarMoreOpen(open)"), panel.indexOf("function paintMusicBarOnly()"));
  assert.match(fn, /classList\.toggle\("more-open", next\)/);
  assert.match(fn, /setAttribute\("aria-expanded", next \? "true" : "false"\)/);
  assert.match(fn, /syncMusicChrome\(true\)/, "切完布局后让位高度要重算");
  assert.match(panel, /el\.musicBarMore\?\.addEventListener\("click", \(\) => \{[\s\S]{0,120}setMusicBarMoreOpen\(!el\.musicBar\.classList\.contains\("more-open"\)\)/);
  assert.match(panel, /document\.addEventListener\("click", \(event\) => \{[\s\S]{0,160}closest\?\.\("\.music-bar"\)[\s\S]{0,80}setMusicBarMoreOpen\(false\)/);
  assert.match(panel, /event\.key === "Escape" && el\.musicBar\.classList\.contains\("more-open"\)\) setMusicBarMoreOpen\(false\)/);
  assert.match(panel, /el\.musicHide\.addEventListener\("click", \(\) => \{[\s\S]{0,160}setMusicBarMoreOpen\(false\)/);
});

test("状态徽章小芽套（2026-12-23 重画）：色块胶囊 + 填色线描图标，动效按状态各来一套", () => {
  const badgeCss = fs.readFileSync(new URL("../ui/assets/state-badge.css", import.meta.url), "utf8");
  const mobile = fs.readFileSync(new URL("../ui/mobile.html", import.meta.url), "utf8");
  const mobileClient = fs.readFileSync(new URL("../ui/assets/mobile-client.js", import.meta.url), "utf8");
  const settingsJs = fs.readFileSync(new URL("../ui/assets/user-profile-settings.js", import.meta.url), "utf8");
  // 胶囊：26px 高、细线边、字 12px 加粗；色调和动效全在 state-badge.css，三页共用一张
  assert.match(panelCss, /\.state-badge,\n\.chat-state-badge \{[^}]*height: 26px/);
  assert.match(panelCss, /\.state-badge,\n\.chat-state-badge \{[^}]*border: 1px solid var\(--badge-ring/);
  assert.match(panelCss, /\.state-badge,\n\.chat-state-badge \{[^}]*font-size: 12px/);
  assert.match(panelCss, /\.state-mark \{[^}]*width: 20px; height: 20px;[^}]*display: grid[^}]*border-radius: 50%;[^}]*background: var\(--badge-disc/);
  assert.match(panelCss, /\.state-mark svg \{ width: 14px; height: 14px;/);
  assert.match(panelCss, /\.state-pin \{[^}]*width: 21px;[^}]*background: var\(--badge-disc/);
  assert.doesNotMatch(panelCss, /--badge-chip|@keyframes badge-halo/, "旧圆片和在线扩散光圈退休");
  assert.doesNotMatch(panelCss, /@keyframes badge-/, "动效只在 state-badge.css 一份，panel.css 不再留副本");
  assert.match(panel, /"assets\/state-badge\.css"/);
  assert.match(settings, /"assets\/state-badge\.css"/);
  assert.match(mobile, /href="\/assets\/state-badge\.css"/);
  assert.doesNotMatch(settings, /@keyframes badge-/, "设置页不再另抄一份关键帧");
  // 每种色调都有自己的落点，心情类（blue/unspoken/tired）也在表里
  for (const tone of ["online", "free", "away", "idle", "resting", "sleeping", "waking", "quiet", "blue", "listening", "together", "gaming", "tired", "custom"]) {
    assert.match(badgeCss, new RegExp("\\.state-badge--" + tone + ", \\.state-pin--" + tone + ", \\.my-status-chip\\[data-tone=\"" + tone + "\"\\] \\{"), tone);
  }
  assert.match(badgeCss, /\.state-badge--online, \.state-pin--online, \.my-status-chip\[data-tone="online"\] \{[^}]*--badge-bg: #f6f7e9[^}]*--badge-tint: #a9c46b[^}]*--badge-disc: #d9e4bb[^}]*--badge-disc-ring: #cadaa1/);
  // 动效：每种状态一套，各自动图标里的部件
  for (const name of ["badge-leaf-l", "badge-leaf-r", "badge-write", "badge-swim", "badge-tail", "badge-steam", "badge-moon", "badge-star", "badge-sun", "badge-rays", "badge-bloom", "badge-heart", "badge-eq", "badge-swing", "badge-pad", "badge-charge", "badge-twinkle", "badge-bub-bob", "badge-dot-pulse", "badge-cloud", "badge-cloud-drop", "badge-check"]) {
    assert.match(badgeCss, new RegExp("@keyframes " + name + " \\{"), name);
  }
  // 睡着了：月亮留在原地轻轻呼吸，星子自己眨；整颗图标不再往上飘，角标才不穿模
  assert.doesNotMatch(badgeCss, /\.state-ico--sleeping \{[^}]*animation/, "整颗月亮图标不许再挂平移动画");
  assert.match(badgeCss, /\.state-ico--sleeping path:nth-child\(1\) \{[^}]*animation: badge-moon/);
  assert.match(badgeCss, /@keyframes badge-moon \{[^@]*translateY\(1\.1px\)[^@]*translateY\(-1\.1px\)/);
  assert.match(badgeCss, /\.state-ico--sleeping path:nth-child\(2\) \{[^}]*animation: badge-star/);
  // 在线小芽：叶子带尖的柳叶形，两片叶子各自绕叶根摆，茎不动
  assert.match(badgeCss, /\.state-ico--online path:nth-child\(2\) \{[^}]*transform-origin: 100% 100%[^}]*animation: badge-leaf-l/);
  assert.match(badgeCss, /\.state-ico--online path:nth-child\(3\) \{[^}]*transform-origin: 0% 100%[^}]*animation: badge-leaf-r/);
  assert.match(badgeCss, /@keyframes badge-leaf-l \{[^@]*rotate\(-13deg\)/);
  assert.match(badgeCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]{0,320}\.state-mark svg[^{]*\{ animation: none !important; \}/);
  assert.doesNotMatch(panelCss, /\.state-pin\.state-pin--online[^{]*\{[^}]*display:\s*none/, "默认在线的头像角标也露小芽");
  const paintBadgeFn = panel.slice(panel.indexOf("function paintMessageBadge"), panel.indexOf("function currentPartnerBadge"));
  assert.doesNotMatch(paintBadgeFn, /placeholder|id === "online"/, "默认在线不再从消息头像角上摘掉");
  assert.match(paintBadgeFn, /if \(!label\) \{[\s\S]{0,80}pin\.remove\(\)/, "真没状态才摘角标");
  // 三份图标路径是同一张表（面板 / 手机 / 设置页）
  const parseTable = (text, marker) => {
    const at = text.indexOf(marker);
    assert.ok(at >= 0, marker);
    const start = text.indexOf("{", at);
    let depth = 0;
    let end = -1;
    for (let i = start; i < text.length; i += 1) {
      if (text[i] === "{") depth += 1;
      else if (text[i] === "}") { depth -= 1; if (depth === 0) { end = i; break; } }
    }
    return Function("return (" + text.slice(start, end + 1) + ")")();
  };
  const panelPaths = parseTable(panel, "const BADGE_ICON_PATHS");
  const mobilePaths = parseTable(mobileClient, "export const BADGE_ICON_PATHS");
  const settingsPaths = parseTable(settingsJs, "const STATUS_ICON_PATHS");
  assert.deepEqual(mobilePaths, panelPaths, "手机端跟面板同一张图标表");
  for (const [key, list] of Object.entries(settingsPaths)) {
    assert.deepEqual(list, panelPaths[key], "设置页 " + key + " 跟面板一致");
  }
  // 图标：小芽、小铅笔、小鱼、太阳、小花、云、均衡器、月亮
  assert.match(panelPaths.online[0], /^M12 20\.2C12\.1 16\.9/);
  // 在线小芽的叶子要收窄带尖（2026-12-23 她嫌原来的两片太圆鼓鼓）：根在 (12,15.2) / (12,11.3)，尖在 (5.6,8.8) / (18.4,6)
  assert.match(panelPaths.online[1], /^M12 15\.2C[\d. ]+5\.6 8\.8 [\d. ]+12 15\.2Z$/);
  assert.match(panelPaths.online[2], /^M12 11\.3C[\d. ]+18\.4 6 [\d. ]+12 11\.3Z$/);
  assert.match(panelPaths.away[0], /^M4\.7 18\.6 5\.7 15/);
  assert.match(panelPaths.idle[0], /^M3\.9 12c2\.6-3\.7/);
  assert.match(panelPaths.waking[0], /^M12 8\.3a3\.7 3\.7/);
  assert.match(panelPaths.bloom[0], /^M9\.25 7\.9a2\.75/);
  assert.equal(panelPaths.bloom.length, 7, "雏菊五瓣 + 花心 + 花心点");
  assert.match(panelPaths.sleeping[0], /^M19\.6 14\.5A8 8 0 1 1 11\.2 4/);
  assert.equal(panelPaths.sleeping.length, 2, "月亮 + 一颗星子");
  assert.match(panelPaths.cloud[0], /^M7\.1 16\.5h9\.6/);
  assert.match(panelPaths.listening[0], /^M7\.2 9\.2v5\.6/);
  assert.match(panel, /blue: \{ tone: "blue", icon: "cloud" \}/);
  assert.match(mobileClient, /blue: \{ tone: "blue", icon: "cloud" \}/);
});

test("状态显示不可选中也不显文本光标：胶囊、角标、共享牌和未读徽章保持普通箭头（2026-12-18）", () => {
  assert.match(panelCss, /\.state-badge,\n\.chat-state-badge \{[^}]*?cursor: default;\n  user-select: none;\n  -webkit-user-select: none;\n\}/);
  assert.match(panelCss, /\.state-pin \{[^}]*?cursor: default;\n  user-select: none;\n  -webkit-user-select: none;/);
  assert.match(panelCss, /\.chat-shared-badge \{[^}]*?cursor: default;\n  user-select: none;\n  -webkit-user-select: none;/);
  assert.match(panelCss, /\.friend \.badge \{[^}]*?cursor: default;\n  user-select: none;\n  -webkit-user-select: none;/);
});

test("状态徽章与头像角标整颗可悬停：走自绘提示，格式跟聊天头像一致（2026-12-18）", () => {
  const tipFn = panel.slice(panel.indexOf("function badgeTipText"), panel.indexOf("async function savePartnerOrder"));
  assert.match(tipFn, /if \(label && desc\) return `\$\{label\} · \$\{desc\}`;/, "提示写成「状态名 · 说明」");
  assert.match(tipFn, /function paintStatePin\(node, badge\)/);
  assert.match(tipFn, /function paintStateBadge\(node, badge\)/);
  assert.equal((tipFn.match(/node\.dataset\.tip = tip; else delete node\.dataset\.tip;/g) || []).length, 2, "整颗胶囊和头像角标都挂 data-tip");
  assert.match(tipFn, /node\.removeAttribute\("title"\)/g, "不能再留原生 title");
  assert.doesNotMatch(tipFn, /node\.title =/, "悬停提示不再走系统灰框");
  assert.match(panel, /pin\.dataset\.tip = tip; else delete pin\.dataset\.tip;/);
  assert.match(panel, /event\.target\?\.closest\?\.\("\[data-tip\]"\)/);
  assert.match(panelCss, /\.app-tip \{[\s\S]*?background: rgba\(50, 63, 56, \.95\);/);
});

