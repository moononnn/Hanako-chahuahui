/**
 * 口吻漂移检测（2026-11-30）
 *
 * 要解决的问题：伙伴在长对话里会慢慢变得不像自己。两个力同向：
 * 一是通用写作纪律被当成硬指标（内容变厚、口气变平），
 * 二是上下文窗口里那一批自己的话被当成「我平时就这么说话」的样本，一旦平了就自己跟自己学。
 *
 * 设计约束（都来自本机 941 条真实发言的校准，见 PROMPT_OPTIMIZATION.md 同日条目）：
 * 1. 每轮生成前的**无状态**守卫，不做后台定时任务：算一次、偏了就修、不偏就不动。
 *    不存「我什么时候修过」，所以没有并发写、崩溃残留、多窗口打架、撤销时机误判。
 * 2. 基线取**这个伙伴自己更早的发言**，不拿人设当尺子：人设写得粗的伙伴本来该有自己的活气，
 *    用设定去卡会逼出「人设朗读机」；「跟自己以前不像」客观可测，也不会冤枉人。
 * 3. 指标全部本地文本统计、零模型调用；且必须**与题材无关**，
 *    只抓「语气词掉了」，会把「她在聊正事」误判成「人变了」。
 *    所以取气泡数、每气泡字数、语气词率、emoji 率、句末标点率，
 *    再加一项「自己的惯用词保留率」（中文二元组，不依赖方言词表，没配口吻的伙伴也能用）。
 * 4. 多指标同向才认，单指标不动；连续多轮成立才算，避免单轮话题跳一下就报。
 * 5. 修法是**给样本不给命令**：从漂移之前那段挑 ta 自己的原话塞回去。
 *    写「请保持性格」会逼出表演腔，还会和「别硬加语气词」那条打架。
 */

const PUNCT = /[\s，,。！？!?…、；;：:~～“”‘’「」『』（）()[\]【】—·]/u;
const PARTICLE = /[吗呢吧啊嘛呀哦咯哈啦噻呗嘿欸嘞哟哪]/gu;
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu;
const PERIOD = /[。！？!?]/gu;

/** 中文二元组：不分词也能拿到「这个人惯用的词」 */
function bigrams(text) {
  const clean = String(text).replace(PUNCT, "");
  const out = new Map();
  for (let i = 0; i + 1 < clean.length; i += 1) {
    const g = clean.slice(i, i + 2);
    if (!/[\u3400-\u9fff]{2}/u.test(g)) continue;
    out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

function median(list) {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  const h = Math.floor(s.length / 2);
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}

/** 一条发言的形状。空文本和纯标记（[表情]/[不回]）不算发言。 */
export function voiceMetrics(row) {
  const key = metricKey(row);
  const cached = key ? METRIC_CACHE.get(key) : null;
  if (cached) return cached;
  const text = typeof row?.text === "string" ? row.text.trim() : "";
  const bubbles = Array.isArray(row?.bubbles) && row.bubbles.length
    ? row.bubbles
    : text.split("\n").filter(Boolean);
  const chars = text.length || 1;
  const metrics = {
    chars,
    bubbles: bubbles.length,
    perBubble: text.length / Math.max(1, bubbles.length),
    particle: (100 * (text.match(PARTICLE) || []).length) / chars,
    emoji: (100 * (text.match(EMOJI) || []).length) / chars,
    period: (100 * (text.match(PERIOD) || []).length) / chars,
    grams: bigrams(text),
    // 冷却按时间算，得知道这一条是什么时候说的（不是所有入口都带）。
    at: typeof row?.at === "string" ? row.at : null,
  };
  METRIC_CACHE.set(key, metrics);
  if (METRIC_CACHE.size > METRIC_CACHE_MAX) {
    // 只清最旧那批：能算出的就那些，没必要做精细淘汰
    for (const k of METRIC_CACHE.keys()) {
      METRIC_CACHE.delete(k);
      if (METRIC_CACHE.size <= METRIC_CACHE_MAX * 0.75) break;
    }
  }
  return metrics;
}

/** 能当样本/基线用的话：伙伴自己说的、不是纯标记。 */
export function usableAssistantRows(messages) {
  return (Array.isArray(messages) ? messages : []).filter((row) => row
    && row.role === "assistant"
    && typeof row.text === "string"
    && row.text.trim()
    && !/^\[(表情|不回)\]/.test(row.text.trim()));
}

const KEYS = ["bubbles", "perBubble", "particle", "emoji", "period"];
// 同一条消息的指标算一次就够；每轮重算 1900 条二元组要一百多毫秒，不能挂在回复路径上。
// 用「消息 id / 文本指纹」做键：每轮从账本重读会造出新对象，WeakMap 接不住。
const METRIC_CACHE = new Map();
const METRIC_CACHE_MAX = 4000;
const metricKey = (row) => (typeof row?.id === "string" && row.id)
  || `${String(row?.text ?? "").length}:${String(row?.text ?? "").slice(0, 24)}`;
// 「口吻流失」只算这两项下降：语气词没了、自己的惯用词没了。
// 句子变长、气泡变多、emoji 变多都不单独算漂移：那些可以是成长，不是变冷。
const DECAY_KEYS = new Set(["particle", "ownVocab"]);

/** 自己的惯用词在最近窗口里还剩多少 */
function ownVocabDeviation(baseRows, recentRows) {
  const baseCount = new Map();
  let baseChars = 0;
  for (const r of baseRows) {
    baseChars += r.chars;
    for (const [g, c] of r.grams) baseCount.set(g, (baseCount.get(g) ?? 0) + c);
  }
  if (!baseChars) return null;
  const top = [...baseCount.entries()].filter(([, c]) => c >= 4).sort((a, b) => b[1] - a[1]).slice(0, 30);
  if (top.length < 8) return null;
  const topSet = new Set(top.map(([g]) => g));
  const baseRate = (100 * top.reduce((a, [, c]) => a + c, 0)) / baseChars;
  if (baseRate < 0.3) return null;
  let recentChars = 0;
  let recentHits = 0;
  for (const r of recentRows) {
    recentChars += r.chars;
    for (const [g, c] of r.grams) if (topSet.has(g)) recentHits += c;
  }
  if (!recentChars) return null;
  return (100 * recentHits) / recentChars / baseRate - 1;
}

export const DRIFT_DEFAULTS = Object.freeze({
  skipRecent: 40,
  baselineBack: 200,
  recent: 12,
  ratio: 0.5,
  need: 3,
  minBaseline: 40,
  // 单一指标塔得够狠（语气词/惯用词掉了一半以上）也可以单独成立：
  // 实测「语气词 -87%」这种局面，其他项可能刚好在阀下，但人耳已经听出来了。
  strongRatio: 0.8,
  // 修一次之后隔几轮再修：无状态，靠序号算，不存账
  repairEvery: 4,
  /**
   * 点名的冷却（2026-12-04）：一天最多一次。
   *
   * 原来按轮数隔四轮给一次，真实账本 1859 条回放下来点了 112 次，
   * 那已经不是提醒，是常驻一段话，又贵又假。现在从历史里推：
   * 漂移段里上一个注入点距今不足一天就不再点，仍然不存账。
   */
  cooldownMs: 24 * 60 * 60 * 1000,
  /** 回流找注入点时最多看多久以前：48 小时足够覆盖上一个冷却周期。 */
  cooldownLookbackMs: 48 * 60 * 60 * 1000,
  /** 最多往回看多少条：挡一下极端密集的历史，别在回复路径上飜。 */
  cooldownBackLimit: 80,
});

/**
 * 判这一轮该不该修口吻。
 * @returns {{drifted:boolean, inject:boolean, signals:string[], startIndex:number, assistantCount:number, reason?:string}}
 */
export function detectVoiceDrift(messages, options = {}) {
  const opts = { ...DRIFT_DEFAULTS, ...options };
  const rows = usableAssistantRows(messages).map(voiceMetrics);
  const total = rows.length;
  if (total < opts.minBaseline + opts.recent) {
    return { drifted: false, inject: false, signals: [], startIndex: total - 1, assistantCount: total, reason: "insufficient" };
  }
  const base = rows.slice(Math.max(0, total - opts.baselineBack), total - opts.skipRecent);
  if (base.length < opts.minBaseline) {
    return { drifted: false, inject: false, signals: [], startIndex: total - 1, assistantCount: total, reason: "insufficient" };
  }
  const recent = rows.slice(total - opts.recent);

  // 基线只算一次：回溯时窗口只往前挪十几条，没必重算整段历史的中位数
  // （重算是每轮多花一百多毫秒的主因）。
  const baseRows = rows.slice(0, total - opts.skipRecent);
  const baseMedian = new Map();
  for (const key of KEYS) baseMedian.set(key, median(baseRows.map((r) => r[key])));
  const judge = (recentRows, { skipVocab = false } = {}) => {
    const hits = [];
    for (const key of KEYS) {
      const b = baseMedian.get(key);
      // 基线接近 0 的指标（比如 emoji）不做比例判定，会无限放大
      if (b < 0.15) continue;
      const n = median(recentRows.map((r) => r[key]));
      const dev = (n - b) / b;
      if (Math.abs(dev) >= opts.ratio) hits.push({ key, dev });
    }
    const vocab = skipVocab ? null : ownVocabDeviation(baseRows, recentRows);
    if (vocab !== null && vocab <= -opts.ratio) hits.push({ key: "ownVocab", dev: vocab });
    if (hits.length < opts.need) {
      // 不够项数，但有一项流失型塌得很狠，也算：怕只盯一个维度时漏报。
      const strong = hits.some((h) => DECAY_KEYS.has(h.key) && h.dev <= -opts.strongRatio);
      if (!strong) return null;
    }
    // 至少得有一项是「流失」型（语气词/惯用词掉了）；纯变长变多不算变冷。
    if (!hits.some((h) => DECAY_KEYS.has(h.key) && h.dev < 0)) return null;
    return {
      signals: hits.map((h) => `${h.dev > 0 ? "+" : ""}${Math.round(h.dev * 100)}% ${h.key}`),
      // 语气词/惯用词这种流失型炋过半，就是人耳一听就不像的那一类的（2026-12-02：
      // 她那条回复语气词掉了 83%，守卫记到了却没提醒，因为还不到四轮节奏）。
      strong: hits.some((h) => DECAY_KEYS.has(h.key) && h.dev <= -opts.strongRatio),
    };
  };

  const recentAt = (i) => rows.slice(Math.max(0, i - opts.recent + 1), i + 1);

  const current = judge(recentAt(total - 1));
  if (!current) {
    return { drifted: false, inject: false, signals: [], startIndex: total - 1, assistantCount: total };
  }
  // 往回找这段漂移是第几条开始的：修口吻要拿漂移之前那段当样本。
  // 回溯不算二元组：那一步每轮多花百来毫秒，而起点只需要大概。
  let startIndex = total - 1;
  for (let back = 1; back <= 30 && startIndex > opts.skipRecent; back += 1) {
    if (!judge(recentAt(total - 1 - back), { skipVocab: true })) break;
    startIndex = total - 1 - back;
  }
  const rounds = total - 1 - startIndex;
  /**
   * 段内哪些轮算“点名”，从历史逐条复算出来，一行账也不存。
   * 规则就一条：成立就点，点完冷却一天。
   * 消息没有时间戳（测试夹具、导入的旧数据）时返回 null，退回按轮数的老节奇。
   */
  const injectionPoints = () => {
    const nowAt = Date.parse(String(rows[total - 1]?.at ?? ""));
    if (!Number.isFinite(nowAt)) return null;
    const gap = opts.cooldownMs;
    // 回看到冷却周期之前一点就够：再早的注入点影响不了今天。
    // 段外也要往回看：上一段漂移如果在同一天里点过，这一段的开头就该安静。
    let from = total - 1;
    while (from > 0 && total - from <= opts.cooldownBackLimit) {
      const at = Date.parse(String(rows[from - 1]?.at ?? ""));
      if (!Number.isFinite(at) || nowAt - at > opts.cooldownLookbackMs) break;
      from -= 1;
    }
    const points = [];
    let lastAt = null;
    for (let i = from; i < total; i += 1) {
      const at = Date.parse(String(rows[i]?.at ?? ""));
      if (!Number.isFinite(at)) return null;
      if (!judge(recentAt(i), { skipVocab: true })) continue;
      if (lastAt === null || at - lastAt >= gap) {
        points.push(i);
        lastAt = at;
      }
    }
    return points;
  };
  const points = injectionPoints();
  return {
    drifted: true,
    // 当下这一条本身是不是一个注入点：最后那个点落在最新一条上才算。
    inject: points
      ? points.length > 0 && points[points.length - 1] === total - 1
      : rounds % (current.strong ? 2 : opts.repairEvery) === 0,
    signals: current.signals,
    startIndex,
    assistantCount: total,
  };
}

/**
 * 关系自辩/算账的重复信号（2026-12-02）
 *
 * 跟形状漂移是两回事：形状问的是「像不像自己」，这里问的是「ta 是不是在给自己辩」。
 * 只看 ta 自己话里的关系自辩——否认冷落过对方、或者在关系抱怨里给对方反算一笔。
 * 事实归属纠错（「这句是你说的吧」）和普通互损不算；
 * 「倒打一耙」「认一半」这类词单独落在非关系句里也不算，必须和关系词同句。
 *
 * 规则很窄，宁可漏报：
 * 1. 只数对话里 ta 自己说的话：主动开口、动作、表情包、撤回过的不算（那是另一条路）。
 * 2. 引号里、链接里、方括号里的内容先剥掉：那是引用的东西，不是 ta 现在的说法。
 * 3. 一句里同时要有关系词和自辩/反算才算命中，两个得在同一句里。
 * 4. 窗口 12 条、至少 2 条命中才算；单条不管，也不预测第一条。
 * 5. 节奏跟形状守卫一致：第一次命中就注入，之后每四轮再来一次；无状态，不写账本。
 */

// 关系词：这句话说的是两个人之间这件事。
const RELATION_TOPIC = /(冷落|冷淡|冷漠|不理我|不理你|忽略我|忽略你|敷衍我|敷衍你|不关心我|不在乎我|心里没我|没把我当|不当回事|生分|疏远|变淡|亲近|我们之间|我们俩|咱俩|关系|区别对待|偏心|晾我|晾你|没回我|没回你|主动找(我|你)|主动给(我|你)|吸引力|感情|在乎我|在乎你|想你|想我)/u;

// 自辩/反算/算账：ta 在给自己开脱，或者把账反着算回对方头上。
const RELATION_DEFENSE = /(认一半|认不全|认这一句|认这句|不认(?!得)(全|这|那|啥)?|不接|不背|不摘|倒打一耙|反咬|这叫.{0,8}的话|哪有.{0,12}(的人|的|回事)|变淡啥|冷淡啥|冷漠啥|任你(颠倒|扣|说|讲)|凭什么(说|怪|讲|数|算)|你也没|你还不(是|也)|你先(不|没)|你还好意思|你也一样|你不也|怎么又(算|怪|赖|变成)我|算账|记账|清账|扯平|抵了|谁欠谁|欠你的|还你|一笔一笔|折算|平摊|斤斤计较|几成|打个分|我哪次|我什么时候|我从来没|我可没|我哪有什么|我有啥|不是我说的|明明是我)/u;

// 直接否认冷落本身已同时含关系与自辩，不要求句内再补一句反算。
const DIRECT_RELATION_DENIAL = /(?:^|[，,、\s])我(?:可|又|也|本来)?(?:就)?没(?:有)?(?:不理你|冷落(?:过)?你|晾(?:着|过)?你|忽略(?:过)?你)/u;

/** 引用的、链接的、括号包着的，都不是 ta 现在的说法，先剥掉。 */
function stripCited(text) {
  return String(text ?? "")
    .replace(/https?:\/\/\S+/gu, " ")
    .replace(/\[[^\]]*\]\([^)]*\)/gu, " ")
    .replace(/【[^】]*】/gu, " ")
    .replace(/「[^」]*」/gu, " ")
    .replace(/『[^』]*』/gu, " ")
    .replace(/“[^”]*”/gu, " ")
    .replace(/"[^"]*"/gu, " ")
    .replace(/^[ \t]*>[^\n]*$/gmu, " ");
}

/** 一句里同时有关系词和自辩/反算，才算一次关系自辩。 */
export function isRelationDefense(text) {
  const body = stripCited(text);
  if (!body.trim()) return false;
  for (const sentence of body.split(/[。！？!?；;\n]+/u)) {
    if (!sentence.trim()) continue;
    if (DIRECT_RELATION_DENIAL.test(sentence) || (RELATION_TOPIC.test(sentence) && RELATION_DEFENSE.test(sentence))) return true;
  }
  return false;
}

/** 对话里 ta 自己说的话：主动开口、动作、表情包、撤回过的都不算。 */
function conversationalAssistantRows(messages) {
  return (Array.isArray(messages) ? messages : []).filter((row) => row
    && row.role === "assistant"
    && typeof row.text === "string"
    && row.text.trim()
    && !/^\[(表情|不回)\]/u.test(row.text.trim())
    && !row.proactive
    && row.kind !== "action"
    && row.kind !== "poke"
    && !row.recalled);
}

export const RELATION_DEFAULTS = Object.freeze({
  window: 12,
  need: 2,
  // 跟形状守卫同一个节奏：第一次命中就注入，之后每四轮再来一次。
  repairEvery: 4,
});

/**
 * 判近期有没有反复出现关系自辩/算账。
 * @returns {{detected:boolean, inject:boolean, count:number, signals:string[], startIndex:number, assistantCount:number}}
 */
export function detectRelationDefense(messages, options = {}) {
  const opts = { ...RELATION_DEFAULTS, ...options };
  const rows = conversationalAssistantRows(messages);
  const recent = rows.slice(-opts.window);
  const hits = [];
  recent.forEach((row, index) => {
    if (isRelationDefense(row.text)) hits.push(index);
  });
  if (hits.length < opts.need) {
    return { detected: false, inject: false, count: hits.length, signals: [], startIndex: rows.length - 1, assistantCount: rows.length };
  }
  // 起点取最新那条命中的位置：命中之后过了几轮，决定这一轮要不要给回正提示。
  const startIndex = rows.length - recent.length + hits[hits.length - 1];
  const rounds = rows.length - 1 - startIndex;
  return {
    detected: true,
    inject: rounds % opts.repairEvery === 0,
    count: hits.length,
    signals: [`relation-defense x${hits.length}`],
    startIndex,
    assistantCount: rows.length,
  };
}