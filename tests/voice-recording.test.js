/**
 * 录音转 WAV（2026-12-10）。
 *
 * 钉住三件事：
 * 1. PCM16 WAV 的头字段和样本逐点对——这是上传给宿主转写的那份字节；
 * 2. 普通语音那个出口走 voice-recording.js 的转换，MIME 是 audio/wav；
 *    通话（2026-12-12 起免按键）不再经 MediaRecorder 收容器，收进来就是 PCM，
 *    直接由 call-capture.js 编码成 WAV，两条出口共用的是同一份 WAV 编码器；
 * 3. 没有网页音频接口时给的是人话提示，不会把原始 webm 冒充成 wav。
 *
 * 这里只用 Node 里的纯函数、源码接线和隔离 harness；不碰真实麦克风，
 * 不发真实聊天、不调真实转写（宿主请求是桩）。
 */

import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

import { encodePcm16Wav, recordedVoiceToWav, VOICE_WAV_MIME } from "../ui/assets/voice-recording.js";
import { bootChahuahui, reopenThread } from "./helpers/app-harness.js";

const PANEL = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");

function ascii(bytes, offset, length) {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function wavHeader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    riff: ascii(bytes, 0, 4),
    chunkSize: view.getUint32(4, true),
    wave: ascii(bytes, 8, 4),
    fmt: ascii(bytes, 12, 4),
    fmtSize: view.getUint32(16, true),
    audioFormat: view.getUint16(20, true),
    channels: view.getUint16(22, true),
    sampleRate: view.getUint32(24, true),
    byteRate: view.getUint32(28, true),
    blockAlign: view.getUint16(32, true),
    bitsPerSample: view.getUint16(34, true),
    dataMark: ascii(bytes, 36, 4),
    dataSize: view.getUint32(40, true),
    view,
  };
}

/** 按文件边界从面板里抠出某个函数体（到下一个同缩进函数声明为止）。 */
function panelFunction(name) {
  const start = PANEL.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `panel.html 里找不到 ${name}`);
  const rest = PANEL.slice(start);
  const end = rest.search(/\n    (?:async )?function /);
  return end < 0 ? rest : rest.slice(0, end);
}

test("PCM16 WAV：头字段是单声道 16k，样本钳位后逐点对齐", () => {
  const samples = new Float32Array([0, 0.5, -0.5, 0.999, -1, 2, -2, Number.NaN]);
  const bytes = encodePcm16Wav(samples, 16000);
  assert.equal(bytes.length, 44 + samples.length * 2, "44 字节头 + 每采样 2 字节");
  const header = wavHeader(bytes);
  assert.equal(header.riff, "RIFF");
  assert.equal(header.wave, "WAVE");
  assert.equal(header.fmt, "fmt ");
  assert.equal(header.dataMark, "data");
  assert.equal(header.audioFormat, 1, "PCM");
  assert.equal(header.channels, 1, "混成单声道");
  assert.equal(header.sampleRate, 16000);
  assert.equal(header.bitsPerSample, 16);
  assert.equal(header.blockAlign, 2);
  assert.equal(header.byteRate, 32000);
  assert.equal(header.fmtSize, 16);
  assert.equal(header.dataSize, samples.length * 2);
  assert.equal(header.chunkSize, 36 + samples.length * 2);

  const at = (index) => header.view.getInt16(44 + index * 2, true);
  assert.equal(at(0), 0);
  assert.equal(at(1), 16384, "0.5 × 32767 四舍五入");
  assert.equal(at(2), -16384, "负半轴用 32768 满幅");
  assert.equal(at(3), 32734, "0.999 × 32767 四舍五入，还没到满幅");
  assert.equal(at(4), -32768, "负半轴封顶 -32768");
  assert.equal(at(5), 32767, "+2 钳到正满幅");
  assert.equal(at(6), -32768, "-2 钳到负满幅");
  assert.equal(at(7), 0, "NaN 当 0，不写出坏帧");
});

test("普通语音仍走转换 helper；通话直接收 PCM 编成 WAV", () => {
  assert.match(PANEL, /import \{ recordedVoiceToWav \} from "\.\/assets\/voice-recording\.js"/);
  assert.equal(VOICE_WAV_MIME, "audio/wav", "helper 声明的容器就是宿主认的那个");
  assert.equal(PANEL.split("recordedVoiceToWav(blob)").length - 1, 1, "现在只剩普通语音这一个出口");

  const body = panelFunction("finishVoice");
  assert.match(body, /recordedVoiceToWav\(blob\)/, "普通语音要过转换 helper");
  assert.match(body, /await blobToBase64\(wav\)/, "上传的是转出来的 wav");
  assert.match(body, /mimeType: "audio\/wav"/, "普通语音不许再报原始容器的 MIME");

  // 通话那条：AudioContext 收到的是 PCM，直接编码成 WAV，没有容器要转。
  assert.doesNotMatch(PANEL, /finishCallVoice/, "通话不再用 MediaRecorder 那套收完整段再转");
  assert.match(PANEL, /import \{[^}]*segmentToWavBytes[^}]*\} from "\.\/assets\/call-capture\.js"/);
  assert.match(PANEL, /segmentToWavBytes\(segment\)/, "通话把断好的一句直接编成 wav");
  assert.match(PANEL, /mimeType: "audio\/wav"/, "两个出口报给后端的都是 audio/wav");
});

test("解码这条路拿不到音频接口时：报可辨识的错，不静默冒充 wav", async () => {
  if (typeof globalThis.OfflineAudioContext !== "undefined" || typeof globalThis.webkitOfflineAudioContext !== "undefined") {
    return; // 测试机有网页音频接口，这条错误分支在这里跑不到
  }
  await assert.rejects(
    () => recordedVoiceToWav(new Blob([new Uint8Array([1, 2, 3])])),
    /解不了录音|打不开|读不出来/,
  );
});

test("真走一条 /turns：转换出来的 wav 后端认得，落盘也是 .wav", async t => {
  const app = await bootChahuahui({ seed(store, ctx) {
    const original = ctx.bus.request;
    ctx.bus.request = async (method, payload, ...rest) => {
      if (method === "media:transcribe-audio") {
        return { ok: true, transcription: { status: "ready", text: "串串巴适得很", providerId: "p", modelId: "m", protocolId: "x", durationMs: 1000 } };
      }
      return original(method, payload, ...rest);
    };
  } });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  app.models.answer(() => true, "要得 走嘛");

  const bytes = encodePcm16Wav(new Float32Array(16000), 16000); // 一秒静音也是合法wav
  const res = await app.request("POST", "/turns", {
    json: {
      agentId: "nova",
      clientMessageId: "voice_wav_001",
      voice: { data: Buffer.from(bytes).toString("base64"), mimeType: VOICE_WAV_MIME, durationMs: 1000 },
    },
  });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  const mine = reopenThread(app.dataDir, "nova").find((row) => row.role === "user");
  assert.equal(mine.kind, "voice");
  assert.equal(mine.voice?.format, "wav");
  assert.equal(mine.voice?.status, "ready");
  assert.equal(mine.text, "串串巴适得很");
});
