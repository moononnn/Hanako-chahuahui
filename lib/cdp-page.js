/**
 * 浏览器连不到的内网地址（2026-11-28）。
 *
 * URL 层已经有 isPublicHttpUrl 挡了「她发来的内网链接」，但页面里的 JS
 * 自己也可能去捅本机服务：扫端口、读路由器后台、拿 localhost 的调试接口。
 * 所以这一层要拦在浏览器里，连页面自己发的请求也不行。
 *
 * 2026-12-07 审核后：清单与判定搬到 public-url.js，跟导航前那道 DNS 检查共用一份，
 * 不再两处各写一套（以前这边漏了 127.0.0.2 以后、CGNAT 后半段、IPv6 私有段与映射地址）。
 */
import { BLOCKED_INTERNAL_URLS, isPublicHttpUrl, isPublicUrlResolved } from "./public-url.js";

export { BLOCKED_INTERNAL_URLS };

/**
 * 子请求再过一道（2026-12-07）：只放行页面自己产生的 data:/blob:/about:，
 * 其余必须是公网 https。单独拿出来是为了能直接写用例——审核要看的就是这个判定。
 */
export function allowNetworkRequest(url) {
  const target = String(url ?? "");
  if (/^(data:|blob:|about:|devtools:)/iu.test(target)) return true;
  return isPublicHttpUrl(target);
}

/**
 * 用 CDP 驱动本机浏览器（2026-11-28）。
 *
 * 上一版用的是一次性渲染、拿完主文档就退的做法：够读大多数页面，
 * 但两件事做不到——挂在 iframe 里的内容取不到，要点击/填表更没门。
 * 她提的「点开我发的别的链接」本质上要的是后者那种完整能力。
 *
 * 这一版走 DevTools 协议：
 *   - 进程以 `--remote-debugging-port=0` 起来，端口写在 profile 目录的 DevToolsActivePort；
 *   - 连页面那条 websocket，开 Page 与 Runtime； 
 *   - 导航、等 load、再给一段 settle 时间让异步内容落定；
 *   - 把每个执行上下文（主 frame + 每个 iframe）的 outerHTML 都取回来拼在一起。
 *
 * 边界照旧：只读，不点、不填、不提交。要交互再往上加，那时得先有「什么时候该点」的判断。
 * 依赖只用 Node 自带的两样：`node:http` 拿调试端口，全局 WebSocket 连 CDP。
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

import { detectBrowser } from "./browser-page.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 浏览器把调试端口写在这个文件里：第一行端口，第二行 ws 路径。 */
function readActivePort(profileDir) {
  const file = path.join(profileDir, "DevToolsActivePort");
  if (!existsSync(file)) return null;
  let text = "";
  try {
    text = readFileSync(file, "utf8").trim();
  } catch {
    return null;
  }
  const [portLine] = text.split(/\r?\n/u);
  const port = Number(portLine);
  return port > 0 ? { port } : null;
}

async function waitForActivePort(profileDir, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = readActivePort(profileDir);
    if (found) return found;
    await sleep(120);
  }
  return null;
}

/** 调试端口只在环回上，用 node 自己的 http 取，不走宿主那扇带白名单的门。 */
function httpJson(port, pathname, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: pathname, timeout: timeoutMs }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => {
        try { resolve(JSON.parse(body)); } catch { resolve(null); }
      });
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => { req.destroy(); resolve(null); });
  });
}

/** 一个最小 CDP 客户端：发命令、等回包、挂事件。 */
function createCdpClient(wsUrl) {
  const socket = new WebSocket(wsUrl);
  const pending = new Map();
  const listeners = new Map();
  let seq = 0;
  const ready = new Promise((resolve, reject) => {
    socket.addEventListener("open", () => resolve());
    socket.addEventListener("error", () => reject(new Error("ws-error")));
    socket.addEventListener("close", () => reject(new Error("ws-closed")));
  });
  socket.addEventListener("message", (event) => {
    let message = null;
    try { message = JSON.parse(String(event.data)); } catch { return; }
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message ?? "cdp-error"));
      else resolve(message.result ?? {});
      return;
    }
    if (message.method && listeners.has(message.method)) {
      for (const callback of listeners.get(message.method)) {
        try { callback(message.params ?? {}); } catch { /* 监听器自己炸了不拖累这一轮 */ }
      }
    }
  });
  const send = (method, params = {}, timeoutMs = 15000) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    try {
      socket.send(JSON.stringify({ id, method, params }));
    } catch (error) {
      pending.delete(id);
      reject(error);
      return;
    }
    setTimeout(() => {
      if (!pending.has(id)) return;
      pending.delete(id);
      reject(new Error("cdp-timeout"));
    }, timeoutMs);
  });
  const on = (method, callback) => {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(callback);
    return () => {
      const rows = listeners.get(method) ?? [];
      const index = rows.indexOf(callback);
      if (index >= 0) rows.splice(index, 1);
    };
  };
  return { ready, send, on, close: () => { try { socket.close(); } catch { /* 已经关了 */ } } };
}

/**
 * 等 DOM 稳下来：连续几轮拿到的结构一模一样，就算这一页画完了。
 *
 * 为什么不用固定等：慢的页面漏内容，快的页面白花时间；
 * 而「脚本把 iframe / 列表 / 图表后插进来」是不会触发 load 事件的。
 */
async function waitForStableDom(client, contexts, { maxMs = 3500, intervalMs = 500, rounds = 2 } = {}) {
  const deadline = Date.now() + maxMs;
  let last = "";
  let same = 0;
  while (Date.now() < deadline) {
    const marks = [];
    for (const contextId of contexts.keys()) {
      try {
        const result = await client.send("Runtime.evaluate", {
          expression: "document.documentElement.outerHTML.length + ':' + document.querySelectorAll('*').length",
          contextId,
          returnByValue: true,
        }, 4000);
        marks.push(String(result?.result?.value ?? "?"));
      } catch {
        marks.push("x");
      }
    }
    const key = marks.join("|");
    same = key && key === last ? same + 1 : 0;
    last = key;
    if (same >= rounds) return;
    await sleep(intervalMs);
  }
}

/**
 * 把一段 HTML 渲染成图片（2026-11-28）。
 *
 * 用在「测试做完了，给她看一眼结果」：页面上的结果图我们在无头里拿不到
 * （内容靠 iframe 现场加载的页面尤其如此），那就自己排一张，数据用真分数。
 *
 * 不写临时文件、不走 file://：直接 Page.setDocumentContent 把 HTML 塞进一个空白页，
 * 再利用同一套 CDP 截图。
 */
export async function captureHtml(html, {
  executable,
  profileRoot = "",
  width = 760,
  height = 980,
  settleMs = 350,
  bootTimeoutMs = 15000,
} = {}) {
  const browser = executable || await detectBrowser();
  if (!browser) return { ok: false, reason: "no-browser" };
  const base = profileRoot || tmpdir();
  try {
    mkdirSync(base, { recursive: true });
  } catch (error) {
    return { ok: false, reason: `profile-unwritable:${error?.code ?? ""}` };
  }
  const profile = path.join(base, `shot-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  const child = spawn(browser, [
    "--headless=new",
    "--disable-gpu",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${profile}`,
    "--remote-debugging-port=0",
    "about:blank",
  ], { stdio: "ignore", windowsHide: true });
  const cleanup = () => {
    try { child.kill(); } catch { /* 已退 */ }
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* 留给系统 */ }
  };
  let client = null;
  try {
    const active = await waitForActivePort(profile, bootTimeoutMs);
    if (!active) return { ok: false, reason: "cdp-no-port" };
    const targets = await httpJson(active.port, "/json/list");
    const page = Array.isArray(targets) ? targets.find((row) => row?.type === "page" && row?.webSocketDebuggerUrl) : null;
    if (!page) return { ok: false, reason: "cdp-no-target" };
    client = createCdpClient(page.webSocketDebuggerUrl);
    await client.ready;
    await client.send("Page.enable");
    const tree = await client.send("Page.getFrameTree");
    const frameId = tree?.frameTree?.frame?.id;
    if (!frameId) return { ok: false, reason: "cdp-no-frame" };
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: Math.max(320, Number(width) || 760),
      // 初始高度故意给得很小：给成 980 的话 scrollHeight 会被 viewport 撞到 980，
      // 量出来的“内容高度”就是假的，下面会白出一大块。
      height: 200,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await client.send("Page.setDocumentContent", { frameId, html: String(html ?? "") });
    await sleep(Math.max(0, Number(settleMs) || 0));
    // 高度跟着内容走：固定高度要么截掉正文，要么留一大片空白，两种都不像话。
    let shotHeight = Math.max(240, Number(height) || 980);
    try {
      const measured = await client.send("Runtime.evaluate", {
        expression: "Math.ceil(Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0, document.documentElement.offsetHeight || 0))",
        returnByValue: true,
      }, 6000);
      const value = Number(measured?.result?.value);
      if (Number.isFinite(value) && value > 120) shotHeight = Math.min(4000, value + 8);
    } catch { /* 量不到就用手上的高度 */ }
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: Math.max(320, Number(width) || 760),
      height: shotHeight,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await sleep(120);
    const shot = await client.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true }, 20000);
    const data = shot?.data;
    if (typeof data !== "string" || !data) return { ok: false, reason: "cdp-empty-shot" };
    return { ok: true, base64: data };
  } catch (error) {
    return { ok: false, reason: `cdp-${String(error?.message ?? error).slice(0, 60)}` };
  } finally {
    try { client?.close(); } catch { /* 忽略 */ }
    cleanup();
  }
}

/**
 * 渲染一个页面，把主文档和每个 iframe 的 DOM 都取回来。
 *
 * @returns {{ok: true, html: string, frames: number} | {ok: false, reason: string}}
 */
export async function renderWithCdp(url, {
  executable,
  profileRoot = "",
  navTimeoutMs = 20000,
  settleMs = 800,
  stableMs = 4000,
  bootTimeoutMs = 15000,
} = {}) {
  const browser = executable || await detectBrowser();
  if (!browser) return { ok: false, reason: "no-browser" };

  // 导航前的最后一道：域名解析出来的每个地址都得是公网（2026-12-07）。
  if (!(await isPublicUrlResolved(url))) return { ok: false, reason: "blocked-url" };

  const base = profileRoot || tmpdir();
  try {
    mkdirSync(base, { recursive: true });
  } catch (error) {
    return { ok: false, reason: `profile-unwritable:${error?.code ?? ""}` };
  }
  const profile = path.join(base, `cdp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);

  const child = spawn(browser, [
    "--headless=new",
    "--disable-gpu",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${profile}`,
    "--remote-debugging-port=0",
    "about:blank",
  ], { stdio: "ignore", windowsHide: true });

  const cleanup = () => {
    try { child.kill(); } catch { /* 已经退了 */ }
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* 留着让系统清 */ }
  };

  let client = null;
  try {
    const active = await waitForActivePort(profile, bootTimeoutMs);
    if (!active) return { ok: false, reason: "cdp-no-port" };

    const targets = await httpJson(active.port, "/json/list");
    const page = Array.isArray(targets) ? targets.find((row) => row?.type === "page" && row?.webSocketDebuggerUrl) : null;
    if (!page) return { ok: false, reason: "cdp-no-target" };

    client = createCdpClient(page.webSocketDebuggerUrl);
    await client.ready;

    // 每个 frame 一个默认执行上下文；iframe 的内容只能从各自那个上下文里取。
    const contexts = new Map();
    client.on("Runtime.executionContextCreated", (params) => {
      const context = params?.context;
      const frameId = context?.auxData?.frameId;
      if (context?.auxData?.isDefault && frameId) contexts.set(context.id, frameId);
    });

    await client.send("Page.enable");
    await client.send("Runtime.enable");
    // 先把内网门堵上，再导航：页面自己发的请求也要拦。
    // 拦不住就不开（2026-12-07 审核）：以前这里静默吞掉，页面照跑，
    // 等于“看起来有拦截”其实什么都没拦。
    try {
      await client.send("Network.enable");
      await client.send("Network.setBlockedURLs", { urls: BLOCKED_INTERNAL_URLS });
    } catch {
      return { ok: false, reason: "blocklist-unavailable" };
    }

    // 子请求再过一道判定（2026-12-07）：setBlockedURLs 按样式匹配，
    // 表达不了 CGNAT 那种地址段，这里按真实主机名/字面地址逐个看。
    let navBlocked = false;
    // 导航本身（含 302 跳转后那一步）被拦，跟子资源被拦是两件事：
    // 前者说明页面想带我们去内网，这一轮就不该交正文；后者只影响一张图。
    const markBlocked = (params) => {
      if (String(params?.resourceType ?? "") === "Document") navBlocked = true;
    };
    try {
      await client.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
      client.on("Fetch.requestPaused", (params) => {
        const requestId = params?.requestId;
        if (!requestId) return;
        const target = String(params?.request?.url ?? "");
        // 页面自己产生的 data:/blob:/about: 不算网络请求，放过去；
        // 其余只放行公网 https。
        const allowed = allowNetworkRequest(target);
        const reply = (allowed ? isPublicUrlResolved(target) : Promise.resolve(false))
          .then((ok) => (ok
            ? client.send("Fetch.continueRequest", { requestId })
            : (markBlocked(params), client.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }))));
        reply.catch(() => { /* 请求已经取消了 */ });
      });
    } catch {
      return { ok: false, reason: "intercept-unavailable" };
    }

    const loaded = new Promise((resolve) => {
      const off = client.on("Page.loadEventFired", () => { off(); resolve(); });
      setTimeout(resolve, navTimeoutMs);
    });
    const nav = await client.send("Page.navigate", { url });
    await loaded;
    // 导航被拦下来的情况要认出来（2026-12-07）：跳转到内网时，那个请求会被 Fetch 层拒掉，
    // 导航结果里带着 errorText。以前只看最终地址，这时候会静静把浏览器的报错页当正文交回去。
    if (nav?.errorText) return { ok: false, reason: `nav-${String(nav.errorText)}` };
    // 新文档请求被闸门拒了：页面想带我们去内网（2026-12-07）。
    if (navBlocked) return { ok: false, reason: "redirect-blocked" };
    // 跳转后的地址得再看一眼（2026-12-07）：外面判断的是我们发出去的那个地址，
    // 页面自己可以 302 到内网去，这一步就是拦那个。
    try {
      const where = await client.send("Runtime.evaluate", { expression: "location.href", returnByValue: true }, 4000);
      const finalUrl = String(where?.result?.value ?? "");
      // 跳转后的地址也要再解一次 DNS（2026-12-07 复核）：只测字面拦不住 rebinding。
      if (!finalUrl || !(await isPublicUrlResolved(finalUrl))) return { ok: false, reason: "redirect-blocked" };
    } catch {
      return { ok: false, reason: "redirect-unknown" };
    }
    // load 之后还得等异步内容：内嵌工具、图表、懒加载、脚本后插的 iframe 都在这一段里出来。
    // 固定 sleep 不够用：插得慢的页面会漏，插得快的时间白花。所以看 DOM 什么时候稳下来。
    await sleep(Math.max(0, Number(settleMs) || 0));
    await waitForStableDom(client, contexts, { maxMs: Math.max(1500, stableMs), intervalMs: 500 });

    const frames = [];
    for (const [contextId, frameId] of contexts) {
      try {
        const result = await client.send("Runtime.evaluate", {
          expression: "document.documentElement ? document.documentElement.outerHTML : ''",
          contextId,
          returnByValue: true,
        }, 8000);
        const html = result?.result?.value;
        if (typeof html === "string" && html.trim()) frames.push({ frameId, html });
      } catch {
        // 上下文已经失效（导航换掉了），跳过就好
      }
    }

    if (!frames.length) return { ok: false, reason: "cdp-empty" };
    return { ok: true, html: frames.map((row) => row.html).join("\n<!--frame-boundary-->\n"), frames: frames.length };
  } catch (error) {
    return { ok: false, reason: `cdp-${String(error?.message ?? error).slice(0, 60)}` };
  } finally {
    try { client?.close(); } catch { /* 忽略 */ }
    cleanup();
  }
}