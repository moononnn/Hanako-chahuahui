/**
 * 来电铃声（2026-12-14 晚）。
 *
 * 六段铃声随包带着（`ui/assets/ringtone-<id>.mp3`，由 `scripts/make-ringtones.mjs`
 * 用纯计算合成，无版权素材）。她可以在伙伴设置里给这一位挑一段；
 * 没挑过就按伙伴 id 稳定散一个——同一位永远同一段，不同伙伴听感也不一样。
 *
 * 为什么单独一个文件：保存校验（后端）、`/partners` 下发、`/call/invite` 下发、
 * 设置页选项和手机端都要认同一张表。散在四五处各写一份，迟早对不上。
 *
 * 2026-12-14 之前这里只有「bright」一个值、界面上也没有入口——三段铃声写好了
 * 却只有第一段会响。当晚补了选择入口，又按她的意见把三段全部重做（嫌单薄、
 * 嫌「干脆」难听），扩成六段和弦编配的。
 */

/** 六段铃声的名字，跟 `ui/assets/ringtone-<id>.mp3` 的文件名一一对应。 */
export const RINGTONE_IDS = Object.freeze(["clear", "soft", "bell", "box", "duo", "night"]);

/** 兜底那一段：id 为空、设置坏了、或者老账本里没这个字段时用。 */
export const RINGTONE_DEFAULT = "clear";

/** 界面上给她看的中文名，设置页与提示共用一份。 */
export const RINGTONE_LABELS = Object.freeze({
  clear: "清亮",
  soft: "柔和",
  bell: "风铃",
  box: "八音盒",
  duo: "和声",
  night: "夜色",
});

/**
 * 老值迁移（2026-12-14 晚换掉的那三段）。
 *
 * 她那边的账本里可能已经存了 `bright` / `crisp`，新包不再带这两个文件。
 * 与其让设置悄悄失效，不如认下来换成最接近的新一段。
 * `crisp`（干脆）是她明确说难听不要的，给它换了同一档里最稳的「清亮」。
 */
const LEGACY_RINGTONE = Object.freeze({ bright: "clear", crisp: "clear", soft_old: "soft" });

/**
 * 只收表里的名字或空串。空串是「按 ta 自动挑」，不是错误。
 * 大小写和两边空白都放过（她自己手改过配置文件也不至于整段存不进去）。
 * 老名字按 LEGACY_RINGTONE 迁过去。
 */
export function normalizeRingtone(value) {
  const id = String(value ?? "").trim().toLowerCase();
  if (RINGTONE_IDS.includes(id)) return id;
  return LEGACY_RINGTONE[id] ?? "";
}

/**
 * 按伙伴 id 稳定挑一段。
 *
 * 用的是一个很小的多项式散列，不追分布均匀，只追「同一 id 永远同一档、不同 id 大体错开」。
 * 不做成随机会更省心：随机意味着同一通电话重新渲染就换一种铃声。
 */
export function autoRingtoneFor(agentId) {
  const text = String(agentId ?? "");
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return RINGTONE_IDS[hash % RINGTONE_IDS.length];
}

/**
 * 实际该响哪一段：她自己挑过就用她挑的，没挑过按这位伙伴自动。
 * @param {string} setting 账本里存的值（可能是空串 / null / 老名字）
 * @param {string} agentId 伙伴 id
 */
export function pickRingtone(setting, agentId) {
  return normalizeRingtone(setting) || autoRingtoneFor(agentId);
}
