/**
 * 她录的那一小段，送出去之前先转成宿主认得的 WAV（2026-12-10）。
 *
 * 现场：这台机器上 MediaRecorder 交出来的是 webm 字节，宿主的转写门口把它
 * 嗅成 video/webm，连报「media generation reference must be audio media」。
 * 后端按后缀认格式没用——同一份字节到宿主那侧就是视频容器。
 *
 * 所以在这里用浏览器的 OfflineAudioContext.decodeAudioData 解开、重采样到
 * 16k、混成单声道，再编码成 PCM16 WAV；MIME 就是 audio/wav，不靠改后缀装样子。
 * 普通语音（finishVoice）和通话（finishCallVoice）两条路共用这一个 helper。
 *
 * 两分钟封顶由调用方管；16k 单声道 PCM16 两分钟约 3.7MB，稳稳在后端 12MiB 内。
 */

/** 宿主转写与播放都吃的采样率。16k 是语音识别的常见下限，体积也最小。 */
export const VOICE_TARGET_SAMPLE_RATE = 16000;

/** 上传给后端的容器。后端 lib/voice-input.js 认它，落盘后缀也是 .wav。 */
export const VOICE_WAV_MIME = "audio/wav";

/** 写四个 ASCII 字节（RIFF/WAVE/fmt /data）。 */
function writeAscii(bytes, offset, text) {
  for (let i = 0; i < text.length; i += 1) bytes[offset + i] = text.charCodeAt(i);
}

/**
 * 单声道 float 采样 → PCM16 WAV 字节。
 *
 * 纯函数，不碰浏览器：头字段、钳位和逐点样本都能在 Node 里单测。
 * 超过 ±1 的样本钳到边界，NaN/Infinity 当 0，避免写出破音或坏帧。
 */
export function encodePcm16Wav(samples, sampleRate = VOICE_TARGET_SAMPLE_RATE) {
  const rate = Number(sampleRate);
  if (!Number.isFinite(rate) || rate <= 0) throw new Error("采样率不对，这段录音转不了");
  const total = Math.max(0, Number(samples?.length) || 0);
  const dataBytes = total * 2;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);

  writeAscii(bytes, 0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(bytes, 8, "WAVE");
  writeAscii(bytes, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // 单声道
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); // byteRate = rate * channels * bits/8
  view.setUint16(32, 2, true); // blockAlign
  view.setUint16(34, 16, true); // bitsPerSample
  writeAscii(bytes, 36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < total; i += 1) {
    let value = Number(samples[i]);
    if (!Number.isFinite(value)) value = 0;
    if (value > 1) value = 1;
    else if (value < -1) value = -1;
    // 负半轴用 32768，正半轴用 32767：两边都是满幅，不留偏。
    view.setInt16(offset, value < 0 ? Math.round(value * 32768) : Math.round(value * 32767), true);
    offset += 2;
  }
  return bytes;
}

/** 读错误名，拼进提示；拿不到就只说解不开。 */
function describeFailure(error) {
  const name = String(error?.name || "").trim();
  const message = String(error?.message || "").trim();
  return name || message || "未知原因";
}

function offlineContextCtor() {
  const scope = globalThis;
  return scope.OfflineAudioContext || scope.webkitOfflineAudioContext || null;
}

/** blob → ArrayBuffer。老 webview 没有 Blob.arrayBuffer 时退回 FileReader。 */
function blobToArrayBuffer(blob) {
  if (typeof blob?.arrayBuffer === "function") return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error ?? new Error("这段录音读不出来"));
    reader.readAsArrayBuffer(blob);
  });
}

/**
 * 浏览器解码 + 重采样 + 混单声道，返回 audio/wav 的 Blob。
 *
 * 解不开就说人话往上抛，绝不把原始 webm 冒充 wav 传给后端——那正是这次的病根。
 * `globalThis` 取构造器，Node 单测里没有网页音频接口，走的就是「解不了」那条提示。
 */
export async function recordedVoiceToWav(blob, { sampleRate = VOICE_TARGET_SAMPLE_RATE } = {}) {
  if (!blob || !blob.size) throw new Error("这段录音是空的，再说一句");
  const Ctor = offlineContextCtor();
  if (!Ctor) throw new Error("这个页面解不了录音，换个浏览器或用打字说");

  let decoded;
  try {
    // 解码只需要一个上下文；长度 1 的 OfflineAudioContext 就够当解码器用。
    decoded = await new Ctor(1, 1, sampleRate).decodeAudioData(await blobToArrayBuffer(blob));
  } catch (error) {
    throw new Error(`这段录音解不开（${describeFailure(error)}），再录一次试试`);
  }
  if (!decoded?.length) throw new Error("这段录音里没抓到声音，再录一次试试");

  // 目标时长按解码出来的真实时长算，离线渲染不依赖扬声器和用户手势。
  const length = Math.max(1, Math.ceil(decoded.duration * sampleRate));
  const offline = new Ctor(1, length, sampleRate); // 单声道上下文：立体声在这里就混成一路
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();

  let rendered;
  try {
    rendered = await offline.startRendering();
  } catch (error) {
    throw new Error(`这段录音转不过去（${describeFailure(error)}），再录一次试试`);
  }
  return new Blob([encodePcm16Wav(rendered.getChannelData(0), sampleRate)], { type: VOICE_WAV_MIME });
}
