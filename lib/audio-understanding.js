/**
 * 辅助听音：把一段音频送去听懂，产出伙伴能接住的材料。
 *
 * 跟辅助识图是一副骨架（见 vision.js）：
 *   - 只认全局一份配置，伙伴自己那份不参与，避免同一个耳朵在两处飘；
 *   - 配好且验过才算能用，没配就明说没配，不拿别的模型顶；
 *   - 失败原因要分档（配额 / 网络 / 未知），提示语才说得出人话。
 *
 * 但有一处跟识图不一样，是实测逼出来的：**这条路不走宿主 ctx.models**。
 * 宿主给 App 的模型请求只收文字和图片（AppModelInputContentV2 = text | image），
 * 音频字节没有位置放。所以这里直接打供应商的 OpenAI 兼容接口。
 *
 * 实测记录（2026-11-29，本机）：
 *   - m4a（AAC，audio/mp4）原样能送，不用转码，音频这条腿一个 ffmpeg 都不用碰；
 *   - 音频计费 6.27 token/秒，整首 3 分 45 秒约 1400 个 token，Flash 一首三厘钱；
 *   - 必须显式关思考：默认思考模式发整首歌，五分钟都没回来；
 *   - 整首比切片准得多。同一首歌切 60 秒送，它把民谣说成放克；瘦成 15 秒更飘。
 *     所以这里宁可等，也不为了省几秒把准确性赔进去。
 */

/** 预设。MiMo 是实测能听的那一家，协议 OpenAI 兼容，接口跟 TTS 同一个域名。 */
export const AUDIO_PRESETS = [
  {
    id: "mimo-flash",
    label: "MiMo Flash",
    baseUrl: "https://api.xiaomimimo.com/v1",
    model: "mimo-v2.6-flash",
  },
  {
    id: "mimo-pro",
    label: "MiMo Pro",
    baseUrl: "https://api.xiaomimimo.com/v1",
    model: "mimo-v2.6-pro",
  },
  {
    id: "custom",
    label: "自己填",
    baseUrl: "",
    model: "",
  },
];

/** 一段音频最多送多大。B 站 132k 音轨三分钟约 3MB，留够余量又不至于把请求撑爆。 */
export const MAX_AUDIO_BYTES = 12 * 1024 * 1024;

/** 默认每生活日能听几首。她那台机器上她可以改，这里只是不让连发二十首把上下文撑爆。 */
export const DEFAULT_AUDIO_PER_DAY = 5;

function cleanText(value, max = 200) {
  return String(value ?? "").trim().slice(0, max);
}

/**
 * 给「测一下」用的极短静音 WAV。
 *
 * 为什么不用现成的歌：测试只验通路（地址对不对、Key 通不通、模型接不接音频），
 * 不验效果。0.5 秒静音只有 8KB，模型回一句「没听到人声」就说明链路通了，
 * 不花她一分钱也不占用听歌额度。
 */
export function silentProbeWav(seconds = 0.5, rate = 8000) {
  const samples = Math.max(1, Math.floor(seconds * rate));
  const dataLen = samples * 2;
  const buffer = Buffer.alloc(44 + dataLen);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataLen, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataLen, 40);
  return buffer;
}

export function normalizeAudioConfig(value) {
  const raw = value && typeof value === "object" ? value : {};
  const presetId = AUDIO_PRESETS.some((row) => row.id === raw.presetId) ? raw.presetId : "mimo-flash";
  const preset = AUDIO_PRESETS.find((row) => row.id === presetId);
  const baseUrl = cleanText(raw.baseUrl, 500).replace(/\/+$/u, "") || preset.baseUrl;
  const model = cleanText(raw.model, 200) || preset.model;
  const maxPerDay = Number.isFinite(Number(raw.maxPerDay))
    ? Math.max(0, Math.min(20, Math.floor(Number(raw.maxPerDay))))
    : DEFAULT_AUDIO_PER_DAY;
  const status = ["unverified", "verified", "failed"].includes(raw.status) ? raw.status : "unverified";
  // 地址或模型不清时不能装成配好了：状态一律压回未验证。
  const ready = Boolean(baseUrl && model);
  return {
    presetId,
    baseUrl,
    model,
    apiKey: String(raw.apiKey ?? ""),
    status: ready ? status : "unverified",
    testedAt: ready ? cleanText(raw.testedAt, 40) || null : null,
    error: ready && status === "failed" ? cleanText(raw.error, 300) || null : null,
    maxPerDay,
  };
}

/** 辅助听音只认全局这一份，跟识图同一条规矩。 */
export function globalAudioConfig(globalConfig) {
  return { ...normalizeAudioConfig(globalConfig), source: "global" };
}

/** 全局这一份配好并验过没有：听音能不能用。 */
export function canUnderstandAudio(globalConfig) {
  const config = globalAudioConfig(globalConfig);
  return Boolean(config.baseUrl && config.model && config.apiKey && config.status === "verified");
}

/**
 * 模型目录里这条能不能收音频。
 *
 * 跟识图一样，能力字段有三种写法，任一说了 audio 就算：
 * 这是「把能听的当听不见」最容易发生的一处，所以两种形态都认。
 */
function mentionsAudio(value) {
  if (Array.isArray(value)) return value.some((item) => String(item).trim().toLowerCase() === "audio");
  if (typeof value === "string") return value.split(/[,\s|]+/u).some((item) => item.toLowerCase() === "audio");
  return false;
}

export function modelSupportsAudio(row) {
  if (!row || typeof row !== "object") return false;
  if (row.audio === true || row.supportsAudio === true) return true;
  if (row.audioCapabilities && typeof row.audioCapabilities === "object") return true;
  return mentionsAudio(row.input) || mentionsAudio(row.inputModalities) || mentionsAudio(row.modalities);
}

/**
 * 失败原因分档。
 *
 * 配额用完和网络抖一下不是一回事，提示她的话得分开说。
 * 顺带把「听不了」和「没听懂」也分开：返回 200 但正文空，那是模型的问题，不是网络的。
 */
export function classifyAudioFailure(error) {
  const raw = [
    error?.message,
    error?.code,
    error?.status,
    error?.statusCode,
    typeof error === "string" ? error : "",
  ].filter(Boolean).join(" ");
  if (/limit|quota|rate.?limit|429|insufficient|credit|balance|余额|配额|限额|上限|欠费/i.test(raw)) return "quota";
  if (/fetch failed|econnreset|etimedout|enotfound|eai_again|timeout|timed out|socket hang|aborted|网络|network|offline/i.test(raw)) return "network";
  if (/401|403|invalid.?api|unauthorized|forbidden|api.?key|鉴权|密钥/i.test(raw)) return "auth";
  return "unknown";
}

/** 首选挂了以后要不要动备用通道：只有「真挂」才动，超时和断网先等等。 */
export function shouldTryAudioFallback(kind) {
  return kind === "quota" || kind === "auth" || kind === "provider";
}

/** 她说不出话时那条提示。站在伙伴这边说话，并且一定说清「已经存下来了」。 */
export function audioUnavailableNotice(kind, partnerName = "") {
  const who = String(partnerName ?? "").trim() || "ta";
  if (kind === "quota") return `${who}这会儿耳朵用不上：听音那边的额度用完了。你发的已经存着，等额度回来再发一次，${who}就能听。`;
  if (kind === "auth") return `${who}这会儿听不了：听音的 Key 没通过验证。你发的已经存着，去设置里看一眼就好。`;
  if (kind === "network") return `${who}这会儿耳朵没连上：听音那边刚才没响应。你发的已经存着，晚点再发一次就行。`;
  return `${who}这会儿没能听完这段声音，话也就没接上。你发的已经存着，回头再试一次。`;
}

/**
 * 送进去的那段话。
 *
 * 三条硬要求写在这里而不是靠嘴说：
 *   1. 听不出就写听不出，不许拿画面猜、也不许拿歌名猜（它认不出歌名，猜必错）；
 *   2. 歌词要逐句写，那是她追问时唯一能接住的东西；
 *   3. 乐器辨识可能串，让它自己对不确定的地方收着说，别把听感当事实。
 *
 * 兼容两种素材：歌，和「视频里说话」。不预设一定是音乐。
 */
export function buildAudioPrompt({ title = "", duration = 0 } = {}) {
  const head = [];
  if (title) head.push(`这段声音来自「${title}」${duration ? `，约 ${Math.round(duration / 60)} 分钟` : ""}。`);
  head.push("你只听，不看画面，也不知道这是谁的作品。请按下面的格式如实回答；哪一项听不出来就写「听不出」，不要编，也不要靠猜歌名补内容：");
  head.push("");
  head.push("【是什么】这是歌、还是有人在说话、还是别的声音？大概什么风格、什么情绪。");
  head.push("【歌词】如果有人在唱，把听到的歌词逐句写下来，一句一行，按先后顺序；听不清的句子标「听不清」。如果没人唱，就写「没有人声」。");
  head.push("【段落】按时间标出主要段落，例如 0:00-0:16 前奏；0:16-0:48 主歌。只标你真分得出来的。");
  head.push("【听感】能分辨的乐器、人声特点（男/女、粗/细、唱法）、快慢、有没有明显的强弱变化。");
  head.push("");
  head.push("最后加一段【没把握的】：哪些地方你自己也不确定，尤其乐器认不准的，要写在这里。");
  return head.join("\n");
}

/**
 * 把模型回的那坨字收一下。
 *
 * 不强行拆段：它可能完全按格式答，也可能写成一整段散文。
 * 拆错的代价比不拆大（拆丢了歌词，她追问就穿帮），所以只做长度控制，
 * 顺带把「有没有听到人声」这种能判的地方判出来，给下游决定说不说歌词。
 */
export function normalizeAudioNote(text, { maxChars = 2600 } = {}) {
  const raw = String(text ?? "").trim();
  if (!raw) return { text: "", hasLyrics: false, length: 0 };
  const clipped = raw.slice(0, maxChars);
  const hasLyrics = /【歌词】[\s\S]{6,}/u.test(clipped) && !/没有人声|没有人唱|无人声/u.test(clipped.slice(0, 400));
  return { text: clipped, hasLyrics, length: clipped.length };
}

/**
 * 真去听一次。
 *
 * 这里不重试、不换模型：换模型的代价是把音色判断交给另一套耳朵，
 * 她说「这首歌怎么怎么样」的时候会对不上。失败了原样往上抛，由上层决定怎么说。
 */
export async function describeAudioBytes({
  fetchImpl,
  config,
  bytes,
  mimeType = "audio/mp4",
  title = "",
  duration = 0,
  timeoutMs = 180_000,
} = {}) {
  if (typeof fetchImpl !== "function") throw new Error("网络通道不可用");
  const normalized = normalizeAudioConfig(config);
  if (!normalized.baseUrl || !normalized.model) throw new Error("听音模型没配好");
  const body = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? []);
  if (!body.length) throw new Error("音频是空的");
  if (body.length > MAX_AUDIO_BYTES) throw new Error(`音频 ${Math.round(body.length / 1024 / 1024)}MB，超过上限`);

  const payload = {
    model: normalized.model,
    stream: false,
    messages: [{
      role: "user",
      content: [
        { type: "text", text: buildAudioPrompt({ title, duration }) },
        { type: "input_audio", input_audio: { data: `data:${mimeType};base64,${body.toString("base64")}` } },
      ],
    }],
    max_completion_tokens: 1600,
    // 必须显式关：开着思考发整首歌，五分钟都回不来（实测）。
    reasoning_effort: "none",
    thinking: { type: "disabled" },
  };

  // 不传 AbortSignal：宿主的 ctx.network.fetch 是把参数转给主进程的，
  // AbortSignal 这种带内部槽的对象可能序列化不了，直接报「连不上」。
  // 超时交给宿主自己认的 timeoutMs（朗读那边就是这么用的）。
  const response = await fetchImpl(`${normalized.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${normalized.apiKey}`,
    },
    body: JSON.stringify(payload),
    timeoutMs,
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    const error = new Error(`HTTP ${response.status} ${detail.slice(0, 300)}`);
    error.status = response.status;
    throw error;
  }
  const json = await response.json();
  const content = String(json?.choices?.[0]?.message?.content ?? "").trim();
  if (!content) throw new Error("听音模型没有返回正文");
  const usage = json?.usage ?? {};
  return {
    text: content,
    usage,
    model: normalized.model,
    audioTokens: Number(usage?.prompt_tokens_details?.audio_tokens ?? 0) || 0,
    seconds: Number(usage?.seconds ?? 0) || 0,
  };
}

/**
 * 她这会儿还剩几首额度。
 *
 * 按生活日算（跟茶话会其他额度一个口径），不计入聊天总量配额：
 * 听一首歌跟她发一条消息是两件事，混在一起会让她莫名少说话。
 */
export function audioQuotaState(quota, { day, maxPerDay = DEFAULT_AUDIO_PER_DAY } = {}) {
  const raw = quota && typeof quota === "object" ? quota : {};
  const used = String(raw.day ?? "") === String(day ?? "") ? Math.max(0, Number(raw.used) || 0) : 0;
  const limit = Number.isFinite(Number(maxPerDay)) ? Math.max(0, Math.floor(Number(maxPerDay))) : DEFAULT_AUDIO_PER_DAY;
  return { day: day ?? "", used, limit, left: Math.max(0, limit - used), exhausted: limit === 0 || used >= limit };
}

/** 记一次额度。只加不减，跨天自动归零。 */
export function markAudioUsed(quota, { day, at = null } = {}) {
  const state = audioQuotaState(quota, { day });
  return { day: day ?? "", used: state.used + 1, at: at ?? new Date().toISOString() };
}