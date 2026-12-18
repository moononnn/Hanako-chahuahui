/**
 * lib/reactions.js — 消息下面那排小回应（2026-12-15）。
 *
 * 三类东西共用一份清单：
 *   · food   —— 原来那八样吃的喝的，投喂；
 *   · mood 正面 —— 九枚情绪小符号（开心、喜欢、星星眼、感动、馋、贴贴、害羞、得意、偷笑）；
 *   · mood 负面 —— 九枚轻踩（翻白眼、撇嘴、无语、裂开、气鼓鼓、冒汗、害怕、心虚、疑惑）。
 *
 * 数据里仍然只存一个 emoji 字符（旧账不用迁），界面按它翻成图标：
 *   食物固定用食物素材；情绪符号分两套皮肤，由全局设置 feedEmotionTheme 决定，
 *   默认茶杯（teacup），可切到小圆子（oc）。两套都在分享包里。
 */

export const FEED_FOODS = Object.freeze([
  { emoji: "☕", key: "coffee", label: "咖啡" },
  { emoji: "🍵", key: "tea", label: "茶" },
  { emoji: "🍭", key: "lollipop", label: "棒棒糖" },
  { emoji: "🧋", key: "boba", label: "奶茶" },
  { emoji: "🍪", key: "cookie", label: "饼干" },
  { emoji: "🍰", key: "cake", label: "蛋糕" },
  { emoji: "🍓", key: "strawberry", label: "草莓" },
  { emoji: "🍫", key: "chocolate", label: "巧克力" },
]);

export const FEED_MOODS = Object.freeze([
  { emoji: "😆", key: "happy", tone: "positive", label: "开心", hint: "笑弯眼" },
  { emoji: "🥰", key: "love", tone: "positive", label: "喜欢", hint: "喜欢得冒泡" },
  { emoji: "🤩", key: "starry", tone: "positive", label: "星星眼", hint: "崇拜、佩服" },
  { emoji: "🥹", key: "moved", tone: "positive", label: "感动", hint: "眼泪汪汪" },
  { emoji: "😋", key: "drool", tone: "positive", label: "馋", hint: "嘴馋" },
  { emoji: "🤗", key: "cuddle", tone: "positive", label: "贴贴", hint: "撒娇、亲近" },
  { emoji: "😳", key: "shy", tone: "positive", label: "害羞", hint: "脸红躲开" },
  { emoji: "😏", key: "proud", tone: "positive", label: "得意", hint: "神气、尾巴翘起来" },
  { emoji: "🤭", key: "giggle", tone: "positive", label: "偷笑", hint: "捂着嘴偷乐、美得很" },
  { emoji: "🙄", key: "eyeroll", tone: "negative", label: "翻白眼", hint: "无语、嫌弃" },
  { emoji: "😒", key: "pout", tone: "negative", label: "撇嘴", hint: "不以为然" },
  { emoji: "😑", key: "speechless", tone: "negative", label: "无语", hint: "无语、不认同" },
  { emoji: "💔", key: "cracked", tone: "negative", label: "裂开", hint: "崩溃、受不了" },
  { emoji: "😤", key: "grumpy", tone: "negative", label: "气鼓鼓", hint: "有点生气" },
  { emoji: "😅", key: "sweat", tone: "negative", label: "冒汗", hint: "尴尬、无奈" },
  { emoji: "😨", key: "scared", tone: "negative", label: "害怕", hint: "缩起来、发抖" },
  { emoji: "😬", key: "guilty", tone: "negative", label: "心虚", hint: "眼神飘走、装没事" },
  { emoji: "😕", key: "confused", tone: "negative", label: "疑惑", hint: "没听懂、有点懵" },
]);

export const FEED_EMOJIS = Object.freeze([
  ...FEED_FOODS.map((row) => row.emoji),
  ...FEED_MOODS.map((row) => row.emoji),
]);

export const FEED_THEME_IDS = Object.freeze(["teacup", "oc"]);
export const DEFAULT_FEED_THEME = "teacup";

export function normalizeFeedEmotionTheme(value) {
  return value === "oc" ? "oc" : DEFAULT_FEED_THEME;
}

const META = new Map([
  ...FEED_FOODS.map((row) => [row.emoji, { ...row, kind: "food", tone: "positive" }]),
  ...FEED_MOODS.map((row) => [row.emoji, { ...row, kind: "mood" }]),
]);

export function feedEmojiMeta(emoji) {
  return META.get(String(emoji ?? "")) ?? null;
}

export function isNegativeFeedEmoji(emoji) {
  return feedEmojiMeta(emoji)?.tone === "negative";
}

export function feedEmojiLabel(emoji) {
  return feedEmojiMeta(emoji)?.label ?? "";
}
