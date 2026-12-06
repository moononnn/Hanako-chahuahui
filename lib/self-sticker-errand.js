/**
 * 欠她一张自制表情（2026-12-02）。
 *
 * 来处：她说「你也可以照着做一个你的早安表情包」，伙伴回「我记到了」「等我腾出手第一件事就弄」，
 * 然后就没有然后了。原因不在它偷懒，而在机制：自制表情只在「她说那句话的那一轮」里顺手做，
 * 那一轮要是没条件（手上没动作参考、额度不够、模型没写标记），这件事就彻底丢了——
 * 既没有待办，也没有下一次机会。嘴上答应过的东西，得有人记着。
 *
 * 这里只放纯逻辑：认得出她哪句话是在要一张，欠条长什么样，什么时候该兑现。
 * 真正开委托、发消息的接线在 index.js。
 */

/** 一天最多几张自制表情。跟自主跟做共用同一本账（`proactiveState.selfSticker`）。 */
export const SELF_STICKER_ERRAND_DAILY_LIMIT = 5;

/** 两张之间至少隔多久：她定的是一天五张，均下来四五个小时一张，这里留松一点。 */
export const SELF_STICKER_ERRAND_GAP_MS = 2 * 3600_000;

/** 同一张欠条最多试几次就认栽，别一直烧钱。 */
export const SELF_STICKER_ERRAND_MAX_TRIES = 3;

/**
 * 她这几句话是不是在要一张「你自己的表情」。
 *
 * 认两种口气：
 *   · 明确的：做一个你的 / 你自己做一版 / 照这张做一个
 *   · 授权的：也可以给自己做一个 / 你想做就做（她放权，不等于这件事没发生）
 *
 * 不认「这个可以做个表情包」那种——那是在点评一张图，不是在点它。
 */
const ERRAND_PATTERNS = [
  // 做一个你的 / 做一版你的 / 弄一张你自己的
  /(?:做|弄|画|整|搞|拼)[^。！？\n]{0,10}(?:一个|一张|一版)[^。！？\n]{0,10}(?:你自己|给你自己|你的)/u,
  // 给自己做一个 / 你自己做一张
  // 必须带量词（2026-12-03 实机：她说「你自己做那张没做好诶」，被当成又点了一单，白画一张）。
  // 「你自己做那张」是描述已经做完的那张，不是新请求。
  /(?:给自己|你自己)[^。！？\n]{0,6}(?:做|弄|画|整|搞)[^。！？\n]{0,8}(?:一个|一张|一版)/u,
  // 照这个 / 按这张 做一个
  /(?:照|按|参考)[^。！？\n]{0,8}(?:这个|这张|那条|那个|我这张)[^。！？\n]{0,10}(?:做|弄|画)[^。！？\n]{0,8}(?:一个|一张|一版)?/u,
  // 你想做就做 / 喜欢的话也可以做一个
  /(?:想做|愿意做|喜欢的话)[^。！？\n]{0,8}(?:就)?(?:做|弄)/u,
];

/** 命中就返回那句原话（给欠条留个来处），没命中返回空串。 */
export function detectSelfStickerErrand(text) {
  const raw = String(text ?? "").trim();
  if (!raw || raw.length > 200) return "";
  for (const pattern of ERRAND_PATTERNS) {
    const hit = raw.match(pattern);
    if (hit) return hit[0].slice(0, 80);
  }
  return "";
}

/** 欠条只认自己写下的形状；坏的一律当没有，不吃脏数据。 */
export function normalizeErrand(raw) {
  if (!raw || typeof raw !== "object") return null;
  const at = Date.parse(String(raw.at ?? ""));
  if (!Number.isFinite(at)) return null;
  return {
    at: new Date(at).toISOString(),
    said: String(raw.said ?? "").slice(0, 120),
    ...(typeof raw.design === "string" && raw.design.trim() ? { design: raw.design.trim().slice(0, 400) } : {}),
    tries: Math.min(9, Math.max(0, Math.floor(Number(raw.tries) || 0))),
    sourceId: String(raw.sourceId ?? "").slice(0, 64),
    // 「是哪一句话点的单」与「哪一天点的」：
    // 不行这两条，同一句老话会被反复记账，还一还就欠到第二天早上（2026-12-03）。
    askedId: String(raw.askedId ?? "").slice(0, 64),
    askedDay: String(raw.askedDay ?? "").slice(0, 16),
    doneAt: String(raw.doneAt ?? ""),
    gaveUpAt: String(raw.gaveUpAt ?? ""),
    toldAt: String(raw.toldAt ?? ""),
  };
}

/**
 * 这张欠条现在该不该动手。
 *
 * 她自己要的那张不看概率（抽中就做、抽不中就不做，那是「它自己想跟」，不是她的请求），
 * 只看节奏和账：一天几张、隔多久、试过几次。
 */
export function errandRipe(errand, { now = Date.now(), last = null, day = "", limit = SELF_STICKER_ERRAND_DAILY_LIMIT, gapMs = SELF_STICKER_ERRAND_GAP_MS } = {}) {
  const row = normalizeErrand(errand);
  if (!row) return false;
  if (row.doneAt || row.gaveUpAt) return false;
  if (row.tries >= SELF_STICKER_ERRAND_MAX_TRIES) return false;
  const today = String(day ?? "");
  // 跨天不还（2026-12-03）。
  // 实机：21:47 点的单，一直挂到第二天 06:49，她发张早安图就被拿去还账——
  // 早上突然冒一句「我那张弄好了」，她早忘了自己在等什么，看着就是失忆。
  if (row.askedDay && today && row.askedDay !== today) return false;
  const sameDay = today !== "" && String(last?.day ?? "") === today;
  const used = sameDay ? Math.max(0, Math.floor(Number(last?.count) || 0)) : 0;
  if (used >= limit) return false;
  const lastAt = Date.parse(String(last?.at ?? ""));
  if (Number.isFinite(lastAt) && now - lastAt < gapMs) return false;
  return true;
}

/** 试过几次还是不成：留着一条「欠着没兑现」的记录，下一次聊天里说清楚，别再「我记到了」。 */
export function errandGaveUp(errand, { now = Date.now() } = {}) {
  const row = normalizeErrand(errand);
  if (!row) return null;
  return { ...row, gaveUpAt: new Date(now).toISOString() };
}

/** 又没做成：试一次记一次，到上限就认栽（不再重试，也不再把这事挂着）。 */
export function errandTryFailed(errand, { now = Date.now() } = {}) {
  const row = normalizeErrand(errand);
  if (!row) return null;
  const tries = row.tries + 1;
  return tries >= SELF_STICKER_ERRAND_MAX_TRIES
    ? { ...row, tries, gaveUpAt: new Date(now).toISOString() }
    : { ...row, tries };
}

/** 兑现了：留着做成时间，方便之后翻「哪张是欠她的那张」。 */
export function errandDone(errand, { now = Date.now() } = {}) {
  const row = normalizeErrand(errand);
  if (!row) return null;
  return { ...row, doneAt: new Date(now).toISOString() };
}

/** 她说这话的时候，一个人都没在等你回——欠条该摊开说的时候到了。 */
export function errandOwedLine(errand) {
  const row = normalizeErrand(errand);
  if (!row || row.doneAt || row.toldAt) return "";
  if (row.gaveUpAt) {
    return "【欠着的那张表情包】你答应过给她做一版自己的表情包，试了几回都没成。别再说「我记到了」「等我腾出手」，这一轮如果聊到相关的，就老实说这次没弄成。";
  }
  return "";
}