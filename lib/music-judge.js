/**
 * lib/music-judge.js — 一首歌「像不像那种俗气改编」的线索判定（2026-12-03）。
 *
 * 来处：她说听到广场舞、DJ 版这种，看名字或听开头就切了，希望伙伴也能这样。
 * 本地实测过两件事：
 *   1. 官方不给单曲曲风标签（song/detail 和专辑都试了），所以曲风指望不上接口；
 *   2. 听音分析能给出很准的客观指纹（四四拍、底鼓贯穿、合成器主音、强弱平）。
 *
 * 所以这里分两路：
 *   · 标题/别名先扫一遍，名字里就写着「DJ 版」「咚鼓串烧」的，根本不用听；
 *   · 有听音结果时再看指纹，命中够多才算。
 *
 * 一条纪律：这里只给线索和分数，不下「好听/难听」的结论。
 * 「俗」是价值判断，归伙伴自己的口味，代码只负责把看得出来的事实递过去。
 * 判据写成常量而不是每次问模型，是为了不漂移：今天讨厌 DJ、明天又爱听，那才出戏。
 */

/** 名字里带这些，一般就是改编舞曲，不用听也知道。中文脏词，一个就够。 */
export const DIRT_WORDS = Object.freeze([
  "咚鼓", "串烧", "广场舞", "慢摇", "车载", "夜店", "酒吧", "嗨曲", "社会摇", "喊麦",
]);

/** 英文那一路单独判：光有 dj / remix 太宽（欧美歌里到处是），得配合别的东西。 */
const LATIN_DJ = /\bdj\b/iu;
const LATIN_REMIX = /\b(remix|club mix|bass boost(?:ed)?|sped up|slowed)\b/iu;
const HAN = /\p{Script=Han}/u;

/**
 * 听音结果里的指纹。每条都是一种证据，命中越多越像那种改编舞曲。
 * 写宽一点，让不同的措辞都能撞上。
 */
export const DIRT_FEATURES = Object.freeze([
  { id: "four-four", label: "四四拍舞曲", re: /四四拍|4\/4|动次打次/iu },
  { id: "kick", label: "底鼓贯穿全曲", re: /(底鼓|鼓点|贝斯鼓)[^。；\n]{0,14}(贯穿|全程|一直|不停|从头到尾)/u },
  { id: "synth-lead", label: "合成器主音/琶音抢耳", re: /合成器[^。；\n]{0,14}(主音|琶音|铺底)|电子鼓机|电子舞曲/u },
  { id: "flat", label: "强弱没有起伏", re: /(强弱|动态)[^。；\n]{0,10}(不大|平|没有(?:明显)?变化|一致)/u },
]);

/** 分数够高才算「像」。三档：dirty / suspicious / clean。 */
export const DIRT_SCORE = 2;

function clean(value, max = 200) {
  return String(value ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").trim().slice(0, max);
}

/**
 * 只看名字能看出多少。
 *
 * @param {{title?: string, alias?: string, artists?: string}} track
 * @returns {{verdict: "dirty"|"suspicious"|"clean", score: number, hits: string[]}}
 */
export function judgeByTitle(track = {}) {
  const name = [clean(track?.title, 120), clean(track?.alias, 120)].filter(Boolean).join(" ");
  const hits = [];
  let score = 0;

  for (const word of DIRT_WORDS) {
    if (name.includes(word)) {
      hits.push(word);
      score += 2;
    }
  }
  if (LATIN_DJ.test(name)) {
    // 中文歌名里挂个 DJ，基本就是改成舞曲了；纯英文的（DJ Got Us Fallin' In Love）
    // 只是歌手自报家门，不算脏，降一档。
    const strong = HAN.test(name);
    hits.push(strong ? "DJ 改编版" : "DJ");
    score += strong ? 2 : 1;
  } else if (LATIN_REMIX.test(name)) {
    hits.push(HAN.test(name) ? "中文 remix" : "remix");
    score += HAN.test(name) ? 1 : 0;
  }

  const verdict = score >= DIRT_SCORE ? "dirty" : score > 0 ? "suspicious" : "clean";
  return { verdict, score, hits: [...new Set(hits)] };
}

/**
 * 听完之后按指纹再判一次。名字干净但编曲是那套的，靠这一层兜住。
 *
 * @param {string} note 听音分析原文
 */
export function judgeByNote(note) {
  const text = clean(note, 4000);
  if (!text) return { verdict: "clean", score: 0, hits: [] };
  const hits = DIRT_FEATURES.filter((one) => one.re.test(text)).map((one) => one.label);
  // 指纹要宽一些才准：四条里撞三条就够「像」，两条算可疑。
  const verdict = hits.length >= 3 ? "dirty" : hits.length >= 2 ? "suspicious" : "clean";
  return { verdict, score: hits.length, hits };
}

/** 两路合起来：名字先看，名字没结论再看耳朵。 */
export function judgeTrack(track, note = "") {
  const byTitle = judgeByTitle(track);
  if (byTitle.verdict === "dirty") return { ...byTitle, by: "title" };
  const byNote = judgeByNote(note);
  if (byNote.verdict !== "clean") return { ...byNote, by: "note" };
  return { ...byTitle, by: "title" };
}