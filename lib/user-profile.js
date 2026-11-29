/**
 * 「关于我」：她自己的那份最小设定（2026-11-27）。
 *
 * 为什么要它：画面里一旦出现「她」，就得有出处——肩膀宽窄、衣服、头发长短。
 * 没有这些，画出来的人不是留白，是画错。而分享版里多数人既没有 OC、也不会上传照片，
 * 所以这份设定以选择题为主、文字为辅，填四项就能用。
 *
 * 两个去处：
 *   ① 聊天：伙伴形容她、提到她穿什么时，手里有依据，不必每回含糊过去。
 *   ② 生图：只有画面真要她入画时才用，而且默认不画脸（只画局部、背影、手）。
 *
 * 没填的项一律是 unset，不当成默认值猜：宁可画面里不出现她，也不要画一个性别不明的人。
 */

export const USER_PROFILE_GENDERS = ["female", "male", "other", "unset"];
export const USER_PROFILE_BUILDS = ["slim", "normal", "sturdy", "full", "unset"];
export const USER_PROFILE_HEIGHTS = ["short", "medium", "tall", "unset"];
export const USER_PROFILE_HAIR_LENGTHS = ["short", "shoulder", "long", "unset"];
export const USER_PROFILE_HAIR_STYLES = ["straight", "wavy", "curly", "unset"];
// 服装不做分类勾选（2026-11-27 改）：风格本来就千人千面，列多少都会漏，
// 而且填表的成本全压在她身上。衣服的依据改成「聊天里她自己说过的」+「参考图里面看到的那套」+ 当下场景，
// 不再从一张清单里猜。

export const USER_PROFILE_LABELS = Object.freeze({
  gender: { female: "女", male: "男", other: "其他", unset: "不想说" },
  build: { slim: "偏瘦", normal: "匀称", sturdy: "偏壮", full: "丰润", unset: "不想说" },
  height: { short: "偏矮", medium: "中等", tall: "偏高", unset: "不想说" },
  hairLength: { short: "短发", shoulder: "齐肩", long: "长发", unset: "不想说" },
  hairStyle: { straight: "直发", wavy: "微卷", curly: "卷发", unset: "不想说" },
});

const short = (value, limit) => (typeof value === "string" ? value.trim().slice(0, limit) : "");

function pickOption(value, options, fallback = "unset") {
  // 只认真正的字符串：数组、对象经 String() 也能变成一个“合法值”，那就成了猜。
  if (typeof value !== "string") return fallback;
  const key = value.trim();
  return options.includes(key) ? key : fallback;
}

/** 只留下一眼看得出填了什么的那几项；空字符串就是没填，不存占位。 */
export function normalizeUserProfile(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    nickname: short(source.nickname, 24),
    gender: pickOption(source.gender, USER_PROFILE_GENDERS),
    build: pickOption(source.build, USER_PROFILE_BUILDS),
    height: pickOption(source.height, USER_PROFILE_HEIGHTS),
    hairLength: pickOption(source.hairLength, USER_PROFILE_HAIR_LENGTHS),
    hairStyle: pickOption(source.hairStyle, USER_PROFILE_HAIR_STYLES),
    // 标志特征（2026-11-28）：认人靠的就是这一类真正稳定的东西——
    // 常戴的配饰、发型细节、眼镜、痣。跟 note 分开：note 写“这张图里的”。
    signature: short(source.signature, 80),
    note: short(source.note, 200),
    // 有没有一张形象参考照；照片本身单独存，不塞进设置里。
    photo: source.photo === true,
    photoAt: short(source.photoAt, 40),
    updatedAt: short(source.updatedAt, 40),
  };
}

/** 这份设定到底填了多少：一项没有就当没设，各处都不注入。 */
export function userProfileFilled(profile) {
  const p = normalizeUserProfile(profile);
  return Boolean(p.nickname || p.note || p.signature
    || p.gender !== "unset" || p.build !== "unset" || p.height !== "unset"
    || p.hairLength !== "unset" || p.hairStyle !== "unset");
}

function appearanceParts(profile) {
  const p = normalizeUserProfile(profile);
  const label = (group, key) => (key === "unset" ? "" : USER_PROFILE_LABELS[group]?.[key] ?? "");
  return [
    label("gender", p.gender),
    label("height", p.height),
    label("build", p.build),
    [label("hairLength", p.hairLength), label("hairStyle", p.hairStyle)].filter(Boolean).join(""),
  ].filter(Boolean);
}

/**
 * 给聊天用的一行摘要。
 *
 * 写清楚「能用来形容她，但不要当台词念」：这些是背景，不是让她每轮复述的设定卡。
 */
export function userProfileBrief(profile) {
  if (!userProfileFilled(profile)) return "";
  const p = normalizeUserProfile(profile);
  const parts = appearanceParts(p);
  const lines = [
    `【关于她】${p.nickname ? `她让你叫她「${p.nickname}」。` : ""}${parts.length ? `${parts.join("，")}。` : ""}${p.signature ? `认她的标志：${p.signature}。` : ""}${p.note ? `她自己补的：${p.note}` : ""}`,
    p.photo ? "她另外留了一张自己的形象照，只在你画她的时候用得上，聊天里不要提这张照片。" : "",
    "这些只是你心里知道的背景：她问起来、或者话说到外貌穿着时，你可以照着说；没提到的特征不要替她编。",
  ];
  return lines.filter(Boolean).join("\n");
}

/**
 * 给生图用的约束。只有画面里真要出现她才带。
 *
 * 关键是最后那句：没有参考照时，允许画的身体必须是她自己那一侧
 * （手、肩、背影、局部），不要凭空造一张脸。
 */
export function userPhotoHint(profile) {
  const p = normalizeUserProfile(profile);
  if (!userProfileFilled(p) && p.photo !== true) return "";
  const parts = appearanceParts(p);
  return [
    "【画面里的她】",
    parts.length ? `她的样子：${parts.join("，")}。` : "",
    p.signature ? `认她的标志（画她时必须画上）：${p.signature}。` : "",
    p.photo ? "已附上她的形象参考照，出现她时保持同一人、同一画风。" : "没有她的形象参考照：只画她出镜的那一部分（手、肩、背影、局部），不要画正脸。",
    "衣服不要从设定里推：看当下场景定一套（几点、天气、在屋里还是出门），并在配文里说出口，让她能纠。",
    "除非这一轮明说了要画她，否则画面里不出现她。",
  ].filter(Boolean).join("\n");
}

/**
 * 识图时补的一句：让识图模型认得出画面里是不是「她」。
 *
 * 伙伴自己那份摘要是自然语言（一段长相），她这份是选项式档案：
 * 只报能一眼对上的几项。`note` 里她自己补的那句最关键：发色、瞳色、
 * 常画的妆造往往正是认人的依据（比如「深棕色长发、棕色眼睛」）。
 *
 * 2026-11-28：她和伙伴都是动漫风少女，不给两边材料就分不清画的是谁。
 */
export function userAppearanceVisionHint(profile) {
  if (!userProfileFilled(profile)) return "";
  const p = normalizeUserProfile(profile);
  const bits = [appearanceParts(p).join("，"), p.signature ? `认她的标志：${p.signature}` : "", p.note].filter(Boolean).join("；");
  if (!bits) return "";
  return `\n跟这个伙伴聊天的那个人（被称作「她」）长这样：${bits}。\n画面里的人物对得上这些特征就写明「像是她本人」；对不上、或者看不出来是谁，只描述画面，不下结论。两个人物都在时，分别说哪个像伙伴本人、哪个像她。`;
}

/**
 * 识图那张图要它交出什么：必须是选项里的值，不是一段散文。
 *
 * 让她「懒得描述」也能有文字档案，靠的就是这一步直接对上表单。
 * 从一张图能可靠看出的只有性别、体型、发型和气质；穿什么这条最容易失真
 * （礼服、古装、制服都不是日常穿着），所以要求它拿不准就留空。
 */
export function userProfileVisionPrompt() {
  return [
    "你在看一张人物参考图，要把画面里这个人的外观整理成一份可编辑的档案。",
    "只写画面能支持的判断，拿不准就填 unset，绝对不要为了填满而猜。",
    "严格输出 JSON，不要解释，不要代码块：",
    '{"gender":"female|male|other|unset","build":"slim|normal|sturdy|full|unset","height":"short|medium|tall|unset",'
    + '"hairLength":"short|shoulder|long|unset","hairStyle":"straight|wavy|curly|unset",'
    + '"signature":"一句标志特征","note":"一句外观补充"}',
    "规则：",
    "- build 看骨架和体态，不看衣服有多宽；看不出就 unset。",
    "- height 只在有参照物或明显比例时才填，否则 unset。",
    "- signature 最多 40 字，写「认出这个人靠什么」：常戴的配饰、发型细节、瞳色、眼镜、痣这类稳定的东西。拿不准是不是常驻的就别写；没有就留空。",
    "- note 最多 60 字：这张图里的妆造、氛围、画风能反复用的部分。图里穿的那套写在这里，写成「图里是……」，不要当成她日常的穿着。",
    "- 一次性的一次性写：换身衣服就会变的东西（今天的衣服、临时的道具）只能进 note，不能进 signature。",
    "- 不写剧情，不写身份，不写画风以外的评价。",
  ].join("\n");
}

/** 把识图结果收成一份可用的补丁；解析不出来就当没读到，不覆盖她已填的东西。 */
export function parseUserProfileVision(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return null;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed = null;
  try { parsed = JSON.parse(raw.slice(start, end + 1)); } catch { return null; }
  if (!parsed || typeof parsed !== "object") return null;
  const patch = normalizeUserProfile({
    gender: parsed.gender,
    build: parsed.build,
    height: parsed.height,
    hairLength: parsed.hairLength,
    hairStyle: parsed.hairStyle,
    signature: parsed.signature,
    note: parsed.note,
  });
  const filled = userProfileFilled(patch);
  return filled ? patch : null;
}