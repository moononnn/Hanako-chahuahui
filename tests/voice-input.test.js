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
import { normalizeUserVoice } from "../lib/voice-input.js";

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

test("转写没成：不落一条空话，把原因带回去", async t => {
  const app = await boot(t, {
    asr: () => ({ ok: true, transcription: { status: "failed", providerId: "p", modelId: "m", protocolId: "x", error: "听不清" } }),
  });
  const res = await app.request("POST", "/turns", { json: { agentId: AGENT, voice: voiceBody(), clientMessageId: "voice_test_002" } });
  assert.equal(res.body.ok, false);
  assert.equal(res.status, 422);
  assert.equal(reopenThread(app.dataDir, AGENT).filter((row) => row.role === "user").length, 0, "没听清就别往聊天里留一条空白");
});
