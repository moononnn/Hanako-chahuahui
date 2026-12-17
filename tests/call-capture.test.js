/**
 * 免按键连续通话：本地断句与收音器（2026-12-12）。
 *
 * 钉住这几件：
 * 1. 安静、短噪声都不成句——没说话就一句都不上传；
 * 2. 说完约 0.8 秒断一句，开头带一点预缓冲，第一个字不被削掉；
 * 3. 一直说不停有硬上限，封住一段继续听；
 * 4. 等回复/放声音时暂停收句，pause 期间的声音一帧都不留；
 * 5. 收进来的 PCM 直接编码成 16k 单声道 WAV（通话不走 MediaRecorder）；
 * 6. 收音器的生命周期：权限错误要报出来，挂断比授权快时迟到的 stream 要当场停，
 *    停掉之后音频上下文与轨道都放干净。
 *
 * 这里只用假麦克风和假音频上下文；不碰真实设备，也不发真实请求。
 */

import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

import {
  CALL_VAD,
  CALL_BARGEIN,
  createCallCapture,
  createCallSegmenter,
  frameRms,
  micFailureText,
  resampleToRate,
  segmentToWavBytes,
} from "../ui/assets/call-capture.js";
import { VOICE_TARGET_SAMPLE_RATE } from "../ui/assets/voice-recording.js";

const PANEL = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");

test('通话收尾：等播完再挂、手动挂断优先、语音失败保留字幕、普通回复继续听', async () => {
  const { runInNewContext } = await import('node:vm');
  const source = PANEL.slice(PANEL.indexOf('async function callTurn('), PANEL.indexOf('async function closeCall('));
  for (const mode of ['end', 'manual', 'noAudio', 'continue']) {
    const session = { agentId: 'nova', callId: 'a', turnSeq: 0 };
    const events = [];
    let live = session;
    const noop = () => {};
    const turn = runInNewContext(source + '; callTurn', {
      Blob, CALL_TURN_TIMEOUT_MS: 100, callLiving: s => live === s, blobToBase64: noop,
      segmentToWavBytes: noop, setCallState: noop, setCallCaption: noop, setStatus: noop,
      callNote: role => events.push(role), resumeListening: () => events.push('resume'),
      api: async (_, route) => {
        if (route === 'call/listen') return { transcript: '嗯', turnId: 't' };
        if (route === 'call/reply') return { replyText: '回见', hangup: mode !== 'continue' };
        if (mode === 'noAudio') throw new Error('tts');
        return { audio: {} };
      },
      armCallBargeIn: () => {},
      playCallAudio: async () => {
        if (mode === 'manual') live = { callId: 'new' };
        events.push('played');
        return true;
      },
      setTimeout: (fn, ms) => { events.push(ms); fn(); },
      closeCall: opts => { events.push(opts.hangup && opts.byPartner ? 'end' : 'wrong'); live = null; },
    });
    await turn(session, { durationMs: 300 });
    assert.deepEqual(events, {
      end: ['me', 'played', 'ta', 'end'], manual: ['me', 'played'],
      noAudio: ['me', 'ta', 'system', 3000, 'end'], continue: ['me', 'played', 'ta', 'resume'],
    }[mode]);
  }
});

const FRAME_SAMPLES = 320; // 16k 下正好 20ms 一帧
const FRAME_MS = (FRAME_SAMPLES / 16000) * 1000;

function silence(ms, rate = 16000) {
  return new Float32Array(Math.max(1, Math.round((ms / 1000) * rate)));
}

function tone(ms, { rate = 16000, amplitude = 0.25 } = {}) {
  const length = Math.max(1, Math.round((ms / 1000) * rate));
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i += 1) samples[i] = Math.sin((2 * Math.PI * 220 * i) / rate) * amplitude;
  return samples;
}

function concat(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const merged = new Float32Array(total);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.length;
  }
  return merged;
}

/** 按帧喂给断句器，返回所有吐出来的句子。 */
function feed(segmenter, samples, { rate = 16000, frameSamples = FRAME_SAMPLES, out = [] } = {}) {
  for (let offset = 0; offset < samples.length; offset += frameSamples) {
    const frame = Float32Array.from(samples.subarray(offset, Math.min(samples.length, offset + frameSamples)));
    const segment = segmenter.push(frame, rate);
    if (segment) out.push(segment);
  }
  return out;
}

function wavHeader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    riff: String.fromCharCode(...bytes.subarray(0, 4)),
    wave: String.fromCharCode(...bytes.subarray(8, 12)),
    audioFormat: view.getUint16(20, true),
    channels: view.getUint16(22, true),
    sampleRate: view.getUint32(24, true),
    bitsPerSample: view.getUint16(34, true),
    dataSize: view.getUint32(40, true),
  };
}

test("安静和短噪声都不成句：没说话就一句都不上传", () => {
  const segmenter = createCallSegmenter();
  const out = [];
  feed(segmenter, silence(3000), { out });
  assert.deepEqual(out, [], "一直安静不该有任何一句");
  assert.equal(segmenter.isCapturing(), false);

  // 碰桌子那种短响动：攒不够说话时长，当噪声丢掉。
  feed(segmenter, concat([tone(100, { amplitude: 0.4 }), silence(1500)]), { out });
  assert.deepEqual(out, [], "100ms 的响动不是一句话");
  assert.equal(segmenter.isCapturing(), false, "丢完噪声要回到待机，不能一直攒着");

  // 噪声之后真说话，照样能正常成句：状态没被带坏。
  feed(segmenter, concat([tone(900), silence(1000)]), { out });
  assert.equal(out.length, 1, "真说话还是得成句");
  assert.equal(out[0].reason, "silence");
});

test("说完约 0.8 秒断一句，开头带一点预缓冲", () => {
  const segmenter = createCallSegmenter();
  const out = [];
  feed(segmenter, silence(600), { out });
  feed(segmenter, tone(1000), { out });
  assert.equal(out.length, 0, "还在说的时候不许断句");
  feed(segmenter, silence(700), { out });
  assert.equal(out.length, 0, "0.7 秒还不够");
  feed(segmenter, silence(200), { out });
  assert.equal(out.length, 1, "静到 0.8 秒就该断");

  const [first] = out;
  assert.equal(first.reason, "silence");
  assert.equal(first.sampleRate, 16000);
  assert.equal(first.speechMs, 1000, "说话时长按越过门槛的帧算");
  const expected = CALL_VAD.prebufferMs + 1000 + CALL_VAD.silenceMs;
  assert.ok(first.durationMs >= expected - FRAME_MS, `这一段该带上预缓冲：${first.durationMs}ms`);
  assert.ok(first.durationMs <= expected + FRAME_MS * 2, `也别多出太多：${first.durationMs}ms`);

  // 开头那截是预缓冲里的安静，声音在它之后才起：第一个字没被削掉。
  const head = frameRms(first.samples.subarray(0, Math.round(0.28 * 16000)));
  assert.ok(head < 0.01, `开头该是安静的预缓冲：rms=${head}`);
  const onset = frameRms(first.samples.subarray(Math.round(0.32 * 16000), Math.round(0.4 * 16000)));
  assert.ok(onset > 0.1, `预缓冲之后就该是说话声：rms=${onset}`);
});

test("短促响动不打断说完后的静音计时：敲键盘、碰桌不该把一句拖成二十多秒", () => {
  const segmenter = createCallSegmenter();
  const out = [];
  feed(segmenter, tone(800), { out });
  feed(segmenter, silence(400), { out });
  // 她说完、静下来之后，旁边每隔 400ms 来一下很短的响动（只响一帧 20ms，音量够过 keepRms）
  const burst = tone(FRAME_MS, { amplitude: 0.05 });
  const gap = silence(400 - FRAME_MS);
  for (let i = 0; i < 10; i += 1) {
    feed(segmenter, burst, { out });
    feed(segmenter, gap, { out });
  }
  assert.equal(out.length, 1, "说完了就该在约 0.8 秒处断句");
  assert.equal(out[0].reason, "silence");
  assert.equal(out[0].speechMs, 800, "短响不该算成她的话");
  assert.ok(out[0].durationMs < 320 + 800 + CALL_VAD.silenceMs + 200, `不该被拖长：${out[0].durationMs}ms`);
});

test("连续说够 keepHoldMs 才算还在说：短暂气口不拆句、真接话照常算", () => {
  const segmenter = createCallSegmenter();
  const out = [];
  // 说一句、停 60ms（气口）、再说一句、然后静下 1 秒：两句之间不该被切开，整段仍是一句
  feed(segmenter, tone(600), { out });
  feed(segmenter, silence(60), { out });
  feed(segmenter, tone(400), { out });
  feed(segmenter, silence(1000), { out });
  assert.equal(out.length, 1, "一句话中间短短一口气不该拆成两句");
  assert.equal(out[0].reason, "silence");
  assert.ok(out[0].speechMs >= 940, `两截说话都该算进去：${out[0].speechMs}`);
});

test("一直说不停有硬上限：封顶一段就接着听下一段", () => {
  const segmenter = createCallSegmenter();
  const out = [];
  feed(segmenter, tone(90000), { out });
  assert.equal(out.length, 2, "90 秒连续说话按上限切成两段");
  for (const segment of out) {
    assert.equal(segment.reason, "limit");
    assert.ok(segment.durationMs >= CALL_VAD.hardLimitMs, `不能提前封：${segment.durationMs}`);
    assert.ok(segment.durationMs <= CALL_VAD.hardLimitMs + FRAME_MS * 2, `也不能超过上限：${segment.durationMs}`);
  }

  // 封顶之后不说话：剩下那点不算一句，不重复交。
  const quiet = createCallSegmenter();
  const quietOut = feed(quiet, concat([tone(CALL_VAD.hardLimitMs), silence(1500)]));
  assert.equal(quietOut.length, 1, "封完接着安静，不该再冒一段");
});

test("等回复/放声音时暂停收句：暂停期间一帧都不留", () => {
  const segmenter = createCallSegmenter();
  const out = [];
  segmenter.setPaused(true);
  feed(segmenter, tone(2000, { amplitude: 0.5 }), { out });
  assert.deepEqual(out, [], "暂停中再响也不收");
  assert.equal(segmenter.isCapturing(), false);

  segmenter.setPaused(false);
  feed(segmenter, silence(400), { out });
  feed(segmenter, concat([tone(800), silence(1000)]), { out });
  assert.equal(out.length, 1);
  assert.equal(out[0].speechMs, 800, "暂停那两秒没混进这一段");
  assert.ok(out[0].durationMs < 2200, `这一段不该带着伙伴的声音：${out[0].durationMs}ms`);
});

test("说话说到一半按静音：这半句直接丢，不补交也不续着凑", () => {
  const segmenter = createCallSegmenter();
  const out = [];
  feed(segmenter, silence(300), { out });
  feed(segmenter, tone(600), { out });
  assert.equal(segmenter.isCapturing(), true);
  segmenter.setPaused(true);
  assert.equal(segmenter.isCapturing(), false, "暂停时不许留着半句");
  segmenter.setPaused(false);
  feed(segmenter, silence(1500), { out });
  assert.deepEqual(out, [], "那半句不该被当成一句话补交");

  // 恢复之后照样能正常收下一句：不吞后面的合法通话。
  feed(segmenter, concat([tone(900), silence(1000)]), { out });
  assert.equal(out.length, 1);
});

test("收进来的 PCM 直接编码成 16k 单声道 WAV", () => {
  const segmenter = createCallSegmenter();
  const out = [];
  const rate = 48000;
  const frameSamples = 1024; // 48k 下约 21ms 一帧
  feed(segmenter, tone(1200, { rate, amplitude: 0.3 }), { rate, frameSamples, out });
  feed(segmenter, silence(1000, rate), { rate, frameSamples, out });
  assert.equal(out.length, 1);
  assert.equal(out[0].sampleRate, rate, "段子上带着采集时的采样率");

  const bytes = segmentToWavBytes(out[0]);
  const header = wavHeader(bytes);
  assert.equal(header.riff, "RIFF");
  assert.equal(header.wave, "WAVE");
  assert.equal(header.audioFormat, 1, "PCM");
  assert.equal(header.channels, 1, "混成单声道");
  assert.equal(header.sampleRate, VOICE_TARGET_SAMPLE_RATE);
  assert.equal(header.bitsPerSample, 16);
  assert.equal(bytes.length, 44 + header.dataSize, "44 字节头 + 每采样 2 字节");

  const expectedSamples = (out[0].durationMs / 1000) * VOICE_TARGET_SAMPLE_RATE;
  assert.ok(Math.abs(header.dataSize / 2 - expectedSamples) <= 2, `时长对得上：${header.dataSize / 2} vs ${expectedSamples}`);

  // 重采样本身：48k 常量 0.5 → 16k 常量 0.5，长度按比率缩。
  const flat = new Float32Array(4800).fill(0.5);
  const down = resampleToRate(flat, 48000, 16000);
  assert.equal(down.length, 1600);
  assert.ok(down.every((value) => Math.abs(value - 0.5) < 1e-6), "降采样是取平均，不隔三个挑一个");
  assert.equal(resampleToRate(flat, 16000, 16000).length, 4800, "同采样率原样返回");
});

// ── 收音器：假麦克风 + 假音频上下文 ────────────────────────────────

function withFakeAudio(t, { getUserMedia, sampleRate = 16000, contextMode = "running" }) {
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const previousAudio = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
  const processors = [];
  const contexts = [];

  class FakeAudioContext {
    constructor() {
      this.state = contextMode === "running" ? "running" : "suspended";
      this.sampleRate = sampleRate;
      this.destination = { kind: "destination" };
      this.closeCalls = 0;
      contexts.push(this);
    }

    createMediaStreamSource() {
      return { connect() {}, disconnect() {} };
    }

    createScriptProcessor() {
      // 接口没搭起来的现场：建节点本身就会抛。
      if (contextMode === "wiring-throws") throw new Error("ScriptProcessor unavailable");
      const node = { onaudioprocess: null, connect() {}, disconnect() {} };
      processors.push(node);
      return node;
    }

    createGain() {
      return { gain: { value: 1 }, connect() {}, disconnect() {} };
    }

    async resume() {
      if (contextMode === "resume-throws") {
        const error = new Error("resume blocked");
        error.name = "NotAllowedError";
        throw error;
      }
      if (contextMode === "resume-stalls") return; // 叫了也不动，还是挂起
      this.state = "running";
    }

    async close() { this.closeCalls += 1; }
  }

  Object.defineProperty(globalThis, "navigator", {
    value: { mediaDevices: { getUserMedia } },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "AudioContext", {
    value: FakeAudioContext,
    configurable: true,
    writable: true,
  });

  const fakeStream = () => {
    const track = { stopped: 0, enabled: true, stop() { this.stopped += 1; } };
    return { tracks: [track], track, getTracks() { return this.tracks; }, getAudioTracks() { return this.tracks; } };
  };

  const pushFrame = (samples) => {
    const node = processors[0];
    assert.ok(node?.onaudioprocess, "收音器该把 ScriptProcessor 接上");
    node.onaudioprocess({ inputBuffer: { getChannelData: () => samples } });
  };

  t.after(() => {
    if (previousNavigator) Object.defineProperty(globalThis, "navigator", previousNavigator);
    else delete globalThis.navigator;
    if (previousAudio) Object.defineProperty(globalThis, "AudioContext", previousAudio);
    else delete globalThis.AudioContext;
  });

  return { processors, contexts, fakeStream, pushFrame };
}

test("播声音时也能插话：确认她开口就立刻回调停播，并把起音一起收进她那一句", async t => {
  const stream = { current: null };
  const env = withFakeAudio(t, {
    getUserMedia: async () => {
      stream.current = env.fakeStream();
      return stream.current;
    },
  });
  const segments = [];
  const capture = createCallCapture({ onSegment: (segment) => segments.push(segment) });
  await capture.start();
  const frameSamples = 1024;
  const feedLive = (samples) => {
    for (let offset = 0; offset < samples.length; offset += frameSamples) {
      const frame = Float32Array.from(samples.subarray(offset, Math.min(samples.length, offset + frameSamples)));
      env.pushFrame(frame);
    }
  };
  // 模拟伙伴开始说话：先暂停正常收句，再打开插话监听。
  capture.setPaused(true);
  assert.equal(stream.current.track.enabled, false);
  let interrupted = 0;
  capture.setBargeIn(true, () => { interrupted += 1; });
  assert.equal(stream.current.track.enabled, true, "插话监听要把麦接上");
  assert.equal(capture.isBargeIn(), true);
  feedLive(silence(300));
  assert.equal(interrupted, 0, "安静时不能误打断");
  feedLive(tone(CALL_BARGEIN.confirmMs + 120, { amplitude: 0.25 }));
  assert.equal(interrupted, 1, "她一开口就该立刻停播");
  assert.equal(capture.isBargeIn(), false);
  feedLive(silence(1000));
  assert.equal(segments.length, 1, "插话那半句要从头收成她的一句");
  assert.ok(segments[0].speechMs >= CALL_BARGEIN.confirmMs + 80, `起音不能被吞掉：${segments[0].speechMs}`);
  capture.stop();
});

test("收音器：接上就收，断出来的句子交给上层，停掉后轨道与上下文都放掉", async t => {
  const stream = { current: null };
  const env = withFakeAudio(t, {
    getUserMedia: async () => {
      stream.current = env.fakeStream();
      return stream.current;
    },
  });
  const segments = [];
  const capture = createCallCapture({ onSegment: (segment) => segments.push(segment) });
  await capture.start();
  assert.equal(capture.isRunning(), true);

  const frameSamples = 1024;
  const feedLive = (samples) => {
    for (let offset = 0; offset < samples.length; offset += frameSamples) {
      const frame = Float32Array.from(samples.subarray(offset, Math.min(samples.length, offset + frameSamples)));
      env.pushFrame(frame);
    }
  };

  feedLive(silence(1000));
  assert.equal(segments.length, 0, "安静的时候什么都不交");
  feedLive(concat([tone(1000), silence(1200)]));
  assert.equal(segments.length, 1, "说完一句就交给上层");
  assert.equal(segments[0].sampleRate, 16000);

  // 暂停之后处理器里的声音不再进断句器，轨道本身也关掉（真静音）。
  capture.setPaused(true);
  assert.equal(stream.current.track.enabled, false, "静音时轨道得关掉，不只是不收句");
  feedLive(concat([tone(2000, { amplitude: 0.5 }), silence(1000)]));
  assert.equal(segments.length, 1, "暂停期间不能收句");
  // 后台回来时上下文常是挂起的：恢复收听前要把它叫醒。
  env.contexts[0].state = "suspended";
  capture.setPaused(false);
  await Promise.resolve();
  assert.equal(stream.current.track.enabled, true, "恢复收听时轨道得重新开");
  assert.equal(env.contexts[0].state, "running", "挂起的上下文得叫醒");

  capture.stop();
  capture.stop(); // 重复停止不能再动一次轨道
  assert.equal(capture.isRunning(), false);
  assert.equal(stream.current.track.stopped, 1, "轨道要停，而且只停一次");
  assert.equal(env.contexts.length, 1);
});

test("收音器：挂断比授权快，迟到的麦克风流也得当场停掉", async t => {
  let deliver = null;
  let stream = null;
  const env = withFakeAudio(t, {
    getUserMedia: () => new Promise((resolve) => { deliver = resolve; }),
  });
  const capture = createCallCapture({});
  const starting = capture.start();
  capture.stop(); // 先把这一场判死
  stream = env.fakeStream();
  deliver(stream);
  await starting; // 不该抛，也不该留下开着的麦
  assert.equal(capture.isRunning(), false);
  assert.equal(stream.track.stopped, 1, "迟到的 stream 必须 stop");
  assert.equal(env.contexts.length, 0, "既然已经挂断，就别再开音频上下文");
});

test("收音器：麦克风权限被拒时报得出来，并且不留资源", async t => {
  withFakeAudio(t, {
    getUserMedia: async () => {
      const error = new Error("Permission denied");
      error.name = "NotAllowedError";
      throw error;
    },
  });
  const capture = createCallCapture({});
  await assert.rejects(() => capture.start(), /麦克风权限被拒绝/);
  assert.equal(capture.isRunning(), false);
  assert.equal(capture.isPaused(), false);

  assert.equal(micFailureText({ name: "NotFoundError" }), "这台机器上找不到能用的麦克风");
  assert.equal(micFailureText({ name: "NotReadableError" }), "麦克风被别的软件占着，先关掉它");
  assert.match(micFailureText({ name: "WeirdError", message: "boom" }), /boom/);
});

// 建到一半失败时，已经拿到的东西一样不能漏着：麦要停、上下文要关、不能留着半套。
for (const [mode, pattern, label] of [
  ["resume-throws", /音频上下文起不来/, "上下文叫不醒"],
  ["resume-stalls", /音频上下文没起来/, "叫了也还挂起"],
  ["wiring-throws", /收音频这路没搭起来/, "收音频节点建不起来"],
]) {
  test(`收音器：${label}时把已经拿到的都放掉，并报出人话`, async t => {
    const stream = { current: null };
    const env = withFakeAudio(t, {
      contextMode: mode,
      getUserMedia: async () => {
        stream.current = env.fakeStream();
        return stream.current;
      },
    });
    const capture = createCallCapture({});
    await assert.rejects(() => capture.start(), pattern);
    assert.equal(capture.isRunning(), false);
    assert.equal(stream.current.track.stopped, 1, "起不来的收音必须把麦停掉");
    assert.equal(env.contexts.length, 1);
    assert.equal(env.contexts[0].closeCalls, 1, "半套上下文也要关掉");
    assert.equal(env.processors.length, 0, "起不来就不该留着处理器");
  });
}

// ── 面板接线 ──────────────────────────────────────────────────

test("面板：接通就用 call-capture 播收音，三个接口按次序上字", () => {
  assert.match(PANEL, /import \{ createCallCapture, segmentToWavBytes \} from "\.\/assets\/call-capture\.js"/);
  assert.match(PANEL, /createCallCapture\(\{/);
  assert.doesNotMatch(PANEL, /"call\/turn"/, "通话不再走合成的那一个老接口");

  const start = PANEL.indexOf("// ── 打电话：接通就一直听着");
  const end = PANEL.indexOf('el.callButton?.addEventListener("click"');
  assert.ok(start > 0 && end > start, "面板里该有通话这一段");
  const block = PANEL.slice(start, end);
  const turnStart = block.indexOf("async function callTurn(");
  const turnEnd = block.indexOf("async function closeCall(");
  assert.ok(turnStart >= 0 && turnEnd > turnStart, "面板里该有按时序走一轮的 callTurn");
  const turn = block.slice(turnStart, turnEnd);

  // 2026-12-14 晚：正在说的那句先留在字幕里，播完了才落进聊天流（不再上下抄两遍）。
  const marks = ["call/listen", 'callNote("me"', "call/reply", "call/speak", "playCallAudio", 'callNote("ta"'];
  const positions = marks.map((mark) => turn.indexOf(mark));
  positions.forEach((position, index) => assert.ok(position >= 0, `通话块里找不到 ${marks[index]}`));
  for (let i = 1; i < positions.length; i += 1) {
    assert.ok(positions[i] > positions[i - 1], `${marks[i]} 该在 ${marks[i - 1]} 之后`);
  }

  assert.doesNotMatch(block, /MediaRecorder/, "通话这条不碰 MediaRecorder：收进来就是 PCM");
  assert.match(block, /mimeType: "audio\/wav"/, "上传的是 wav");
  assert.match(block, /setPaused\(true\)/, "等请求/放声音前暂停收句");
  assert.match(block, /setPaused\(false\)/, "放完自动恢复收音");
  assert.match(block, /armCallBargeIn\(session, turnSeq\)/, "回答响起来时打开插话监听");
  assert.match(block, /capture\.setBargeIn\(true/, "麦克风在播放时留给插话监听");
  assert.match(block, /session\.turnSeq \+= 1;\s*\n\s*session\.busy = false;\s*\n\s*stopCallPlayer\(session\)/, "插话要作废旧一轮并停播");
  assert.match(PANEL, /id="call-hold-text"[^>]*>静音</, "说话键改成静音");
  assert.match(block, /setCallHold\("继续听"/, "静音之后能恢复");
  assert.match(block, /capture\.stop\(\)/, "挂断要放掉收音器");
  assert.match(PANEL, /window\.addEventListener\("pagehide"/, "页面收起要释放");
  assert.match(block, /session\.turnSeq|session\.turnSeq !== turnSeq|stale\(\)/, "每个 await 回来都核对 session");

  // 合成中与播放中得是两回事：合成那几秒还没声音，不能先说「正在说话」。
  const synth = turn.indexOf('"synthesizing"');
  const speakCall = turn.indexOf("call/speak");
  const speaking = turn.indexOf('"正在说话"');
  assert.ok(synth >= 0, "合成中要自己的状态");
  assert.ok(speakCall > synth, "先把「在念」摆上，再去要声音");
  assert.ok(speaking > speakCall, "真的拿到声音了才说「正在说话」");

  // 晚到的 call/start 留下的空会话要收尾；旧那场的结束回包不能盖新通话的状态。
  assert.match(block, /接通比挂断慢了一步/);
  assert.match(block, /requestCallEnd\(agentId, callId\)/, "晚到那场也得去后端挂掉");
  assert.match(block, /const send = \(\) => api\("POST", "call\/end", \{ agentId, callId \}/, "挂断固定传这一场的 callId");
  assert.match(block, /if \(keepalive\) throw error;/, "离开页面走 keepalive 时不再等重试");
  assert.match(PANEL, /if \(keepalive\) init\.keepalive = true;/, "keepalive 要落到实际 fetch 的 init 上");
  assert.match(PANEL, /window\.addEventListener\("pagehide", \(event\) => \{/, "页面离开用 pagehide 判断");
  assert.match(PANEL, /if \(event\?\.persisted \|\| !call\) return;/, "进 bfcache 不算离开，不许挂断");
  assert.match(PANEL, /void closeCall\(\{ hangup: true, keepalive: true \}\)/, "真正离开时用 keepalive 尽力结束已接通通话");
  const closeBody = block.slice(block.indexOf("async function closeCall("), block.indexOf("async function openCall("));
  assert.match(closeBody, /session\.generation !== callGeneration/, "旧结束回包不许盖新一通的界面");

  // 接通第一句（greeting）也要真的出声（2026-12-14 晚）：存成回合，前端合成播完才落字。
  assert.match(PANEL, /async function playCallOpening\(/, "开场白走一段自己的语音流程");
  assert.match(block, /greetingTurnId/, "前端要拿 greetingTurnId 去合成");
  assert.doesNotMatch(block, /callNote\("system", preset\.greeting/, "开场白不再当系统小字直接挂上去");
  assert.doesNotMatch(block, /callNote\("system", started\.greeting/, "拨出去那条也一样");
  const openingStart = block.indexOf("async function playCallOpening(");
  const opening = block.slice(openingStart, turnStart);
  assert.match(opening, /call\/speak/, "开场白走 /call/speak 合成");
  assert.match(opening, /playCallAudio/, "合成后真的播出来");
  assert.match(opening, /callNote\("ta", line\)/, "播完才落成 ta 的气泡");
});

test('挂断失败：短延时重试一次、固定原 callId、不误伤新通话、失败两次就停', async () => {
  const { runInNewContext } = await import('node:vm');
  const closeBlock = PANEL.slice(
    PANEL.indexOf('const CALL_END_RETRY_DELAY_MS = 500;'),
    PANEL.indexOf('async function openCall('),
  );
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  function harness(apiImpl) {
    const requests = [];
    const statuses = [];
    const appended = [];
    const timers = [];
    const el = { callView: { hidden: false, classList: { remove() {} }, dataset: {} } };
    const sandbox = {
      call: null,
      callGeneration: 1,
      current: 'nova',
      el,
      api: (...args) => {
        if (args[2]) args[2] = JSON.parse(JSON.stringify(args[2]));
        requests.push(args);
        return apiImpl(args, requests.length);
      },
      stopCallPlayer() {},
      setCallCaption() {},
      setCallHold() {},
      appendNew: async (id) => { appended.push(id); },
      setStatus: (text) => { statuses.push(text); },
      clearInterval() {},
      setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    };
    const fn = runInNewContext(closeBlock + '; ({ closeCall, requestCallEnd })', sandbox);
    return {
      fn, sandbox, requests, statuses, appended, timers,
      setCall(callId, generation = 1) {
        sandbox.call = { agentId: 'nova', callId, generation, turnSeq: 0 };
        sandbox.callGeneration = generation;
      },
    };
  }

  // 第一次失败：等 500ms 再重试，只重试一次，回包后照常收尾。
  const retry = harness((_, n) => n === 1 ? Promise.reject(new Error('掉线')) : Promise.resolve({ saved: true }));
  retry.setCall('c1');
  const running = retry.fn.closeCall({ hangup: true });
  await settle();
  assert.equal(retry.requests.length, 1);
  assert.deepEqual(retry.requests[0].slice(0, 3), ['POST', 'call/end', { agentId: 'nova', callId: 'c1' }]);
  assert.equal(retry.timers.length, 1);
  assert.equal(retry.timers[0].ms, 500, "失败后短延时重试");
  retry.timers[0].fn();
  await running;
  assert.equal(retry.requests.length, 2);
  assert.deepEqual(retry.requests[1].slice(0, 3), ['POST', 'call/end', { agentId: 'nova', callId: 'c1' }], "重试还是原来那一场");
  assert.deepEqual(retry.statuses, ['通话结束']);

  // 连续失败两次就停：不再排第三次定时器，也不无限重试。
  const dead = harness(() => Promise.reject(new Error('一直掉线')));
  dead.setCall('c2');
  const deadRun = dead.fn.closeCall({ hangup: true });
  await settle();
  assert.equal(dead.requests.length, 1);
  assert.equal(dead.timers.length, 1);
  dead.timers[0].fn();
  await deadRun;
  assert.equal(dead.requests.length, 2, "最多两次请求");
  assert.equal(dead.timers.length, 1, "不再安排下一次重试");
  assert.deepEqual(dead.statuses, ['通话已挂断']);

  // 重试等待期间接了新一通：重试仍然只挂旧 callId，旧回包不许盖新通话。
  const race = harness((_, n) => n === 1 ? Promise.reject(new Error('掉线')) : Promise.resolve({ saved: true }));
  race.setCall('old-call', 1);
  const raceRun = race.fn.closeCall({ hangup: true });
  await settle();
  race.sandbox.call = { agentId: 'nova', callId: 'new-call', generation: 2, turnSeq: 0 };
  race.sandbox.callGeneration = 2;
  race.timers[0].fn();
  await raceRun;
  assert.deepEqual(race.requests[1].slice(0, 3), ['POST', 'call/end', { agentId: 'nova', callId: 'old-call' }]);
  assert.equal(race.sandbox.call.callId, 'new-call', "新通话还在");
  assert.deepEqual(race.appended, [], "旧结束不许刷新新通话");
  assert.deepEqual(race.statuses, [], "旧状态不许盖新通话");

  // keepalive 离开页面：不等重试，失败就直接结束尝试，并确实传 keepalive 给 api。
  const leave = harness(() => Promise.reject(new Error('页面走了')));
  leave.setCall('c3');
  await leave.fn.closeCall({ hangup: true, keepalive: true });
  assert.equal(leave.requests.length, 1);
  assert.equal(leave.requests[0][3].keepalive, true, "离开时请求带 keepalive");
  assert.equal(leave.timers.length, 0, "keepalive 失败不再排重试");
});
