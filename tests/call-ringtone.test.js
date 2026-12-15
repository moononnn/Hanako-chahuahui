/**
 * 来电铃声（2026-12-14 晚）。
 *
 * 为什么有这个测试：最初三段铃声写好了、却只有第一段会响、设置里也没有入口。
 * 补上入口后又按她的意见整批重做（嫌单薄、「干脆」难听），扩成六段和弦编配。
 * 这里盯四件事：
 *   ① 六段名字与随包的 mp3 一一对得上（包里得真有六段才算能挑六段）；
 *   ② 没挑过时按伙伴稳定散一段（同一 id 永远同一档，不同 id 不会全挤在一档）；
 *   ③ 老账本里的旧名字（bright / crisp）会被迁到新的一段，不是悄悄失效；
 *   ④ 设置页、聊天窗、手机端都认这个值，不再写死某一段。
 *
 * 不验声音本身（那是耳朵和 scripts/make-ringtones.mjs 的事），也不验保存路由。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  RINGTONE_IDS,
  RINGTONE_LABELS,
  RINGTONE_DEFAULT,
  normalizeRingtone,
  autoRingtoneFor,
  pickRingtone,
} from "../lib/call-ringtone.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

test("六段铃声都有随包的 mp3，名字和中文标签对得上", () => {
  assert.deepEqual([...RINGTONE_IDS], ["clear", "soft", "bell", "box", "duo", "night"]);
  for (const id of RINGTONE_IDS) {
    const file = path.join(root, "ui", "assets", `ringtone-${id}.mp3`);
    assert.ok(existsSync(file), `缺这一段铃声：ui/assets/ringtone-${id}.mp3`);
    assert.ok(RINGTONE_LABELS[id], `${id} 没有中文名，设置页会直接露出英文`);
  }
  assert.ok(RINGTONE_IDS.includes(RINGTONE_DEFAULT), "兜底那一段必须在名单里");
  // 目录里不许留旧的三段（她被「干脆」难听到过，那文件不该再随包发出去）
  const ringtones = readdirSync(path.join(root, "ui", "assets")).filter((name) => /^ringtone-.*\.mp3$/u.test(name));
  assert.deepEqual(ringtones.sort(), RINGTONE_IDS.map((id) => `ringtone-${id}.mp3`).sort(), "包里的铃声文件要跟名单一一对应，不多不少");
});

test("只收表里的名字或空串：手改配置文件塞进来的怪值不落账", () => {
  assert.equal(normalizeRingtone("bell"), "bell");
  assert.equal(normalizeRingtone(" NIGHT "), "night");
  assert.equal(normalizeRingtone(""), "");
  assert.equal(normalizeRingtone(null), "");
  assert.equal(normalizeRingtone(undefined), "");
  assert.equal(normalizeRingtone("noisy"), "", "不在名单里的值一律当没设");
});

test("旧账本里的三段名字会迁到新的一段，不是悄悄失效", () => {
  assert.equal(normalizeRingtone("bright"), "clear", "原来的「清亮」保留同样的味道");
  assert.equal(normalizeRingtone("crisp"), "clear", "她嫌难听的「干脆」换掉，不留在包里也不留在设置里");
  assert.equal(pickRingtone("bright", "agent_x"), "clear");
});

test("没挑过就按伙伴稳定散一段：同一 id 永远同一档，不同 id 大体错开", () => {
  // 同一 id 调很多次不能飘：飘了就意味着一通电话重渲染一次换一种铃声。
  const first = autoRingtoneFor("agent_abc");
  for (let i = 0; i < 20; i += 1) assert.equal(autoRingtoneFor("agent_abc"), first);

  // 一批真实形状的 id 不能全挤在一档上（散列写错成常量时这条会红）。
  const seen = new Set();
  for (let i = 0; i < 60; i += 1) seen.add(autoRingtoneFor(`agent_${i}`));
  assert.ok(seen.size >= 4, `60 个 id 只散出 ${seen.size} 档，散列等于没散`);
});

test("她挑过的就按她挑的，没挑过才交给 ta 自己", () => {
  assert.equal(pickRingtone("duo", "agent_abc"), "duo");
  assert.equal(pickRingtone("", "agent_abc"), autoRingtoneFor("agent_abc"));
  assert.equal(pickRingtone(null, "agent_abc"), autoRingtoneFor("agent_abc"));
  assert.equal(pickRingtone("garbage", "agent_abc"), autoRingtoneFor("agent_abc"));
});

test("设置页真有入口，「让 ta 自己选」这一档在，聊天窗与手机端都跟着读", () => {
  const settings = read("ui/settings.html");
  assert.match(settings, /callRingtones = data\.callRingtones/, "设置页要接后端下发的六段名字");
  assert.match(settings, /callRingtone: option\.id/, "挑完要把档位存进这一位的设置");
  assert.match(settings, /让 ta 自己选/, "默认那一档要写「让 ta 自己选」，不叫「自动」也不叫「跟着 ta」");

  const panel = read("ui/panel.html");
  assert.match(panel, /callRingtone/, "聊天窗要按伙伴读铃声，不能写死某一段");

  const mobile = read("ui/assets/mobile-client.js");
  assert.match(mobile, /invite\?\.ringtone/, "手机端要跟桌面响同一段");
  assert.doesNotMatch(mobile, /ringtone-bright\.(?:wav|mp3)|ringtone-crisp\.(?:wav|mp3)/, "手机端不许再写死旧的那几段");
});
