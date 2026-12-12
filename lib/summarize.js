/**
 * 摘要生成：把滚出窗口的对话、一整天、还有"我认识的她"交给便宜模型整理。
 *
 * 纯函数（拼 prompt、洗结果）跟调用分开：`runSummary(ask, spec)` 里的 `ask` 是注入的，
 * 测试可以塞一个假的，不碰网络也不碰宿主。
 *
 * 两条硬规矩（2026-12-02）：
 *   ① 短而且完整：洗完还超上限就算这一次没写成——不硬截一刀落进账里，也不推整理水位，
 *      旧稿原样留着，等现有退避过去再来一次。不额外加一次重写调用。
 *   ② 输入有总字符预算：装不下时各有各的讲究，绝不越界（见 fitSummaryLines）。
 */

import { dayLabel } from "./days.js";
import { messageSpeech } from "./call-record.js";

/** 洗完之后的硬上限：超了判失败，不截断。 */
export const SUMMARY_LIMITS = { segment: 240, daily: 300, profile: 900 };

/** 摘要输入的总字符预算（上下文前缀、旧画像也算在里面）。 */
export const INPUT_BUDGETS = { segment: 4000, daily: 6000, profile: 6000 };

/** 一条长消息掐头去尾时留的记号。 */
const ELISION = "\n［中段省略］\n";

/** 取样时留下的记号：告诉模型这一份是抽出来的，不是全部。 */
const SAMPLE_MARK = "［中间有些话没放进来］";

/** 每条至少给这么些字，才算「有覆盖」；给不了就得取样。 */
const MIN_LINE_CHARS = 40;

const COMMON_RULES = [
  "写的时候用「我」指代我自己，「你」指代对方。",
  "只写事实和情绪走向，不评价、不总结人生道理、不用书面腔。",
  "不复述每一句，不列条目，不写标题，不写「总结」「摘要」这类前缀。",
  "保留具体的物、人、事、时间（她说过的名字、正在做的东西、答应过的事）。",
  "写完整：宁可少写一句，也不要留半句话、也不要为省字把关键的事漏掉。",
  "宁短勿长。",
].join("\n");

export const SEGMENT_SYSTEM = [
  "你在帮一个聊天应用整理记忆。下面是一段较早的对话，它马上要滚出最近的上下文了。",
  "把它压成一两句话，留到以后还能想得起来。不要超过二百字。",
  COMMON_RULES,
].join("\n");

export const DAILY_SYSTEM = [
  "你在帮一个聊天应用记一天的账。下面是这一天里两个人聊过的内容。",
  "写成一两句话的日账：今天聊了什么、对方是什么状态。像在日记本上补一笔，不像汇报。不要超过三百字。",
  COMMON_RULES,
].join("\n");

export const PROFILE_SYSTEM = [
  "你在维护一份「我认识的她」的小档案，写给当前伙伴自己看，以后每次说话前都会读一遍。",
  "当前档案所属伙伴的名字会在材料中明确标出；档案里的「我」只能指当前伙伴，不能指用户。",
  "材料可能有两份：一份是主对话框那边一直记着的「关于用户的事」（语气像资料卡），一份是用户和当前伙伴在这边聊出来的近况。",
  "把新信息并进旧档案，输出**更新后的完整档案**。有当前伙伴已经保留的记忆判断时延续该判断，不因用户最近一句不同说法就偷偷改成另一个版本；没有相关判断时才按明确的新信息更新。",
  "只写稳定的关系信息：用户怎么称呼当前伙伴、用户的习惯与偏好、你们之间已经形成的梗与约定。用户最近在忙什么只在确实会影响后续聊天时保留。",
  "档案是描述性的认识，不是相处守则：写你们之间发生过什么、对方是谁。不要因为对方今天的状态或一次反馈就补写「以后都……」「每次都……」这种长期相处规则。",
  "已经确立的长期相处规则由另一本独立的规则账记着，别在这里新造；也不要把对方最近在忙的事当成长期的事写进来。",
  "不要写一次性的聊天内容，不要写日期流水，不要写「今天用户说了」，不要记录当前伙伴的口头禅、自称、动作文案或表达模板。",
  "材料里如果有伙伴自己发出去、之后没有用户发言的话（对方没接住的那种），那只能当成伙伴自己在琢磨的事；不要写成你们共同在聊的话题，也不要写成「用户还没定」「用户还没回」这类关系事实。",
  "把‘小花怎么说话’、‘小花常用什么句式’这类表达风格排除；档案只记录你们之间发生过什么和用户是谁。",
  "资料卡里的东西别照抄，用当前伙伴认识用户之后的语气写；现在这份档案本身的口吻是对的，尽量保留，别重写句子。",
  "主客别写反：用户说「我叫……」时，那是用户在说自己；用户说「我叫你……」时，是用户给当前伙伴起称呼。只有明确说当前伙伴叫什么，才能写当前伙伴的名字或昵称。",
  "控制在四百字以内，宁缺勿滥。",
  COMMON_RULES,
].join("\n");

/** 一条太长时掐头去尾：两头留着，中间让开。 */
export function elideMiddle(text, cap) {
  const value = String(text ?? "");
  const limit = Math.max(1, Math.floor(Number(cap) || 0));
  if (value.length <= limit) return value;
  if (limit <= ELISION.length) return value.slice(0, limit);
  const room = limit - ELISION.length;
  const head = Math.ceil(room / 2);
  return value.slice(0, head) + ELISION + value.slice(value.length - (room - head));
}

/** 掐掉尾巴：给旧档案、资料卡这类整块文字封顶。 */
function capText(text, max) {
  const value = String(text ?? "").trim();
  if (value.length <= max) return value;
  return elideMiddle(value, max).trim();
}

/** 一条消息一行，说话人标真名（与旧的 renderForSummary 同一个格式）。 */
function unitsOf(rows, userName = "对方", partnerName = "我") {
  const list = Array.isArray(rows) ? rows : [];
  const user = String(userName ?? "对方").trim() || "对方";
  const partner = String(partnerName ?? "我").trim() || "我";
  return list
    .map((row) => ({ row, line: `${row?.role === "user" ? user : partner}：${messageSpeech(row, { userName: user, partnerName: partner }).trim()}` }))
    .filter((unit) => unit.line.length > 2);
}

/** 只要那一行行的话。 */
export function summaryUnits(batch, userName = "对方", partnerName = "我") {
  return unitsOf(batch, userName, partnerName).map((unit) => unit.line);
}

/**
 * 给长期提取那份请求用的裁后副本：一条百万字的话不能把取证请求撑爆。
 *
 * 这只是请求里的副本；逐字证据不认它——校验仍旧拿原件（省略记号不在原件里，
 * 拿来当证据一定对不上）。原件只留在本地，不进请求。
 */
export function boundMaterialRows(rows, { perMessageMax = 1200, userName = "对方", partnerName = "我" } = {}) {
  return (Array.isArray(rows) ? rows : []).map((row) => {
    // 通话记录要连原话一起递上去，否则长期提取只看到一句时长（2026-12-12）。
    const text = messageSpeech(row, { userName, partnerName });
    if (text.length <= perMessageMax) return text === String(row?.text ?? "") ? row : { ...row, text };
    return { ...row, text: elideMiddle(text, perMessageMax) };
  });
}

/** 每一行占的字（含换行）。 */
function lineChars(lines) {
  return lines.reduce((sum, line) => sum + line.length + 1, 0);
}

/** 还超就砍最长的那几条：短的整句留着，长的先让一步。 */
function squeeze(lines, room) {
  const current = [...lines];
  let chars = lineChars(current);
  while (chars > room && current.length) {
    let index = 0;
    for (let i = 1; i < current.length; i += 1) if (current[i].length > current[index].length) index = i;
    const excess = chars - room;
    const target = Math.max(1, current[index].length - excess);
    if (target >= current[index].length) break;
    current[index] = elideMiddle(current[index], target);
    chars = lineChars(current);
  }
  return current;
}

/** 取 k 个下标：首尾必选，中间按时间均匀铺开。 */
function pickEvenly(count, k) {
  if (count <= 0) return [];
  if (k >= count) return Array.from({ length: count }, (_, index) => index);
  if (k <= 1) return [0];
  const picked = new Set([0, count - 1]);
  for (let i = 1; i < k - 1; i += 1) picked.add(Math.round((i * (count - 1)) / (k - 1)));
  return [...picked].sort((a, b) => a - b);
}

/**
 * 把一批消息装进字符预算。两种装法，绝不越界：
 *
 *   prefix（滚动段）：从最老的一条开始装完整的消息，装不下的那些留在队里等下一趟。
 *     水位只推进到真正覆盖到的那一条——没被看到的消息不会因为水位推过去就再没有机会。
 *   sample（日账、画像）：整段时间都要有份。按时间均匀取样，首尾必选，
 *     留短完整句，实在太长的才掐头去尾，并在中间留个记号说清这一份是抽出来的。
 *
 * @param units {{row: object, line: string}[]}
 * @returns {{text: string, lines: string[], messages: object[], covered: number, sampled: boolean, elided: number}}
 */
export function fitSummaryLines(units, budget, { perLineMax = 1200, mode = "sample" } = {}) {
  const rows = Array.isArray(units) ? units : [];
  const room = Math.max(0, Math.floor(Number(budget) || 0));
  const count = rows.length;
  const capped = rows.map((unit) => elideMiddle(unit.line, perLineMax));
  /** 被掐过头尾的行数（相对原文变了就是掐过）。 */
  const elidedIn = (lines, indexes) => lines.reduce((sum, line, position) => {
    const index = indexes[position];
    return sum + (index === undefined || line !== rows[index].line ? 1 : 0);
  }, 0);
  const finish = (lines, indexes, sampled) => ({
    text: lines.join("\n"),
    lines,
    messages: indexes.map((index) => rows[index].row),
    covered: indexes.length,
    sampled,
    elided: elidedIn(lines, indexes),
  });
  if (!count) return finish([], [], false);
  if (lineChars(capped) <= room) {
    const indexes = rows.map((_, index) => index);
    return finish(capped, indexes, false);
  }
  if (mode === "prefix") {
    // 整段消息往前装；装不下的留给下一趟。
    const kept = [];
    let used = 0;
    for (let index = 0; index < count; index += 1) {
      const line = capped[index];
      const cost = line.length + 1;
      if (used + cost > room) {
        if (!kept.length) {
          // 连一条都放不下：把这一条掐头去尾塞进去，后面的等下一趟。
          kept.push({ index, line: elideMiddle(rows[index].line, Math.max(1, room - 1)) });
        }
        break;
      }
      kept.push({ index, line });
      used += cost;
    }
    const indexes = kept.map((row) => row.index);
    return finish(kept.map((row) => row.line), indexes, false);
  }
  // sample：先看每条能不能都给到有意义的最低覆盖。
  const share = Math.floor((room - count) / count);
  if (share >= MIN_LINE_CHARS) {
    const indexes = rows.map((_, index) => index);
    return finish(squeeze(capped, room), indexes, false);
  }
  // 给不了：均匀取样，首尾必选，留短完整句，中间留个记号。
  const markCost = SAMPLE_MARK.length + 1;
  const usable = Math.max(0, room - markCost);
  const k = Math.max(2, Math.min(count, Math.floor(usable / (MIN_LINE_CHARS + 1))));
  const indexes = pickEvenly(count, k);
  const perLine = Math.max(MIN_LINE_CHARS, Math.floor((usable - indexes.length) / indexes.length));
  const lines = squeeze(indexes.map((index) => elideMiddle(capped[index], perLine)), usable);
  lines.splice(Math.floor(lines.length / 2), 0, SAMPLE_MARK);
  return finish(lines, indexes, true);
}

/**
 * 拼一份有总上限的输入：上下文前缀和原文一起算在预算里。
 * 前缀自己先封顶（旧画像、资料卡、记忆判断），免得前缀把原文挤没了。
 */
function buildInput(kind, prefix, rows, { mode = "sample", userName = "对方", partnerName = "我" } = {}) {
  const budget = INPUT_BUDGETS[kind] ?? INPUT_BUDGETS.segment;
  const head = String(prefix ?? "");
  const room = Math.max(0, budget - head.length - 1);
  const units = unitsOf(rows, userName, partnerName);
  const fitted = fitSummaryLines(units, room, { mode });
  const text = fitted.text ? `${head}\n${fitted.text}` : head;
  return {
    text,
    messages: fitted.messages,
    stats: {
      kind,
      budget,
      inputChars: text.length,
      messages: units.length,
      covered: fitted.covered,
      sampled: fitted.sampled,
      elided: fitted.elided,
    },
  };
}

/**
 * 洗掉模型爱加的壳：前缀标签、引号、markdown 装饰。
 *
 * 这里不再截断：洗完还超上限是"这次写得太多"，交给上层判失败，
 * 硬截一刀切下去会拿半截的稿子顶掉原来那份（宁可这次没写成，旧稿还留着）。
 */
export function cleanSummary(text, kind = "segment") {
  let out = String(text ?? "").trim();
  if (!out) return "";
  // 去掉「摘要：」「日账：」这类前缀
  out = out.replace(/^(摘要|总结|日账|档案|记录|更新后的(完整)?档案)\s*[:：]\s*/u, "");
  // 去掉整段被引号或代码块包住的情况
  out = out.replace(/^```[\s\S]*?\n([\s\S]*?)```$/u, "$1");
  out = out.replace(/^[「『"“]([\s\S]*)[」』"”]$/u, "$1");
  // markdown 装饰
  out = out.replace(/^\s*[-*•]\s+/gmu, "").replace(/^\s*#{1,6}\s+/gmu, "");
  out = out.replace(/\*\*/g, "");
  // 折行压成一行（日账和摘要都是短语，不该带换行；档案允许分段）
  out = kind === "profile" ? out.replace(/\n{3,}/g, "\n\n") : out.replace(/\s*\n+\s*/g, " ");
  out = out.replace(/[ \t]{2,}/g, " ").trim();
  return out;
}

/** 短到没有信息量就当没写出来，别往账上记。 */
export function isUsableSummary(text, kind = "segment") {
  const out = String(text ?? "").trim();
  if (!out) return false;
  if (kind === "profile") return out.length >= 8;
  return out.length >= 6;
}

export function segmentSpec(batch, userName = "她") {
  const built = buildInput("segment", "对话内容：", batch, { mode: "prefix", userName });
  return { kind: "segment", systemPrompt: SEGMENT_SYSTEM, userText: built.text, messages: built.messages, stats: built.stats };
}

export function dailySpec(messages, day, userName = "她") {
  const built = buildInput("daily", `${dayLabel(day)}这一天：`, messages, { mode: "sample", userName });
  return { kind: "daily", systemPrompt: DAILY_SYSTEM, userText: built.text, messages: built.messages, stats: built.stats };
}

/**
 * 删了消息之后的那一天：在旧账本上划掉几句，不重写全篇（2026-12-06）。
 *
 * 以前重建走 dailySpec，从剩下的消息从头写一遍：实机看得到的是措辞全变、细节不一定还在。
 * 她问的是「能不能只影响删的那几条」。所以这里把旧账当底稿，只告诉她哪些消息被删了。
 */
const DAILY_REVISE_SYSTEM = [
  "你要修订一份当天的日记。",
  "手里有：原来那一篇、刚刚被删掉的几条消息。",
  "只做一件事：把原来那篇里由这几条消息带出来的内容划掉。其余句子一字不改，不调顺序、不润色、不压缩、不补写。",
  "整段都是它们带出来的，就删到看不出原文为止；实在接不上，才允许用剩下的内容补最短的过渡。",
  "只输出修订后的日记正文，不要解释。",
].join("\n");

export function dailyRevisionSpec({ day, priorText = "", removedTexts = [], messages = [], userName = "她" } = {}) {
  const prior = capText(String(priorText ?? ""), 2000);
  const removed = (Array.isArray(removedTexts) ? removedTexts : [])
    .map((text) => String(text ?? "").trim()).filter(Boolean).slice(0, 16)
    .map((text) => `- ${capText(text, 200)}`);
  const remaining = buildInput("daily", `${dayLabel(day)}这一天剩下的对话：`, messages, { mode: "sample", userName });
  const blocks = [
    `原来那篇日账：\n${prior}`,
    removed.length ? `刚被删掉的消息（它们不该再出现在日账里）：\n${removed.join("\n")}` : "刚被删掉的消息：（无文本）",
    "",
    "下面是这一天剩下的对话，只拿来核对，不要据此重写：",
  ];
  return {
    kind: "daily",
    systemPrompt: DAILY_REVISE_SYSTEM,
    userText: `${blocks.join("\n")}\n${remaining.text}`,
    messages: remaining.messages,
    stats: remaining.stats,
  };
}

export function profileSpec(profileText, recentMessages, userName = "她", factsText = "", partnerName = "当前伙伴", judgmentText = "") {
  const old = capText(profileText, SUMMARY_LIMITS.profile);
  const facts = capText(factsText, 1200);
  const judgment = capText(judgmentText, 600);
  const user = String(userName ?? "她").trim() || "她";
  const partner = String(partnerName ?? "当前伙伴").trim() || "当前伙伴";
  const recent = Array.isArray(recentMessages) ? recentMessages : [];
  const blocks = [
    `当前伙伴：${partner}`,
    `用户：${user}`,
    "档案中的「我」只能指当前伙伴，「用户」只能指用户。",
    old ? `现在的档案：\n${old}` : "现在的档案：（空，这是第一版）",
  ];
  if (facts) blocks.push(`主对话框那边一直记着的「关于${user}的事」：\n${facts}`);
  if (judgment) blocks.push(`当前伙伴自己已经保留的记忆判断（只延续，不重新裁决；不抄进关系档案）：\n${judgment}`);
  const prefix = [...blocks, "", recent.length ? "最近在茶话会里聊过的：" : "最近在茶话会里还没怎么聊过。"].join("\n");
  const built = buildInput("profile", prefix, recent, { mode: "sample", userName: user, partnerName: partner });
  return { kind: "profile", systemPrompt: PROFILE_SYSTEM, userText: built.text, messages: built.messages, stats: built.stats };
}

/** 防止模型把用户的自称落成当前伙伴的身份事实。 */
export function isProfileIdentitySafe(text, partnerName = "") {
  const value = String(text ?? "");
  const partner = String(partnerName ?? "").trim();
  if (!value.trim() || !partner) return true;
  // 只拦“当前伙伴在自称别的名字”，不拦“她叫我小花”这类用户给伙伴起称呼。
  const selfName = /(?:^|[。！？!?\n])\s*(?:我|本人)\s*(?:的名字)?\s*(?:叫|名叫|名字是|名字叫|是|就是)\s*[「『“"]?([^，。！？!?\s「」『』“”：:]{1,12})/gu;
  for (const match of value.matchAll(selfName)) {
    if (match[1] && match[1] !== partner) return false;
  }
  return true;
}

/**
 * 交给模型跑一次。
 * @param ask (systemPrompt: string, userText: string, maxTokens: number) => Promise<string>
 */
export async function runSummary(ask, spec) {
  if (!spec) return { ok: false, reason: "no-spec" };
  const budget = spec.kind === "profile" ? 500 : 200;
  try {
    const raw = await ask(spec.systemPrompt, spec.userText, budget);
    const text = cleanSummary(raw, spec.kind);
    if (!isUsableSummary(text, spec.kind)) {
      return { ok: false, reason: "too-short", raw: String(raw ?? "").slice(0, 200) };
    }
    const limit = SUMMARY_LIMITS[spec.kind] ?? SUMMARY_LIMITS.segment;
    if (text.length > limit) {
      // 超上限就是这次没写成：上层不落库、不推水位，旧稿留着。
      return { ok: false, reason: "too-long", length: text.length, limit };
    }
    return { ok: true, text };
  } catch (error) {
    // provider 明说被长度截断的：不是模型的错，也不是稿子，不落库。
    if (error?.code === "MEMORY_TRUNCATED") {
      return { ok: false, reason: "truncated", error: error?.message ?? String(error) };
    }
    // 缺模型不是模型的错：后台安静停着，不写也不推水位。
    if (error?.code === "MEMORY_NO_MODEL") {
      return { ok: false, reason: "no-model", error: error?.message ?? String(error) };
    }
    return { ok: false, reason: "threw", error: error?.message ?? String(error) };
  }
}
