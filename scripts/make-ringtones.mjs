/**
 * 来电铃声合成（2026-12-14 晚）。
 *
 * 为什么自己写：随包带的铃声不能有版权问题，也不该多占几 MB 去买素材。
 * 用纯计算合成，几十行 DSP 就能做出「有和声、起音柔和、带一点房间感」的短铃。
 *
 * 做法：正弦 + 少量泛音叠成音色，ADSR 包络避免爆音，最后过一遍
 * Schroeder 混响（4 个梳状 + 1 个全通）让声音不像贴着耳朵响。
 * 每段 4 秒左右，22050Hz 单声道 16bit，合成后转 64kbps MP3 随包（约 35KB 一段）。
 *
 * 生成：node scripts/make-ringtones.mjs
 * 输出：ui/assets/ringtone-<id>.mp3
 * 依赖：PATH 上的 ffmpeg（或环境变量 FFMPEG_PATH）用来把合成的 WAV 转成 MP3。
 *
 * 改铃声时只改这个文件里 RINGTONES 表，再跑一遍；设置页和手机端都读
 * lib/call-ringtone.js 里的同一张三档表，不用另改。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SR = 22050;
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "ui", "assets");

/** 音名转频率：A4 = 440，支持 C4 / F#3 / Bb4 这种写法。 */
const NOTE_BASE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function freq(name) {
  const m = /^([A-G])([#b]?)(-?\d)$/u.exec(String(name));
  if (!m) throw new Error(`认不出的音名：${name}`);
  const semi = NOTE_BASE[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
  const midi = (Number(m[3]) + 1) * 12 + semi;
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function emptyBuffer(seconds) {
  return new Float32Array(Math.round(SR * seconds));
}

/**
 * 加一个音。
 *
 * timbre：
 *   sine   纯净正弦，适合垫底和慢和弦
 *   tri    三角味（1、3、5 次谐波递减），亮一点，适合琶音
 *   glass  玻璃/铃铛的非谐泛音（1, 2.76, 5.4, 8.93），适合风铃
 *   box    八音盒（1, 3, 5 次谐波 + 极快衰减）
 */
function addTone(buf, { at = 0, freq: f, dur = 1.2, amp = 0.2, timbre = "sine", attack = 0.012, decay = 4.2 }) {
  const start = Math.round(at * SR);
  const len = Math.min(buf.length - start, Math.round(dur * SR + SR * 0.6));
  if (len <= 0) return;
  const partials = timbre === "tri"
    ? [[1, 1], [3, 0.28], [5, 0.12]]
    : timbre === "glass"
      ? [[1, 1], [2.76, 0.4], [5.4, 0.18], [8.93, 0.08]]
      : timbre === "box"
        ? [[1, 1], [3, 0.35], [5, 0.18]]
        : [[1, 1], [2, 0.16]];
  const atk = Math.max(1, Math.round(attack * SR));
  for (let i = 0; i < len; i += 1) {
    const t = i / SR;
    // 起音线性、尾巴指数衰减：不做这个会有「啪」的一声。
    const env = (i < atk ? i / atk : Math.exp(-(i - atk) / (SR * dur / decay)));
    let sample = 0;
    for (const [mult, weight] of partials) {
      sample += Math.sin(2 * Math.PI * f * mult * t) * weight;
    }
    buf[start + i] += sample * env * amp;
  }
}

/**
 * 混响：Schroeder 那套最小组合（4 梳状 + 1 全通）。
 * 目的不是做录音室，只是让铃有空间感、不那么刺耳。
 */
function reverb(buf, { feedback = 0.72, damp = 0.35, mix = 0.28 } = {}) {
  const scale = SR / 44100;
  const combs = [1116, 1188, 1277, 1356].map((d) => Math.round(d * scale));
  const allpass = Math.round(556 * scale);
  const wet = new Float32Array(buf.length);

  for (const delay of combs) {
    const line = new Float32Array(delay);
    let idx = 0;
    let low = 0;
    for (let i = 0; i < buf.length; i += 1) {
      const out = line[idx];
      // 一点点低通，混响尾音才不会发亮发刺
      low = out * (1 - damp) + low * damp;
      line[idx] = buf[i] + low * feedback;
      idx = (idx + 1) % delay;
      wet[i] += out * 0.25;
    }
  }
  // 全通，把梳状滤波那股「金属味」打散
  const ap = new Float32Array(allpass);
  let ai = 0;
  for (let i = 0; i < wet.length; i += 1) {
    const delayed = ap[ai];
    const input = wet[i];
    ap[ai] = input + delayed * 0.5;
    ai = (ai + 1) % allpass;
    wet[i] = delayed - input * 0.5;
  }

  for (let i = 0; i < buf.length; i += 1) {
    buf[i] = buf[i] * (1 - mix) + wet[i] * mix;
  }
  return buf;
}

/** 首尾各淡 30ms，避免播放器一开一停爆出咔哒声。 */
function fadeEdges(buf, ms = 30) {
  const n = Math.round(SR * ms / 1000);
  for (let i = 0; i < n && i < buf.length; i += 1) {
    buf[i] *= i / n;
    buf[buf.length - 1 - i] *= i / n;
  }
  return buf;
}

/** 正常化到 0.72 峰值：留足余量，各家播放器和系统音效叠起来不削波。 */
function normalize(buf, peak = 0.72) {
  let max = 0;
  for (const v of buf) max = Math.max(max, Math.abs(v));
  if (!max) return buf;
  const k = peak / max;
  for (let i = 0; i < buf.length; i += 1) buf[i] *= k;
  return buf;
}

function toWav16(buf) {
  const data = Buffer.alloc(buf.length * 2);
  for (let i = 0; i < buf.length; i += 1) {
    const v = Math.max(-1, Math.min(1, buf[i]));
    data.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);          // PCM 块大小
  header.writeUInt16LE(1, 20);            // 1 = PCM
  header.writeUInt16LE(1, 22);            // 单声道
  header.writeUInt32LE(SR, 24);
  header.writeUInt32LE(SR * 2, 28);       // 每秒字节数
  header.writeUInt16LE(2, 32);            // 每帧字节数
  header.writeUInt16LE(16, 34);           // 位深
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

// ── 六段铃声 ───────────────────────────────────────────────
// 一律走「和弦打底 + 分解在上面」的路子。
// 不写单音滴滴声：那是通知音，不是来电铃。

const RINGTONES = [
  {
    id: "clear",
    note: "清亮：C 大调分解和弦，亮而不尖",
    seconds: 4.4,
    build(buf) {
      const chord = ["C4", "E4", "G4"];
      for (const name of chord) addTone(buf, { freq: freq(name), dur: 3.2, amp: 0.06, timbre: "sine", attack: 0.25 });
      const arp = ["C5", "E5", "G5", "C6", "G5", "E5"];
      arp.forEach((name, i) => {
        addTone(buf, { at: i * 0.26, freq: freq(name), dur: 1.4, amp: 0.17, timbre: "tri", decay: 3.4 });
      });
      addTone(buf, { at: 1.62, freq: freq("F5"), dur: 1.1, amp: 0.13, timbre: "tri" });
      addTone(buf, { at: 1.88, freq: freq("A5"), dur: 1.1, amp: 0.12, timbre: "tri" });
      addTone(buf, { at: 2.14, freq: freq("C6"), dur: 1.6, amp: 0.14, timbre: "tri" });
      return reverb(buf, { mix: 0.24 });
    },
  },
  {
    id: "soft",
    note: "柔和：Am7 长和弦慢慢起，最不吵的一段",
    seconds: 4.6,
    build(buf) {
      for (const name of ["A3", "C4", "E4", "G4"]) {
        addTone(buf, { freq: freq(name), dur: 4.2, amp: 0.055, timbre: "sine", attack: 0.7, decay: 2.4 });
      }
      ["E5", "C5"].forEach((name, i) => {
        addTone(buf, { at: 0.9 + i * 0.55, freq: freq(name), dur: 2.4, amp: 0.1, timbre: "sine", attack: 0.18, decay: 2.8 });
      });
      addTone(buf, { at: 2.2, freq: freq("A5"), dur: 2.2, amp: 0.09, timbre: "sine", attack: 0.2, decay: 2.6 });
      return reverb(buf, { feedback: 0.78, mix: 0.34 });
    },
  },
  {
    id: "bell",
    note: "风铃：非谐泛音的玻璃音，稀疏地点几下",
    seconds: 4.2,
    build(buf) {
      const hits = [["C6", 0.0], ["G6", 0.42], ["E6", 0.86], ["C6", 1.5], ["A5", 1.72], ["E6", 2.35], ["G6", 2.8]];
      for (const [name, at] of hits) {
        addTone(buf, { at, freq: freq(name), dur: 1.9, amp: 0.14, timbre: "glass", attack: 0.004, decay: 3.6 });
      }
      // 底下一层很轻的垫音，纯铃铛会显得空
      for (const name of ["C4", "G4"]) {
        addTone(buf, { freq: freq(name), dur: 3.4, amp: 0.04, timbre: "sine", attack: 0.6, decay: 2.2 });
      }
      return reverb(buf, { feedback: 0.8, mix: 0.4 });
    },
  },
  {
    id: "box",
    note: "八音盒：短促清脆，旋律走一句再回来",
    seconds: 4.2,
    build(buf) {
      for (const name of ["F3", "A3", "C4"]) {
        addTone(buf, { freq: freq(name), dur: 3.6, amp: 0.05, timbre: "sine", attack: 0.4 });
      }
      const melody = [["A5", 0.0], ["C6", 0.34], ["F6", 0.68], ["E6", 1.12], ["C6", 1.46], ["D6", 1.9], ["A5", 2.24], ["C6", 2.76]];
      for (const [name, at] of melody) {
        addTone(buf, { at, freq: freq(name), dur: 0.9, amp: 0.16, timbre: "box", attack: 0.003, decay: 5.5 });
      }
      return reverb(buf, { mix: 0.22 });
    },
  },
  {
    id: "duo",
    note: "和声：两条线三度并行，像两个人在说话",
    seconds: 4.4,
    build(buf) {
      for (const name of ["F3", "C4"]) {
        addTone(buf, { freq: freq(name), dur: 4, amp: 0.05, timbre: "sine", attack: 0.5 });
      }
      const upper = [["F4", 0.0, 1.2], ["A4", 0.3, 1.2], ["C5", 0.62, 1.4], ["A4", 1.5, 1.2], ["G4", 1.9, 1.3], ["C5", 2.3, 1.6]];
      for (const [name, at, dur] of upper) {
        addTone(buf, { at, freq: freq(name), dur, amp: 0.12, timbre: "sine", attack: 0.06, decay: 3 });
      }
      const lower = [["A3", 0.0, 1.3], ["C4", 0.3, 1.3], ["E4", 0.62, 1.5], ["C4", 1.5, 1.2], ["B3", 1.9, 1.3], ["E4", 2.3, 1.7]];
      for (const [name, at, dur] of lower) {
        addTone(buf, { at, freq: freq(name), dur, amp: 0.09, timbre: "tri", attack: 0.06, decay: 3 });
      }
      return reverb(buf, { mix: 0.3 });
    },
  },
  {
    id: "night",
    note: "夜色：Dm 慢和弦垫底，高位点缀很远",
    seconds: 4.6,
    build(buf) {
      for (const name of ["D3", "F3", "A3", "C4"]) {
        addTone(buf, { freq: freq(name), dur: 4.4, amp: 0.06, timbre: "sine", attack: 0.9, decay: 2 });
      }
      const dots = [["A5", 0.6], ["F5", 1.4], ["D6", 2.2], ["A5", 3.0]];
      for (const [name, at] of dots) {
        addTone(buf, { at, freq: freq(name), dur: 1.6, amp: 0.07, timbre: "glass", attack: 0.02, decay: 4 });
      }
      return reverb(buf, { feedback: 0.82, mix: 0.42 });
    },
  },
];

fs.mkdirSync(OUT_DIR, { recursive: true });
const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-ringtones-"));
const rows = [];
for (const row of RINGTONES) {
  const buf = emptyBuffer(row.seconds);
  row.build(buf);
  fadeEdges(buf);
  normalize(buf);
  const wav = path.join(tmpDir, `ringtone-${row.id}.wav`);
  fs.writeFileSync(wav, toWav16(buf));
  const file = path.join(OUT_DIR, `ringtone-${row.id}.mp3`);
  const res = spawnSync(ffmpeg, ["-y", "-loglevel", "error", "-i", wav, "-codec:a", "libmp3lame", "-b:a", "64k", "-ac", "1", file], { stdio: "inherit" });
  if (res.error || res.status !== 0) {
    throw new Error(`转 MP3 失败（需要 PATH 上的 ffmpeg，或设 FFMPEG_PATH）：${res.error?.message ?? `退出码 ${res.status}`}`);
  }
  rows.push({ id: row.id, file: path.basename(file), bytes: fs.statSync(file).size, seconds: buf.length / SR });
}
fs.rmSync(tmpDir, { recursive: true, force: true });

// 旧版本留下的三段（2026-12-14 之前）：她嫌「干脆」难听、其余也太单薄，
// 整批换掉。删掉它们，包和目录都不留旧文件。
for (const legacy of ["ringtone-bright.wav", "ringtone-crisp.wav", "ringtone-soft-old.wav"]) {
  const file = path.join(OUT_DIR, legacy);
  if (fs.existsSync(file)) fs.rmSync(file);
}
// 2026-12-15 起随包的是 mp3；本地如果还留着旧的 wav，一并清掉免得两套并存。
for (const row of RINGTONES) {
  const file = path.join(OUT_DIR, `ringtone-${row.id}.wav`);
  if (fs.existsSync(file)) fs.rmSync(file);
}
// soft 这个名字新的还在用（重制过），旧的那份已经被上面整段覆盖，不用单独删。

for (const row of rows) {
  console.log(`${row.id.padEnd(6)} ${String(row.seconds.toFixed(2)).padStart(5)}s ${String(Math.round(row.bytes / 1024)).padStart(4)}KB`);
}
console.log(`共 ${rows.length} 段，输出到 ${OUT_DIR}`);
