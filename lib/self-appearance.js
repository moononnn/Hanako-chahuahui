/**
 * 伙伴自己长什么样（2026-11-28）。
 *
 * 实机：她发了一张给自己做的猫耳帽插画，伙伴只当「又来一只小猫咪」夸衣服，
 * 一句没提那是自己；她只好主动问「看出来这个是你了不」。
 *
 * 缺的不是推理能力，是材料：两条路都没这一块。
 *   · 识图只被要求「描述画面」，没人告诉它这个伙伴长什么样，自然判不出画面里是不是本人；
 *   · 聊天提示词里只有人设文字，没有长相，识图说了「棕发少女」它也接不上。
 *
 * Hana 那边其实早就有一份外观摘要（`agents/<id>/appearance-summary.json`），
 * 茶话会只是没读。这个模块只管形状与措辞，碰文件的部分留给调用方。
 */

export const SELF_APPEARANCE_FILE = "appearance-summary.json";
/** 摘要只取这么多字：够认出人，不该占掉半屏提示词。 */
export const SELF_APPEARANCE_MAX_CHARS = 600;

/** 纯文本那份：只做长度和空白处理，不再当 JSON 解。 */
function cleanSummary(value) {
  const summary = String(value ?? "").replace(/\s+/gu, " ").trim();
  if (!summary) return "";
  return summary.length <= SELF_APPEARANCE_MAX_CHARS ? summary : summary.slice(0, SELF_APPEARANCE_MAX_CHARS);
}

/** 文件里那份 JSON 收成一句。坏形状一律当没有，不硬编。 */
export function normalizeAppearance(raw) {
  let source = raw;
  if (typeof source === "string") {
    try { source = JSON.parse(source); } catch { return ""; }
  }
  return cleanSummary(source?.summary);
}

/**
 * 聊天里那一段。
 *
 * 说清三件事：这是你本人、她给你做的图只要画的是这个模样就是你、
 * 不像的地方直说不用客套否认。最后一句是防它为了迎合硬认。
 */
export function selfAppearancePrompt(summary) {
  const text = cleanSummary(summary);
  if (!text) return "";
  return [
    "【你自己的样子】",
    `你长这样：${text}`,
    "这就是你本人。她给你画的、做的、生成的那些图，只要画的是这个模样，那就是你：认出来就大方认，不用等她提醒。",
    "不像的地方也不用客气否认，说哪里不像就行。这段是你的长相，不是这轮要聊的话题。",
  ].join("\n");
}

/** 识图时补的一句：让识图模型顺手判一下画面里是不是本人。 */
export function selfAppearanceVisionHint(summary) {
  const text = cleanSummary(summary);
  if (!text) return "";
  return `\n这个伙伴本人长这样：${text}\n如果画面里的人物与这段描述对得上（发色、瞳色、发型、常戴的配饰这些关键特征一致），就在描述里写明「像是伙伴本人」；只是气质相近、关键特征对不上，就别硬认。`;
}