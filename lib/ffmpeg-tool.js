/**
 * 找一把能用的 ffmpeg，并把碎片化的 B 站音轨重封装成模型吃得下的样子。
 *
 * 为什么非它不可：B 站 DASH 音轨是 fMP4，MiMo 拒收（见 audio-container.js）。
 * 重封装只是把结构重排一遍、音频数据原样不动（-c:a copy），三分钟的歌零点几秒就完，
 * 不涉及解码，也不改变音质。
 *
 * 找的次序是「先系统、后包内」：
 *  1. 环境变量 CHAHU_FFMPEG 指哪儿用哪儿（排障时最省事）；
 *  2. 系统 PATH 里的 ffmpeg —— 她自己装过就用她那份，不重复占空间；
 *  3. 包内自带的那份 —— 谁都没装的时候兜底，装在 assets/ffmpeg 下。
 *
 * 找不到就不找：返回 null，上层如实说「这台机器没装 ffmpeg，B 站链接听不了」，
 * 不假装能听，也不悄悄换成「只看字幕」。
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);
const PROBE_TIMEOUT = 8_000;
const REMUX_TIMEOUT = 90_000;

/** 进程内缓存：一台机器上找一次就够，别每首歌都去探一遍。 */
let cached = null;

function candidates(appDir) {
  const list = [];
  const env = String(process.env.CHAHU_FFMPEG || "").trim();
  if (env) list.push({ path: env, source: "env" });
  list.push({ path: "ffmpeg", source: "system" });
  if (appDir) {
    list.push({ path: path.join(appDir, "assets", "ffmpeg", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg"), source: "bundled" });
    list.push({ path: path.join(appDir, "lib", "vendor", "ffmpeg", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg"), source: "bundled" });
  }
  return list;
}

async function probe(candidate) {
  if (candidate.source === "bundled" && !fs.existsSync(candidate.path)) return false;
  try {
    const { stdout } = await execFileP(candidate.path, ["-hide_banner", "-version"], {
      timeout: PROBE_TIMEOUT, windowsHide: true, maxBuffer: 1024 * 1024,
    });
    // 认这一行：没这一行就不是 ffmpeg，别拿别的同名程序往下跑。
    return /ffmpeg version/iu.test(String(stdout || ""));
  } catch {
    return false;
  }
}

/**
 * @returns {Promise<{path: string, source: string}|null>}
 */
export async function resolveFfmpeg(appDir = null) {
  if (cached !== null) return cached;
  for (const candidate of candidates(appDir)) {
    // eslint-disable-next-line no-await-in-loop
    if (await probe(candidate)) {
      cached = { path: candidate.path, source: candidate.source };
      return cached;
    }
  }
  cached = false;
  return null;
}

/** 只给测试和排障用：清掉缓存，重新找一遍。 */
export function resetFfmpegCache() {
  cached = null;
}

function tempPair(baseDir) {
  // 临时文件必须建在 App 自己可写的地方。
  // 实测坑：用 os.tmpdir() 会直接被 Node 权限模型抦下——
  // 「Access to this API has been restricted. Use --allow-fs-write to manage permissions.」，
  // 而 v2 App 默认只放开自己的数据目录。
  const dir = fs.mkdtempSync(path.join(baseDir, "ffmpeg-run-"));
  return {
    dir,
    input: path.join(dir, "in.bin"),
    output: path.join(dir, "out.m4a"),
    cleanup() {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 删不掉就留着，下次启动不会读它 */ }
    },
  };
}

/**
 * 重封装成标准 m4a。
 *
 * -c:a copy：音频数据原样搬，不解码、不重编码，所以快且无损；
 * +faststart：把索引挪到文件头。实测不加也能被读，但加了更接近「正常 mp4」的形状，
 * 免得换一家模型又卡在同一个地方。
 */
export async function remuxToStandardM4a(ffmpegPath, inputBytes, { timeoutMs = REMUX_TIMEOUT, tmpDir = null } = {}) {
  if (!ffmpegPath) return { ok: false, reason: "no-ffmpeg" };
  const bytes = Buffer.isBuffer(inputBytes) ? inputBytes : Buffer.from(inputBytes ?? []);
  if (!bytes.length) return { ok: false, reason: "empty-input" };
  if (!tmpDir) return { ok: false, reason: "no-tmp-dir" };
  let files = null;
  try {
    files = tempPair(tmpDir);
    fs.writeFileSync(files.input, bytes);
    await execFileP(ffmpegPath, [
      "-y", "-hide_banner", "-loglevel", "error",
      "-i", files.input,
      "-vn", "-c:a", "copy",
      "-movflags", "+faststart",
      files.output,
    ], { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
    const out = fs.readFileSync(files.output);
    if (!out.length) return { ok: false, reason: "empty-output" };
    return { ok: true, bytes: out };
  } catch (error) {
    // 进程权限没给（v2 App 默认不给子进程）和「ffmpeg 报错」不是一回事，分开说。
    const code = String(error?.code ?? "");
    if (code === "ERR_ACCESS_DENIED") return { ok: false, reason: "spawn-denied" };
    if (code === "ENOENT") return { ok: false, reason: "no-ffmpeg" };
    if (code === "ETIMEDOUT" || /timed? ?out/iu.test(String(error?.message ?? ""))) return { ok: false, reason: "timeout" };
    return { ok: false, reason: `ffmpeg-failed:${String(error?.stderr ?? error?.message ?? "").trim().slice(0, 160)}` };
  } finally {
    files?.cleanup();
  }
}

/** 给设置页和诊断看的：这台机器眼下能不能重封装。 */
export async function ffmpegStatus(appDir = null) {
  const found = await resolveFfmpeg(appDir);
  return found ? { ok: true, source: found.source } : { ok: false, source: "" };
}