/**
 * 她按住说话的那一小段音频（2026-12-07）。
 *
 * 送进来三样：字节、容器格式、时长。这里只做两件事——按她这条消息的编号落盘，
 * 再借宿主的转写把它变成字。伙伴读到的是字，跟打电话一个道理：
 * 界面这边是条能放的语音，账本那边是一句能被接着聊的话。
 *
 * 转写走宿主那扇门（`media:transcribe-audio`，要 app/media.generate 授权）。
 * 没授权、模型没配、识别服务不认这个容器，都算没听清：不编、不猜、也不拿空白顶。
 */

/** 浏览器录出来的几种常见容器。webm/ogg 是 MediaRecorder 的默认两路。 */
const FORMAT_BY_MIME = new Map([
  ["audio/webm", "webm"],
  ["audio/ogg", "ogg"],
  ["audio/wav", "wav"],
  ["audio/x-wav", "wav"],
  ["audio/wave", "wav"],
  ["audio/mpeg", "mp3"],
  ["audio/mp3", "mp3"],
  ["audio/mp4", "m4a"],
  ["audio/x-m4a", "m4a"],
]);

/** 一条语音的硬上限：两分钟、十二兆。她真要说长话，打字更快。 */
export const USER_VOICE_MAX_MS = 2 * 60_000;
export const USER_VOICE_MAX_BYTES = 12 * 1024 * 1024;

/** 太短的多半是误触，不当一句话。 */
export const USER_VOICE_MIN_MS = 300;

/**
 * 电话和语音条共用的一句转写容错说明。
 * ASR 常给同音错字、漏字和乱断句，提示词让伙伴按原意理解，不靠它纠错。
 */
export const TRANSCRIPT_TOLERANCE_TEXT = "她的话是语音转写来的：可能有同音错别字、漏字、重复词，标点和断句也可能是转写乱加的。先按发音和上下文猜她的原意，顺着意思回；别把错字或怪断句当成她的真实用词，别复述也别拿来打趣；实在猜不出就轻声确认一句，别揪着字面纠正她。";

/** 聊天记录里的单条语音转写标注。 */
export const TRANSCRIPT_MESSAGE_NOTE = "［这条是她语音转写的字，可能有同音错字或断句偏差；按她的原意理解，别揪字面］";

/**
 * 转写回来的字做一层保守清理：只收明显碎掉的句号和重复碎片，
 * 不改同音字、不改数字、不猜意思。正常句子原样返回。
 */
export function tidyTranscript(raw) {
  let text = String(raw ?? "")
    .replace(/\u3000/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
  if (!text) return "";
  // 汉字之间和标点前被塞进去的空白清掉，英文单词之间的单空格保留。
  text = text
    .replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/gu, "$1")
    .replace(/\s+([，。！？；：、])/gu, "$1");
  // 连着的重复标点压成一个。
  text = text
    .replace(/。{2,}/gu, "。")
    .replace(/，{2,}/gu, "，")
    .replace(/！{2,}/gu, "！")
    .replace(/？{2,}/gu, "？");
  const trailing = text.endsWith("。");
  const body = trailing ? text.slice(0, -1) : text;
  const segs = body.split("。").map((seg) => seg.trim()).filter(Boolean);
  if (!segs.length) return trailing ? "。" : "";
  // 转写偶尔会把半个词重复吐一遍（「讯。讯飞」）：前一片只有一两个
  // 字、后一片又以它开头，就当前面的重复碎片丢掉。
  const kept = [];
  for (let i = 0; i < segs.length; i += 1) {
    const seg = segs[i];
    const next = segs[i + 1] ?? "";
    if (next && [...seg].length <= 2 && next.startsWith(seg)) continue;
    kept.push(seg);
  }
  if (!kept.length) return trailing ? "。" : "";
  let out = kept[0];
  for (let i = 1; i < kept.length; i += 1) {
    const prev = kept[i - 1];
    const cur = kept[i];
    // 只有一整片只是一两个字的碎片才把句号收掉；正常短句（三个字以上）照旧留句号。
    const glue = ([...prev].length <= 2 || [...cur].length <= 2) ? "" : "。";
    out += glue + cur;
  }
  if (trailing) out += "。";
  return out.trim();
}

/** 宿主转写的时限。八秒的音频一般两三秒回来，给到两分钟足够宽。 */
export const USER_VOICE_TRANSCRIBE_TIMEOUT_MS = 120_000;

export function userVoiceFormat(mimeType) {
  const raw = String(mimeType ?? "").toLowerCase().split(";")[0].trim();
  return FORMAT_BY_MIME.get(raw) ?? "";
}

/**
 * 把请求里那段 base64 收成可落盘的东西。
 *
 * @returns {{ ok: true, bytes: Buffer, format: string, durationMs: number }
 *   | { ok: false, reason: string, message: string }}
 */
export function normalizeUserVoice(input) {
  const raw = String(input?.data ?? "").replace(/^data:[^,]+,/, "").trim();
  if (!raw) return { ok: false, reason: "empty", message: "这段语音是空的" };
  const format = userVoiceFormat(input?.mimeType);
  if (!format) return { ok: false, reason: "unsupported-format", message: "这个录音格式不支持" };
  let bytes;
  try {
    bytes = Buffer.from(raw, "base64");
  } catch {
    return { ok: false, reason: "bad-base64", message: "语音数据格式不对" };
  }
  if (!bytes.length) return { ok: false, reason: "empty", message: "这段语音是空的" };
  if (bytes.length > USER_VOICE_MAX_BYTES) return { ok: false, reason: "too-large", message: "这条语音太长了，一次最多两分钟" };
  const durationMs = Math.round(Number(input?.durationMs) || 0);
  if (durationMs && durationMs < USER_VOICE_MIN_MS) return { ok: false, reason: "too-short", message: "按得太短了，再说一句" };
  if (durationMs > USER_VOICE_MAX_MS) return { ok: false, reason: "too-long", message: "这条语音太长了，一次最多两分钟" };
  return { ok: true, bytes, format, durationMs };
}

/**
 * 借宿主的转写把这段音频变成字。
 *
 * `transcription.status === "failed"` 也算一次完成的请求，不是成功；
 * 所以这里只看它是 not-ready，就当作没听清往上抛。
 */
export async function transcribeUserVoice(ctx, filePath, { language = "zh", providerId = "", modelId = "", timeoutMs = USER_VOICE_TRANSCRIBE_TIMEOUT_MS } = {}) {
  if (!ctx?.bus?.request) return { ok: false, reason: "host-bus-unavailable", message: "宿主没给转写这扇门" };
  try {
    const result = await ctx.bus.request("media:transcribe-audio", {
      scope: "app",
      input: {
        kind: "audio",
        audio: { kind: "local-file", path: filePath },
        language,
        // 她指定了哪条就走哪条（2026-12-12）：宿主那条路认这两个字段，
        // 没传就落到系统默认的转写模型。
        ...(providerId ? { providerId, provider: providerId } : {}),
        ...(modelId ? { modelId, model: modelId } : {}),
      },
    }, { timeout: timeoutMs });
    const transcription = result?.transcription ?? null;
    if (!result?.ok || transcription?.status !== "ready") {
      return {
        ok: false,
        reason: "asr-failed",
        message: "这句没听清",
        error: String(transcription?.error ?? "").slice(0, 200),
      };
    }
    const text = String(transcription.text ?? "").trim();
    if (!text) return { ok: false, reason: "empty-transcript", message: "这句没听清" };
    return {
      ok: true,
      text,
      durationMs: Math.round(Number(transcription.durationMs) || 0),
      providerId: String(transcription.providerId ?? ""),
      modelId: String(transcription.modelId ?? ""),
    };
  } catch (error) {
    return { ok: false, reason: "asr-error", message: "这句没听清", error: String(error?.message ?? error).slice(0, 200) };
  }
}
