/**
 * 她录一条语音（2026-12-07，2026-12-08 改成点一下录音）。
 *
 * 这一轮钉住三件事：
 * 1. 录音这层只收合法的：格式认得出、不超时、不超重；
 * 2. 转写成了，就当成她说的那句话落进聊天，消息上留着语音本身；
 * 3. 转写没成，不往聊天里塞一条空话，把原因带回让她重说。
 */

import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

import { bootChahuahui, reopenThread } from "./helpers/app-harness.js";
import { normalizeUserVoice, tidyTranscript, TRANSCRIPT_TOLERANCE_TEXT, TRANSCRIPT_MESSAGE_NOTE } from "../lib/voice-input.js";
import { threadToMessages } from "../lib/prompt.js";

const AGENT = "nova";
const WEBM = Buffer.from("1a45dfa3a3428681", "hex");

function voiceBody(extra = {}) {
  return { data: WEBM.toString("base64"), mimeType: "audio/webm;codecs=opus", durationMs: 2400, ...extra };
}

test("收得下的录音：格式、时长、体积都要过关", () => {
  const ok = normalizeUserVoice(voiceBody());
  assert.equal(ok.ok, true);
  assert.equal(ok.format, "webm");
  assert.equal(normalizeUserVoice(voiceBody({ mimeType: "audio/x-weird" })).reason, "unsupported-format");
  assert.equal(normalizeUserVoice(voiceBody({ durationMs: 120 })).reason, "too-short");
  assert.equal(normalizeUserVoice(voiceBody({ durationMs: 200000 })).reason, "too-long");
  assert.equal(normalizeUserVoice({ data: "", mimeType: "audio/webm" }).reason, "empty");
});

async function boot(t, { asr = null } = {}) {
  const app = await bootChahuahui({ seed(store, ctx) {
    const original = ctx.bus.request;
    ctx.bus.request = async (method, payload, ...rest) => {
      if (method === "media:transcribe-audio") {
        if (typeof asr === "function") return asr(payload);
        return { ok: true, transcription: { status: "ready", text: "楼下那家串串巴适得很", providerId: "p", modelId: "m", protocolId: "x", durationMs: 2400 } };
      }
      return original(method, payload, ...rest);
    };
  } });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  app.models.answer(() => true, "要得 走嘛");
  return app;
}

test("转写清理：只收碎句号和重复碎片，不改原意", () => {
  assert.equal(
    tidyTranscript("我在。海南。里面跟。你。在。鼓捣呢？等弄好了之后给你看啊。"),
    "我在海南里面跟你在鼓捣呢？等弄好了之后给你看啊。",
  );
  assert.equal(
    tidyTranscript("讯。讯飞。就是测试。1下。嗯，这个打电话的功能。"),
    "讯飞就是测试1下嗯，这个打电话的功能。",
  );
  assert.equal(tidyTranscript("我想你了。你在干嘛？"), "我想你了。你在干嘛？", "正常句子不动");
  assert.equal(tidyTranscript("楼下那家串串巴适得很"), "楼下那家串串巴适得很");
  assert.equal(tidyTranscript(" 你好  呀 。 "), "你好呀。");
  assert.match(TRANSCRIPT_TOLERANCE_TEXT, /同音错别字/u);
  const context = threadToMessages([{ role: "user", kind: "voice", text: "我在海南里面跟你在鼓捣呢", at: new Date().toISOString() }], 4, { userName: "她" });
  assert.match(String(context[0]?.content ?? ""), new RegExp(TRANSCRIPT_MESSAGE_NOTE.slice(0, 10)), "语音条进上下文要带转写标记");
});

test("转写成了：她那条消息是语音，账本里那句话就是转写", async t => {
  const app = await boot(t);
  const res = await app.request("POST", "/turns", { json: { agentId: AGENT, voice: voiceBody(), clientMessageId: "voice_test_001" } });
  assert.equal(res.body.ok, true);
  const rows = reopenThread(app.dataDir, AGENT);
  const mine = rows.find((row) => row.role === "user");
  assert.equal(mine.kind, "voice");
  assert.equal(mine.text, "楼下那家串串巴适得很", "伙伴读到的就是这句话");
  assert.equal(mine.voice?.status, "ready");
  assert.equal(mine.voice?.format, "webm");
  assert.equal(mine.voice?.durationMs, 2400);
  // 界面上那段录音要能放：路由按消息上写的格式找文件。
  const served = await app.request("GET", `/voice/${AGENT}/${mine.id}`);
  assert.equal(served.status, 200);
});

test("语音条落进账本前也会清掉碎标点", async t => {
  const app = await boot(t, {
    asr: () => ({ ok: true, transcription: { status: "ready", text: "我在。海南。里面跟。你。在。鼓捣呢？等弄好了之后给你看啊。", providerId: "p", modelId: "m", protocolId: "x", durationMs: 2400 } }),
  });
  const res = await app.request("POST", "/turns", { json: { agentId: AGENT, voice: voiceBody(), clientMessageId: "voice_test_clean" } });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  const mine = reopenThread(app.dataDir, AGENT).find((row) => row.role === "user");
  assert.equal(mine.text, "我在海南里面跟你在鼓捣呢？等弄好了之后给你看啊。");
});

test("转写没成：不落一条空话，把原因带回去", async t => {
  const app = await boot(t, {
    asr: () => ({ ok: true, transcription: { status: "failed", providerId: "p", modelId: "m", protocolId: "x", error: "听不清" } }),
  });
  const res = await app.request("POST", "/turns", { json: { agentId: AGENT, voice: voiceBody(), clientMessageId: "voice_test_002" } });
  assert.equal(res.body.ok, false);
  assert.equal(res.status, 422);
  assert.equal(reopenThread(app.dataDir, AGENT).filter((row) => row.role === "user").length, 0, "没听清就别往聊天里留一条空白");
});
