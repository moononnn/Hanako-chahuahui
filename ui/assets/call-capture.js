/**
 * 免按键连续通话的本地收音与断句（2026-12-12）。
 *
 * 打电话不再按一下说一句：接通就开麦，声音在本地按音量断句，安静时一句都不上传。
 * 断句这件事全部在 `createCallSegmenter` 里做（纯函数、Node 里能单测）：
 *
 * - 开口前留一小段预缓冲，第一个字不会被削掉；
 * - 短促的响动（咳嗽、碰桌子）攒不够说话时长，直接丢掉，不当一句；
 * - 说话中约 0.8 秒没声就断一句；
 * - 一直说不停也有硬上限，到了就当场封一句，接着听下一段；
 * - 暂停时一帧都不留：等回复、放伙伴声音的时候，不能把扬声器里的声音录回去；
 *   暂停同时把轨道的 enabled 关掉，静音就是真静音，不只是不收句。
 *
 * 收音走 AudioContext + ScriptProcessorNode（宿主的 InputArea.tsx 也是这条路），
 * 不碰 MediaRecorder：通话这条要的就是 PCM，收进来直接编码成 16k 单声道 PCM16 WAV，
 * 跟普通语音那条（webm → 解码 → WAV）不是一个来路。
 */

import { encodePcm16Wav, VOICE_TARGET_SAMPLE_RATE } from "./voice-recording.js";

/** 断句参数。音量门槛加上说话时长门槛：响一下就过去的当噪声，真说完 0.8 秒才断。 */
export const CALL_VAD = Object.freeze({
  /** 超过这个音量开始攒话，是否成句还看累计说话时长。 */
  startRms: 0.018,
  /** 已经在说时用它判「还在说」，比开口门槛低一点，免得句中气口被当成停顿。 */
  keepRms: 0.01,
  /** 连续响够这么久才算「还在说」：键盘、碰桌这种一两帧的短响不把静音计时打回重来。 */
  keepHoldMs: 60,
  /** 开口前留的预缓冲：够接住第一个字的起音，又不会拖太长。 */
  prebufferMs: 320,
  /** 这么短的响动当噪声，不当一句。 */
  minSpeechMs: 240,
  /** 说完之后多久没声就断句（0.7–0.9 秒之间取中）。 */
  silenceMs: 800,
  /** 一直说不停的硬上限（30–45 秒之间）。 */
  hardLimitMs: 35000,
  /** 断出来不足这个长度的一段不送：多半是半声叹气。 */
  minSegmentMs: 500,
});

/**
 * 伙伴说话时的插话监听（2026-12-16）。
 * 播放中麦克风不再整个关掉，而是留一个比正常开口更高的门槛：
 * 连续响够 confirmMs 才认定是她在说话，立刻停播，并把她起音前 bufferMs 的声音一起接着收。
 * 门槛留得高一点，是为了让扬声器漏回来的一点点回音不轻易把话截断。
 */
export const CALL_BARGEIN = Object.freeze({
  startRms: 0.032,
  keepRms: 0.016,
  confirmMs: 180,
  bufferMs: 900,
});

function pushBargeFrame(barge, frame, frameMs, sampleRate) {
  barge.frames.push(frame);
  barge.framesMs += frameMs;
  while (barge.frames.length > 1 && barge.framesMs - frameMsOf(barge.frames[0], sampleRate) >= CALL_BARGEIN.bufferMs) {
    barge.framesMs -= frameMsOf(barge.frames.shift(), sampleRate);
  }
  const level = frameRms(frame);
  if (level >= CALL_BARGEIN.startRms) barge.speechMs += frameMs;
  else if (barge.speechMs > 0 && level >= CALL_BARGEIN.keepRms) barge.speechMs += frameMs;
  else barge.speechMs = Math.max(0, barge.speechMs - frameMs);
  return barge.speechMs >= CALL_BARGEIN.confirmMs;
}

/** 一帧的均方根音量。纯函数，测试直接喂波形。 */
export function frameRms(samples) {
  const length = Number(samples?.length) || 0;
  if (!length) return 0;
  let sum = 0;
  for (let i = 0; i < length; i += 1) {
    const value = Number(samples[i]) || 0;
    sum += value * value;
  }
  return Math.sqrt(sum / length);
}

/**
 * 重采样。通话收进来多半是 48k，上传要 16k。
 *
 * 降采样按窗口取平均（不是隔几个取一个），免得高频噪声折叠回来变成刺耳的杂音；
 * 升采样走线性插值。长度按 `样本数 / 比率` 取，时间轴不会越走越长。
 */
export function resampleToRate(samples, fromRate, toRate = VOICE_TARGET_SAMPLE_RATE) {
  const total = Number(samples?.length) || 0;
  if (!total) return new Float32Array(0);
  const from = Number(fromRate);
  const to = Number(toRate);
  if (!Number.isFinite(from) || from <= 0 || !Number.isFinite(to) || to <= 0) {
    throw new Error("采样率不对，这段录音转不了");
  }
  if (from === to) return Float32Array.from(samples);
  const ratio = from / to;
  const length = Math.max(1, Math.floor(total / ratio));
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    if (ratio > 1) {
      const start = Math.floor(i * ratio);
      const end = Math.min(total, Math.floor((i + 1) * ratio) || start + 1);
      let sum = 0;
      let count = 0;
      for (let j = start; j < end; j += 1) {
        sum += samples[j];
        count += 1;
      }
      out[i] = count ? sum / count : 0;
    } else {
      const pos = i * ratio;
      const left = Math.min(total - 1, Math.floor(pos));
      const right = Math.min(total - 1, left + 1);
      const frac = pos - left;
      out[i] = samples[left] * (1 - frac) + samples[right] * frac;
    }
  }
  return out;
}

/** 一段断好的声音 → PCM16 WAV 字节（16k 单声道，后端与播放器都吃这个）。 */
export function segmentToWavBytes(segment, { sampleRate = VOICE_TARGET_SAMPLE_RATE } = {}) {
  const samples = segment?.samples;
  if (!samples?.length) throw new Error("这段没收到声音，再说一次");
  const sourceRate = Number(segment.sampleRate) > 0 ? Number(segment.sampleRate) : sampleRate;
  return encodePcm16Wav(resampleToRate(samples, sourceRate, sampleRate), sampleRate);
}

function frameMsOf(samples, sampleRate) {
  return (samples.length / sampleRate) * 1000;
}

/**
 * 音量断句器。喂 PCM 帧，吐句子；没吐就是没到一句。
 *
 * `push(frame, sampleRate)` 返回 `{ samples, sampleRate, durationMs, reason, speechMs }`
 * 或者 `null`（安静、太短、暂停中、正在攒）。`reason` 是 `silence`（说完了）
 * 或 `limit`（一直说不停，被硬上限封住）。
 *
 * `setPaused(true)` 会把正在攒的那半句和预缓冲一起丢掉——那是她按了静音、
 * 或者伙伴正在说话，这半句本来就不该传出去。
 */
export function createCallSegmenter(options = {}) {
  const config = { ...CALL_VAD, ...(options || {}) };
  let paused = false;
  let active = false;
  let parts = [];
  let totalSamples = 0;
  let sampleRate = 0;
  let speechMs = 0;
  let silenceMs = 0;
  let prebuffer = [];
  let prebufferMs = 0;
  let dropped = 0;
  /** 已经确认「还在说」之后才逐帧记说话时长；未确认的一小串响动先攒在 loudMs。 */
  let speakingNow = false;
  let loudMs = 0;

  function clearBuffers() {
    parts = [];
    totalSamples = 0;
    speechMs = 0;
    silenceMs = 0;
    prebuffer = [];
    prebufferMs = 0;
    speakingNow = false;
    loudMs = 0;
    active = false;
  }

  function mergeParts() {
    const merged = new Float32Array(totalSamples);
    let offset = 0;
    for (const part of parts) {
      merged.set(part, offset);
      offset += part.length;
    }
    return merged;
  }

  function takeSegment(reason) {
    return {
      samples: mergeParts(),
      sampleRate,
      durationMs: (totalSamples / sampleRate) * 1000,
      reason,
      speechMs,
    };
  }

  function bufferPrebuffer(samples, frameMs) {
    prebuffer.push(samples);
    prebufferMs += frameMs;
    while (prebuffer.length > 1 && prebufferMs - frameMsOf(prebuffer[0], sampleRate) >= config.prebufferMs) {
      prebufferMs -= frameMsOf(prebuffer.shift(), sampleRate);
    }
  }

  function emitIfReady() {
    const durationMs = (totalSamples / sampleRate) * 1000;
    if (durationMs >= config.hardLimitMs) {
      const segment = takeSegment("limit");
      // 一直被硬上限封着也不是办法：这一段交了，接着听下一段。
      parts = [];
      totalSamples = 0;
      speechMs = 0;
      silenceMs = 0;
      speakingNow = false;
      loudMs = 0;
      active = true;
      return segment;
    }
    if (silenceMs >= config.silenceMs) {
      const segment = takeSegment("silence");
      const speech = speechMs;
      clearBuffers();
      if (speech < config.minSpeechMs || segment.durationMs < config.minSegmentMs) {
        dropped += 1;
        return null;
      }
      return segment;
    }
    return null;
  }

  function push(samples, rate = VOICE_TARGET_SAMPLE_RATE) {
    if (!samples?.length) return null;
    const frameRate = Number(rate);
    if (!Number.isFinite(frameRate) || frameRate <= 0) throw new Error("采样率不对，收不了音");
    if (sampleRate && sampleRate !== frameRate) clearBuffers();
    sampleRate = frameRate;
    if (paused) return null; // 暂停时连缓冲都不进：伙伴的声音一句都不留
    const frameMs = frameMsOf(samples, frameRate);
    const level = frameRms(samples);

    if (!active) {
      bufferPrebuffer(samples, frameMs);
      if (level < config.startRms) return null;
      // 开口了：把预缓冲整段接上，第一个字的起音也在这段里。
      parts = prebuffer.slice();
      totalSamples = parts.reduce((sum, part) => sum + part.length, 0);
      prebuffer = [];
      prebufferMs = 0;
      active = true;
      speechMs = frameMs;
      silenceMs = 0;
      return emitIfReady();
    }

    parts.push(samples);
    totalSamples += samples.length;
    if (level >= config.keepRms) {
      if (speakingNow) {
        speechMs += frameMs;
        silenceMs = 0;
      } else {
        // 刚响起来还不知是说话还是敲键盘：攒够 keepHoldMs 才认，短响就继续当静音计时。
        loudMs += frameMs;
        if (loudMs >= config.keepHoldMs) {
          speakingNow = true;
          speechMs += loudMs;
          loudMs = 0;
          silenceMs = 0;
        } else {
          silenceMs += frameMs;
        }
      }
    } else {
      speakingNow = false;
      loudMs = 0;
      silenceMs += frameMs;
    }
    return emitIfReady();
  }

  return {
    config,
    push,
    setPaused(value) {
      const next = Boolean(value);
      if (next === paused) return;
      paused = next;
      // 按静音或让出麦克风时，正攒着的那半句不留：那不该被当成一句发出去。
      if (paused) clearBuffers();
    },
    isPaused: () => paused,
    isCapturing: () => active,
    reset() {
      clearBuffers();
      sampleRate = 0;
      dropped = 0;
    },
    stats: () => ({ active, paused, dropped, bufferedMs: sampleRate ? (totalSamples / sampleRate) * 1000 : 0 }),
  };
}

/** 拿不到麦克风时把原因说清楚，别把四种情况糊成一句。 */
export function micFailureText(error) {
  const name = String(error?.name || "");
  const raw = String(error?.message || "").trim();
  if (name === "NotAllowedError" || name === "SecurityError") return "麦克风权限被拒绝，可能被宿主或系统挡了";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "这台机器上找不到能用的麦克风";
  if (name === "NotReadableError" || name === "TrackStartError") return "麦克风被别的软件占着，先关掉它";
  if (name === "AbortError") return "麦克风刚启动就被打断了，再试一次";
  return raw ? `麦克风打不开：${raw}` : "麦克风打不开";
}

function stopStream(stream) {
  if (!stream) return;
  for (const track of stream.getTracks?.() ?? []) {
    try { track.stop(); } catch { /* 已经停了 */ }
  }
}

/** 关音频上下文：返回 promise 的吞掉，抛错也吞掉。收尾不该把主流程带倒。 */
function closeQuietly(context) {
  if (!context) return;
  try {
    const closing = context.close?.();
    if (closing?.catch) closing.catch(() => {});
  } catch { /* 关不上就算了 */ }
}

/** 拼错误原因：名字和话都留着，界面上一眼认得出是权限、挂起还是接口没搭起来。 */
function describeCause(error) {
  const name = String(error?.name || "").trim();
  const message = String(error?.message || "").trim();
  if (message && name) return `${message}（${name}）`;
  return message || name || "未知原因";
}

/**
 * 浏览器这头的收音器：`start()` 开麦，`setPaused()` 暂停/恢复，`stop()` 全放。
 *
 * 一条铁律：任何 await 回来都先看 `closed`。挂断常常比授权先到，
 * 迟到的 stream 必须当场 stop，不能留一盏没人管的麦克风亮着。
 */
export function createCallCapture(handlers = {}) {
  const { onSegment = () => {}, options = {} } = handlers || {};
  const segmenter = createCallSegmenter(options);
  const state = {
    closed: false,
    paused: false,
    starting: false,
    stream: null,
    context: null,
    source: null,
    processor: null,
    sink: null,
    /** 伙伴说话时的插话监听；不是 null 时保留一小段最近的声音，等确认她开口。 */
    barge: null,
  };

  function teardown() {
    const context = state.context;
    state.context = null;
    if (state.processor) {
      try { state.processor.onaudioprocess = null; } catch { /* 已经断了 */ }
      try { state.processor.disconnect(); } catch { /* 已经断了 */ }
      state.processor = null;
    }
    if (state.source) {
      try { state.source.disconnect(); } catch { /* 已经断了 */ }
      state.source = null;
    }
    if (state.sink) {
      try { state.sink.disconnect(); } catch { /* 已经断了 */ }
      state.sink = null;
    }
    stopStream(state.stream);
    state.stream = null;
    state.barge = null;
    closeQuietly(context);
  }

  /** 轨道的静音开关：真关掉采集，不只是不收句。 */
  function setTrackEnabled(enabled) {
    const tracks = state.stream?.getAudioTracks?.() ?? state.stream?.getTracks?.() ?? [];
    for (const track of tracks) {
      try { track.enabled = Boolean(enabled); } catch { /* 已经停了 */ }
    }
  }

  /** 后台回来时音频上下文常是挂起的：恢复收听前先叫一声，叫不醒就等下一次。 */
  function resumeIfSuspended() {
    const context = state.context;
    if (!context || state.closed || context.state !== "suspended") return;
    try {
      const resuming = context.resume?.();
      if (resuming?.catch) resuming.catch(() => {});
    } catch { /* 起不来就先这样 */ }
  }

  async function start() {
    if (state.closed || state.stream || state.starting) return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("这个页面拿不到麦克风接口");
    }
    const AudioCtor = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioCtor) throw new Error("这个页面开不了音频上下文，收不了音");
    state.starting = true;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (error) {
      state.starting = false;
      if (state.closed) return; // 挂断已经发生，不追着报错了
      throw new Error(micFailureText(error));
    }
    state.starting = false;
    if (state.closed) {
      // 授权比挂断慢一步：迟到的那路 stream 也得当场停掉。
      stopStream(stream);
      return;
    }
    state.stream = stream;

    let context = null;
    // 起不来就把已经拿到的都放掉：不能留一盏亮着却没人用的麦，也不能把半套音轨连着。
    const dropLocal = () => {
      if (state.stream === stream) teardown();
    };

    try {
      context = new AudioCtor();
      state.context = context;
    } catch (error) {
      dropLocal();
      if (state.closed) return;
      throw new Error(`音频上下文打不开（${describeCause(error)}）`);
    }

    // 被系统挂起时先叫一声。哄不起来就别装着在收：界面得知道这一路没通。
    if (context.state === "suspended") {
      try {
        await context.resume();
      } catch (error) {
        dropLocal();
        if (state.closed) return;
        throw new Error(`音频上下文起不来（${describeCause(error)}），再试一次`);
      }
    }
    if (state.closed) { dropLocal(); return; }
    if (context.state !== "running") {
      dropLocal();
      throw new Error("音频上下文没起来（被系统挂起了），再试一次");
    }

    let source;
    let processor;
    let sink;
    try {
      source = context.createMediaStreamSource(stream);
      processor = context.createScriptProcessor(1024, 1, 1);
      sink = context.createGain();
      sink.gain.value = 0; // 只为让 ScriptProcessor 跑起来，不把麦克风放回扬声器
      source.connect(processor);
      processor.connect(sink);
      sink.connect(context.destination);
    } catch (error) {
      dropLocal();
      if (state.closed) return;
      throw new Error(`收音频这路没搭起来（${describeCause(error)}）`);
    }

    state.source = source;
    state.processor = processor;
    state.sink = sink;

    setTrackEnabled(!state.paused);
    processor.onaudioprocess = (event) => {
      if (state.closed) return;
      const input = event?.inputBuffer;
      if (!input) return;
      const channel = input.getChannelData(0);
      const frame = new Float32Array(channel.length);
      frame.set(channel);
      const rate = context.sampleRate;
      if (state.barge) {
        // 播放中的插话监听：先在小缓冲里等确认，确认前不往断句器里送。
        const barge = state.barge;
        const frameMs = (frame.length / rate) * 1000;
        if (!pushBargeFrame(barge, frame, frameMs, rate)) return;
        state.barge = null;
        state.paused = false;
        try { barge.onBargeIn?.(); } catch { /* 上层处理失败也照样接着收她的话 */ }
        if (state.closed) return;
        segmenter.setPaused(false);
        for (const buffered of barge.frames) {
          const segment = segmenter.push(buffered, rate);
          if (segment && !state.closed) onSegment(segment);
        }
        return;
      }
      if (segmenter.isPaused()) return; // 暂停时连拷贝都省了
      const segment = segmenter.push(frame, rate);
      if (!segment || state.closed) return;
      onSegment(segment);
    };
  }

  function setPaused(value) {
    state.paused = Boolean(value);
    state.barge = null;
    segmenter.setPaused(state.paused);
    // 不只是不收句：轨道本身也关掉，硬件那一路别再采（静音就是真静音）。
    setTrackEnabled(!state.paused);
    if (!state.paused) resumeIfSuspended();
  }

  /**
   * 伙伴开始说话时打开插话监听，播完/出错时关掉。
   * 打开时麦克风轨重新接上，但断句器仍保持暂停；只有确认她在说话，
   * 才在 onBargeIn 里停播并把刚才缓冲的起音一起送进断句器。
   */
  function setBargeIn(enabled, onBargeIn = null) {
    if (state.closed) return;
    if (!enabled) {
      state.barge = null;
      if (state.stream) setTrackEnabled(!state.paused);
      return;
    }
    if (!state.stream || !state.context) return;
    state.barge = { frames: [], framesMs: 0, speechMs: 0, onBargeIn };
    setTrackEnabled(true);
    resumeIfSuspended();
  }

  function stop() {
    if (state.closed) return;
    state.closed = true;
    teardown();
  }

  return {
    start,
    stop,
    setPaused,
    setBargeIn,
    isPaused: () => state.paused,
    isBargeIn: () => Boolean(state.barge),
    isRunning: () => Boolean(state.stream) && !state.closed,
    segmenter,
  };
}
