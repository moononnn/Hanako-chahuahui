/**
 * 自制表情的「表情标签」（2026-12-03）。
 *
 * 来处：她定的规矩是「做出来的表情包就当成正常表情包日常发，只不过同一场景下优先用自制的」。
 * 但自制表情手里只有一条生图提示词（「参考图1的人物动作…给图2的人物做一个一样的表情包」），
 * 这句话判断不了「她在说困的时候该发哪张」。所以要给图本身打个标签，
 * 形状跟共享图库里的表情一致：description / emotion / scene / keywords。
 *
 * 纯逻辑：只负责问法怎么问、答案怎么认。调用模型的接线在 index.js。
 */

/** 标签字段的取值范围：跟共享图库对齐，挑图时才走得通同一套打分。 */
export const LABEL_LIMITS = Object.freeze({ description: 30, emotion: 4, scene: 3, keywords: 6 });

/**
 * 问法：只给图，不给聊天内容。
 *
 * 不喂聊天是有意的：她当时说的那句话会把标签带偏（「困死了」是当时的语境，
 * 但图本身可能只是捧着杯子），标签要描述图，不描述那一刻。
 */
export function stickerLabelPrompt({ partnerName = "" } = {}) {
  const who = String(partnerName ?? "").trim();
  return [
    "你在给一张聊天用的表情图打标签，方便以后按场景挑到它。只看这张图本身。",
    who ? `图里的角色叫「${who}」，但这不影响判断它此刻在做什么。` : "",
    "请输出一行 JSON，不要别的话，不要代码块：",
    '{"description":"一句话说清它在做什么、什么神态，不超过 20 字","emotion":["情绪词2到4个"],"scene":["适用场景2到3个"],"keywords":["能让人想起这张图的关键词2到6个"]}',
    "要求：",
    "· 只描述图里真实看得见的东西，不猜剧情、不编背景；",
    "· emotion 用中文短词，比如 得意、困倦、委屈、开心、无语、撒娇；",
    "· scene 写这张图适合什么时候发，比如 道早安、被夸了、想睡觉、被催了；",
    "· keywords 写具体的物件和动作，比如 抱瓶子、喝茶、歪头、眨眼；",
    "· 看不清、说不准就少写几个，不要为了凑数硬编。",
  ].filter(Boolean).join("\n");
}

const shortList = (value, max) => (Array.isArray(value) ? value : [])
  .map((item) => String(item ?? "").trim().slice(0, 12))
  .filter(Boolean)
  .slice(0, max);

/** 标签空着也别当失败：回一个空标签，调用方按「这张暂时没有标签」处理。 */
export function normalizeStickerLabel(raw) {
  return {
    description: String(raw?.description ?? "").trim().slice(0, LABEL_LIMITS.description),
    emotion: shortList(raw?.emotion, LABEL_LIMITS.emotion),
    scene: shortList(raw?.scene, LABEL_LIMITS.scene),
    keywords: shortList(raw?.keywords, LABEL_LIMITS.keywords),
  };
}

/** 标签是不是说了点东西（全空等于没打上）。 */
export function hasStickerLabel(label) {
  if (!label) return false;
  return Boolean(String(label.description ?? "").trim()
    || (Array.isArray(label.emotion) && label.emotion.length)
    || (Array.isArray(label.scene) && label.scene.length)
    || (Array.isArray(label.keywords) && label.keywords.length));
}

/**
 * 认模型的回答。
 *
 * 只认 JSON：模型常常在前面加一句「好的」，所以从第一个 { 找到最后一个 }。
 * 认不清就当没打上，宁可这张暂时按无标签处理，也不把半截乱码写进库里。
 */
export function parseStickerLabel(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed = null;
  try { parsed = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
  const label = normalizeStickerLabel(parsed);
  return hasStickerLabel(label) ? label : null;
}

/**
 * 展示用的名字：她希望一眼看出这是伙伴自己做的，所以前面挂个名字。
 *
 * 注意这只是「给人看」的：挑图不靠名字里的字，靠 emotion/scene/keywords 打分，
 * 再靠 preferred 集合加权。名字里带名字反而会把「她提到伙伴」的每一句都拉过来。
 */
export function stickerDisplayName(partnerName, label) {
  const who = String(partnerName ?? "").trim();
  const what = String(label?.description ?? "").trim();
  if (!what) return who ? `${who}的表情` : "自制表情";
  return who ? `${who}·${what}` : what;
}