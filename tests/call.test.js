/**
 * 打电话（2026-12-07）。
 *
 * 这一轮钉住三件事：
 * 1. 开场要真建一场，通话中一段段接；
 * 2. 每轮：她的录音转成字，ta 接一句，再把这句合成成声音带回来；
 * 3. 挂断把这段存成一条通话记录，字留在聊天里。
 */

import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

import { bootChahuahui, reopenThread } from "./helpers/app-harness.js";

const AGENT = "nova";
const WEBM = Buffer.from("1a45dfa3a3428681", "hex");

function wavBytes() {
  const wav = Buffer.alloc(44 + 48000);
  wav.write("RIFF", 0, "ascii");
  wav.write("WAVE", 8, "ascii");
  wav.write("fmt ", 12, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(24000, 24);
  wav.writeUInt32LE(48000, 28);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(48000, 40);
  return wav;
}

async function boot(t) {
  const spoken = [];
  const app = await bootChahuahui({ seed(store, ctx) {
    store.setGlobalSettings({
      voiceModel: { protocol: "tts", providerId: "deepseek", baseUrl: "https://api.deepseek.com", apiKey: "plain-key" },
    });
    const original = ctx.bus.request;
    ctx.bus.request = async (method, payload, ...rest) => {
      if (method === "media:transcribe-audio") {
        return { ok: true, transcription: { status: "ready", text: "我今天走了一趟老街", providerId: "p", modelId: "m", protocolId: "x", durationMs: 1800 } };
      }
      return original(method, payload, ...rest);
    };
    const rawFetch = ctx.network?.fetch;
    ctx.network = {
      ...(ctx.network ?? {}),
      fetch: async (url, init) => {
        if (String(url).includes("/tools/tts")) {
          spoken.push(JSON.parse(init.body));
          return { ok: true, status: 200, arrayBuffer: async () => wavBytes() };
        }
        if (typeof rawFetch === "function") return rawFetch(url, init);
        throw new Error("测试里没铺这条路");
      },
    };
  } });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  app.models.answer((req) => /【电话里】/u.test(String(req.systemPrompt)), "老街那边晚上灯亮起来最好看");
  return { app, spoken };
}

test("接通、说一句、接一句、再合成成声音", async t => {
  const { app, spoken } = await boot(t);
  const started = await app.request("POST", "/call/start", { json: { agentId: AGENT } });
  assert.equal(started.body.ok, true);
  const callId = started.body.callId;
  assert.ok(callId);

  const turn = await app.request("POST", "/call/turn", {
    json: {
      agentId: AGENT,
      callId,
      voice: { data: WEBM.toString("base64"), mimeType: "audio/webm", durationMs: 1800 },
    },
  });
  assert.equal(turn.body.ok, true, JSON.stringify(turn.body));
  assert.equal(turn.body.transcript, "我今天走了一趟老街");
  assert.equal(turn.body.replyText, "老街那边晚上灯亮起来最好看");
  assert.equal(turn.body.audio?.format, "wav");
  assert.ok(turn.body.audio?.data, "得把声音一起带回来，前端才播得出来");
  assert.equal(spoken.length, 1, "接的那句要真的合成一次");
  assert.match(String(spoken[0].text), /老街/u);

  const ended = await app.request("POST", "/call/end", { json: { agentId: AGENT, callId } });
  assert.equal(ended.body.ok, true);
  assert.equal(ended.body.saved, true);
  const receipt = reopenThread(app.dataDir, AGENT).find((row) => row.kind === "call");
  assert.ok(receipt, "挂断要留一份通话记录");
  assert.match(String(receipt.text), /通话/u);
  assert.equal(receipt.call?.turns?.length, 2, "一问一答都在记录里");
  assert.equal(receipt.call.turns[0].text, "我今天走了一趟老街");
});

test("挂断之后再说话：这一场已经结束，不硬接", async t => {
  const { app } = await boot(t);
  const started = await app.request("POST", "/call/start", { json: { agentId: AGENT } });
  const callId = started.body.callId;
  await app.request("POST", "/call/end", { json: { agentId: AGENT, callId } });
  const turn = await app.request("POST", "/call/turn", {
    json: { agentId: AGENT, callId, voice: { data: WEBM.toString("base64"), mimeType: "audio/webm", durationMs: 1800 } },
  });
  assert.equal(turn.body.ok, false);
  assert.equal(turn.status, 409);
});

test("一句都没说的那场电话不落记录", async t => {
  const { app } = await boot(t);
  const started = await app.request("POST", "/call/start", { json: { agentId: AGENT } });
  const ended = await app.request("POST", "/call/end", { json: { agentId: AGENT, callId: started.body.callId } });
  assert.equal(ended.body.saved, false);
  assert.equal(reopenThread(app.dataDir, AGENT).filter((row) => row.kind === "call").length, 0);
});
