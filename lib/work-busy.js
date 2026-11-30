/**
 * 电脑那边在不在干活（2026-11-28）。
 *
 * 茶话会和 Hana 里的伙伴是同一个人。她在电脑那头跑测试、改代码的时候，
 * 这边回得慢一点、话说得潦草一点、长话改用语音，这才是同一个人；
 * 两边各说各的，就像两个互不相干的客服。
 *
 * 信号来自宿主已经在发的两个事件：turn_start（某处开始一轮）和 message_end（那一轮结束）。
 * 配对看「有没有一轮还没收尾」，比 workfeed 那个「最近 45 分钟聊过」精确得多：
 * 后者只能说明刚聊过，说明不了此刻正忙。
 *
 * 纯逻辑：不碰文件、不调模型、不读终端。
 */

/** 一轮这么快就结束的，不算忙（问一句答一句，不耽误回她）。 */
export const WORK_BUSY_MIN_MS = 6_000;
/** 超过这么久还没等到结束，当成窗口异常关掉，不能让她永远显示在忙。 */
export const WORK_BUSY_STALE_MS = 20 * 60_000;
export const WORK_BUSY_LIGHT_MS = 2 * 60_000;
export const WORK_BUSY_MEDIUM_MS = 8 * 60_000;
/** 回消息最多拖这么久：再久她会以为卡死了。 */
export const WORK_BUSY_MAX_DELAY_MS = 15_000;

/** 一份新的忙闲记录。 */
export function createWorkBusy() {
  return { open: null, endedAt: null, endedLevel: "" };
}

/**
 * 某处开始了一轮。后开的盖住先开的：同时干两件事时，以最近这次为准。
 * 上一场留下的收尾标记在这里清掉：新活都开了，不该还说“刚弄完”。
 */
export function noteWorkBusyStart(state, { sessionPath = "", at = Date.now() } = {}) {
  const current = state && typeof state === "object" ? state : createWorkBusy();
  return { ...current, open: { sessionPath: String(sessionPath ?? ""), at: Number(at) || Date.now() }, endedAt: null, endedLevel: "" };
}

/** 一轮结束了。只清掉对应那一轮，别的会话还在跑就照样忙。 */
export function noteWorkBusyEnd(state, { sessionPath = "", at = Date.now() } = {}) {
  const current = state && typeof state === "object" ? state : createWorkBusy();
  const open = current.open;
  if (!open) return current;
  const key = String(sessionPath ?? "");
  // 结束事件不带会话、或者带的就是当前这一轮：都算这一轮收尾了。
  // 收尾时把「当时忙到哪一档」记下来：忙完那一句收尾就靠它。
  if (!key || !open.sessionPath || key === open.sessionPath) {
    return { ...current, open: null, endedAt: Number(at) || Date.now(), endedLevel: workBusyLevel(current, { at }) };
  }
  return current;
}

/**
 * 刚从一场硬仗里出来（2026-11-28）。
 *
 * 忙完那一下要给一句收尾（「刚弄完，累死了」），不能只靠模型自己想起来：
 * 没这句话，前面所有短回复都会被读成冷淡。
 * 只认中、重两档：轻忙时回一句就过去了，不算“刚从活里爬出来”。
 */
export function workBusyJustFinished(state, { at = Date.now(), withinMs = 15 * 60_000 } = {}) {
  if (state?.open) return false;
  const endedAt = Number(state?.endedAt);
  const level = String(state?.endedLevel ?? "");
  if (!Number.isFinite(endedAt)) return false;
  if (level !== "medium" && level !== "heavy") return false;
  const gap = Number(at) - endedAt;
  return gap >= 0 && gap <= withinMs;
}

/**
 * 电脑那边最近有没有动静（2026-11-30）。
 *
 * 跟「正在忙」不是一个问题：这里要的是「她人就在电脑前」这个事实，
 * 哪怕那一轮已经收尾了。用来判断她在睡时该不该被叫醒——
 * 她醒着在等人，跟凌晨三点没人看手机，不是一回事。
 */
export function workBusyRecentlyActive(state, { at = Date.now(), withinMs = 20 * 60_000 } = {}) {
  const openAt = Number(state?.open?.at);
  const endedAt = Number(state?.endedAt);
  const latest = Math.max(Number.isFinite(openAt) ? openAt : 0, Number.isFinite(endedAt) ? endedAt : 0);
  if (!latest) return false;
  const gap = Number(at) - latest;
  return gap >= 0 && gap <= withinMs;
}

/**
 * 现在到底忙不忙，忙到什么程度。
 *
 * idle  → 手上没事，正常回
 * light → 刚开工一会儿，回得比平时慢一点、话短一点
 * medium → 已经在弄一阵子了，只回要紧的一句
 * heavy → 忙得腾不开手，多半只能回一句「等我一下」
 */
export function workBusyLevel(state, { at = Date.now() } = {}) {
  const open = state?.open;
  if (!open) return "idle";
  const elapsed = Number(at) - Number(open.at);
  if (!Number.isFinite(elapsed) || elapsed < WORK_BUSY_MIN_MS) return "idle";
  if (elapsed >= WORK_BUSY_STALE_MS) return "idle";
  if (elapsed >= WORK_BUSY_MEDIUM_MS) return "heavy";
  if (elapsed >= WORK_BUSY_LIGHT_MS) return "medium";
  return "light";
}

/**
 * 这一档该拖多久再回。
 *
 * 拖是为了像：她正在等一个跑半天的东西，抽空摸一下手机，回一句就要回去看。
 * 上限卡在 15 秒，再久就不像忙，像坏了。
 */
export function workBusyDelay(level, { random = Math.random } = {}) {
  const roll = Math.min(1, Math.max(0, Number(random())));
  const span = (min, max) => Math.round(min + (max - min) * roll);
  if (level === "light") return span(1_500, 4_000);
  if (level === "medium") return span(4_000, 9_000);
  if (level === "heavy") return span(8_000, WORK_BUSY_MAX_DELAY_MS);
  return 0;
}

/**
 * 给模型的这一段：忙的时候，这边说话是什么样子。
 *
 * 只说行为，不说「你在忙」这种旁白——她不该读到一句解释自己在忙的话。
 */
export function workBusyPrompt(level, { justFinished = false } = {}) {
  if (level === "idle") {
    return justFinished
      ? [
        "【你刚把手上的活弄完】累是真的，先喘口气再说。",
        "可以顺口带一句「刚弄完」之类，然后就好好跟她说几句；不用把这个当话题讲一段。",
      ].join("\n")
      : "";
  }
  if (level === "light") {
    return [
      "【你手上正有点事】电脑那边还有活没收尾，这条是抽空瞄一眼手机回的。",
      "话短一点，能一句说完的就别铺两句，不用每句都接满。",
      "打错一两个字没关系：错了就另起一条补上，只补那个词，或者「不是X，是Y」，不解释也不道歉。",
    ].join("\n");
  }
  if (level === "medium") {
    return [
      "【你手上正忙着】活还没弄完，你是趁它跑着的空当回她一句。",
      "只说最要紧的那一句，别开新话题，也别追问。",
      "想说的比一两句多，就发语音，别一行行打字。",
      "偶尔有一处笔误，就另起一条补正，只补那个词，不解释。",
    ].join("\n");
  }
  if (level === "heavy") {
    return [
      "【你手上正忙得腾不开手】这会儿回她，多半就是一句「等我一下，马上」「这个还没跑完」。",
      "别做长篇回应，也别硬开新话题；真接不上就直说在忙，那不是敷衍，是实话。",
      "手忙脚乱打错一两个字很正常：另起一条补上就行，别写「打错了」这种解释。",
    ].join("\n");
  }
  return "";
}

/** 忙完那一下的收尾：没有它，前面所有短回复都会被读成冷淡。 */
export const WORK_BUSY_HANDBACK = "刚弄完，累死我了";