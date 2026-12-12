/**
 * 伙伴「自己的生活」三层一致性（2026-12-11）。
 *
 * 背景：伙伴发过「桌上那碗螺蛳粉」的照片，下一轮被问「你也吃呀」却说不清、绕过去。
 * 根因是提示词里两条规则打架：一边不许编造经历，一边又让它即兴说生活；加上它即兴说的
 * 那些生活（吃粥、楼道那只猫）没有账，同一件事一会儿认一会儿不认。
 *
 * 这里把「自己这边真发生过的事」分成两层账：
 *   - 当天账（life-day）：只说过话、没发图的自述，当天每轮注入，第二天自然作废；
 *   - 生活档案（life-profile）：跨天的旧事，只在她这句话命中时才注入，不命中不给。
 * 图片类凭据（照片消息自带的 attachment.description）走照片注入那条路，不在这层管。
 *
 * 纯逻辑：不碰文件、不调模型，方便单测。
 */

export const LIFE_DAY_CAP = 8;
export const LIFE_DAY_TEXT_LIMIT = 60;
export const LIFE_PROFILE_CAP = 40;
export const LIFE_PROFILE_TEXT_LIMIT = 60;
export const LIFE_PROFILE_HIT_TO_PROMOTE = 2;
/** 照片的升级阈值单独一档：照片跨天就作废，等不到第二次被问；画面本就是既成事实。 */
export const LIFE_PROFILE_PHOTO_PROMOTE = 1;
export const LIFE_KINDS = new Set(["eat", "make", "place", "pet", "body", "photo", "other"]);

/**
 * 进账文本的公共清洗：压空白、去控制字符、截到 limit。
 * 一条自述若原样进账，换行和不可见字符会顶穿上下文预算，也影响去重比对。
 */
const cleanText = (raw, limit) =>
  String(raw ?? "")
    .replace(/\s+/gu, " ")
    .replace(/[\u0000-\u001f\u007f]/gu, "")
    .trim()
    .slice(0, limit);

/** hits 归一成非负整数：账本里可能落过字符串或小数，读的时候统一。 */
const normalizeHits = (raw) => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
};

/** 生成新的当天账条目 id：时间戳 + 进程内递增，同一条目不会撞号。 */
let lifeSeq = 0;
const nextLifeId = () => `ld_${Date.now().toString(36)}${(lifeSeq++).toString(36)}`;

/**
 * 归一当天的生活账。
 * raw 不是对象、或日期对不上（跨天）都返回 null——跨天账作废，第二天重新攒。
 */
export function normalizeLifeDay(raw, day) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (String(raw.date ?? "") !== String(day ?? "")) return null;
  const source = Array.isArray(raw.entries) ? raw.entries : [];
  const seen = new Set();
  const entries = [];
  source.forEach((item, index) => {
    if (!item || typeof item !== "object") return;
    const text = cleanText(item.text, LIFE_DAY_TEXT_LIMIT);
    if (!text) return;             // 空文本丢弃
    if (seen.has(text)) return;    // 同 text 只留第一条
    seen.add(text);
    entries.push({
      id: String(item.id ?? "").trim() || `ld_${index}`,  // id 缺失兜底，保证唯一
      text,
      kind: LIFE_KINDS.has(item.kind) ? item.kind : "other",
      at: item.at ?? null,
      hits: normalizeHits(item.hits),
    });
  });
  // 最多留最近 LIFE_DAY_CAP 条（保留数组尾部，即最新那几条）。
  return { date: String(day), entries: entries.slice(-LIFE_DAY_CAP) };
}

// 第一人称动作的动词表。「整」是泛动词（「我也整了一碗」），必须认，否则那句真实穿帮句进不了账。
const VERBS = "吃|煮|做|喝|买|拿|弄|晒|翻|洗|收拾|在|整";
// 第一条：有主语的标准写法。「把」后面常跟着宾语（把桌子收拾了），中间最多让六个字再过动词。
const SELF_ACTION = new RegExp(`(?:^|[^\\w])我(?:今天|今早|刚才|刚|中午|下午|晚上|也|又|就|已经|正)?(?:把[^，。！？!?\\s]{0,6})?(${VERBS})`, "u");
// 第二条：省略主语的写法。只认这几种前导，后面直接接动词也算命中。
// 放宽只放这一小段：再放就是任意含食物词的句子，会把她的生活记成 ta 的。
const SELF_ACTION_SHORT = new RegExp(`(?:我也|我又|我刚|我就|我中午|我晚上|我早上)(?:把[^，。！？!?\\s]{0,6})?(${VERBS})`, "u");
const SELF_ACTION_PATTERNS = [SELF_ACTION, SELF_ACTION_SHORT];

// 假设/将来词：还没发生或只是想想，不能记成「发生过」。
const FUTURE = /(?:如果|要是|假如|下次|明天|改天|待会|等会|想|要不要|有没有|会不会|不如)/u;

/** 食物/饮品字：泛动词（整/弄/做）要靠它才能分辨「整了一碗」是吃还是干活。 */
const FOOD = /(?:碗|饭|粉|粥|面|菜|汤|咖啡|茶|奶|酒|零嘴|包子|蛋|肉|果)/u;

/**
 * 动词归类的口径：吃/喝/煮直接算吃；泛动词看同一行里有没有食物词。
 * 「我也整了一碗」→ eat，「我刚整完桌子」→ make。
 */
const kindForVerb = (verb, line = "") => {
  if (verb === "吃" || verb === "喝" || verb === "煮") return "eat";
  if (verb === "整" || verb === "弄" || verb === "做") return FOOD.test(line) ? "eat" : "make";
  if (verb === "洗" || verb === "收拾") return "make";
  if (verb === "买" || verb === "拿") return "place";
  return "other";
};

/**
 * 从一条伙伴消息里挑出它自己说出口的自述（至多 2 条），不改写原话。
 * 逐行判断：问句、带方括号的系统标记、带链接的、含假设/将来词的都不记。
 *
 * 取舍（宁漏不误）：像「今天这粥配咖啡硬是香」这种没主语、也没动词表里那些动作的纯名词句不认。
 * 要捕获它就得放开到「任意含食物词的句子」，那她的生活就会被记成 ta 的生活。
 * 宁可漏两句 ta 的自述，也不把她的话写进自己账上。
 */
export function pickSelfReportLines(text) {
  const source = String(text ?? "");
  if (!source.trim()) return [];
  const out = [];
  for (const line of source.split("\n")) {
    if (out.length >= 2) break;
    if (/[?？]/u.test(line)) continue;          // 问句不记：那是问她，不是说自己
    if (/[\[\]]/u.test(line)) continue;         // 带方括号的是系统标记，不是原话
    if (/https?:\/\//iu.test(line)) continue;   // 带链接的不算生活自述
    if (FUTURE.test(line)) continue;            // 假设/将来词不记
    let verb = "";
    for (const pattern of SELF_ACTION_PATTERNS) {
      const m = pattern.exec(line);
      if (m) { verb = m[1]; break; }
    }
    if (!verb) continue;                        // 没有第一人称动作不记
    const clean = cleanText(line, LIFE_DAY_TEXT_LIMIT);
    if (!clean) continue;
    out.push({ text: clean, kind: kindForVerb(verb, line) });
  }
  return out;
}

/**
 * 追加一条到当天账，返回新的 day 对象（不改原对象）。
 * 清洗后为空、或同 text 已存在，都原样返回（调用方据此判断要不要写盘）。
 */
export function appendLifeDayEntry(day, entry, { at = new Date().toISOString() } = {}) {
  const text = cleanText(entry?.text, LIFE_DAY_TEXT_LIMIT);
  if (!text) return day;
  const source = Array.isArray(day?.entries) ? day.entries : [];
  if (source.some((row) => row?.text === text)) return day;   // 同 text 已存在
  const row = {
    id: nextLifeId(),
    text,
    kind: LIFE_KINDS.has(entry?.kind) ? entry.kind : "other",
    at,
    hits: 0,
  };
  return { date: day?.date ?? null, entries: [...source, row].slice(-LIFE_DAY_CAP) };
}

/**
 * 当天账拼成提示词文本。没有条目返回 ""。
 * 口径那句固定，不随条目变：说过的、拍过的都算，问起照认，别反口。
 */
export function lifeDayText(day, { person = "她" } = {}) {
  const entries = Array.isArray(day?.entries) ? day.entries : [];
  if (!entries.length) return "";
  return [
    "【你今天自己的日子】",
    `这些是你自己这边真发生过的事（说过的、拍过的都算），${person}问起就照实认，别反口说「那只是随口一说」：`,
    ...entries.map((row) => `- ${row.text}`),
  ].join("\n");
}

/**
 * 归一生活档案。清洗与当天账一致，cap 为 LIFE_PROFILE_CAP。
 * 超了先掉 hits 低的，再掉旧的（稳定排序：hits 升序，同 hits 保插入序即旧的在前）。
 */
export function normalizeLifeProfile(raw) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const seen = new Set();
  const rows = [];
  for (const item of Array.isArray(source.rows) ? source.rows : []) {
    if (!item || typeof item !== "object") continue;
    const text = cleanText(item.text, LIFE_PROFILE_TEXT_LIMIT);
    if (!text) continue;
    if (seen.has(text)) continue;
    seen.add(text);
    rows.push({
      id: String(item.id ?? "").trim() || `lp_${rows.length}`,
      text,
      kind: LIFE_KINDS.has(item.kind) ? item.kind : "other",
      at: item.at ?? null,
      hits: normalizeHits(item.hits),
    });
  }
  if (rows.length <= LIFE_PROFILE_CAP) return { rows };
  // 超了：hits 低的先被挤掉；同 hits 里旧的（在前面的）先被挤掉。
  rows.sort((a, b) => a.hits - b.hits);
  return { rows: rows.slice(-LIFE_PROFILE_CAP) };
}

/**
 * 把当天账里被反复问起（hits >= 阈值）的条目升级进生活档案。
 * 同 text 已在档案里就 hits+1，不重复加。没有要升级的条目时原样返回（引用不变）。
 */
export function promoteProfileRows(day, profile) {
  // 阈值分档：照片是既成事实，当天就该进档案，否则跨天作废就丢了；其余仍要等到被问两次。
  const thresholdFor = (row) => (row?.kind === "photo" ? LIFE_PROFILE_PHOTO_PROMOTE : LIFE_PROFILE_HIT_TO_PROMOTE);
  const toPromote = (Array.isArray(day?.entries) ? day.entries : [])
    .filter((row) => (Number(row?.hits) || 0) >= thresholdFor(row));
  if (!toPromote.length) return profile;
  const rows = (Array.isArray(profile?.rows) ? profile.rows : []).map((r) => ({ ...r }));
  for (const row of toPromote) {
    const existing = rows.find((r) => r.text === row.text);
    if (existing) existing.hits = (Number(existing.hits) || 0) + 1;   // 同 text：hits+1，不重复加
    else rows.push({ id: row.id, text: row.text, kind: row.kind, at: row.at, hits: 1 });
  }
  if (rows.length > LIFE_PROFILE_CAP) {
    rows.sort((a, b) => a.hits - b.hits);
    return { rows: rows.slice(-LIFE_PROFILE_CAP) };
  }
  return { rows };
}

/** 纯文字（汉字/假名/谚文）串判断：二字块只在它们身上补，英文和数字不动。 */
const CJK_RUN = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+$/u;

/**
 * 虚词二字块：命中它们不代表在说同一件事。
 * 「我也」「今天」「刚才」几乎每句话里都有，拿它们当命中凭据等于没有凭据
 * （2026-12-11：她随口一句「今天天气不错」就会把当天账里所有带「今天」的条目顶上来）。
 */
const STOP_GRAMS = new Set([
  "今天", "明天", "昨天", "现在", "刚才", "那时", "时候", "什么", "怎么", "为什", "多少",
  "可以", "这个", "那个", "这样", "那样", "这么", "那么", "一个", "有点", "已经", "正在",
  "不是", "就是", "还是", "也是", "一起", "我们", "你们", "他们", "她们", "觉得", "知道",
  "然后", "因为", "所以", "真的", "好像", "我也", "你又", "我这", "你那", "你在", "我在",
]);

/** 至少命中几个不同的二字块才算同一件事（「蛳粉」+「螺蟳」两组，才认它真在说那碗粉）。 */
const HIT_MIN_GRAMS = 2;


/**
 * 把一段话切成词块：按非中日韩/非字母数字切开，只留长度 >= 2 的块，去重，最多 12 个。
 * 当天账与档案命中用同一套切法，两处不能再各写一份：口径一旦不一致，同一句话在一层命中、另一层不命中。
 *
 * 为什么还要补二字块：汉字句里没有空格可切，「那碗螺蛳粉好吃吗」整句就是一个块，
 * 永远不可能成为账本里短条目（「中午给自己弄了一碗螺蛳粉」）的子串，命中率等于零，
 * 当天账的 hits 就永远涨不上去（升级链断在那里）。只在四个字以上的纯文字串上补二字块，
 * 英文与数字保持原样，误报面只比原来大一点。
 */
const chunkTokens = (text) => {
  const parts = String(text ?? "")
    .split(/[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}A-Za-z0-9]+/u)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  const wholes = [];
  const grams = [];
  const seenWhole = new Set();
  const seenGram = new Set();
  // 她自己用空格或标点隔开的整块，哪怕只有两个字，也算实指（「楼道」「橘子」就是那个词本身）。
  for (const part of parts) {
    if (!seenWhole.has(part) && wholes.length < 4) { seenWhole.add(part); wholes.push({ value: part, whole: true }); }
  }
  for (const part of parts) {
    if (part.length < 4 || !CJK_RUN.test(part)) continue;
    for (let i = 0; i + 2 <= part.length; i++) {
      const gram = part.slice(i, i + 2);
      if (STOP_GRAMS.has(gram) || seenGram.has(gram) || grams.length >= 20) continue;
      seenGram.add(gram);
      grams.push({ value: gram, whole: false });
    }
  }
  return [...wholes, ...grams];
};

/**
 * 一条账文本与词块的实际得分。
 * 她自己分隔出来的整块被包含，就算对上了（与长度无关）；滑窗二字块要累计 HIT_MIN_GRAMS 组才算数。
 * 一个「蛳粉」不够：那只能说明提到了同一个字，不能说明在说同一件事。
 */
const matchScore = (rowText, tokens) => {
  const text = String(rowText ?? "");
  if (!text) return { grams: 0, strong: false };
  let grams = 0;
  let strong = false;
  for (const tok of tokens) {
    if (!text.includes(tok.value)) continue;
    if (tok.whole) strong = true;
    else grams += 1;
  }
  return { grams, strong };
};

const isHit = ({ grams, strong }) => strong || grams >= HIT_MIN_GRAMS;

/**
 * 当天账命中：她的词块落进了某条自述里，就把那条的 hits+1。
 * 返回 { day, changed }：没命中时 day 原样（同一引用），调用方靠 changed 判断要不要写盘。
 * 没人命中就不碰账——每轮都写盘会白抬一遍状态文件的修改时间。
 */
export function touchDayHits(day, { text = "", limit = 3 } = {}) {
  const entries = Array.isArray(day?.entries) ? day.entries : [];
  const tokens = chunkTokens(text);
  if (!tokens.length || !entries.length) return { day, changed: false };
  let touched = 0;
  let changed = false;
  const next = entries.map((row) => {
    if (touched >= limit) return row;
    if (!isHit(matchScore(row?.text, tokens))) return row;
    touched += 1;
    changed = true;
    return { ...row, hits: normalizeHits(row.hits) + 1 };
  });
  return changed ? { day: { ...day, entries: next }, changed } : { day, changed: false };
}

/**
 * 按她这句话挑出命中的档案行。
 * 把 text + extraText 切成词块（见 chunkTokens），档案的 text 包含任一词块就算命中。
 * 返回命中的行（按 hits 降序，最多 limit 条）和它们的 id。
 */
export function pickProfileHits(profile, { text = "", extraText = "", limit = 3 } = {}) {
  const tokens = chunkTokens(`${String(text ?? "")}\n${String(extraText ?? "")}`);
  const rows = Array.isArray(profile?.rows) ? profile.rows : [];
  const hit = rows
    .filter((row) => isHit(matchScore(row?.text, tokens)))
    .slice()
    .sort((a, b) => (Number(b.hits) || 0) - (Number(a.hits) || 0))
    .slice(0, limit);
  return { rows: hit, ids: hit.map((row) => row.id) };
}

/**
 * 把指定 id 的档案行 hits+1，返回新 profile。
 * ids 为空时原样返回同一个引用——调用方靠引用是否变化判断要不要写盘。
 */
export function touchProfileHits(profile, ids) {
  const idSet = new Set(Array.isArray(ids) ? ids.map(String) : []);
  if (!idSet.size) return profile;
  const rows = Array.isArray(profile?.rows) ? profile.rows : [];
  return {
    rows: rows.map((row) => (idSet.has(String(row.id))
      ? { ...row, hits: (Number(row.hits) || 0) + 1 }
      : row)),
  };
}

/**
 * 档案行拼成提示词文本。空返回 ""。
 */
export function lifeProfileText(rows, { person = "她" } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return "";
  return [
    "【关于你自己的旧事】",
    `${person}这次提到了这些，你以前确实经历过；能拿来接话，但不用从头念一遍：`,
    ...list.map((row) => `- ${row.text}`),
  ].join("\n");
}
