/**
 * 通话在账本里只落一条记录（`kind: "call"`）：`text` 是「通话 3 分 20 秒」，
 * 双方真说到的话挂在 `call.turns`。界面按 turns 自己画那张卡，不读这里的展开。
 *
 * 但记忆整理、长期提取、事实抽取、回复上下文要的是「这场电话里说了什么」。
 * 之前它们只读 `row.text`，于是通完一通电话，记忆里只剩时长——
 * 她电话里讲的事，下一轮展开时伙伴一无所知（2026-12-12 她问起才发现）。
 *
 * 所以：凡是把消息当文本读的地方，都从这里取，别直接拿 `row.text`。
 */

/** 展开后正文里的标记，用来认出已经展开过的副本（boundMaterialRows 递过的那份）。 */
const CALL_SPEECH_MARK = "，电话里说的：";

export function messageSpeech(row, { userName = "对方", partnerName = "我", maxTurns = 0 } = {}) {
  const text = String(row?.text ?? "");
  if (!row || row.kind !== "call") return text;
  if (text.includes(CALL_SPEECH_MARK)) return text;
  const turns = Array.isArray(row.call?.turns) ? row.call.turns : [];
  const said = turns
    .filter((turn) => turn && String(turn.text ?? "").trim())
    .map((turn) => `${turn.role === "user" ? userName : partnerName}：${String(turn.text).trim()}`);
  if (!said.length) return text;
  // 一封电话能记上几十句，递进上下文时得有个头：只留最近几句，并说清前面还有。
  const limit = Math.max(0, Math.floor(Number(maxTurns) || 0));
  const kept = limit && said.length > limit
    ? [`（前面还有 ${said.length - limit} 句没列）`, ...said.slice(-limit)]
    : said;
  const initiatedBy = row.call?.initiatedBy;
  const origin = initiatedBy === "partner" ? `${partnerName}打给${userName}的`
    : initiatedBy === "user" ? `${userName}打给${partnerName}的` : "";
  return `${text}${origin ? `（${origin}）` : ""}${CALL_SPEECH_MARK}\n${kept.join("\n")}`;
}
