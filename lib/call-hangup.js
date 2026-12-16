/**
 * 挂电话的分寸（2026-12-16）。
 *
 * 原来她一说「那先挂了」，伙伴常常回一句「好，挂了哈」就立刻挂断，
 * 连句像样的再见都没有。挂断该看人：处得多熟、什么性子、今天什么心情。
 * 这里把那些数据揉成一段给模型看的自然语言，不摆分数。
 */

import { getStage } from "./relationship.js";
import { moodById } from "./mood-daily.js";

function personalityBlob(personality) {
  const p = personality && typeof personality === "object" ? personality : {};
  return [
    ...(Array.isArray(p.surface?.tags) ? p.surface.tags : []),
    ...(Array.isArray(p.surface?.signals) ? p.surface.signals : []),
    ...(Array.isArray(p.inner?.tags) ? p.inner.tags : []),
    ...(Array.isArray(p.inner?.signals) ? p.inner.signals : []),
    ...(Array.isArray(p.tags) ? p.tags : []),
    String(p.summary ?? ""),
  ].join(" ").toLowerCase();
}

/**
 * @param {object} input
 * @param {object|null} input.personality 性格档案（surface/inner 的 tags/signals）
 * @param {object|null} input.relationship 关系账本（getStage 认得）
 * @param {object|null} input.mood 今天的心情（moodId/valence）
 * @returns {string}
 */
export function callHangupGuidance({ personality = null, relationship = null, mood = null } = {}) {
  const stage = getStage(relationship);
  const blob = personalityBlob(personality);
  const warm = /热情|外向|黏|活泼|话多|主动|亲昵|撒娇/u.test(blob)
    && !/克制|安静|谨慎|慢热|冷淡|疏离|怕打扰|社恐/u.test(blob);
  const reserved = /克制|安静|谨慎|慢热|冷淡|疏离|怕打扰|社恐/u.test(blob);
  const proud = /傲娇|大小姐|挑剔|强势|掌控|征服|占有|主导|嘴硬/u.test(blob);
  const gentle = /温和|温润|温柔|体贴|分寸|照顾|同理|细腻/u.test(blob);

  const moodId = String(mood?.moodId ?? "");
  const moodLabel = (moodId && moodById(moodId)?.label) || "平常";
  const valence = Number.isFinite(Number(mood?.valence)) ? Number(mood.valence) : 0;
  const lowMoodIds = new Set(["tired", "annoyed", "anxious", "sad", "hurt", "angry"]);
  const highMoodIds = new Set(["happy", "bliss", "excited", "moved", "missing"]);
  const lowMood = lowMoodIds.has(moodId) || (!highMoodIds.has(moodId) && valence <= -0.7);
  const highMood = highMoodIds.has(moodId) || valence >= 0.7;

  const relation = stage >= 2
    ? "你们已经很亲近了，不用端着客套，但更不能敷衍：她先说挂时，至少让她听出一句不舍、叮嘱或约下次，别只丢一个「好」就切断。"
    : stage >= 1
      ? "你们已经算熟了，可以放松点，道别时带一句具体的叮嘱或约定，别像挂陌生电话一样干脆。"
      : "你们还没那么熟，收尾要客气、有分寸：好好道别，别过分挽留，也别冷冰冰只回一句就切断。";

  let trait = "你平时有温度也有分寸，收尾自然就好。";
  if (warm) trait = "你平时比较热情黏人，容易舍不得挂，语气可以暖一点、软一点。";
  else if (reserved) trait = "你平时克制、有分寸，不会黏着不放，但道别要完整、有礼貌。";
  if (gentle && !proud) trait += "你待人温和，收尾会顾到她舒不舒服。";
  if (proud) trait += "你骨子里带点傲娇和强势，嘴上不必太软，可以别扭一句或让她先挂，但别真冷冰冰。";

  let moodTone = "你今天心情比较平，按平时的脾气温和收尾就行。";
  if (moodId === "tired") moodTone = "你今天有点累：真困了可以直说想先睡，语气松一点，别硬撑，也别把累变成冷硬。";
  else if (moodId === "annoyed" || moodId === "angry") moodTone = "你今天本来就有点烦躁或带着气：不必装没事，可以直说想静一静或先挂，但别赌气甩一句就断，至少给个清楚的收尾。";
  else if (moodId === "sad" || moodId === "hurt" || moodId === "anxious") moodTone = "你今天情绪偏低或有点敏感：听到她要挂可能会想多听一句，语气软一点，可以轻声挽留或让她先挂，别硬装开心。";
  else if (moodId === "missing") moodTone = "你今天正想她，听到她要挂可能会舍不得，语气可以软一点。";
  else if (highMood) moodTone = "你今天心情不错、心里正暖着，听到她要挂可能会有点舍不得，语气暖一点，可多留一句。";

  let tendency;
  if (lowMood) tendency = "这一通不必勉强自己陪到最后：真想先挂就自己开口说，简短道别即可；她先说挂时也别硬留。";
  else if (stage >= 2 && proud) tendency = "这一通你嘴上不必太软：她先说挂时，可能会别扭一句或让她先挂，但别只剩冷冰冰一句。";
  else if (stage >= 2 && (warm || gentle)) tendency = "这一通你大概还有点舍不得：她先说挂时，更可能挽留一句或让她先挂，不急着挂断。";
  else if (stage >= 1) tendency = "这一通可以自然一点：她先说挂时，道声再见、叮嘱一句或让她先挂，看语境选，别每次都立刻挂。";
  else tendency = "这一通还算客气：她先说挂时，好好道别，通常让她先挂或礼貌收尾。";

  return [
    "【挂电话的分寸】",
    "不管谁打来的，你都可以主动结束电话；但别每次她一说「那先挂了」就回「好」然后立刻 [[END_CALL]]，那样很敷衍，也不礼貌。",
    "她先说挂时，按当下的关系、你的性子和今天的心情自己选：",
    "- 还想聊或舍不得：挽留一句，或者让她先挂（「你先挂嘛，我等你」），这一轮不要加 [[END_CALL]]；她要是又坚持要挂，就好好道别再收尾。",
    "- 想礼貌收尾：说一句具体的再见、叮嘱或约下次，可以让她先挂；只有你自己真的决定现在挂断时，才在句末加 [[END_CALL]]。",
    "- 你自己累了、要忙或不想继续：可以直接说「我想先挂了」或「我先去忙了」，道别后加 [[END_CALL]]，不用等她开口。",
    `关系：${relation}`,
    `性子：${trait}`,
    `今天的心情：${moodLabel}。${moodTone}`,
    `这一通的倾向：${tendency}`,
  ].join("\n");
}
