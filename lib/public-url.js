/**
 * 公网地址判断（2026-12-07）。
 *
 * 来处：市场审核指出三件事——无头浏览器被关掉了沙箱、内网拦截清单不全
 * （漏了 127.0.0.2 以后、CGNAT、IPv6 私有段与 IPv4 映射地址），
 * 而且从来没复查过 DNS 解析结果与跳转后的地址。
 *
 * 所以把「什么算公网」收进一个文件，字面判断与解析判断分成两层：
 *   - isPublicHttpUrl：只看 URL 本身，同步，用在给出工具、拦子请求这种高频处；
 *   - isPublicUrlResolved：先解析域名再判，异步，用在真正导航之前。
 * 域名解析出来的地址也得逐个看：一个域名可以同时解析到公网和 192.168.x.x，
 * 只看字符串是看不出来的。
 */

import { lookup as defaultLookup } from "node:dns/promises";

/** 浏览器层要拦的地址样式（CDP 的 Network.setBlockedURLs）。 */
export const BLOCKED_INTERNAL_URLS = [
  "*://localhost/*",
  "*://localhost:*/*",
  "*://*.localhost/*",
  "*://*.local/*",
  "*://*.internal/*",
  "*://127.0.0.1/*",
  "*://127.0.0.1:*/*",
  "*://127.*",
  "*://0.0.0.0/*",
  "*://0.*",
  "*://10.*",
  "*://192.168.*",
  "*://169.254.*",
  "*://172.16.*",
  "*://172.17.*",
  "*://172.18.*",
  "*://172.19.*",
  "*://172.2*",
  "*://172.30.*",
  "*://172.31.*",
  "*://100.64.*",
  "*://100.65.*",
  "*://100.66.*",
  "*://100.67.*",
  "*://100.68.*",
  "*://100.69.*",
  "*://100.7*.*",
  "*://100.8*.*",
  "*://100.9*.*",
  "*://100.1[0-1]*.*",
  "*://100.12*.*",
  "*://[::1]/*",
  "*://[::1]:*/*",
  "*://[::]*",
  "*://[fc*",
  "*://[fd*",
  "*://[fe80*",
  "*://[::ffff:*",
  "file:///*",
  "filesystem:///*",
];

/** 点分四段（或 IPv6 字面），是地址而不是域名。 */
export function isIpLiteral(host) {
  const name = String(host ?? "").trim();
  if (!name) return false;
  if (name.includes(":")) return true;
  return /^\d{1,3}(?:\.\d{1,3}){3}$/u.test(name);
}

function isPrivateIpv4(name) {
  const match = name.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u);
  if (!match) return false;
  const [a, b] = [Number(match[1]), Number(match[2])];
  const octets = [a, b, Number(match[3]), Number(match[4])];
  if (octets.some((value) => value > 255)) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  // CGNAT：100.64.0.0/10，运营商级 NAT，也是内网。
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 基准测试段与文档示例段：不该有真实服务。
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 192 && b === 0) return true;
  if (a === 198 && b === 51) return true;
  if (a === 203 && b === 0) return true;
  // 组播（224+）与保留段。
  if (a >= 224) return true;
  return false;
}

function isPrivateIpv6(name) {
  const host = name.replace(/%.*$/u, "").toLowerCase();
  if (host === "::" || host === "::1") return true;
  // IPv4 映射地址：::ffff:192.168.1.1 这种，按里面那个 v4 判。
  const mapped = host.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/u);
  if (mapped) return isPrivateIpv4(mapped[1]);
  // IPv4-compatible 写法（::192.168.1.1）：没有 ffff 前缀，一样按里面的 v4 判。
  const compatible = host.match(/^::(\d{1,3}(?:\.\d{1,3}){3})$/u);
  if (compatible) return isPrivateIpv4(compatible[1]);
  if (host.startsWith("::ffff:")) return true;
  const head = host.split(":")[0] ?? "";
  if (/^f[cd][0-9a-f]{2}$/u.test(head)) return true; // fc00::/7 唯一本地
  if (/^fe[89ab][0-9a-f]$/u.test(head)) return true; // fe80::/10 链路本地
  if (/^ff[0-9a-f]{2}$/u.test(head)) return true; // ff00::/8 组播
  if (head === "2001" && /^db8/u.test(host.slice(5))) return true; // 文档段
  return false;
}

/** 这个主机名或地址指向本机 / 内网 / 保留段吗（只看字面，不解析）。 */
export function isPrivateHost(host) {
  const name = String(host ?? "").trim().toLowerCase().replace(/^\[|\]$/gu, "").replace(/\.$/u, "");
  if (!name) return true;
  if (
    name === "localhost"
    || name.endsWith(".localhost")
    || name.endsWith(".local")
    || name.endsWith(".internal")
    || name.endsWith(".home.arpa")
  ) return true;
  if (name.includes(":")) return isPrivateIpv6(name);
  return isPrivateIpv4(name);
}

/**
 * 只放行公网 https。
 *
 * 明文 http 一律不碰（2026-12-07 审核）：无头浏览器里跑的页面，
 * 链路上任何一跳都能改内容，读回来的东西就没法当材料了。
 */
export function isPublicHttpUrl(raw) {
  let url = null;
  try {
    url = new URL(String(raw ?? "").trim());
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/gu, "");
  if (!host) return false;
  return !isPrivateHost(host);
}

/** 解析结果缓存：一条页面能发几十个子请求，每个都查一遍 DNS 不现实。
 *  按解析器分开存：测试会注入各自的假解析器，不能互相干扰。 */
const resolveCacheByLookup = new WeakMap();
const RESOLVE_TTL_MS = 60 * 1000;

function cacheFor(lookup) {
  if (!resolveCacheByLookup.has(lookup)) resolveCacheByLookup.set(lookup, new Map());
  return resolveCacheByLookup.get(lookup);
}

/**
 * 导航前、跳转后、每一条子请求前的最终检查：域名先解析，解析出来的每个地址都必须是公网。
 *
 * 不能只看字符串——一个域名可以同时指向公网地址和 192.168.x.x，
 * 也可以在两分钟后换一次解析（DNS rebinding）。
 */
export async function isPublicUrlResolved(raw, { lookup = defaultLookup, timeoutMs = 4000, cache = true } = {}) {
  if (!isPublicHttpUrl(raw)) return false;
  let host = "";
  try {
    host = new URL(String(raw).trim()).hostname.replace(/^\[|\]$/gu, "");
  } catch {
    return false;
  }
  if (isIpLiteral(host)) return true;
  if (typeof lookup !== "function") return false;
  const key = `${host}`;
  const cacheMap = cache ? cacheFor(lookup) : null;
  if (cacheMap) {
    const hit = cacheMap.get(key);
    if (hit && Date.now() - hit.at < RESOLVE_TTL_MS) return hit.ok;
  }
  try {
    const rows = await Promise.race([
      lookup(host, { all: true, verbatim: true }),
      new Promise((resolve) => setTimeout(() => resolve(null), Math.max(500, Number(timeoutMs) || 4000))),
    ]);
    const list = Array.isArray(rows) ? rows : [];
    const ok = list.length > 0 && list.every((row) => {
      const address = String(row?.address ?? row ?? "");
      return address && !isPrivateHost(address);
    });
    if (cacheMap) cacheMap.set(key, { ok, at: Date.now() });
    return ok;
  } catch {
    if (cacheMap) cacheMap.set(key, { ok: false, at: Date.now() });
    return false;
  }
}
