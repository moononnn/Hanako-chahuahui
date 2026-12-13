/**
 * 她发语音用哪条转写（2026-12-12）。
 *
 * 两条路：宿主那条把 provider/model 一起递过去；自定义那条自己打
 * `/audio/transcriptions`（multipart）。本地 whisper 服务走的是同一条，
 * 只是地址填本机——所以这里不需要另开一套测法。
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import {
  classifyTranscriptFailure,
  customTranscriptReady,
  normalizeTranscriptConfig,
  transcriptEndpoint,
  transcribeWithCustomEndpoint,
} from "../lib/voice-transcript.js";
import { transcribeUserVoice } from "../lib/voice-input.js";
import { bootChahuahui } from "./helpers/app-harness.js";

const CUSTOM = {
  source: "custom",
  baseUrl: "http://127.0.0.1:8080/v1/",
  modelName: "whisper-1",
  apiKey: "local",
};

test("配置默认走宿主，切到自定义也不会把另一边挑好的丢掉", () => {
  const blank = normalizeTranscriptConfig(null);
  assert.equal(blank.source, "host");
  assert.equal(blank.language, "zh");
  // 宿主那条不指定就是跟系统默认，所以永远算就绪
  assert.equal(blank.status, "unverified");

  const both = normalizeTranscriptConfig({ ...CUSTOM, provider: "openai", model: "whisper-1" });
  assert.equal(both.source, "custom");
  assert.equal(both.provider, "openai", "切到自定义时宿主那边的选择要留着");
  assert.equal(both.baseUrl, "http://127.0.0.1:8080/v1", "尾巴上的斜杠要去掉");
});

test("自定义配好没配好：地址、模型名、Key 三样齐了才算", () => {
  assert.equal(customTranscriptReady(CUSTOM), true);
  assert.equal(customTranscriptReady({ ...CUSTOM, apiKey: "" }), false);
  assert.equal(customTranscriptReady({ ...CUSTOM, modelName: "" }), false);
  // 宿主那条不要求这些
  assert.equal(customTranscriptReady({ source: "host" }), false);
});

test("转写地址：只给到 /v1 就补上，整条填了就不重复拼", () => {
  assert.equal(transcriptEndpoint("http://127.0.0.1:8080/v1"), "http://127.0.0.1:8080/v1/audio/transcriptions");
  assert.equal(transcriptEndpoint("https://api.openai.com/v1/"), "https://api.openai.com/v1/audio/transcriptions");
  assert.equal(
    transcriptEndpoint("https://api.openai.com/v1/audio/transcriptions"),
    "https://api.openai.com/v1/audio/transcriptions",
  );
  assert.equal(transcriptEndpoint(""), "");
});

test("宿主那条：她指定的供应商和模型要一起递过去", async () => {
  const calls = [];
  const ctx = {
    bus: {
      request: async (method, payload) => {
        calls.push({ method, payload });
        return { ok: true, transcription: { status: "ready", text: "今天有点冷", durationMs: 1400 } };
      },
    },
  };
  const result = await transcribeUserVoice(ctx, "C:/tmp/voice.wav", { providerId: "openai", modelId: "whisper-1" });
  assert.equal(result.ok, true);
  assert.equal(result.text, "今天有点冷");
  assert.equal(calls[0].method, "media:transcribe-audio");
  assert.equal(calls[0].payload.input.providerId, "openai");
  assert.equal(calls[0].payload.input.modelId, "whisper-1");
  assert.equal(calls[0].payload.input.language, "zh");
});

test("宿主那条：没指定就不塞这两个字段，让宿主落到系统默认", async () => {
  const calls = [];
  const ctx = {
    bus: {
      request: async (method, payload) => {
        calls.push({ method, payload });
        return { ok: true, transcription: { status: "ready", text: "嗯", durationMs: 900 } };
      },
    },
  };
  await transcribeUserVoice(ctx, "C:/tmp/voice.wav");
  assert.equal("providerId" in calls[0].payload.input, false);
  assert.equal("modelId" in calls[0].payload.input, false);
});

test("自定义那条：地址对、multipart 带 file 和 model、回来的字接住", async () => {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ text: "听出来了" }) };
  };
  const bytes = Buffer.from("RIFF0000WAVEfmt ", "utf8");
  const result = await transcribeWithCustomEndpoint({
    fetchImpl,
    config: CUSTOM,
    bytes,
    format: "wav",
  });
  assert.equal(result.ok, true);
  assert.equal(result.text, "听出来了");
  assert.equal(result.modelId, "whisper-1");
  assert.equal(requests[0].url, "http://127.0.0.1:8080/v1/audio/transcriptions");
  assert.match(String(requests[0].init.headers["Content-Type"]), /^multipart\/form-data; boundary=/u);
  assert.equal(requests[0].init.headers.Authorization, "Bearer local");
  const body = Buffer.isBuffer(requests[0].init.body) ? requests[0].init.body.toString("utf8") : String(requests[0].init.body);
  assert.match(body, /name="model"\r\n\r\nwhisper-1/u);
  assert.match(body, /name="file"; filename="voice\.wav"/u);
  assert.match(body, /name="language"\r\n\r\nzh/u);
});

test("自定义那条的失败分得清：没配、连不上、回了空", async () => {
  const notReady = await transcribeWithCustomEndpoint({
    fetchImpl: async () => ({ ok: true }),
    config: { ...CUSTOM, modelName: "" },
    bytes: Buffer.from("RIFF"),
  });
  assert.equal(notReady.ok, false);
  assert.equal(notReady.reason, "not-configured");

  const offline = await transcribeWithCustomEndpoint({
    fetchImpl: async () => { throw new Error("fetch failed"); },
    config: CUSTOM,
    bytes: Buffer.from("RIFF"),
  });
  assert.equal(offline.ok, false);
  assert.equal(offline.reason, "network");

  const empty = await transcribeWithCustomEndpoint({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ text: "   " }) }),
    config: CUSTOM,
    bytes: Buffer.from("RIFF"),
  });
  assert.equal(empty.ok, false);
  assert.equal(empty.reason, "empty-transcript");

  const denied = await transcribeWithCustomEndpoint({
    fetchImpl: async () => ({ ok: false, status: 401, text: async () => "unauthorized" }),
    config: CUSTOM,
    bytes: Buffer.from("RIFF"),
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.reason, "http");
  assert.match(denied.error, /401/u);
});

test("设置里存得住、读回来 Key 只给星号、测试路由拿探针音验通路", async (t) => {
  const probes = [];
  const app = await bootChahuahui({
    seed(store, ctx) {
      const original = ctx.bus.request;
      ctx.bus.request = async (method, payload, ...rest) => {
        if (method === "media:transcribe-audio") {
          probes.push(payload);
          // 静音探针：模型接了，但没东西可转
          return { ok: true, transcription: { status: "ready", text: "", durationMs: 500 } };
        }
        return original(method, payload, ...rest);
      };
    },
  });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));

  const saved = await app.request("PUT", "/settings/global", {
    json: { voiceTranscript: { source: "host", provider: "openai", model: "whisper-1", apiKey: "sk-test-1234567890" } },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.global.voiceTranscript.source, "host");
  assert.equal(saved.body.global.voiceTranscript.provider, "openai");
  assert.equal(saved.body.global.voiceTranscript.apiKey, "********", "Key 回显只能是星号");
  assert.equal(saved.body.global.voiceTranscript.keyEncrypted, true, "Key 得加密落盘");

  const models = await app.request("GET", "/voice-transcript/models");
  assert.equal(models.status, 200);
  assert.equal(models.body.ok, true);
  assert.ok(Array.isArray(models.body.models), "拉不到清单也要回一个空单，不能报错");

  const tested = await app.request("POST", "/voice-transcript/test", { json: {} });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
  assert.equal(tested.body.ok, true);
  assert.equal(tested.body.reachable, true, "静音没转出字也算通路到了");
  assert.equal(probes.length, 1, "测试要真的发一次转写请求");
  assert.equal(probes[0].input.providerId, "openai", "测试用的就是设置里那一条模型");
  assert.equal(probes[0].input.modelId, "whisper-1");
});

/** 宿主按 manifest.network.allowedHosts 卡域名时，得说清是「没放行」而不是「连不上」（2026-12-12）。 */
test("自定义地址没在名单里：报 blocked，不报成网络故障", async () => {
  const blocked = Object.assign(
    new Error('Plugin network.fetch host "api.openai.com" is not declared in manifest network.allowedHosts'),
    { code: "PLUGIN_NETWORK_HOST_NOT_ALLOWED" },
  );
  const result = await transcribeWithCustomEndpoint({
    fetchImpl: async () => { throw blocked; },
    config: { source: "custom", baseUrl: "https://api.openai.com/v1", modelName: "whisper-1", apiKey: "sk-x" },
    bytes: Buffer.from("RIFFxxxxWAVE"),
    format: "wav",
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "host-blocked", "原因要单独一档，不能混成 network");
  assert.match(result.message, /不在茶话会声明的域名里/u);
  assert.match(result.message, /本机服务/u);
  assert.equal(classifyTranscriptFailure(`${result.error} ${result.message}`), "blocked");
});

/** 真连不上还是 network：两档不能互相吃掉。 */
test("连接失败仍然归 network 一档", async () => {
  const result = await transcribeWithCustomEndpoint({
    fetchImpl: async () => { throw new Error("fetch failed"); },
    config: { source: "custom", baseUrl: "http://127.0.0.1:8080/v1", modelName: "whisper-1", apiKey: "sk-x" },
    bytes: Buffer.from("RIFFxxxxWAVE"),
    format: "wav",
  });
  assert.equal(result.reason, "network");
  assert.equal(classifyTranscriptFailure(`${result.error} ${result.message}`), "network");
});
