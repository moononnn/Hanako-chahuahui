/**
 * 心情探针（2026-12-07）。
 *
 * 一件事：把「今天的日盘」和「这些天的安慰流水」拼成一页人话，供事后回看。
 * 不结算、不写账、不调模型——读的只是 mood.json 和 mood-log.jsonl。
 *
 * 为什么要把拼装单独拎出来：格式会改，改了要能测，不能每次靠肉眼扫。
 */

import { moodById } from "./mood-daily.js";
import { formatMoodReport, summarizeMoodLog } from "./mood-log.js";
import { dayKey } from "./days.js";

const PARTNER_LABEL = (partners, id) => partners.find((row) => row.id === id)?.name ?? id;

/**
 * @param {object} options
 * @param {Array<{id: string, name?: string}>} options.partners
 * @param {string[]} options.ids 要看哪些伙伴
 * @param {object[]} options.rows 流水（readMoodLog 的结果，已按天数筛过）
 * @param {(id: string) => object} options.readMood 取当天日盘
 * @param {(id: string) => object} options.readSettings 取伙伴设置（要 badge / badgeSince）
 * @param {Date} [options.now]
 * @returns {{text: string, perPartner: object[]}}
 */
export function buildMoodProbe({ partners = [], ids = [], rows = [], readMood, readSettings, now = new Date() } = {}) {
  const todayKey = dayKey(now instanceof Date ? now : new Date(now));
  const perPartner = ids.map((id) => {
    const mood = readMood?.(id) ?? {};
    const settings = readSettings?.(id) ?? {};
    const byDay = summarizeMoodLog(rows.filter((row) => row.agentId === id));
    const keys = {};
    for (const [key, row] of Object.entries(mood.repairKeys ?? {})) keys[key] = row?.n ?? 0;
    const badge = settings.badge
      ? (settings.badge.type === "custom" ? settings.badge.title : settings.badge.label)
      : null;
    const text = formatMoodReport({
      partners: [],
      days: byDay,
      today: {
        when: mood.date === todayKey ? "今天" : `上次结算（${mood.date ?? "没记过"}）`,
        moodLabel: moodById(mood.moodId)?.label ?? "",
        valence: mood.valence,
        intensity: mood.intensity,
        repairs: mood.repairs,
        deepUsed: mood.deepUsed,
        badge,
        badgeSince: settings.badgeSince ?? null,
        keys,
      },
    });
    return {
      id,
      name: PARTNER_LABEL(partners, id),
      moodId: mood.moodId ?? null,
      valence: mood.valence ?? null,
      repairs: mood.repairs ?? 0,
      badge,
      days: byDay.length,
      text,
    };
  });
  const text = perPartner.map((row) => `【${row.name}（${row.id}）】\n${row.text}`).join("\n\n");
  return { text, perPartner };
}
