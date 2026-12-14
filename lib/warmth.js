/**
 * lib/warmth.js — 性子暖不暖（2026-12-14 抽出来共用）。
 *
 * 同一件事已经在三个地方各算了一遍：自己想起来打电话、她拨过去接不接、
 * 自己想起来邀她听歌。三处口径要是一致，就该只有一份实现。
 *
 * 读的是性格标签，读不到就按中间算——不能因为没捏过性格就一票否决。
 */
export function warmthOf(personality) {
  const value = personality && typeof personality === "object" ? personality : {};
  const tags = [
    ...(Array.isArray(value.surface) ? value.surface : []),
    ...(Array.isArray(value.inner) ? value.inner : []),
    ...(Array.isArray(value.tags) ? value.tags : []),
    String(value.summary ?? ""),
  ].map((item) => String(item).toLowerCase()).join(" ");
  if (!tags) return 1;
  if (/克制|安静|谨慎|慢热|分寸|冷淡|疏离|怕打扰|社恐/u.test(tags)) return 0.6;
  if (/热情|外向|黏|活泼|话多|主动|亲昵|撒娇/u.test(tags)) return 1.25;
  return 1;
}
