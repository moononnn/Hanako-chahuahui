// 文件预算豁免：语音供应商协议、音色目录和音频出口共用同一归一化契约，暂保留为单一适配层。
import { unprotectKey } from "./crypto.js";
import { resolveRelationalPolicy } from "./plasticity.js";

/**
 * 茶话会自己的伙伴语音：音色、低频触发和 TTS 合成都收在这里。
 * 不依赖其他应用；只借鉴已经验证过的供应商协议和音频处理方式。
 */

/** 未知 OpenAI 兼容语音模型的保守候选；已知模型会走自己的目录。 */
export const VOICE_CHOICES = [
  { id: "female-shaonv", name: "少女（清亮温柔）" },
  { id: "female-yujie", name: "御姐（成熟优雅）" },
  { id: "female-tianmei", name: "甜美女性（甜软）" },
  { id: "male-qn-qingse", name: "青涩青年（少年感）" },
  { id: "male-qn-jingying", name: "清爽青年" },
  { id: "mimo_default", name: "默认音色（MiMo）" },
];

/**
 * MiniMax 系统音色按语言分组。
 * 官方目录一共 333 条、30 多种语言，全塞进选择器没人看得下去；
 * 这里给常用语种各挑一组，剩下的用「自定义音色 ID」直接填官方 id 就行。
 * id 一律照抄官方系统目录，多一个空格少一个括号都会合成失败。
 */
const MINIMAX_GROUP_DATA = [
  ["mandarin", "中文（普通话）", [
    ["Chinese (Mandarin)_Reliable_Executive", "可靠高管"],
    ["Chinese (Mandarin)_News_Anchor", "新闻主播"],
    ["Chinese (Mandarin)_Unrestrained_Young_Man", "洒脱青年"],
    ["Chinese (Mandarin)_Mature_Woman", "成熟女性"],
    ["Arrogant_Miss", "傲娇小姐"],
    ["Robot_Armor", "机甲音"],
    ["Chinese (Mandarin)_Kind-hearted_Antie", "和善阿姨"],
    ["Chinese (Mandarin)_HK_Flight_Attendant", "港式乘务员"],
    ["Chinese (Mandarin)_Humorous_Elder", "幽默长辈"],
    ["Chinese (Mandarin)_Gentleman", "绅士男声"],
    ["Chinese (Mandarin)_Warm_Bestie", "温暖闺蜜"],
    ["Chinese (Mandarin)_Stubborn_Friend", "倔强朋友"],
    ["Chinese (Mandarin)_Sweet_Lady", "甜美女声"],
    ["Chinese (Mandarin)_Southern_Young_Man", "南方青年"],
    ["Chinese (Mandarin)_Wise_Women", "睿智女性"],
    ["Chinese (Mandarin)_Gentle_Youth", "温柔少年"],
    ["Chinese (Mandarin)_Warm_Girl", "温暖少女"],
    ["Chinese (Mandarin)_Male_Announcer", "男声播报"],
    ["Chinese (Mandarin)_Kind-hearted_Elder", "和善长者"],
    ["Chinese (Mandarin)_Cute_Spirit", "可爱精灵"],
    ["Chinese (Mandarin)_Radio_Host", "电台主持"],
    ["Chinese (Mandarin)_Lyrical_Voice", "抒情声线"],
    ["Chinese (Mandarin)_Straightforward_Boy", "直率男孩"],
    ["Chinese (Mandarin)_Sincere_Adult", "真诚青年"],
    ["Chinese (Mandarin)_Gentle_Senior", "温柔学姐"],
    ["Chinese (Mandarin)_Crisp_Girl", "清脆少女"],
    ["Chinese (Mandarin)_Pure-hearted_Boy", "纯真男孩"],
    ["Chinese (Mandarin)_Soft_Girl", "柔和少女"],
    ["Chinese (Mandarin)_IntellectualGirl", "知性少女"],
    ["Chinese (Mandarin)_Warm_HeartedGirl", "暖心少女"],
    ["Chinese (Mandarin)_Laid_BackGirl", "松弛少女"],
    ["Chinese (Mandarin)_ExplorativeGirl", "探索少女"],
    ["Chinese (Mandarin)_Warm-HeartedAunt", "暖心阿姨"],
    ["Chinese (Mandarin)_BashfulGirl", "羞涩少女"],
  ]],
  ["cantonese", "粤语", [
    ["Cantonese_ProfessionalHost (F)", "专业女主持"],
    ["Cantonese_GentleLady", "温柔女士"],
    ["Cantonese_ProfessionalHost (M)", "专业男主持"],
    ["Cantonese_PlayfulMan", "调皮男生"],
    ["Cantonese_CuteGirl", "可爱女孩"],
    ["Cantonese_KindWoman", "亲切阿姨"],
  ]],
  ["japanese", "日语", [
    ["Japanese_IntellectualSenior", "知性前辈"],
    ["Japanese_DecisivePrincess", "果断公主"],
    ["Japanese_LoyalKnight", "忠诚骑士"],
    ["Japanese_DominantMan", "强势男性"],
    ["Japanese_ColdQueen", "冷艳女王"],
    ["Japanese_KindLady", "温柔女士"],
    ["Japanese_CalmLady", "沉静女士"],
    ["Japanese_InnocentBoy", "天真少年"],
  ]],
  ["korean", "韩语", [
    ["Korean_SweetGirl", "甜美女声"],
    ["Korean_ShyGirl", "害羞女孩"],
    ["Korean_CalmLady", "沉静女士"],
    ["Korean_CaringWoman", "贴心姐姐"],
    ["Korean_AthleticGirl", "运动女孩"],
    ["Korean_CharmingElderSister", "魅力姐姐"],
    ["Korean_IntellectualSenior", "知性前辈"],
    ["Korean_WiseTeacher", "温柔老师"],
  ]],
  ["english", "英语", [
    ["English_CalmWoman", "平静女士"],
    ["English_Whispering_girl", "低语女孩"],
    ["English_Soft-spoken_Girl", "轻声女孩"],
    ["English_Gentle-voiced_man", "温柔男声"],
    ["English_Trustworth_Man", "可靠男士"],
    ["English_PlayfulGirl", "俏皮女孩"],
    ["English_MaturePartner", "成熟伴侣"],
    ["English_CaptivatingStoryteller", "讲述者"],
    ["English_SereneWoman", "静谧女士"],
    ["English_LovelyGirl", "可爱女孩"],
  ]],
  ["other", "其他语种", [
    ["Spanish_Narrator", "西班牙语 · 旁白"],
    ["Spanish_SweetGirl", "西班牙语 · 甜美女声"],
    ["Portuguese_SweetGirl", "葡萄牙语 · 甜美女声"],
    ["French_MaleNarrator", "法语 · 男旁白"],
    ["French_FemaleAnchor", "法语 · 女主播"],
    ["German_SweetLady", "德语 · 甜美女声"],
    ["Russian_HandsomeChildhoodFriend", "俄语 · 青梅竹马"],
    ["Indonesian_SweetGirl", "印尼语 · 甜美女声"],
  ]],
];

/** MiniMax Speech 2.8/2.6 使用官方 system voice_id，旧 female-shaonv 不在这份目录里。 */
export const MINIMAX_VOICE_GROUPS = MINIMAX_GROUP_DATA.map(([id, label, voices]) => ({
  id,
  label,
  voices: voices.map(([voiceId, name]) => ({ id: voiceId, name })),
}));

export const MINIMAX_VOICE_CHOICES = MINIMAX_VOICE_GROUPS.flatMap((group) => group.voices);

const MIMO_VOICE_CHOICES = [
  ["mimo_default", "默认音色"],
  ["冰糖", "冰糖"],
  ["茉莉", "茉莉"],
  ["苏打", "苏打"],
  ["白桦", "白桦"],
  ["Mia", "Mia"],
  ["Chloe", "Chloe"],
  ["Milo", "Milo"],
  ["Dean", "Dean"],
].map(([id, name]) => ({ id, name }));

/**
 * DeepSeek 原生 TTS 只有两把嗓子，请求体里没有模型名也没有语速：
 * 只认 text / voice_id / format，语言从文字里自己判。
 */
const DEEPSEEK_VOICE_CHOICES = [
  { id: "stella", name: "Stella · 女声（默认）" },
  { id: "tide", name: "Tide · 男声" },
];

export function voiceChoicesForModel(config = {}) {
  const protocol = config.protocol === "t2a" ? "t2a" : config.protocol === "tts" ? "tts" : "chat";
  const provider = String(config.providerId ?? config.provider ?? "").toLowerCase();
  const model = String(config.model ?? "").toLowerCase();
  if (protocol === "tts" || provider === "deepseek") return DEEPSEEK_VOICE_CHOICES;
  if (protocol === "t2a" || /speech[-_ ]?(02|2\.6|2\.8)/i.test(model)) {
    return MINIMAX_VOICE_CHOICES;
  }
  if (provider === "mimo" || model.includes("mimo")) return MIMO_VOICE_CHOICES;
  return VOICE_CHOICES;
}

/** 按语言分组的音色目录；只有 MiniMax 有分组，其他协议沿用单组。 */
export function voiceGroupsForModel(config = {}) {
  if (voiceChoicesForModel(config) === MINIMAX_VOICE_CHOICES) return MINIMAX_VOICE_GROUPS;
  return [{ id: "default", label: "音色", voices: voiceChoicesForModel(config) }];
}

/**
 * 克隆和音色设计出来的 voice_id（ttv-voice-… 之类）不在系统目录里，
 * 但一样能直接用，不能再当成「不认识」换回默认嗓子。
 */
export function isCustomVoiceId(voiceId) {
  const value = String(voiceId ?? "").trim();
  if (!value || value.length > 120) return false;
  return /^[A-Za-z0-9_()\-.\s]+$/.test(value);
}

/** 目录里有就用目录里的；没有但长得像官方 id 就按自定义音色放行；再不像才回落默认。 */
export function resolveVoiceId(config = {}, voiceId = "") {
  const wanted = String(voiceId ?? "").trim();
  if (voiceChoicesForModel(config).some((item) => item.id === wanted)) return wanted;
  // 原生 TTS 只有官方那两把嗓子，没有克隆也没有音色设计；
  // 把它认成自定义音色递过去，只会换来一个 400 或者一把陌生的嗓子。
  if (config.protocol === "tts") return defaultVoiceIdForModel(config);
  if (isCustomVoiceId(wanted)) return wanted;
  return defaultVoiceIdForModel(config);
}

export function defaultVoiceIdForModel(config = {}) {
  return voiceChoicesForModel(config)[0]?.id || "female-shaonv";
}

export const VOICE_TIERS = [
  ["rare", "少量"],
  ["sometimes", "偶尔"],
  ["often", "较常"],
];

const TIER_POLICY = {
  rare: { chance: 0.08, maxPerDay: 1, cooldownMinutes: 180 },
  sometimes: { chance: 0.16, maxPerDay: 2, cooldownMinutes: 90 },
  often: { chance: 0.28, maxPerDay: 3, cooldownMinutes: 45 },
};

export const VOICE_HARD_MAX = 6;

const VOICE_PREFERENCE_POLICY = Object.freeze({
  more: { chanceFactor: 1.45, normalMaxDelta: 0, exceptionExtraMax: 1, cooldownFactor: 0.55 },
  baseline: { chanceFactor: 1, normalMaxDelta: 0, exceptionExtraMax: 0, cooldownFactor: 1 },
  less: { chanceFactor: 0.55, normalMaxDelta: -1, exceptionExtraMax: 0, cooldownFactor: 1.5 },
});

export function resolveVoicePolicy({ tier = "sometimes", relationship = null, personality = null, guides = [], context = {}, runtime = {}, random = Math.random } = {}) {
  const base = policyFor(tier);
  const resolved = resolveRelationalPolicy({
    capability: "voice",
    baseline: { tier, maxPerDay: base.maxPerDay, cooldownMinutes: base.cooldownMinutes },
    guides,
    relationship,
    personality,
    context,
    runtime,
    adapter: {
      baseExceptionChance: 0.18,
      maxExceptionChance: 0.42,
      plasticity: 0.8,
      applyPreference(effective, direction) {
        effective.direction = direction;
        return effective;
      },
      personalityFactor(value) {
        const tags = JSON.stringify(value ?? "");
        if (/外放|热情|黏|爱表达/u.test(tags)) return 1.15;
        if (/克制|安静|慢热|省电/u.test(tags)) return 0.7;
        return 1;
      },
    },
    random: () => 0,
  });
  const direction = Number(resolved.effective?.direction ?? 0);
  const exceptionBlocked = Array.isArray(runtime.negativeFeedbackBehaviors) && runtime.negativeFeedbackBehaviors.includes("voice.frequency");
  const adjustment = direction > 0 ? VOICE_PREFERENCE_POLICY.more
    : direction < 0 ? VOICE_PREFERENCE_POLICY.less
      : VOICE_PREFERENCE_POLICY.baseline;
  const hardBlocked = resolved.allowed === false;
  const habitState = runtime.habitStates?.["voice.frequency"];
  const habitChanceFactor = habitState === "settled" ? 1.25 : habitState === "emerging" ? 1.1 : 1;
  const habitMaxDelta = habitState === "settled" ? 1 : 0;
  const normalMax = Math.max(0, base.maxPerDay + adjustment.normalMaxDelta + habitMaxDelta);
  const normalCooldownMinutes = Math.max(15, Math.round(base.cooldownMinutes * adjustment.cooldownFactor));
  return {
    ...resolved,
    tier,
    normalChance: Math.min(1, base.chance * adjustment.chanceFactor * habitChanceFactor),
    normalMax,
    normalCooldownMinutes,
    exceptionChance: hardBlocked || direction <= 0 || exceptionBlocked ? 0 : resolved.exceptionChance,
    exceptionExtraMax: hardBlocked || exceptionBlocked ? 0 : adjustment.exceptionExtraMax,
    exceptionCooldownFloor: direction > 0
      ? Math.max(15, Math.round(base.cooldownMinutes * adjustment.cooldownFactor))
      : normalCooldownMinutes,
    hardMax: VOICE_HARD_MAX,
    hardCooldownFloor: 15,
    hardBlocked,
    random,
  };
}

export const DEFAULT_VOICE_SETTINGS = {
  enabled: false,
  voiceId: "female-shaonv",
  tier: "sometimes",
};

export const DEFAULT_VOICE_MODEL_CONFIG = {
  providerId: "",
  model: "",
  protocol: "chat",
  baseUrl: "",
  groupId: "",
  apiKey: "",
};

/**
 * 新建朗读模型时可以套的开箱模板，只负责把协议和默认地址填好；
 * 保存之后就是一条普通的自定义模型，能改也能删。
 */
export const VOICE_PRESETS = [
  { id: "minimax", label: "MiniMax", protocol: "t2a", providerId: "minimax", baseUrl: "https://api.minimaxi.com", model: "speech-2.8-hd" },
  { id: "minimax-turbo", label: "MiniMax 省一半", protocol: "t2a", providerId: "minimax", baseUrl: "https://api.minimaxi.com", model: "speech-2.8-turbo" },
  { id: "mimo", label: "MiMo", protocol: "chat", providerId: "mimo", baseUrl: "https://api.xiaomimimo.com/v1", model: "mimo-v2.5-tts" },
  { id: "openai", label: "OpenAI 兼容", protocol: "chat", providerId: "", baseUrl: "", model: "" },
  // 原生 TTS：JSON 进、音频流回，没有模型名，键位只需要地址和 Key。
  { id: "deepseek", label: "DeepSeek", protocol: "tts", providerId: "deepseek", baseUrl: "https://api.deepseek.com", model: "" },
];

/** 朗读模型条目统一用 custom- 前缀；其余 id 一律不认。 */
const PROFILE_ID_RE = /^custom-[A-Za-z0-9_-]{1,80}$/;
/** 旧版把 MiniMax / MiMo / 自定义存成固定档位，迁移成普通条目。 */
const LEGACY_PROFILE_IDS = { minimax: "custom-minimax", mimo: "custom-mimo", custom: "custom-legacy" };

function presetById(id) {
  return VOICE_PRESETS.find((item) => item.id === id) || null;
}

/**
 * 只认 custom- 前缀的多条自定义模型。
 * 旧版的固定档位（minimax / mimo / custom）带着 Key 的迁成普通条目，空壳直接丢；
 * 旧版从 Hana 目录拉出来的 hana-* 条目在分享版里没有可用的地址，一并丢掉。
 */
export function normalizeVoiceProfiles(value, legacy = null) {
  // 存过一次就是这套结构自己说了算；键在但里面空了（她删光了），也不拿旧配置把条目复活。
  const hasStored = Boolean(value) && typeof value === "object" && !Array.isArray(value);
  const raw = hasStored ? value : {};
  const profiles = {};
  for (const [id, item] of Object.entries(raw)) {
    if (!PROFILE_ID_RE.test(id) || !item || typeof item !== "object") continue;
    const label = String(item.label || item.name || "自定义模型").trim().slice(0, 80) || "自定义模型";
    profiles[id] = { label, config: normalizeVoiceModelConfig(item.config) };
  }
  for (const [oldId, nextId] of Object.entries(LEGACY_PROFILE_IDS)) {
    if (profiles[nextId]) continue;
    const item = raw[oldId];
    if (!item || typeof item !== "object") continue;
    const stored = normalizeVoiceModelConfig(item.config);
    if (!stored.apiKey) continue;
    const preset = presetById(oldId) || {};
    profiles[nextId] = {
      label: String(item.label || preset.label || "自定义模型").trim().slice(0, 80) || "自定义模型",
      config: normalizeVoiceModelConfig({
        protocol: stored.protocol,
        providerId: stored.providerId || preset.providerId || "",
        model: stored.model || preset.model || "",
        baseUrl: stored.baseUrl || preset.baseUrl || "",
        groupId: stored.groupId,
        apiKey: stored.apiKey,
      }),
    };
  }
  // 更早的版本只有一条全局朗读配置；从来没存过多条结构时才拿它救一次，救完就走自己的路。
  if (!hasStored && !Object.keys(profiles).length) {
    const stored = normalizeVoiceModelConfig(legacy);
    if (stored.apiKey) {
      const preset = stored.protocol === "t2a" ? presetById("minimax") : presetById("mimo");
      profiles["custom-legacy"] = {
        label: "旧朗读配置",
        config: normalizeVoiceModelConfig({
          protocol: stored.protocol,
          providerId: stored.providerId || preset?.providerId || "",
          model: stored.model || preset?.model || "",
          baseUrl: stored.baseUrl || preset?.baseUrl || "",
          groupId: stored.groupId,
          apiKey: stored.apiKey,
        }),
      };
    }
  }
  return profiles;
}

export function activeVoiceProfileId(settings = {}) {
  const profiles = normalizeVoiceProfiles(settings.voiceProfiles, settings.voiceModel);
  const wanted = String(settings.voiceProfile ?? "");
  const migrated = LEGACY_PROFILE_IDS[wanted] || wanted;
  if (migrated && Object.prototype.hasOwnProperty.call(profiles, migrated)) return migrated;
  return Object.keys(profiles)[0] || "";
}

/** 旧固定档位 id 迁移后的条目 id；不是旧档位就给空串。 */
export function migratedVoiceProfileId(profileId) {
  return LEGACY_PROFILE_IDS[String(profileId ?? "")] || "";
}

export function activeVoiceModel(settings = {}) {
  const profiles = normalizeVoiceProfiles(settings.voiceProfiles, settings.voiceModel);
  return profiles[activeVoiceProfileId(settings)]?.config || normalizeVoiceModelConfig(null);
}

export function normalizeVoiceModelConfig(value) {
  const raw = value && typeof value === "object" ? value : {};
  return {
    providerId: String(raw.providerId ?? "").trim().slice(0, 120),
    model: String(raw.model ?? "").trim().slice(0, 200),
    protocol: raw.protocol === "t2a" ? "t2a" : raw.protocol === "tts" ? "tts" : "chat",
    baseUrl: String(raw.baseUrl ?? "").trim().replace(/\/+$/, "").slice(0, 500),
    groupId: String(raw.groupId ?? "").trim().slice(0, 160),
    apiKey: String(raw.apiKey ?? ""),
  };
}

/** 页面新建条目用的 id：稳定前缀加时间戳，够用且不会撞车。 */
export function nextVoiceProfileId(now = Date.now(), random = Math.random) {
  return `custom-${now.toString(36)}-${Math.floor(random() * 1e6).toString(36)}`;
}

const MAX_VOICE_CHARS = 180;
const MIN_VOICE_CHARS = 8;

export function normalizeVoiceSettings(value, fallback = DEFAULT_VOICE_SETTINGS) {
  const raw = value && typeof value === "object" ? value : {};
  const voiceId = String(raw.voiceId ?? fallback.voiceId ?? "female-shaonv").trim();
  const tier = Object.prototype.hasOwnProperty.call(TIER_POLICY, raw.tier) ? raw.tier : (fallback.tier ?? "sometimes");
  return {
    enabled: raw.enabled === true,
    voiceId: voiceId || "female-shaonv",
    tier,
  };
}

export function cleanVoiceText(text) {
  let value = String(text ?? "");
  value = value.replace(/\u0001stk:[^\n]+/g, " ");
  value = value.replace(/\[表情:[^\]]+\]/g, " ");
  value = value.replace(/```[\s\S]*?```/g, " ");
  value = value.replace(/`([^`\n]+)`/g, "$1");
  value = value.replace(/\*([^*\n]+)\*/g, " ");
  value = value.replace(/_([^_\n]+)_/g, " ");
  value = value.replace(/^\s*[-*+]+\s+/gm, "");
  value = value.replace(/\r\n?/g, "\n");
  value = value.replace(/[ \t]+/g, " ");
  value = value.replace(/\n\s*\n+/g, "\n");
  return value.split("\n").map((line) => line.trim()).filter(Boolean).join("\n").trim();
}

export const SPEECH_TAGS = Object.freeze([
  "laughs", "chuckle", "coughs", "clear-throat", "groans", "breath", "pant", "inhale", "exhale",
  "gasps", "sniffs", "sighs", "snorts", "burps", "lip-smacking", "humming", "hissing", "emm", "sneezes",
]);

const TAG_RE = /\(([A-Za-z-]{3,20})\)/g;
const PAUSE_RE = /<#\s*\d{1,2}(?:\.\d{1,2})?\s*#>/g;

/** 只留官方认识的叹词与停顿；写错一个标签整条合成会直接失败，宁可先扯掉。 */
export function stripUnknownVoiceTags(text) {
  return String(text ?? "")
    .replace(TAG_RE, (whole, tag) => (SPEECH_TAGS.includes(tag.toLowerCase()) ? whole : " "))
    .replace(/[ \t]{2,}/g, " ");
}

/** 去掉所有朗读记号，留纯文字；给「转文字」和长度判定用。 */
export function speakableText(text) {
  return String(text ?? "")
    .replace(PAUSE_RE, "")
    .replace(TAG_RE, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * 让 ta 说得像人：最多一个叹词、一个短停顿。
 * 全靠原文里的明确线索，不猜情绪——猜错了比不猜假得多。
 */
export function applyVoiceDelivery(text, { enabled = true } = {}) {
  let value = stripUnknownVoiceTags(String(text ?? ""));
  if (!enabled) return value;
  if (/哈{3,}/.test(value) && value.length < MAX_VOICE_CHARS - 10) {
    value = value.replace(/哈{3,}/, "$&(laughs)");
  } else if (/(?:嘿嘿+|嘻嘻+|哈{2})/.test(value) && value.length < MAX_VOICE_CHARS - 10) {
    value = value.replace(/嘿嘿+|嘻嘻+|哈{2}/, "$&(chuckle)");
  } else if (/唉[呀哟]?/.test(value) && value.length < MAX_VOICE_CHARS - 10) {
    value = value.replace(/唉(?=[呀哟]?)/, "(sighs)");
  }
  // 叹词管情绪，停顿管呼吸，两者不互相挤：长句该留的停顿照样留，不然听不出人味。
  if (speakableText(value).length >= 30 && !PAUSE_RE.test(value)) {
    PAUSE_RE.lastIndex = 0;
    const comma = Math.max(value.lastIndexOf("，"), value.lastIndexOf(", "));
    if (comma >= Math.max(8, Math.floor(value.length * 0.35))) {
      value = `${value.slice(0, comma + 1)}<#0.35#>${value.slice(comma + 1)}`;
    }
  }
  PAUSE_RE.lastIndex = 0;
  return value.replace(/[ \t]{2,}/g, " ").trim();
}

/**
 * 把要念的话切成一句一段，供语音气泡跟着播放逐句点亮。
 * 没有官方词级时间戳时用这个：按字数比例摊到总时长上，够准也不折腾。
 */
export function speakableChunks(text) {
  const plain = speakableText(text);
  if (!plain) return [];
  const chunks = [];
  const re = /[^。！？!?；;\n]+[。！？!?；;]?/g;
  let match = re.exec(plain);
  while (match) {
    const value = match[0].trim();
    if (value) chunks.push({ text: value, chars: [...value].length });
    match = re.exec(plain);
  }
  return chunks.length ? chunks : [{ text: plain, chars: [...plain].length }];
}

/** 按字数把总时长摊到每一段，返回每段的起止毫秒。 */
export function chunkTimings(chunks, durationMs) {
  const list = Array.isArray(chunks) ? chunks : [];
  const total = Math.max(0, Number(durationMs) || 0);
  const weight = list.reduce((sum, item) => sum + Math.max(1, Number(item?.chars) || 1), 0);
  if (!list.length || total <= 0) return [];
  let cursor = 0;
  return list.map((item) => {
    const start = Math.round(total * cursor);
    cursor += Math.max(1, Number(item?.chars) || 1) / weight;
    return { start, end: Math.round(total * cursor) };
  });
}

export function isExplicitVoiceRequest(text) {
  const value = String(text ?? "").trim();
  if (!value || /以后|之后|多发点|经常|每天|喜欢你发/u.test(value)) return false;
  if (/(?:别|不要|不想|不用|无需|不必).{0,4}(?:发|来|用|听).{0,4}(?:语音|声音)/u.test(value)) return false;
  return /(?:给我)?(?:发|来)(?:个|条|段|一条|一段)?(?:语音|声音)/u.test(value)
    || /(?:用|改用)语音(?:回复|说|讲|读|念)/u.test(value)
    || /(?:我想|让我|想要)听(?:你)?(?:说|语音|声音)/u.test(value);
}

function dayKey(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function policyFor(tier) {
  return TIER_POLICY[tier] ?? TIER_POLICY.sometimes;
}

/**
 * 只做低成本、可解释的闸门；随机数由调用方注入，方便测试。
 * 语音是整轮二选一，过长回复直接保留文字，不机械切成多条语音。
 */
export function shouldGenerateVoice({ globalSettings, partnerSettings, runtime = {}, text, now = new Date(), random = Math.random, voicePolicy = null, requested = false, busy = false } = {}) {
  const global = globalSettings && typeof globalSettings === "object" ? globalSettings : {};
  const partner = normalizeVoiceSettings(partnerSettings);
  const value = cleanVoiceText(text);
  if (!requested && global.voiceEnabled !== true) return { ok: false, reason: "global-disabled" };
  if (!requested && !partner.enabled) return { ok: false, reason: "partner-disabled" };
  if (value.length < MIN_VOICE_CHARS) return { ok: false, reason: "too-short" };
  if (value.length > MAX_VOICE_CHARS) return { ok: false, reason: "too-long" };
  const sentenceCount = (value.match(/[。！？!?；;\n]/g) || []).length;
  if (sentenceCount > 3) return { ok: false, reason: "too-many-sentences" };

  if (requested) {
    return { ok: true, text: value, voiceId: partner.voiceId, tier: partner.tier, layer: "requested", requested: true, day: dayKey(now) };
  }

  const policy = policyFor(partner.tier);
  const today = dayKey(now);
  const sentToday = runtime.voiceDay === today ? Number(runtime.voiceSentToday ?? 0) : 0;
  if (voicePolicy?.allowed === false || voicePolicy?.hardBlocked) return { ok: false, reason: "policy-denied", layer: "hard" };
  const normalMax = Number(voicePolicy?.normalMax ?? policy.maxPerDay);
  const exceptionExtraMax = Number(voicePolicy?.exceptionExtraMax ?? 0);
  const hardMax = Number(voicePolicy?.hardMax ?? Math.max(normalMax, VOICE_HARD_MAX));
  if (sentToday >= Math.min(hardMax, normalMax + exceptionExtraMax)) return { ok: false, reason: "daily-limit" };
  const roll = typeof random === "function" ? random() : 1;
  // 忙的时候更愿意发语音（2026-11-28）：手上有活，说比打字省事。
  // 只抬高概率，不绕过额度、冷却与连发限制：这些是她自己定的边界。
  const chanceOf = (value) => Math.min(0.9, Number(value ?? 0) * (busy ? 1.6 : 1));
  const exception = Boolean(voicePolicy) && sentToday >= normalMax;
  const exceptionAllowed = exception && roll < chanceOf(voicePolicy?.exceptionChance ?? 0);
  const normalAllowed = !exception && roll < chanceOf(voicePolicy?.normalChance ?? policy.chance);
  if (voicePolicy && !normalAllowed && !exceptionAllowed) return { ok: false, reason: "chance" };
  if (!voicePolicy && roll >= chanceOf(policy.chance)) return { ok: false, reason: "chance" };
  const cooldownMinutes = exceptionAllowed
    ? Number(voicePolicy.exceptionCooldownFloor ?? policy.cooldownMinutes)
    : Number(voicePolicy?.normalCooldownMinutes ?? policy.cooldownMinutes);
  const lastAt = Date.parse(String(runtime.lastVoiceAt ?? ""));
  if (Number.isFinite(lastAt) && now.getTime() - lastAt < cooldownMinutes * 60_000) {
    return { ok: false, reason: "cooldown" };
  }
  if (Number(runtime.consecutiveVoiceReplies ?? 0) >= 1) return { ok: false, reason: "consecutive" };
  return {
    ok: true,
    text: value,
    voiceId: partner.voiceId,
    tier: partner.tier,
    layer: exceptionAllowed ? "exception" : "normal",
    day: today,
  };
}

export function nextVoiceRuntime(runtime = {}, decision, at = new Date()) {
  if (decision?.requested) return { ...runtime, voicePending: false };
  const day = dayKey(at);
  const sentToday = runtime.voiceDay === day ? Number(runtime.voiceSentToday ?? 0) : 0;
  return {
    ...runtime,
    voiceDay: day,
    voiceSentToday: sentToday + 1,
    lastVoiceAt: at.toISOString(),
    consecutiveVoiceReplies: Number(runtime.consecutiveVoiceReplies ?? 0) + 1,
    voicePending: decision?.voiceId ? true : Boolean(runtime.voicePending),
  };
}

export function nextTextRuntime(runtime = {}) {
  return { ...runtime, consecutiveVoiceReplies: 0, voicePending: false };
}

function decodeAudio(value) {
  const raw = String(value ?? "").replace(/\s+/g, "");
  if (!raw) return null;
  const bytes = /^[0-9a-f]+$/i.test(raw) && raw.length % 2 === 0
    ? Buffer.from(raw, "hex")
    : Buffer.from(raw, "base64");
  return bytes.length ? bytes : null;
}

/**
 * 合成完成时就把时长算出来，不能等用户第一次播放才临时知道。
 * WAV 直接读 data 块；MP3 按首个音频帧的码率估算，覆盖当前 MiniMax/MiMo 的常见返回。
 */
export function audioDurationMs(audio, format = "wav") {
  const bytes = Buffer.isBuffer(audio) ? audio : Buffer.from(audio || []);
  if (!bytes.length) return null;
  if (String(format).toLowerCase() === "wav" && bytes.length >= 44
    && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WAVE") {
    let offset = 12;
    let byteRate = 0;
    let dataSize = 0;
    while (offset + 8 <= bytes.length) {
      const size = bytes.readUInt32LE(offset + 4);
      const end = Math.min(bytes.length, offset + 8 + size);
      if (bytes.toString("ascii", offset, offset + 4) === "fmt " && offset + 20 <= bytes.length) {
        byteRate = bytes.readUInt32LE(offset + 16);
      } else if (bytes.toString("ascii", offset, offset + 4) === "data") {
        dataSize = Math.min(size, Math.max(0, bytes.length - offset - 8));
        break;
      }
      offset = end + (size % 2);
    }
    if (byteRate > 0 && dataSize > 0) return Math.round(dataSize / byteRate * 1000);
  }
  if (String(format).toLowerCase() === "mp3") {
    const bitrates = {
      1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
      2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
    };
    for (let offset = 0; offset + 4 < bytes.length; offset += 1) {
      if (bytes[offset] !== 0xff || (bytes[offset + 1] & 0xe0) !== 0xe0) continue;
      const versionBits = (bytes[offset + 1] >> 3) & 3;
      const layer = (bytes[offset + 1] >> 1) & 3;
      const bitrateIndex = (bytes[offset + 2] >> 4) & 15;
      if (layer !== 1 || versionBits === 1 || bitrateIndex === 0 || bitrateIndex === 15) continue;
      const version = versionBits === 3 ? 1 : 2;
      const bitrate = bitrates[version][bitrateIndex] * 1000;
      if (bitrate > 0) return Math.max(1, Math.round(bytes.length * 8 / bitrate * 1000));
    }
  }
  return null;
}

async function postJson(ctx, url, headers, body) {
  if (!ctx?.network?.fetch) throw new Error("Hana 尚未提供受控网络接口");
  return ctx.network.fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    timeoutMs: 30_000,
  });
}

async function responseJson(response) {
  try { return await response.json(); } catch { return {}; }
}

export function voiceRequestHeaders(config, key) {
  const provider = String(config?.providerId || "").toLowerCase();
  const model = String(config?.model || "").toLowerCase();
  return provider === "mimo" || model.includes("mimo")
    ? { "api-key": key }
    : { Authorization: `Bearer ${key}` };
}

function apiError(data, fallback) {
  const values = [data?.message, data?.error?.message, data?.error, data?.base_resp?.status_msg];
  return values.find((value) => typeof value === "string" && value.trim())?.slice(0, 200) || fallback;
}

function normalizeBaseUrl(value) {
  const base = String(value || "").trim().replace(/\/+$/, "");
  if (!base || !/^https?:\/\//i.test(base)) throw new Error("朗读接口地址不合法，要以 http(s):// 开头");
  return base;
}

export function buildT2aUrl(baseUrl, groupId = "") {
  const base = `${normalizeBaseUrl(baseUrl)}/v1/t2a_v2`;
  return String(groupId || "").trim()
    ? `${base}?GroupId=${encodeURIComponent(String(groupId).trim())}`
    : base;
}

/** 原生 TTS 的落点是 JSON 进、音频流回；DeepSeek 的路径是 /v1/tools/tts。 */
export function buildTtsUrl(baseUrl) {
  return `${normalizeBaseUrl(baseUrl)}/v1/tools/tts`;
}

/**
 * 朗读配置就是用户自己填的那一条，没有“去别处拉”的分支；
 * 三样缺一不可，缺什么就直说是哪一样。
 * 注意：音色不在这份配置里，归一化时会把 voiceId 洗掉，所以得手动接回来。
 */
function resolveVoiceConfig(config) {
  const cfg = { ...normalizeVoiceModelConfig(config), voiceId: String(config?.voiceId ?? "").trim() };
  if (!cfg.baseUrl) throw new Error("这条朗读模型还没有填接口地址");
  // 原生 TTS 协议没有模型名这个概念，只有 OpenAI 兼容那套才非要它不可。
  if (!cfg.model && cfg.protocol !== "tts") throw new Error("这条朗读模型还没有填模型名");
  if (!cfg.apiKey) throw new Error("这条朗读模型还没有填 API Key");
  return cfg;
}

/**
 * 官方词级字幕在非流式下是另一个文件，要再跑一次请求。
 * 拉不到、格式认不出、或者超时，一律安静当作“没有字幕”，由前端分句点亮顶上。
 */
async function fetchWordTimings(ctx, url) {
  if (!url || !ctx?.network?.fetch) return null;
  try {
    const response = await ctx.network.fetch(String(url), { method: "GET", timeoutMs: 8_000 });
    if (!response.ok) return null;
    return parseSubtitleFile(await response.text());
  } catch {
    return null;
  }
}

/** 官方字幕的时间戳字段名换过版本（time_begin 与 begin_time 都出现过），挨个认，别只认一个。 */
function subtitleStamp(row, side) {
  const keys = side === "start"
    ? ["time_begin", "begin_time", "start", "begin"]
    : ["time_end", "end_time", "end"];
  for (const key of keys) {
    const value = Number(row?.[key]);
    if (Number.isFinite(value)) return value;
  }
  return null;
}

/** 认 JSON 时间戳和 SRT；认不出来就返回 null，不硬猜。 */
export function parseSubtitleFile(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  if (text.startsWith("{") || text.startsWith("[")) {
    let data = null;
    try { data = JSON.parse(text); } catch { return null; }
    const rows = Array.isArray(data) ? data
      : Array.isArray(data?.subtitle) ? data.subtitle
        : Array.isArray(data?.data) ? data.data : [];
    const out = [];
    for (const row of rows) {
      // 逐词明细优先：官方把词级时间放在 timestamped_words 里，比整段的时间准得多。
      const words = Array.isArray(row?.timestamped_words) ? row.timestamped_words : [];
      if (words.length) {
        for (const item of words) {
          const start = subtitleStamp(item, "start");
          const end = subtitleStamp(item, "end");
          const label = String(item?.word ?? item?.text ?? "").trim();
          if (start === null || end === null || end <= start || !label) continue;
          out.push({ start: Math.round(start), end: Math.round(end), text: label });
        }
        continue;
      }
      const start = subtitleStamp(row, "start");
      const end = subtitleStamp(row, "end");
      const label = String(row?.text ?? row?.word ?? "").trim();
      if (start === null || end === null || end <= start || !label) continue;
      out.push({ start: Math.round(start), end: Math.round(end), text: label });
    }
    return out.length ? out : null;
  }
  if (text.includes("-->")) {
    const out = [];
    const stamp = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/g;
    const blocks = text.split(/\r?\n\r?\n/);
    for (const block of blocks) {
      const line = block.split(/\r?\n/).find((item) => item.includes("-->"));
      if (!line) continue;
      const toMs = (value) => {
        stamp.lastIndex = 0;
        const m = stamp.exec(value);
        if (!m) return null;
        return Number(m[1]) * 3_600_000 + Number(m[2]) * 60_000 + Number(m[3]) * 1_000 + Number(String(m[4]).padEnd(3, "0"));
      };
      const [left, right] = line.split("-->");
      const start = toMs(left || "");
      const end = toMs(right || "");
      if (start === null || end === null || end <= start) continue;
      const body = block.split(/\r?\n/).slice(block.split(/\r?\n/).findIndex((item) => item.includes("-->")) + 1).join(" ").trim();
      if (body) out.push({ start, end, text: body });
    }
    return out.length ? out : null;
  }
  return null;
}

async function synthesizeT2a(ctx, config, text) {
  const key = await unprotectKey(config.apiKey);
  if (!key) throw new Error("还没有配置 MiniMax API Key");
  const response = await postJson(ctx, buildT2aUrl(config.baseUrl || "https://api.minimaxi.com", config.groupId), { Authorization: `Bearer ${key}` }, {
    model: config.model || "speech-2.8-hd",
    text: String(text ?? ""),
    stream: false,
    language_boost: config.languageBoost || "auto",
    // 字幕不额外计费：能拿到词级时间戳就拿，拿不到也不影响音频。
    subtitle_enable: true,
    subtitle_type: "word",
    voice_setting: { voice_id: config.voiceId || "female-shaonv", speed: 1, vol: 1, pitch: 0 },
    audio_setting: { sample_rate: 32000, bitrate: 128000, format: "mp3", channel: 1 },
  });
  const data = await responseJson(response);
  /*
   * MiniMax 的业务错误是 HTTP 200 + base_resp.status_code 不为 0（额度用完、模型名不存在、
   * 参数不支持都这么报）。以前只看 HTTP 状态，于是全被嗝成「没有返回可播放的音频」，
   * 真实原因一条都没留下（2026-12-03 实机：套餐到期那几条语音全这么死的，事后查不出为什么）。
   */
  const businessCode = Number(data?.base_resp?.status_code ?? 0);
  if (!response.ok || (Number.isFinite(businessCode) && businessCode !== 0)) {
    throw new Error(apiError(data, `语音合成失败（HTTP ${response.status}）`));
  }
  const audio = decodeAudio(data?.data?.audio);
  if (!audio) throw new Error("MiniMax 没有返回可播放的音频");
  const inline = parseSubtitleFile(JSON.stringify({ subtitle: data?.data?.subtitle ?? [] }));
  const timings = inline || await fetchWordTimings(ctx, data?.data?.subtitle_file);
  return { audio, format: "mp3", durationMs: audioDurationMs(audio, "mp3"), model: config.model, timings };
}

async function synthesizeChat(ctx, config, text) {
  const key = await unprotectKey(config.apiKey);
  if (!key) throw new Error("还没有配置朗读模型 API Key");
  const base = normalizeBaseUrl(config.baseUrl);
  if (!config.model) throw new Error("还没有填写朗读模型名");
  const headers = voiceRequestHeaders(config, key);
  const response = await postJson(ctx, `${base}/chat/completions`, headers, {
    model: config.model,
    messages: [
      { role: "user", content: "用自然、亲近、语速正常的语气说下面这句话。" },
      { role: "assistant", content: String(text ?? "").slice(0, MAX_VOICE_CHARS) },
    ],
    audio: { voice: config.voiceId || "mimo_default" },
  });
  const data = await responseJson(response);
  if (!response.ok) throw new Error(apiError(data, `语音合成失败（HTTP ${response.status}）`));
  const audioPayload = data?.choices?.[0]?.message?.audio;
  const encoded = audioPayload?.data ?? data?.data?.audio;
  const audio = decodeAudio(encoded);
  if (!audio) throw new Error("语音模型没有返回可播放的音频");
  const format = data?.data?.format === "mp3" || config.providerId === "mimo" && data?.audio?.format === "mp3" ? "mp3" : "wav";
  return { audio, format, durationMs: audioDurationMs(audio, format), model: config.model };
}

/**
 * 原生 TTS：请求是 JSON，回的是一整段音频流，不是 JSON 包着 base64。
 * 默认要 wav，时长能由 audioDurationMs 直接读出来，落盘格式也不用换。
 * 失败时正文才会变回 JSON，所以只在非 2xx 分支去读 text。
 */
async function synthesizeTts(ctx, config, text) {
  const key = await unprotectKey(config.apiKey);
  if (!key) throw new Error("还没有配置朗读模型 API Key");
  if (!ctx?.network?.fetch) throw new Error("Hana 尚未提供受控网络接口");
  const response = await ctx.network.fetch(buildTtsUrl(config.baseUrl), {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      text: String(text ?? ""),
      voice_id: config.voiceId || "stella",
      format: "wav",
      filter_markdown: true,
    }),
    timeoutMs: 45_000,
  });
  if (!response.ok) {
    const raw = typeof response.text === "function" ? await response.text() : "";
    let data = {};
    try { data = JSON.parse(raw); } catch { data = {}; }
    throw new Error(apiError(data, `语音合成失败（HTTP ${response.status}）`));
  }
  // 合成中途断流时宿主会当成一整段空/半段音频还在，所以长度也得看。
  if (typeof response.arrayBuffer !== "function") throw new Error("语音响应没有可读的音频正文");
  const audio = Buffer.from(await response.arrayBuffer());
  if (audio.length < 44) throw new Error("语音模型没有返回可播放的音频");
  return { audio, format: "wav", durationMs: audioDurationMs(audio, "wav"), model: config.model || "tts" };
}

export async function synthesizeVoice(ctx, { text, voiceId, modelConfig = null, delivery = true } = {}) {
  const config = resolveVoiceConfig({ ...(modelConfig || {}), voiceId });
  // 先把纯文字截到上限，再在安全区里加标签，免得标签被截在中间把合成搞坏。
  const plain = speakableText(text).slice(0, MAX_VOICE_CHARS);
  const voice = resolveVoiceId(config, config.voiceId);
  const safeConfig = { ...config, voiceId: voice };
  // 原生 TTS 不认 MiniMax 那套括号记号和停顿记号，干净文字直接递过去。
  if (safeConfig.protocol === "tts") return synthesizeTts(ctx, safeConfig, plain);
  if (safeConfig.protocol !== "t2a") return synthesizeChat(ctx, safeConfig, plain);
  return synthesizeT2a(ctx, safeConfig, applyVoiceDelivery(plain, { enabled: delivery !== false }));
}

export const VOICE_LIMITS = { minChars: MIN_VOICE_CHARS, maxChars: MAX_VOICE_CHARS };
