/**
 * 她那句话要转成字：用哪条路（2026-12-12）。
 *
 * 以前只有一条路——交给宿主的 `media:transcribe-audio`，模型由 Hana 那边定。
 * 她要能自己挑，所以拆成两条：
 *
 *   host   ：还是走宿主，但把 provider/model 一起带上；
 *            宿主那条路认得这两个字段（core/speech-recognition-service.ts 里
 *            先是 providerId || provider、modelId || model，缺了才落到系统默认）。
 *   custom ：自己直连一个 OpenAI 兼容的转写接口，
 *            `POST {baseUrl}/audio/transcriptions`，multipart 里带 file + model + language。
 *            本地模型（whisper.cpp server、LM Studio 之类）就是把 baseUrl 填成本机地址，
 *            跟云端走同一段代码，不用另开一条。
 *
 * 跟辅助听音一样，这里不猜也不顶：没配好就说没配好，不拿别的模型替。
 */

const clean = (value, max = 200) => String(value ?? "").trim().slice(0, max);
const cleanUrl = (value, max = 500) => clean(value, max).replace(/\/+$/u, "");

/** 转写这一条能选的来源。 */
export const TRANSCRIPT_SOURCES = ["host", "custom"];

/** 送进去的音频上限：跟她发的语音同一条线（两分钟、十二兆）。 */
export const MAX_TRANSCRIPT_BYTES = 12 * 1024 * 1024;

/** 宿主路与自定义路共用的等待上限。 */
export const TRANSCRIPT_TIMEOUT_MS = 120_000;

/** 常见容器的 MIME：multipart 里这一行写错，服务端就不认这段音频。 */
const MIME_BY_FORMAT = new Map([
  ["wav", "audio/wav"],
  ["mp3", "audio/mpeg"],
  ["webm", "audio/webm"],
  ["ogg", "audio/ogg"],
  ["m4a", "audio/mp4"],
  ["mp4", "audio/mp4"],
]);

export function transcriptMime(format) {
  return MIME_BY_FORMAT.get(String(format ?? "").toLowerCase()) || "audio/wav";
}

/**
 * 配置形状。两种来源共用一个对象，切来切去不丢另一边的值：
 * 她试完自定义、想换回宿主，宿主那边挑好的 provider/model 还在。
 */
export function normalizeTranscriptConfig(value) {
  const raw = value && typeof value === "object" ? value : {};
  const source = raw.source === "custom" ? "custom" : "host";
  const provider = clean(raw.provider, 120);
  const model = clean(raw.model, 200);
  const baseUrl = cleanUrl(raw.baseUrl);
  const modelName = clean(raw.modelName, 200);
  const apiKey = String(raw.apiKey ?? "");
  const language = clean(raw.language, 16) || "zh";
  const status = ["unverified", "verified", "failed"].includes(raw.status) ? raw.status : "unverified";
  // 自定义这条路要地址和模型名同时有才算配好；宿主那条只要不指定就跟默认，所以永远算就绪。
  const ready = source === "custom" ? Boolean(baseUrl && modelName) : true;
  return {
    source,
    provider,
    model,
    baseUrl,
    modelName,
    apiKey,
    language,
    status: ready ? status : "unverified",
    testedAt: ready ? clean(raw.testedAt, 40) || null : null,
    error: ready && status === "failed" ? clean(raw.error, 300) || null : null,
  };
}

/** 自定义那条路够不够用：地址、模型名、Key 三样齐了才试得动。 */
export function customTranscriptReady(config) {
  const normalized = normalizeTranscriptConfig(config);
  return Boolean(normalized.baseUrl && normalized.modelName && normalized.apiKey);
}

/** 拼转写地址：她要是把整条路径都填了，就不再往后接。 */
export function transcriptEndpoint(baseUrl) {
  const base = cleanUrl(baseUrl);
  if (!base) return "";
  return /\/audio\/transcriptions$/u.test(base) ? base : `${base}/audio/transcriptions`;
}

/**
 * 手工拼 multipart。
 *
 * 为什么不用 FormData：宿主的 ctx.network.fetch 是把参数转给主进程的，
 * 带内部槽的对象可能序列化不了（辅助听音那边 AbortSignal 就是这么栽的）。
 * 自己拼成一段字节，交给宿主当普通 body 送，最稳。
 */
function multipartBody(fields, file) {
  const boundary = `----chahuahui${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const chunks = [];
  const push = (text) => chunks.push(Buffer.from(text, "utf8"));
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined || value === null || value === "") continue;
    push(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
  }
  push(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`);
  chunks.push(Buffer.isBuffer(file.bytes) ? file.bytes : Buffer.from(file.bytes ?? []));
  push(`\r\n--${boundary}--\r\n`);
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

/**
 * 走自定义接口转一次。
 *
 * 回来只认两样：`text` 和服务自己报的模型名。
 * 转不出正文就算这次没听清——跟宿主那条路同一个口径，不拿空白顶。
 */
export async function transcribeWithCustomEndpoint({
  fetchImpl,
  config,
  bytes,
  format = "wav",
  language = "zh",
  timeoutMs = TRANSCRIPT_TIMEOUT_MS,
} = {}) {
  if (typeof fetchImpl !== "function") return { ok: false, reason: "network-unavailable", message: "网络通道不可用" };
  const normalized = normalizeTranscriptConfig(config);
  const endpoint = transcriptEndpoint(normalized.baseUrl);
  if (!endpoint || !normalized.modelName) return { ok: false, reason: "not-configured", message: "转写模型没配好" };
  if (!normalized.apiKey) return { ok: false, reason: "missing-key", message: "这条转写接口还缺 Key" };
  const body = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? []);
  if (!body.length) return { ok: false, reason: "empty", message: "这段语音是空的" };
  if (body.length > MAX_TRANSCRIPT_BYTES) return { ok: false, reason: "too-large", message: "这条语音太长了" };

  const ext = String(format ?? "wav").toLowerCase().replace(/[^a-z0-9]/gu, "") || "wav";
  const packed = multipartBody(
    { model: normalized.modelName, language: normalized.language || language || "zh" },
    { filename: `voice.${ext}`, contentType: transcriptMime(ext), bytes: body },
  );

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${normalized.apiKey}`,
        "Content-Type": packed.contentType,
      },
      body: packed.body,
      timeoutMs,
    });
  } catch (error) {
    const raw = String(error?.message ?? error);
    // 宿主按 manifest.network.allowedHosts 卡域名（PLUGIN_NETWORK_HOST_NOT_ALLOWED）：
    // 这不是“连不上”，是压根没放行。两者提示得分开说，否则她拿个云端地址
    // 会一遍遍检查网络，永远查不到真正的拦口。
    if (/PLUGIN_NETWORK_HOST_NOT_ALLOWED|network\.allowedHosts/iu.test(raw)) {
      return {
        ok: false,
        reason: "host-blocked",
        message: "这个地址不在茶话会声明的域名里，宿主不让连；本机服务（127.0.0.1 / localhost）可以直接用",
        error: raw.slice(0, 200),
      };
    }
    return { ok: false, reason: "network", message: "转写接口没连上", error: raw.slice(0, 200) };
  }
  if (!response?.ok) {
    const detail = await response?.text?.().catch(() => "") ?? "";
    return {
      ok: false,
      reason: "http",
      message: "转写接口没接这一句",
      error: `HTTP ${response?.status ?? "?"} ${String(detail).slice(0, 200)}`.trim(),
    };
  }
  let json = null;
  try { json = await response.json(); } catch { /* 有的本地服务回纯文本 */ }
  const text = String(json?.text ?? json?.transcription ?? "").trim();
  if (!text) return { ok: false, reason: "empty-transcript", message: "这句没听清" };
  const durationMs = Math.round(Number(json?.duration) * 1000) || 0;
  return {
    ok: true,
    text,
    durationMs,
    providerId: "custom",
    modelId: normalized.modelName,
  };
}

/** 失败原因分档：配额、鉴权、网络、没听懂，提示语要说得不一样。 */
export function classifyTranscriptFailure(error) {
  const raw = String(error ?? "");
  // 宿主域名门禁排在网络前面：报文里常带 fetch failed，先判 hosts 才不会被误归成“连不上”。
  if (/PLUGIN_NETWORK_HOST_NOT_ALLOWED|host-blocked|network\.allowedHosts/iu.test(raw)) return "blocked";
  if (/limit|quota|rate.?limit|429|insufficient|credit|balance|余额|配额|限额|欠费/i.test(raw)) return "quota";
  if (/fetch failed|econnreset|etimedout|enotfound|eai_again|timeout|timed out|socket hang|aborted|网络|network|offline/i.test(raw)) return "network";
  if (/401|403|invalid.?api|unauthorized|forbidden|api.?key|鉴权|密钥/i.test(raw)) return "auth";
  if (/404|not found|model/i.test(raw)) return "model";
  return "unknown";
}
