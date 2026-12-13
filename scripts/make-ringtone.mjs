// 生成来电铃声（2026-12-13）。自己合成，不用任何第三方素材。
//
// 她说「跟提示音一样，你自己合成一段就行」，但也说不要循环、别乱。
// 所以每段六秒上下，播完就停：一段完整的短旋律，不是无限循环的铃。
//
// 用法：node scripts/make-ringtone.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SR = 11025;
const DURATION = 6;
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(root, "ui", "assets");

const NOTE = { C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0, B4: 493.88, C5: 523.25, D5: 587.33, E5: 659.25, G5: 783.99, A5: 880.0 };

function tone(buf, start, freq, dur, amp, kind = "sine", decay = 0.45) {
  const from = Math.max(0, Math.floor(start * SR));
  const to = Math.min(buf.length, Math.floor((start + dur) * SR));
  const attack = 0.012;
  for (let i = from; i < to; i += 1) {
    const t = i / SR - start;
    const env = t < attack ? t / attack : Math.exp(-(t - attack) / decay);
    const phase = 2 * Math.PI * freq * t;
    let v;
    if (kind === "tri") v = (2 / Math.PI) * Math.asin(Math.sin(phase));
    else if (kind === "square") v = Math.sign(Math.sin(phase)) * 0.55;
    else v = Math.sin(phase);
    // 一点二次泛音，免得纯正弦太闷
    v += 0.22 * Math.sin(2 * phase);
    buf[i] += v * env * amp;
  }
}

function noise(buf, start, dur, amp) {
  const from = Math.max(0, Math.floor(start * SR));
  const to = Math.min(buf.length, Math.floor((start + dur) * SR));
  let seed = 12345;
  for (let i = from; i < to; i += 1) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const rnd = (seed / 0x7fffffff) * 2 - 1;
    const t = i / SR - start;
    buf[i] += rnd * Math.exp(-t / 0.02) * amp;
  }
}

function render(notes) {
  const buf = new Float32Array(Math.floor(SR * DURATION));
  for (const n of notes) tone(buf, n.at, NOTE[n.f], n.dur, n.amp ?? 0.32, n.kind ?? "sine", n.decay ?? 0.45);
  // 归一化到 -3dB，避免削波
  let peak = 0;
  for (const v of buf) peak = Math.max(peak, Math.abs(v));
  const gain = peak > 0 ? 0.7 / peak : 1;
  const pcm = Buffer.alloc(buf.length * 2);
  for (let i = 0; i < buf.length; i += 1) {
    const v = Math.max(-1, Math.min(1, buf[i] * gain));
    pcm.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SR, 24);
  header.writeUInt32LE(SR * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

// 清亮：上行三音，像一声「喂」探头。
const bright = [
  { at: 0.0, f: "C5", dur: 0.7, kind: "tri", amp: 0.34 },
  { at: 0.22, f: "E5", dur: 0.7, kind: "tri", amp: 0.32 },
  { at: 0.44, f: "G5", dur: 1.5, kind: "tri", amp: 0.3, decay: 0.7 },
  { at: 1.9, f: "E5", dur: 0.6, kind: "tri", amp: 0.26 },
  { at: 2.1, f: "G5", dur: 1.6, kind: "tri", amp: 0.28, decay: 0.8 },
  { at: 3.7, f: "C5", dur: 0.6, kind: "tri", amp: 0.24 },
  { at: 3.9, f: "E5", dur: 0.6, kind: "tri", amp: 0.24 },
  { at: 4.1, f: "A5", dur: 1.6, kind: "tri", amp: 0.22, decay: 0.9 },
];

// 软：缓慢的两音，像隔着被子叫你。
const soft = [
  { at: 0.0, f: "A4", dur: 1.2, kind: "sine", amp: 0.3, decay: 0.9 },
  { at: 0.5, f: "C5", dur: 1.6, kind: "sine", amp: 0.26, decay: 1.1 },
  { at: 2.2, f: "A4", dur: 1.2, kind: "sine", amp: 0.28, decay: 0.9 },
  { at: 2.7, f: "D5", dur: 1.8, kind: "sine", amp: 0.24, decay: 1.2 },
  { at: 4.5, f: "C5", dur: 1.5, kind: "sine", amp: 0.2, decay: 1.2 },
];

// 干脆：两下短音，像敲门。
const crisp = [
  { at: 0.0, f: "E5", dur: 0.16, kind: "square", amp: 0.3, decay: 0.12 },
  { at: 0.24, f: "E5", dur: 0.16, kind: "square", amp: 0.3, decay: 0.12 },
  { at: 0.9, f: "G5", dur: 0.16, kind: "square", amp: 0.28, decay: 0.12 },
  { at: 1.14, f: "G5", dur: 0.16, kind: "square", amp: 0.28, decay: 0.12 },
  { at: 1.8, f: "E5", dur: 0.16, kind: "square", amp: 0.3, decay: 0.12 },
  { at: 2.04, f: "E5", dur: 0.16, kind: "square", amp: 0.3, decay: 0.12 },
  { at: 2.7, f: "C5", dur: 0.16, kind: "square", amp: 0.26, decay: 0.12 },
  { at: 2.94, f: "C5", dur: 0.16, kind: "square", amp: 0.26, decay: 0.12 },
];

fs.mkdirSync(outDir, { recursive: true });
const outputs = [
  ["ringtone-bright.wav", bright],
  ["ringtone-soft.wav", soft],
  ["ringtone-crisp.wav", crisp],
];
for (const [file, notes] of outputs) {
  const buf = render(notes);
  fs.writeFileSync(path.join(outDir, file), buf);
  console.log(`${file}  ${(buf.length / 1024).toFixed(1)} KB`);
}
// crisp 里那两下敲门不用噪声，留着这个函数给以后的音色用
void noise;
