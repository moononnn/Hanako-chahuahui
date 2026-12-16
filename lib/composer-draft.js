/**
 * 输入框草稿：她写到一半的字、待发图片、待发表情包和引用。
 *
 * 存在茶话会自己的数据目录里（跟聊天同一层隐私），不进 localStorage。
 * 只收当前界面真用得到的几样，所有字段都给上限；图片底账统一存裸 base64，
 * 桌面把 dataURL 转过来，手机拿到后再拼回 data URL 显示。
 */
export const COMPOSER_DRAFT_TEXT_LIMIT = 12000;
export const COMPOSER_DRAFT_IMAGE_BYTES = 10 * 1024 * 1024;
export const COMPOSER_DRAFT_QUOTE_TEXT_LIMIT = 4000;
export const COMPOSER_DRAFT_IMAGE_TYPES = Object.freeze(["image/png", "image/jpeg", "image/webp", "image/gif"]);

const ID_RE = /^[A-Za-z0-9_-]{1,120}$/;
const MAX_BASE64_CHARS = Math.ceil(COMPOSER_DRAFT_IMAGE_BYTES / 3) * 4 + 4;

function cleanText(value, limit) {
  if (typeof value !== "string") return "";
  const text = value.slice(0, limit);
  return text.trim() ? text : "";
}

function cleanImage(value, strict) {
  if (!value || typeof value !== "object") return null;
  const invalid = (message) => {
    if (strict) throw new Error(message);
    return null;
  };
  let data = typeof value.data === "string" ? value.data.trim() : "";
  let mimeType = typeof value.mimeType === "string" ? value.mimeType.trim().toLowerCase() : "";
  const dataUrl = /^data:([^;,]+)?;base64,([\s\S]+)$/i.exec(data);
  if (dataUrl) {
    if (!mimeType) mimeType = String(dataUrl[1] ?? "").trim().toLowerCase();
    data = dataUrl[2];
  }
  if (!mimeType) mimeType = "image/png";
  if (!COMPOSER_DRAFT_IMAGE_TYPES.includes(mimeType)) return invalid("草稿图片格式不支持");
  data = data.replace(/\s+/g, "");
  if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return invalid("草稿图片内容不对");
  if (data.length > MAX_BASE64_CHARS) return invalid("草稿图片太大了");
  const padding = data.endsWith("==") ? 2 : (data.endsWith("=") ? 1 : 0);
  const bytes = Math.floor(data.length * 3 / 4) - padding;
  if (bytes <= 0 || bytes > COMPOSER_DRAFT_IMAGE_BYTES) return invalid("草稿图片太大了");
  const name = typeof value.name === "string" && value.name.trim()
    ? value.name.trim().slice(0, 120)
    : "图片";
  const image = { name, mimeType, data };
  for (const key of ["width", "height"]) {
    const size = Math.round(Number(value[key]));
    if (Number.isFinite(size) && size > 0 && size <= 100000) image[key] = size;
  }
  return image;
}

function cleanSticker(value) {
  if (!value || typeof value !== "object") return null;
  const id = String(value.id ?? "").trim();
  if (!ID_RE.test(id)) return null;
  const name = String(value.name ?? "").trim().slice(0, 120) || "表情包";
  return { id, name };
}

function cleanQuote(value) {
  if (!value || typeof value !== "object") return null;
  const messageId = String(value.messageId ?? "").trim();
  const text = cleanText(value.text, COMPOSER_DRAFT_QUOTE_TEXT_LIMIT);
  if (!messageId || !text) return null;
  const quote = { messageId, text };
  const stickerId = String(value.stickerId ?? "").trim();
  if (ID_RE.test(stickerId)) quote.stickerId = stickerId;
  return quote;
}

/**
 * 校验并收口一份草稿；空草稿返回 null。
 * strict=true 用于保存口：坏图片直接报错，不把“以为存了”的假象留给界面。
 */
export function normalizeComposerDraft(value, { strict = false } = {}) {
  if (!value || typeof value !== "object") return null;
  const text = cleanText(value.text, COMPOSER_DRAFT_TEXT_LIMIT);
  const image = cleanImage(value.image, strict);
  const sticker = cleanSticker(value.sticker);
  const quote = cleanQuote(value.quote);
  if (!text && !image && !sticker && !quote) return null;
  const draft = {
    schemaVersion: 1,
    ...(text ? { text } : {}),
    ...(image ? { image } : {}),
    ...(sticker ? { sticker } : {}),
    ...(quote ? { quote } : {}),
  };
  const clientMessageId = String(value.clientMessageId ?? "").trim();
  if (ID_RE.test(clientMessageId)) draft.clientMessageId = clientMessageId;
  if (value.failed === true) draft.failed = true;
  return draft;
}

export function isEmptyComposerDraft(value) {
  return normalizeComposerDraft(value) === null;
}
