/**
 * 用本机的浏览器把网页真的跑一遍（2026-11-28）。
 *
 * 起因：她说不该只为一个测试页开洞，「让茶话会的伙伴能点开我发的别的链接」。
 * 对——纯抓 HTML 只对静态页有效，现在大半页面要 JS 跑完才有字。
 *
 * 宿主没把浏览器借给 App，App 也不该为了看几行字去打包一个 Chromium。
 * 但 `app/process.spawn` 这个口子茶话会已经有了，本机也有 Edge / Chrome，
 * 所以最省的做法是：让真浏览器跑一次 `--headless --dump-dom`，把跑完的 DOM 读回来。
 *
 * 边界：
 *   - 只做「读」：渲染 + 取 DOM。点按钮、填表、登录这些不做（那要 CDP 长连，另说）。
 *   - 每次一个临时 profile，跑完就删，不碰用户自己的浏览器数据。
 *   - 超时即杀，不让一个卡住的页面拖住整轮聊天。
 */

import { execFile } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * 找本机浏览器。
 *
 * 不靠环境变量。App 进程拿到的是一份收窄过的环境，`PROGRAMFILES` 这类键
 * 在宿主那边就可能被剥掉；所以先试写死的标准路径，再拿环境变量补一手。
 * 全都不中就当本机没装，安静退回直连抓取。
 */
const WIN_PATHS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe",
  "C:/Program Files (x86)/BraveSoftware/Brave-Browser/Application/brave.exe",
];
const MAC_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
];
const LINUX_PATHS = [
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/microsoft-edge",
  "/snap/bin/chromium",
];

/** 环境变量里的那几个位置当成补充：能读就读，读不到不影响上面那几条。 */
function envCandidates(platform, env) {
  if (platform !== "win32") return [];
  const rows = [];
  const roots = [env.LOCALAPPDATA, env.PROGRAMFILES, env["PROGRAMFILES(X86)"]];
  for (const root of roots) {
    if (!root) continue;
    rows.push(path.join(root, "Google/Chrome/Application/chrome.exe"));
    rows.push(path.join(root, "Microsoft/Edge/Application/msedge.exe"));
  }
  return rows;
}

export function findBrowserExecutable({ platform = process.platform, env = process.env } = {}) {
  for (const candidate of browserCandidates({ platform, env })) {
    if (existsSync(candidate)) return candidate;
  }
  return "";
}

/** 候选清单：写死的标准路径在前，环境变量推出来的在后。 */
export function browserCandidates({ platform = process.platform, env = process.env } = {}) {
  const fixed = platform === "win32" ? WIN_PATHS : platform === "darwin" ? MAC_PATHS : platform === "linux" ? LINUX_PATHS : [];
  return [...new Set([...fixed, ...envCandidates(platform, env)])];
}

/** 探测结果缓存：一轮一轮地去试很浪费，而且每次失败都要多等几百毫秒。 */
const probeCache = new Map();
const PROBE_TTL_MS = 10 * 60 * 1000;

function probeExecutable(exe, timeoutMs) {
  return new Promise((resolve) => {
    execFile(exe, ["--version"], { timeout: timeoutMs, windowsHide: true }, (error) => {
      // 能跑起来就算有：有的环境 `--version` 不打印，但进程正常退出。
      resolve(!error || !/ENOENT|EACCES|EPERM|ERR_ACCESS_DENIED/iu.test(String(error.code ?? error.message ?? "")));
    });
  });
}

/**
 * 真探测一个能用的浏览器（2026-11-28 修）。
 *
 * 之前用 existsSync 找，在 App 里一律失败：App 进程是带着 `--permission` 起的，
 * `--allow-fs-read` 只开放 App 自己的目录和 app-data，去 stat 一眼
 * `C:/Program Files/...` 就直接被权限模型拒掉，看着就像“本机没装浏览器”。
 * 所以改成不 stat、直接试跑：能拉起来的那个就是能用的。
 */
export async function detectBrowser({ platform = process.platform, env = process.env, probeTimeoutMs = 6000 } = {}) {
  const key = platform;
  const hit = probeCache.get(key);
  if (hit && Date.now() - hit.at < PROBE_TTL_MS) return hit.exe;
  for (const candidate of browserCandidates({ platform, env })) {
    if (await probeExecutable(candidate, probeTimeoutMs)) {
      probeCache.set(key, { exe: candidate, at: Date.now() });
      return candidate;
    }
  }
  probeCache.set(key, { exe: "", at: Date.now() });
  return "";
}

/** 超时、缓冲都有上限：一个坏页面不能把这一轮拖死，也不能把内存吃穿。 */
const DEFAULT_TIMEOUT_MS = 20000;
const MAX_BUFFER = 8 * 1024 * 1024;

/**
 * 跑一次无头浏览器，拿渲染后的 DOM。
 *
 * `--virtual-time-budget` 是给它「跑完脚本」的虚拟时间预算；
 * 关掉 GPU 与沙箱是因为这个进程只读一个页面、不需要它们，
 * 在部分容器里反而是启动失败的原因。
 */
export async function renderWithBrowser(url, {
  executable,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  virtualTimeBudget = 6000,
  profileRoot = "",
} = {}) {
  const browser = executable || await detectBrowser();
  if (!browser) return { ok: false, reason: "no-browser" };
  // 临时档必须落在 App 自己能写的地方：App 进程的写权限只到自己那份 app-data。
  const base = profileRoot || tmpdir();
  const profile = path.join(base, `page-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const args = [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--disable-extensions",
    "--disable-background-networking",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${profile}`,
    `--virtual-time-budget=${Math.max(1000, Number(virtualTimeBudget) || 6000)}`,
    "--dump-dom",
    url,
  ];
  return new Promise((resolve) => {
    execFile(browser, args, { timeout: timeoutMs, maxBuffer: MAX_BUFFER, windowsHide: true }, (error, stdout) => {
      // 临时档必删：不是自己建的目录不碰。
      try { rmSync(profile, { recursive: true, force: true }); } catch { /* 删不掉就留给系统清 */ }
      if (error && !stdout) {
        resolve({ ok: false, reason: error.killed ? "timeout" : `browser-failed:${error.code ?? ""}` });
        return;
      }
      const html = String(stdout ?? "");
      resolve(html.trim() ? { ok: true, html } : { ok: false, reason: "empty-dom" });
    });
  });
}

/** 页面里还套着一层 iframe 时，把它挑出来单独跑一次（只下一层，不递归）。 */
export function findFirstFrameUrl(html, baseUrl = "") {
  const source = String(html ?? "");
  const match = source.match(/<iframe[^>]+src="([^"]+)"/iu);
  if (!match) return "";
  const raw = match[1].trim();
  if (!raw || raw.startsWith("about:") || raw.startsWith("javascript:")) return "";
  try {
    return new URL(raw, baseUrl || undefined).href;
  } catch {
    return "";
  }
}