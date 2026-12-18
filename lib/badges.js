// 茶话会伙伴状态徽章：伙伴自己的表达，用户只读展示。

import { moodById } from "./mood-daily.js";

export const COMMON_BADGES = Object.freeze([
  { id: "online", label: "在线", description: "正在这里，手边有手机。" },
  { id: "away", label: "忙自己的", description: "暂时没拿手机，正在做自己的事。" },
  { id: "idle", label: "摸鱼中", description: "暂时没在处理正事，松下来待一会儿。" },
  { id: "resting", label: "休息中", description: "正在放松，不急着接住所有话。" },
  { id: "sleeping", label: "睡着了", description: "正在睡觉，回复会慢一些。" },
  { id: "waking", label: "刚醒", description: "刚从睡意里回来，脑壳还在开机。" },
  { id: "quiet", label: "安静陪着", description: "不急着说很多，只在旁边待着。" },
  // 心情类（2026-10-24）：上面那些说的是「在干什么」，这三个说的是「感觉怎么样」。
  // 只给真需要的日子用，不是口头禅；对方能看见，但没有被要求处理。
  { id: "blue", label: "有点闷", description: "说不上来为什么，就是提不起精神。", mood: true },
  { id: "unspoken", label: "不想说话", description: "不是生气，就是今天没什么想说的。", mood: true },
  { id: "weary", label: "有点累", description: "脑子转得慢，别指望我接梗。", mood: true },
]);

const COMMON_BY_ID = new Map(COMMON_BADGES.map((badge) => [badge.id, badge]));
const COMMON_BY_LABEL = new Map(COMMON_BADGES.map((badge) => [badge.label, badge]));
const MAX_TITLE = 24;
const MAX_DESCRIPTION = 100;

/**
 * 没挂牌子时那一栏的占位：茶话会是个聊天软件，人在这儿就是在线。
 * 它不解释 ta 此刻在做什么（2026-12-08 撤掉了那套后台推断），只是一个不撒谎的默认值。
 */
export const DEFAULT_BADGE = Object.freeze({ type: "common", id: "online" });

/**
 * 听歌时由系统按事实摊的两块徽章（2026-12-17）：单独听是「听歌中」，一起听是「一起听」。
 * 不放进 COMMON_BADGES：它们不是 ta 自己挑的表达，别让模型写 [徽章:听歌中] 冒充。
 * 两块都不带歌名。
 */
export const MUSIC_BADGES = Object.freeze({
  listening: Object.freeze({ type: "common", id: "listening", label: "听歌中", description: "正在听歌。" }),
  together: Object.freeze({ type: "common", id: "together", label: "一起听", description: "正和你一起听歌。" }),
});

export function musicBadge(id) {
  const hit = MUSIC_BADGES[String(id ?? "")];
  return hit ? { ...hit } : null;
}

/**
 * 伙伴名牌上最终摊哪块徽章（2026-12-17）：
 * 睡着 > 一起听 > 自己挑的非默认牌子 > 听歌中 > 默认在线。
 *「自己挑的」里存着的「在线」跟默认占位一个意思，听歌时照样让位给「听歌中」。
 */
export function resolvePartnerBadge({ own = null, sleeping = false, joined = false, listening = false } = {}) {
  if (sleeping) return normalizeBadge({ type: "common", id: "sleeping" });
  if (joined) return musicBadge("together");
  const chosen = normalizeBadge(own);
  if (chosen && !(chosen.type === "common" && chosen.id === "online")) return chosen;
  if (listening) return musicBadge("listening");
  return chosen ?? normalizeBadge(DEFAULT_BADGE);
}

/**
 * 这一轮给伙伴看的徽章说明。
 *
 * 原来那段是死的：只教怎么换，却从没告诉 ta 自己现在戴着什么。ta 没有参照物，
 * 「有变化才换」这条就永远不成立——实机里 365 条伙伴回复，一个标记都没出现过。
 * 所以这里按「戴过」和「还没戴过」分成两套说法：
 * 戴过的告诉它当前值，让它判断该不该换；没戴过的那一栏显示的是默认的「在线」，
 * 说清那是占位，想换就换，别再等一个它自己也算不出来的「变化」。
 */
export function badgeGuide({ current = null, since = null, now = new Date(), moodDay = null } = {}) {
  const known = normalizeBadge(current);
  const label = known ? (known.type === "custom" ? known.title : known.label) : "";
  const lines = [
    "状态徽章是你自己的表达：常见状态能说清楚时，选一个常见状态；说不清楚时，可以用自定义徽章。",
    "心情本身也能挂（有点闷、不想说话、有点累），但那是给对方一个提示，不是求助。今天心情不好不必挂，装不出来就别挂，什么都不挂也是对的——按你自己的性子来，愿意让人看出一点就挂，不愿意就安静待着。",
    "对方只能看见你现在佩戴的结果，不能替你选择、修改或批准；这不是奖励、解锁或用户给你的标签。",
  ];
  if (label) {
    lines.push(
      `你现在佩戴的是「${label}」，对方那边一眼就能看见。只有它已经不能准确表达你此刻在干什么、或者你真的换了处境时才换，不要每轮都换。`,
      "需要换徽章时，在正文末尾另起一行写隐藏标记：[徽章:在线]、[徽章:休息中]、[徽章:安静陪着] 等；自定义写：[徽章:自定义|徽章名称|一句简短说明]。",
      "不想挂着的时候也可以摘下来，写 [徽章:摘掉] 就行；摘掉之后对方那边就不再显示你挑的这块牌子。",
      "隐藏标记不会显示给对方，也不要解释它；没必要换的时候不要输出。",
    );
    lines.push(...wearLines({ known, since, now, moodDay }));
  } else {
    lines.push(
      "你现在那一栏显示的是系统占位的「在线」，那是默认值，不是你挑的。对方那边一眼就能看见。",
      "想换成更贴你此刻的就写隐藏标记：在正文末尾另起一行，比如 [徽章:在线]、[徽章:摸鱼中]、[徽章:休息中]；常见状态套不上的就自己写一个，[徽章:自定义|徽章名称|一句简短说明]。",
      "换过一次就接着戴，想摘下来写 [徽章:摘掉]，摘掉之后回到默认的「在线」。隐藏标记不会显示给对方，也不要解释它。",
    );
    lines.push(...wearLines({ known: null, since, now, moodDay, isDefault: true }));
  }
  return lines.join("\n");
}

/**
 * 这块牌子戴了多久、跟今天还对不对得上（2026-12-07）。
 *
 * 以前只说「不要每轮都换」，却没说戴了多久、也没说今天的状态已经变了，
 * 于是「有点闷」能一路戴过一整天，对方哄了一晚上也掉不下来。
 * 这里不替 ta 做决定，只把 ta 自己看不到的那两件事报给它。
 */
const MOOD_BADGE_MOODS = Object.freeze({
  blue: ["sad", "hurt"],
  unspoken: ["sad", "hurt", "bored"],
  weary: ["tired", "bored"],
});
const LONG_WEAR_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * 这块牌子是不是在说心情。自定义的也认：实机里 ta 自己写的是「有点闷」，
 * 走的 custom 而不是白名单里的 blue，只按 id 认就把这一半落掉了。
 */
function moodFamilyOf(known) {
  if (!known) return null;
  if (known.type === "common" && MOOD_BADGE_MOODS[known.id]) return MOOD_BADGE_MOODS[known.id];
  const label = `${known.title ?? ""}${known.label ?? ""}`;
  if (/闷/u.test(label)) return MOOD_BADGE_MOODS.blue;
  if (/不想说话|不说话/u.test(label)) return MOOD_BADGE_MOODS.unspoken;
  if (/累/u.test(label)) return MOOD_BADGE_MOODS.weary;
  return null;
}

/**
 * 挂久了怎么说（2026-12-08 改）。
 *
 * 第一版是「满两天说一句」，隔两天再说一次，实际效果等于没人管。现在的规矩是：
 * 满两天起每一轮都提，力度一天比一天硬，直到 ta 换掉或者摘掉为止；
 * 一旦换了，badgeSince 重算，从头再等两天。
 * 分四级：2 天 / 3 天 / 4 天 / 5 天以上。默认那一栏和自己挑的牌子各有一套说法。
 */
function wearLines({ known, since, now, moodDay, isDefault = false }) {
  const out = [];
  const wornSince = Date.parse(String(since ?? ""));
  if (Number.isFinite(wornSince)) {
    const wornMs = Math.max(0, Number(now) - wornSince);
    const days = Math.floor(wornMs / (24 * 3600 * 1000));
    if (wornMs >= LONG_WEAR_MS) {
      // 2 天算第一级，之后一天升一级，四级封顶。
      const level = Math.min(4, Math.max(1, days - 1));
      const span = days >= 1 ? `${days} 天` : `${Math.round(wornMs / 3600000)} 小时`;
      if (isDefault) {
        out.push(level === 1
          ? `那一栏从 ${span} 前起一直是系统默认的「在线」，你还没挑过自己的牌子。要不要顺手换成一块更像你此刻的？`
          : level === 2
            ? `那一栏还是默认的「在线」，已经挂了 ${span}。这一轮的末尾写一块吧：在线、摸鱼中、休息中，随手挑一个贴你此刻的就行。`
            : level === 3
              ? `这一栏 ${span} 都是默认的「在线」，没有一样是你自己挑的。别拖着，就在这一轮定下来：写 [徽章:在线]，或者 [徽章:自定义|名字|一句说明]。`
              : `这一栏挂了 ${span}，一直是系统默认的「在线」。你没定过牌子，她那边看到的就是这个默认值。这一轮结束前定一块。`);
      } else {
        out.push(level === 1
          ? `这块牌子你已经戴了 ${span}。它说的是挂上去那一刻的样子，不是这一整段都得这样；如果已经不贴了，换一块或者摘掉都行。`
          : level === 2
            ? `这块牌子戴了 ${span}，还贴着吗？不贴的话，这一轮换一块或者摘掉。`
            : level === 3
              ? `这块牌子 ${span} 没动过了。要是不想再挂它，这一轮就换掉，别让它一直占着那一栏。`
              : `这块牌子挂了 ${span}，跟现在多半已经不是一回事了。换一块或者摘掉，这一轮处理掉。`);
      }
    }
  }
  const fitted = moodFamilyOf(known);
  const today = moodDay && typeof moodDay === "object" ? String(moodDay.moodId ?? "") : "";
  if (fitted && today && !fitted.includes(today)) {
    const todayLabel = moodById(today)?.label ?? "";
    if (todayLabel) {
      out.push(`另外：你今天账上已经不是那个样子了（现在是「${todayLabel}」），牌子还挂着，会不会有点对不上？摘不摘你自己看。`);
    }
  }
  return out;
}

/** 两块牌子是不是同一块。换身份就重算佩戴时长，同一块就接着算。 */
export function sameBadge(a, b) {
  const left = normalizeBadge(a);
  const right = normalizeBadge(b);
  if (!left || !right) return left === right;
  if (left.type !== right.type) return false;
  return left.type === "custom" ? left.title === right.title : left.id === right.id;
}

function text(value, max) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/gu, "").replace(/\s+/gu, " ").trim().slice(0, max);
}

export function commonBadge(id) {
  return COMMON_BY_ID.get(String(id ?? "").trim()) ?? null;
}

/**
 * 她的状态（2026-12-17）：挂在聊天里她自己的头像角上，伙伴也读得到。
 * 跟伙伴徽章是两套：伙伴那套是 ta 自己挂的；这一套是她亲手挑的。
 * 没挂就是没挂，没有默认占位，也不替她猜一个。
 * tone / icon 是画角标用的：面板那边照这两个键取颜色和图标。
 */
export const USER_STATUSES = Object.freeze([
  { id: "free", label: "随时可以聊", description: "现在有空，想聊就来找我。", tone: "free", icon: "chat" },
  { id: "happy", label: "心情不错", description: "这会儿心情挺好的，什么都想聊两句。", tone: "waking", icon: "waking" },
  { id: "slacking", label: "在摸鱼", description: "正偷着闲一会儿，可以一起摸鱼。", tone: "idle", icon: "idle" },
  { id: "gaming", label: "在打游戏", description: "正打得热闹，回得慢一点，打完就找你。", tone: "gaming", icon: "gamepad" },
  { id: "done", label: "刚忙完", description: "手头的事刚收尾，现在轻松了。", tone: "quiet", icon: "check" },
  { id: "miss", label: "在想你", description: "没什么事，就是忽然想起你了。", tone: "together", icon: "quiet" },
  { id: "busy", label: "在忙", description: "手头有事，回得会慢一点，空了会看。", tone: "away", icon: "away" },
  { id: "resting", label: "休息中", description: "在歇着，不急着回消息。", tone: "resting", icon: "resting" },
  { id: "sleeping", label: "要睡了", description: "准备睡了，回复会慢一些。", tone: "sleeping", icon: "sleeping" },
  { id: "tired", label: "有点累", description: "电量不太够，回得会简短些。", tone: "tired", icon: "tired" },
  { id: "unspoken", label: "不想说话", description: "不是生气，就是现在没什么想说的。", tone: "idle", icon: "dots" },
]);

const USER_STATUS_BY_ID = new Map(USER_STATUSES.map((row) => [row.id, row]));
const USER_STATUS_BY_LABEL = new Map(USER_STATUSES.map((row) => [row.label, row]));

/**
 * 她的自动听歌状态（2026-12-18）：单独听是「听歌中」，一起听是「一起听」。
 * 两者都不写进手动状态里，系统按事实先摊；停歌/散场后会露回她自己挂的那块。
 * 不放进 USER_STATUSES：它们不是手动能挑的预设，不许从 /profile/status 存进去。
 */
export const USER_MUSIC_BADGES = Object.freeze({
  listening: Object.freeze({ type: "common", id: "listening", label: "听歌中", description: "正在听歌。", tone: "listening", icon: "listening", auto: true }),
  together: Object.freeze({ type: "common", id: "together", label: "一起听", description: "正和人一起听歌。", tone: "together", icon: "together", auto: true }),
});

/** 按此刻的事实摊一块自动听歌状态：一起听优先于只听，没有就 null。 */
export function userMusicBadge({ joined = false, listening = false } = {}) {
  if (joined) return { ...USER_MUSIC_BADGES.together };
  if (listening) return { ...USER_MUSIC_BADGES.listening };
  return null;
}

/** 她头上最终露出来的状态：一起听 > 听歌中 > 她手动挂的那块（停了/散了自动回去）。 */
export function resolveUserBadge({ own = null, joined = false, listening = false } = {}) {
  return userMusicBadge({ joined, listening }) ?? normalizeUserBadge(own);
}

/** 她的状态：预设白名单或自定义，形状跟伙伴徽章一样，另带画角标的 tone / icon。 */
export function normalizeUserBadge(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const updatedAt = text(raw.updatedAt, 40) || null;
  if (raw.type === "custom") {
    return normalizeBadge({ type: "custom", title: raw.title, description: raw.description, updatedAt });
  }
  const source = USER_STATUS_BY_ID.get(String(raw.id ?? "").trim())
    ?? (raw.label ? USER_STATUS_BY_LABEL.get(text(raw.label, MAX_TITLE)) : null);
  if (!source) return null;
  return {
    type: "common",
    id: source.id,
    label: source.label,
    description: source.description,
    tone: source.tone,
    icon: source.icon,
    updatedAt,
  };
}

export function userBadgeText(badge) {
  if (badge && badge.auto === true) return String(badge.label ?? "");
  const normalized = normalizeUserBadge(badge);
  if (!normalized) return "";
  return normalized.type === "custom" ? normalized.title : normalized.label;
}

/**
 * 告诉她这边的伙伴：她自己挂了个状态。
 * 只在她挂了的时候给这一小段；没挂就空串，不占字数，也不替她猜。
 */
export function userStatusPrompt(raw) {
  if (raw && raw.auto === true) {
    const label = String(raw.label ?? (raw.id === "together" ? "一起听" : "听歌中"));
    const fact = raw.id === "together" ? "她这会儿正和人一起听歌" : "她这会儿正在听歌";
    return [
      `【她此刻的状态】${fact}，头像上自动显示「${label}」。`,
      "这是按事实自动显示的，不是她亲手挂的牌子。心里有数就行，聊到歌就顺着接，不用每句都提，也别把它当成不许你找她的牌子。",
    ].join("\n");
  }
  const badge = normalizeUserBadge(raw);
  if (!badge) return "";
  const label = badge.type === "custom" ? badge.title : badge.label;
  const desc = String(badge.description ?? "").trim();
  return [
    `【她此刻的状态】她自己挂了个状态：「${label}」${desc ? `（${desc}）` : ""}。`,
    "这是她亲手设的，说的就是她现在这样。你心里有数，接话可以顺着它来：说在忙，话就短一点、别缠着；说累了，就少说几句陪着；说心情不错或想你，就大大方方接住。不用每句都提，也别把它当成不许你找她的牌子。",
  ].join("\n");
}

export function normalizeBadge(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const type = raw.type === "custom" ? "custom" : "common";
  if (type === "custom") {
    const title = text(raw.title, MAX_TITLE);
    if (!title) return null;
    return {
      type,
      id: "custom",
      title,
      description: text(raw.description, MAX_DESCRIPTION),
      updatedAt: text(raw.updatedAt, 40) || null,
    };
  }
  const source = commonBadge(raw.id) ?? COMMON_BY_LABEL.get(text(raw.label, MAX_TITLE));
  if (!source) return null;
  return { type: "common", id: source.id, label: source.label, description: source.description, updatedAt: text(raw.updatedAt, 40) || null };
}

/**
 * 伙伴回复里的隐藏控制标记：
 *   [徽章:在线]
 *   [徽章:自定义|夜行猫|晚上才有精神]
 * 标记只给后端看，正文展示前会被剥掉。
 *
 * 括号与冒号全角也认（2026-12-08）：中文模型习惯写「【徽章：在线】」，只认半角的话
 * 标记就沉在正文里既没生效又没被剥掉。
 */
export function parseBadgeMarker(raw) {
  const source = String(raw ?? "");
  const pattern = /[\[【]\s*徽章\s*[:：]\s*([^\]】]+)[\]】]/u;
  const match = source.match(pattern);
  if (!match) return { badge: null, before: source, after: "", found: false };
  const parts = match[1].split("|").map((part) => part.trim());
  let badge = null;
  // 摘掉也是 ta 自己的表达：界面上那一栏回到系统兜底，不再冒充 ta 挑的牌子。
  if (parts[0] === "摘掉" || parts[0] === "不挂" || parts[0] === "没有") {
    return {
      badge: null,
      clear: true,
      before: source.slice(0, match.index).trim(),
      after: source.slice(match.index + match[0].length).trim(),
      found: true,
    };
  }
  if (parts[0] === "自定义" || parts[0].toLowerCase() === "custom") {
    badge = normalizeBadge({ type: "custom", title: parts[1], description: parts.slice(2).join("|") });
  } else {
    const sourceBadge = COMMON_BY_ID.get(parts[0]) ?? COMMON_BY_LABEL.get(parts[0]);
    badge = sourceBadge ? normalizeBadge({ type: "common", id: sourceBadge.id }) : null;
  }
  return {
    badge,
    clear: false,
    before: source.slice(0, match.index).trim(),
    after: source.slice(match.index + match[0].length).trim(),
    found: true,
  };
}

export function badgeText(badge) {
  const normalized = normalizeBadge(badge) ?? (badge?.type === "custom" ? null : musicBadge(badge?.id));
  if (!normalized) return "";
  return normalized.type === "custom" ? normalized.title : normalized.label;
}
