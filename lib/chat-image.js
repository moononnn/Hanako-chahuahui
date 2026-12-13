/** 聊天照片只由最终回复触发；档位与标记共用一个业务入口。 */
import { OUTFIT_LOOK_LIMIT } from "./outfit.js";
import { formatPhotoCandidates } from "./photo-candidates.js";
export const IMAGE_TIERS = ["off", "less", "normal", "more"];
export const GLOBAL_IMAGE_LIMITS = { off: 0, less: 4, normal: 8, more: 32 };
export const PARTNER_IMAGE_LIMITS = { off: 0, less: 1, normal: 2, more: 8 };
export function normalizeImageTier(value) { return IMAGE_TIERS.includes(value) ? value : "off"; }

/**
 * 开发档位的「发图意愿」登记表。
 *
 * 只登记额是不够的：额度表管「能不能扣得起」，这两张表管「要不要发」。
 * 只加额度不加意愿，结果是档位看着开着、日志里全是 tier-off，一张图都出不来（2026-11-26 踩过）。
 * 所以额度、发图概率、提示词里的意愿描述三者一起注册，少一样就不算生效。
 */
const EXTRA_TIER_WILLINGNESS = new Map();

/**
 * 额外生图档位（可选能力）：分享版一个都不注册，只由外部模块在启动时登记。
 *
 * 为什么不直接把「多一些」抬高：那是给别人用的支出护栏，不该为了某一台机器
 * 把分享版的默认值一起拉高。额外档的数值由外部模块提供（不进仓库、不进发布包），
 * 注册调用只写在打包时会被整块剥离的那一段里，所以公开构建既没有这一档的数值，
 * 也不会调用到这里。
 *
 * 判定失败一律返回 false，不抛错：调用方是启动路径，不该为一个可选的档位中断。
 */
export function registerExtraImageTier(spec) {
  const id = String(spec?.id ?? "").trim().toLowerCase();
  const global = Number(spec?.global);
  const partner = Number(spec?.partner);
  if (!id || IMAGE_TIERS.includes(id)) return false;
  if (!Number.isFinite(global) || !Number.isFinite(partner) || global < 1 || partner < 1) return false;
  IMAGE_TIERS.push(id);
  GLOBAL_IMAGE_LIMITS[id] = Math.floor(global);
  PARTNER_IMAGE_LIMITS[id] = Math.floor(partner);
  // 额度、概率、意愿文案一起登记；缺意愿的档位等同于关着，不静默生效。
  const chance = Number(spec?.chance);
  const willingness = String(spec?.willingness ?? "").trim();
  if (!Number.isFinite(chance) || chance <= 0 || chance > 1 || !willingness) {
    IMAGE_TIERS.pop();
    delete GLOBAL_IMAGE_LIMITS[id];
    delete PARTNER_IMAGE_LIMITS[id];
    return false;
  }
  EXTRA_TIER_WILLINGNESS.set(id, { chance, willingness });
  return true;
}

export function parseChatImage(text) {
  const raw = String(text ?? "");
  let output = "";
  let cursor = 0;
  const requests = [];
  let markers = 0;
  const start = /\[\s*生图\s*[:：]/g;
  let match;
  while ((match = start.exec(raw))) {
    markers++;
    output += raw.slice(cursor, match.index);
    let pos = start.lastIndex;
    while (/\s/.test(raw[pos] || "") && pos < raw.length) pos++;
    const begin = pos;
    let depth = 0, quoted = false, escaped = false, end = -1;
    if (raw[pos] === "{") {
      for (; pos < raw.length; pos++) {
        const ch = raw[pos];
        if (quoted) { if (escaped) escaped = false; else if (ch === "\\") escaped = true; else if (ch === '"') quoted = false; }
        else if (ch === '"') quoted = true;
        else if (ch === "{") depth++;
        else if (ch === "}" && --depth === 0) { end = pos + 1; break; }
      }
    }
    let close = end;
    while (close >= 0 && close < raw.length && /\s/.test(raw[close])) close++;
    if (end >= 0 && raw[close] === "]") {
      try {
        const value = JSON.parse(raw.slice(begin, end));
        // outfit 可选（2026-11-26）：拍穿搭时顺带交一份「今天穿的什么」，
        // 系统落库给当天的后续自拍复用。旧标记只有 prompt/self，照旧。
        // pick（2026-11-27）：她也可以只挑一个候选编号，画面由系统补齐。
        const allowed = ["prompt", "self", "outfit", "pick"];
        const keysOk = Object.keys(value).every(key => allowed.includes(key));
        if (keysOk && typeof value.pick === "number" && Number.isInteger(value.pick) && value.pick >= 1 && value.pick <= 9) {
          requests.push({ pick: value.pick });
        } else if (keysOk && typeof value.prompt === "string" && value.prompt.trim() && value.prompt.length <= 4000 && typeof value.self === "boolean") {
          const outfit = typeof value.outfit === "string" ? value.outfit.replace(/\s+/g, " ").trim().slice(0, OUTFIT_LOOK_LIMIT) : "";
          requests.push({ prompt: value.prompt.trim(), self: value.self, ...(outfit ? { outfit } : {}) });
        }
      } catch { /* 坏协议只移除，不能触发付费 */ }
      cursor = close + 1;
    } else {
      // 坏/半截协议可能跨多行；标记之后全部舍弃，不能把内部JSON漏进聊天。
      cursor = raw.length;
    }
    start.lastIndex = cursor;
  }
  output += raw.slice(cursor);
  return { text: output.trim(), request: requests.length === 1 ? requests[0] : null,
    status: markers === 0 ? "none" : markers === 1 && requests.length === 1 ? "valid" : "invalid" };
}
/** 主动生活照的档位概率（直接就是这一轮抽中的把握，不再二次折算）。 */
export const PHOTO_SHARE_CHANCES = { less: 0.25, normal: 0.5, more: 0.8 };

export function photoShareChance(tier) {
  const id = normalizeImageTier(tier);
  return PHOTO_SHARE_CHANCES[id] ?? EXTRA_TIER_WILLINGNESS.get(id)?.chance ?? 0;
}

/** 只在既有普通主动落点里挑照片表达，不另排定时器，也不因此提交付费请求。 */
export function pickPhotoShare({ enabled = false, tier = "off", hasContext = false, blocked = false, recentPhoto = false, random = Math.random } = {}) {
  if (!enabled || !hasContext || blocked || recentPhoto) return false;
  const chance = photoShareChance(tier);
  return chance > 0 && random() < chance;
}

/**
 * 照片优先机会（2026-11-20）：视频候选一占位，照片这一轮连概率都不参与，
 * 实机上连着十几条主动全是视频，照片一次都轮不到。这里给照片一次低频插队：
 * 只在照片本来就拍得了、别的护栏也没挡时，把这一轮的视频让回去（候选没被标记，下一轮照发）。
 * 落点、间隔、日上限、静默时段、生图额度都不动；这一轮到底出不出图仍由模型自己说。
 */
export const PHOTO_OPPORTUNITY_CHANCE = 0.5;
export const PHOTO_OPPORTUNITY_GAP_MS = 4 * 60 * 60_000;

export function pickPhotoOpportunity({
  enabled = false, tier = "off", hasContext = false, hardBlocked = false, recentPhoto = false, sceneUsed = false,
  lastAt = null, now = Date.now(), gapMs = PHOTO_OPPORTUNITY_GAP_MS, chance = PHOTO_OPPORTUNITY_CHANCE, random = Math.random,
} = {}) {
  if (!enabled || !hasContext || hardBlocked || recentPhoto || sceneUsed) return false;
  if (photoShareChance(tier) <= 0) return false;
  const raw = now instanceof Date ? now.getTime() : Number(now);
  const at = Number.isFinite(raw) ? raw : Date.now();
  const last = Date.parse(String(lastAt ?? ""));
  if (Number.isFinite(last) && at - last < gapMs) return false;
  return chance > 0 && random() < chance;
}

/**
 * 照片主动（2026-12-02）：她要的是「伙伴时不时自己带着图来找我」，
 * 不靠她那句话里碰上哪个关键词。
 *
 * 所以这一路不看聊天内容、不靠视频/新闻让位，而是给它自己的节奏：
 * 一天最多几次、两次之间至少隔多久，到点就出。
 * 它抢的是「这一轮拿什么开口」，不是联系频率：落点、静默时段、日上限全在别处管。
 * 也不抽随机数：一天几张已经写死，再叠随机就变成「等了三天一张没有」。
 */
export const PHOTO_MOMENT_DAILY_LIMIT = 4;
export const PHOTO_MOMENT_GAP_MS = 3 * 60 * 60_000;

export function pickPhotoMoment({
  enabled = false, tier = "off", hardBlocked = false, recentPhoto = false,
  last = null, now = Date.now(), day = "", limit = PHOTO_MOMENT_DAILY_LIMIT, gapMs = PHOTO_MOMENT_GAP_MS,
} = {}) {
  if (!enabled || hardBlocked || recentPhoto) return false;
  if (photoShareChance(tier) <= 0) return false;
  const raw = now instanceof Date ? now.getTime() : Number(now);
  const at = Number.isFinite(raw) ? raw : Date.now();
  const sameDay = String(last?.day ?? "") === String(day ?? "") && String(day ?? "") !== "";
  const used = sameDay ? (Number(last?.count) || 0) : 0;
  if (used >= limit) return false;
  const lastAt = Date.parse(String(last?.at ?? ""));
  if (Number.isFinite(lastAt) && at - lastAt < gapMs) return false;
  return { at, used: used + 1, day: String(day ?? "") };
}

/**
 * 自己做一张表情的主动幅度（2026-12-02）。
 *
 * 她要的是「活人感」：她发了个好玩的，它自己也想弄一个，不用她开口。
 * 所以不给它“每张图都跟”的权限，只给一个概率加上限：一天五张、隔两小时。
 * 做不做还是它自己的事（提示词里允许它拒绝），这里只管「能不能轮到」。
 */
export const SELF_STICKER_CHANCE = 0.5;
export const SELF_STICKER_GAP_MS = 2 * 60 * 60_000;
export const SELF_STICKER_DAILY_LIMIT = 5;

export function pickSelfSticker({
  enabled = false, tier = "off", hasSource = false, recent = false,
  last = null, now = Date.now(), day = "", random = Math.random,
} = {}) {
  if (!enabled || !hasSource || recent) return false;
  if (photoShareChance(tier) <= 0) return false;
  const sameDay = String(last?.day ?? "") === String(day ?? "") && String(day ?? "") !== "";
  if ((sameDay ? Number(last?.count) || 0 : 0) >= SELF_STICKER_DAILY_LIMIT) return false;
  const lastAt = Date.parse(String(last?.at ?? ""));
  const raw = now instanceof Date ? now.getTime() : Number(now);
  if (Number.isFinite(lastAt) && Number.isFinite(raw) && raw - lastAt < SELF_STICKER_GAP_MS) return false;
  return random() < SELF_STICKER_CHANCE;
}

/**
 * 照片候选被哪些门槛挡下（只报标识，不带聊天正文）。
 * 有了它，下一次就能看出是没依据、还是刚发过、还是这一轮根本轮不到照片。
 */
export function photoShareBlockers({ enabled = false, tier = "off", hasContext = false, blocked = false, recentPhoto = false, sceneUsed = false } = {}) {
  const out = [];
  if (!enabled) out.push("image-unavailable");
  if (!photoShareChance(tier)) out.push("tier-off");
  if (!hasContext) out.push("no-context");
  if (blocked) out.push("blocked");
  if (recentPhoto) out.push("recent-photo");
  if (sceneUsed) out.push("scene-used");
  return out;
}

/**
 * 这一轮为什么轮不到普通主动的照片（只报标识，不带聊天正文）。
 * 与 ordinaryProactive 的判定口径一致：这些场景各有各的护栏，照片不插队。
 */
export function imageSceneExclusions({ exception = false, followup = false, wakeEcho = false, greetingOnly = false, todoNudge = "", publicEvent = false, video = false, news = false, videoLoginNotice = false } = {}) {
  const out = [];
  if (exception) out.push("exception");
  if (followup) out.push("followup");
  if (wakeEcho) out.push("wake-echo");
  if (greetingOnly) out.push("greeting-only");
  if (String(todoNudge ?? "").trim()) out.push("todo");
  if (publicEvent) out.push("public-event");
  if (video) out.push("video");
  if (news) out.push("news");
  if (videoLoginNotice) out.push("video-login");
  return out;
}

/** 注入照片提示词的最近聊天原文，各限这么多字：不让一条超长原文顶穿上下文预算。 */
export const PHOTO_CONTEXT_TEXT_LIMIT = 160;

export function photoSharePrompt({ hasReference = false, context = null, standalone = false, todayLook = "", candidates = [], selfOnly = false } = {}) {
  const lines = [
    "【生活照片分享】这一轮专门考虑用一张图来表达，而不是先写一段文字再顺便配图。",
    "图在后台生成，好了会作为另一条消息发给她：这一轮你就开口说话，别在文字里提图，也别说图已经拍好。",
    "由头和话题以上面已经定下的那个为准：图只是这一轮的表达方式之一，不能变成脱离由头的装饰；配文和图说的是同一件事。",
    standalone
      ? "这一轮没有最近的面对面聊天可依据：按你此刻的由头（想念、搭话这类）、心情和日常状态挑一个具体画面。可以是一张真实的生活照，也可以是你刻意创作的一张（涂鸦、插画、视觉笑话），画就画、说成画的就行。拍的是你眼前的生活（一碗吃食、身上这身、屋里的角落、门口的天光），发出去就算你这边真发生过，之后她问起要认。不能编的是外面那些：刚去过哪、见过谁、买了什么、参加了什么活动，这些没有依据就不许说成真事。"
      : "先从最近真实聊天和已有角色状态里，选一个此刻值得给对方看的具体画面。可以是一张真实的生活照，也可以是你刻意创作的一张（涂鸦、插画、视觉笑话），只要它跟你们正在说的这件事挂得上。不能把她的生活、她的东西说成自己的；外面那些没发生的事（刚去了某处、见了谁、买了什么）也不许说成真事。但画面里是你自己的日常——吃了什么、穿着什么、屋里手边有什么——那就是你此刻的生活，发出去就作数，后面她问起照认。",
  ];
  const userText = String(context?.userText ?? "").trim().slice(0, PHOTO_CONTEXT_TEXT_LIMIT);
  const assistantText = String(context?.assistantText ?? "").trim().slice(0, PHOTO_CONTEXT_TEXT_LIMIT);
  if (userText) {
    lines.push(`你们最近面对面聊到的是——对方说：${userText}；你说：${assistantText}。挑画面时以这段对话和你已有的状态为依据，不要另起一个没聊过的话题。`);
  }
  if (!standalone) lines.push("聊天里提过的事不要求此刻正在发生：可以拍跟那段话相关的东西、你能拿得出的物件或当时的状态。这张图发出去之后，画面里的东西就算你真的拥有、真的吃过、真的做着；她后面问起，照这个认。只有她那边的人和东西不能算到你头上。");
  // 当天已经定过穿搭：这一轮不管拍什么、只要自己出镜，衣服就得是那一套。
  const look = String(todayLook ?? "").trim();
  if (look) lines.push(`你今天穿的是：${look}。你出镜的照片要和这套一致，不另换衣服。`);
  lines.push(hasReference ? "你有外貌参考，可以自己出镜；脸、背影或手部等本人局部也一律 self=true。" : "没有外貌参考，就不画、不拍自己的脸、背影或手部。可以用 self=false 分享物件或风景，也可以画不需要本人出镜的涂鸦。");
  if (selfOnly) {
    // 「想你了」那一轮：静物、风景、画都替不了人。没有值得出镜的就只说话。
    lines.push("只是想念、没有别的画面想给时，说话就够了。真想给对方看你此刻的样子才自拍（self=true），不用拿静物或风景凑数。");
  }
  const candidateText = formatPhotoCandidates(candidates);
  if (candidateText) lines.push(candidateText);
  lines.push("有真正想给的画面就写一个生图标记（挑候选就写 [生图:{\"pick\":编号}]，自己写就用 prompt+self）；实在没有值得给的画面就只说话，这一轮不是非出图不可。候选里最贴那张就够，不用等最完美的那张。");
  // 今日穿搭的头一套从这里起头：她没先定过衣服，系统也不该替她编。
  lines.push("自拍（self=true）必须带 outfit 字段：简短写清这一套（上衣、下装、鞋、配饰）。这就是你今天的穿着，当天后面再出镜都按它来。");
  lines.push("这一轮最多出一张图；出图不成功也不会再来一次，别在同一条里写两个生图标记。不要写“给你看看”这类空头图承诺。");
  return lines.join("\n");
}

/**
 * 抽中生活照、但这轮生图不可用（服务未就绪、额度用完、或这一轮被别的由头占住）时，
 * 应退回普通文字主动，而不是整条不发——她等的是「ta 来找我」，不是「必须带图」。
 */
export function shouldDegradePhotoShare({ photoShare = false, imageEnabled = false } = {}) {
  return Boolean(photoShare) && !imageEnabled;
}

/**
 * 真实街景自拍这一轮的提示词。
 *
 * 跟普通生活照的区别只有一条：背景不是编的，是系统已经核过的那张真实街景照片。
 * 提示词只负责让人物在前、那条街在后；素材本身不进提示词（它作为第二张参考图给宿主）。
 */
export function streetViewPhotoPrompt({ city = "" } = {}) {
  const where = String(city ?? "").trim() || "这座城市";
  const lines = [
    "【真实街景自拍】这一轮的照片要带上这座城市真实的街景。",
    `背景用的是${where}真实街景的照片（系统已经核过出处与许可）：画面里那条街要跟它一致——同样的建筑、街道走向、路面和街边标志物，不要凭空改造地形，也不要换成别的城市。`,
    "人物在前景，街景铺在后面：像是你本人站在那条街上随手拍的一张。",
    "愿意发图时输出一个自拍生图标记，必须 self=true。角色外貌只由参考照决定，不另写外貌。",
    "这是一张参考真实街景生成的情景图。配文可以聊这座城市，不要声称刚到现场、拍到了现况或亲自逛过真实店铺。",
    "这一轮最多出一张图；没有合适画面就写普通文字，不要硬凑。",
  ];
  return lines.join("\n");
}

/**
 * 由头照片（2026-11-23）：由头先成立，照片只是这轮的表达方式。
 *
 * 以前照片只认最近那轮面对面聊天；没聊过的日子，哪怕“想念”已经抽中，也一张都发不出来，
 * 于是主动消息只剩文字。这里补的是同一个落点里的低频机会：由头本身站得住，
 * 档位概率再乘一个低因子，加上 12 小时间隔与“最近三句已经带过图”两重限制。
 * 不新建定时器、不抬落点、不改额度；是否真出图仍由模型说。
 */
export const PHOTO_REASON_KINDS = Object.freeze(["affection", "contact", "shared", "tease"]);
export const PHOTO_REASON_CHANCE = 0.5;
export const PHOTO_REASON_GAP_MS = 12 * 60 * 60_000;

export function pickReasonPhoto({
  enabled = false, tier = "off", reason = null, blocked = false, recentPhoto = false,
  lastAt = null, now = Date.now(), gapMs = PHOTO_REASON_GAP_MS, chance = PHOTO_REASON_CHANCE, random = Math.random,
} = {}) {
  if (!enabled || blocked || recentPhoto) return false;
  if (!PHOTO_REASON_KINDS.includes(String(reason?.kind ?? ""))) return false;
  const odds = photoShareChance(tier) * chance;
  if (!(odds > 0)) return false;
  const raw = now instanceof Date ? now.getTime() : Number(now);
  const at = Number.isFinite(raw) ? raw : Date.now();
  const last = Date.parse(String(lastAt ?? ""));
  if (Number.isFinite(last) && at - last < gapMs) return false;
  return random() < odds;
}

/** 配文里已经预告了这张图（“给你看看…”）：生图没成就不能单独把这句话发出去。 */
const IMAGE_PROMISE_RE = /(?:给你|给你看|给你瞅|发你|拍给|让你看看|等下发|待会儿给你|马上给你)[^。！？!?\n]{0,10}(?:看|瞅|图|照片)|(?:发|晒|传)张?(?:图|照片|相片)|(?:这就|马上|待会儿|等下|回头|等我)[^。！？!?\n]{0,6}(?:去)?(?:弄|做|搞|拍|画)[^。！？!?\n]{0,4}(?:一张|张|个)|(?:做好|弄好|拍好|画好|搞好了?)[^。！？!?\n]{0,10}(?:给你|发你|你等着)/u;

export function hasImagePromise(text) {
  return IMAGE_PROMISE_RE.test(String(text ?? ""));
}

/**
 * 这一轮根本出不了图时，正文里答应给图的那几句要摘掉（2026-12-07）。
 *
 * 提示词那一侧已经先告诉了它「拍不出来」，模型按理不会写承诺；
 * 这里是它仍然没听话时的兜底：宁可这一轮少一句，也不许把话说出去又没图。
 * 比 hasImagePromise 宽一点：实机那句是「要得 我拍」，没有一个字落在原来的承诺句式里，
 * 但这一行说的就是拍图。一行都认不出就原样返回，别拿正则乱改它的口气。
 */
export function stripImagePromises(text) {
  const value = String(text ?? "");
  const lines = value.split(/\n+/).filter((line) => line.trim());
  if (!lines.length) return value;
  const kept = lines.filter((line) => !IMAGE_PROMISE_LINE_RE.test(line));
  if (kept.length === lines.length) return value;
  return kept.join("\n").trim();
}

const IMAGE_PROMISE_LINE_RE = new RegExp(
  `${IMAGE_PROMISE_RE.source}|(?:我|这边|现在)(?:这就|马上|待会儿)?(?:去)?拍|拍(?:一?张|个|给你|出来|好了)`,
  "u",
);

/**
 * 它答应的是做一张表情，不是拍一张照（2026-12-02）。
 *
 * 两者走的不是一条路：表情要动作参考图，缺了画不出来；照片当场就能拍。
 * 先分开，才好决定“说了要不要替它做”。
 */
export function hasStickerPromise(text) {
  const value = String(text ?? "");
  return /表情(?:包)?/u.test(value) && hasImagePromise(value);
}

export function chatImagePrompt({ enabled = false, hasReference = false, tier = "less", shareOnly = false, optionalShare = false, todayLook = "", candidates = [], windowOpen = true, canDeliver = true } = {}) {
  const willingness = {
    less: "【发图意愿：少一些】你较少用图片表达，普通闲聊优先文字；有很贴切、值得一看的场景时，也可以主动分享。",
    normal: "【发图意愿：适中】你愿意顺着聊天分享眼前的画面；聊到自己的穿搭、吃喝、出门或小发现时，自然考虑用一张图让对方看看。",
    more: "【发图意愿：多一些】你更喜欢用图片分享生活；有合适的新场景时积极考虑主动拍给对方看，不要总等对方索要，但不连续刷图。",
  }[normalizeImageTier(tier)] ?? EXTRA_TIER_WILLINGNESS.get(normalizeImageTier(tier))?.willingness;
  if (!enabled || !willingness) return "";
  // 发图窗口（2026-11-27）：这一轮话题里没有该有图的东西时，整段不给。
  // 每轮都问她同一道题，她很快就学会敷衍；判断集中在少数几轮，她才想得起来。
  if (!shareOnly && windowOpen === false) return "";
  // 这一轮的本钱不够（额度满、通道刚撞过墙、账号限额）：不再告诉它「生图能力已接通」。
  // 实机（2026-12-07 09:22）：这边答了「要得 我拍」，后台一张都画不出来，最后拿一张不相干的旧图顶上。
  // 答应之前先看本钱，没有本钱就让它照实说这一轮拍不成。
  if (!canDeliver) {
    return [
      "【这一轮的图片：拍不成】这会儿你手边出不了照片。",
      "不要写生图标记；也不要在正文里答应给她看图、说等下发她、说我这就去拍。",
      "她当面要图时，就照实说这一轮拍不成（雾太大、光线不对、手边没条件），等能拍了再给她看。",
      "话要短，别解释系统、额度或设备。",
    ].join("\n");
  }
  const candidateText = shareOnly ? "" : formatPhotoCandidates(candidates);
  return [
    optionalShare ? "【主动分享图片】真有想给对方看的画面才写隐藏标记，也可以只聊文字。图生成后再发。" : shareOnly ? "【聊天照片】生图能力已接通：按下述协议输出隐藏标记，系统会把成功生成的图片和配文一起发出。这轮就是要给她一张图，不再问「要不要出」。" : "【聊天照片】生图能力已接通：你在回复里写出下述隐藏标记，系统就会生成图片，并把成功的图片和配文一起发给对方。你可以自己发起，不必等对方明确索要；也可以拒绝或只聊文字。",
    shareOnly ? "" : "这一轮不会等你出图：照片转到后台去拍，拍好了会作为另一条消息发给她。所以这一轮照常回话就行，不用因为怕她等就改主意。",
    shareOnly ? "" : willingness,
    candidateText,
    shareOnly ? "" : "回复前先考虑一下：此刻有没有一幅属于你、值得给对方看的画面？聊到自己的穿搭、吃喝、出门见闻或小发现时，主动把发照片作为一种表达选择；比起只描述，给对方看一张是否更贴切？有合适画面时可以直接发图加一句自然配文，或只发图。这个判断留在心里，不向对方解释。",
    "决定分享时要实际输出生图标记，让系统执行；仅写‘给你看看’、‘发张照片’或用文字描绘一张图，都不会生成图片。prompt写清主体、场景和关键视觉细节，以当前聊天已有信息为依据。",
    "画面要符合当前对话和你的角色状态，不要把对方的经历当成自己的。按最近聊天判断是否刚发过同类画面，避免重复；仅仅提到相关关键词不等于需要发图。",
    // 当天定过穿搭：出镜一律穿这一套，别在同一个白天里换两次衣服。
    String(todayLook ?? "").trim() ? `你今天穿的是：${String(todayLook).trim()}。你出镜的照片要和这套一致，不另换衣服。` : "",
    shareOnly && !optionalShare ? "这一轮不许空手：没有特别完美的画面也挑最贴的一个；一个都不贴，就自己写一个此刻眼前的画面。真到字面意义上没话说，才输出[不回]。" : "没有合适画面就继续聊天，不必每轮发，不按固定轮数或随机抽签塞图，也不要为了用完额度凑图。",
    '决定发图时，在正文末尾追加且只追加一个隐藏标记：[生图:{"prompt":"具体画面描述","self":false}]。self=true表示画面有你本人；false表示只拍物件、食物或风景，不出现其他人物来冒充自己。' + (candidateText ? "想省事就直接挑上面一个候选编号，写 [生图:{\"pick\":编号}]。" : ""),
    "self=true 的照片必须带 outfit 字段：简短写清这一套（上衣、下装、鞋、配饰）。这就是你今天的穿着，当天后面所有出镜都按它来，不另换。",
    hasReference ? "你已有固定外貌参考。出镜与否由你选择，可以露脸、拍背影、侧影或只拍自己的手部等局部，也可以完全不出镜。出现你本人时必须self=true，包括不露脸的背影和局部；系统自动带上参考照，保持角色与参考画风一致。参考照不代表必须露脸。不出镜时用self=false。" : "你还没有外貌参考，只能self=false拍无人物的画面，不用陌生人的脸、背影或手部冒充自己。没有参考照也可以正常分享物件和风景，不必为了发图强行自拍。",
    // 2026-12-03：以前这里禁「给你看看」这类说法，系统转头又用正则抓它、把整句换掉。
    // 两边一夹，它只会学着别提任何跟图有关的话，说出来的都是套话。
    // 现在不抓也不换，只留一道真正的约束：别把话说成已经拍好了。
    "画风不写死：人物图遵循参考照，其他照片按聊天情境。一次最多一张。不需要暴露标记、额度或生成过程。照片随后会自己来，所以别把话说成已经拍好；你该怎么聊怎么聊。",
  ].filter(Boolean).join("\n");
}
