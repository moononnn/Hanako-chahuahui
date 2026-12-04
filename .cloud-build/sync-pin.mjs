/**
 * 把打包用的工具链 pin 对齐到「本机宿主正在用的那一版」。
 *
 * 为什么需要它（2026-12-04）：
 *   pin 是人手抄进 config 的常量，宿主自己会跟着更新。两边一脱节就出两种毛病：
 *   · 本地 pack 先撞 resolveToolchain：目录声明的 sha256 与 pin 不符，直接拒；
 *   · 云端仍按旧 pin 下载旧版，跟本地不是同一套工具链，打出来的包指纹无法互认，
 *     每次发布都得做两份核验。
 *   五个项目各存一份 config，就等于这个坑要踩五遍。
 *
 * 它做什么：
 *   1. 从宿主工具链目录的 .verified 读出「这一版是谁」（版本、平台、整包身份、依赖闭包）；
 *   2. 去官方公开源找同一版的启动分片：先看 channel manifest，版本对不上再翻 GitHub
 *      release 里的 train.json —— 官方 1.6.0 起把 server 拆成 server-app + server-deps，
 *      旧版仍是单包，两种形态都认；
 *   3. 按官方那份实录写回 pin（不自己算哈希，不猜文件名）；
 *   4. 写完之后用 pack 的同一条 resolveToolchain 自检一遍，过不了就当没成功。
 *
 * 用法：
 *   node .cloud-build/sync-pin.mjs                 # 对齐到本机宿主
 *   node .cloud-build/sync-pin.mjs --check         # 只报告差异，不写盘
 *   node .cloud-build/sync-pin.mjs --tools-root <目录>
 *   node .cloud-build/sync-pin.mjs --manifest <已下载的 train.json>
 *
 * 只读官方公开源，不上传任何东西。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveToolchain } from './lib/toolchain.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = join(HERE, 'config.json');

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);

/** 宿主工具链目录：显式参数 > 环境变量。没有就直说，不猜别的安装。 */
function hostRoot() {
  const explicit = arg('tools-root') ?? process.env.HANA_APP_TOOLS_ROOT ?? null;
  if (!explicit) {
    throw new Error('不知道宿主工具链在哪：用 --tools-root <目录>，或设 HANA_APP_TOOLS_ROOT');
  }
  return resolve(explicit);
}

function readVerified(root) {
  const file = join(root, '.verified');
  if (!existsSync(file)) throw new Error(`目录里没有 .verified，证明不了这是官方分发包：${file}`);
  const v = JSON.parse(readFileSync(file, 'utf8'));
  for (const key of ['version', 'platformArch', 'sha256']) {
    if (!v[key]) throw new Error(`.verified 缺 ${key}：${file}`);
  }
  return v;
}

/** 拉一份 JSON；失败返回 null，不在这里抛（候选源要能一个接一个试）。 */
async function tryFetchJson(url) {
  const debug = Boolean(process.env.SYNC_PIN_DEBUG);
  try {
    const res = await fetch(url, { headers: { 'user-agent': 'hana-app-sync-pin' } });
    if (!res.ok) {
      if (debug) console.warn(`[debug] HTTP ${res.status}  ${url}`);
      return null;
    }
    return await res.json();
  } catch (error) {
    if (debug) console.warn(`[debug] ${error.message}  ${url}`);
    return null;
  }
}

/**
 * 判断一份官方清单属于哪种分发形态，取出这一平台的分片实录。
 * 返回 { schema, parts: [{ role, file, sha256, size }], mirrors } 或 null。
 */
function readManifest(manifest, platform) {
  const artifacts = manifest?.artifacts;
  if (!artifacts) return null;
  const mirrors = Array.isArray(manifest.mirrors) ? manifest.mirrors : [];
  // 1.6.0 起：serverApp（全平台一份）+ serverDeps[平台]
  if (artifacts.serverApp && artifacts.serverDeps?.[platform]) {
    const app = artifacts.serverApp;
    const deps = artifacts.serverDeps[platform];
    if (!app.path || !app.sha256 || !deps.path || !deps.sha256) return null;
    return {
      schema: 2,
      mirrors,
      parts: [
        { role: 'app', file: app.path, sha256: app.sha256, size: app.size ?? null },
        { role: 'deps', file: deps.path, sha256: deps.sha256, size: deps.size ?? null },
      ],
      version: app.version,
      depsClosure: deps.depsClosureSha256 ?? app.depsClosureSha256 ?? null,
    };
  }
  // 旧形态：server[平台] 单包
  const single = artifacts.server?.[platform];
  if (single?.path && single?.sha256) {
    return {
      schema: 1,
      mirrors,
      parts: [{ role: 'server', file: single.path, sha256: single.sha256, size: single.size ?? null }],
      version: single.version,
      depsClosure: single.depsClosureSha256 ?? null,
    };
  }
  return null;
}

/** 候选清单源：先公开 channel manifest，再翻最近的 train release。 */
async function collectManifests(pin, verified) {
  const sources = [];
  const push = (label, manifest) => {
    const parsed = readManifest(manifest, verified.platformArch);
    if (parsed) sources.push({ label, ...parsed });
  };

  if (pin.channelManifest) {
    const m = await tryFetchJson(pin.channelManifest);
    if (m) push(`channel:${pin.channelManifest}`, m);
  }

  // 本机版本可能比公开通道新（走 train 更新过）：翻最近几份 train.json，
  // 用依赖闭包 sha256 认亲，比版本号字符串更可靠。
  // 一页 12 条里可能一个 train-beta 都没有（vX.Y.Z 官方版会把它们挤下去），取 40 条再按时间排。
  const releases = await tryFetchJson('https://api.github.com/repos/liliMozi/openhanako/releases?per_page=40');
  if (Array.isArray(releases)) {
    const trains = releases
      .filter((r) => typeof r?.tag_name === 'string' && r.tag_name.startsWith('train-beta-'))
      .sort((a, b) => String(b.published_at ?? '').localeCompare(String(a.published_at ?? '')))
      .slice(0, 8);
    for (const r of trains) {
      const url = `https://github.com/liliMozi/openhanako/releases/download/${r.tag_name}/train.json`;
      const m = await tryFetchJson(url);
      if (m) push(`release:${r.tag_name}`, m);
    }
  }
  return sources;
}

function pickSource(sources, verified) {
  // 最硬的证据：依赖闭包 sha256 对得上（同一份 node_modules 闭包）
  if (verified.depsClosureSha256) {
    const byClosure = sources.find((s) => s.depsClosure === verified.depsClosureSha256);
    if (byClosure) return byClosure;
  }
  // 退一步：版本号一致
  return sources.find((s) => s.version === verified.version) ?? null;
}

function buildPin(pin, verified, source) {
  const base = {
    channel: pin.channel ?? 'beta',
    channelManifest: pin.channelManifest ?? null,
    version: verified.version,
    platform: verified.platformArch,
    // 整包身份：宿主安装器记下的那个，公开源算不出来，云端只拿它当缓存键与对齐依据
    sha256: verified.sha256,
  };
  const mirrors = [...new Set([...(source.mirrors ?? []), ...(pin.mirrors ?? [])])];
  if (source.schema === 2) {
    const app = source.parts.find((p) => p.role === 'app');
    const deps = source.parts.find((p) => p.role === 'deps');
    return {
      ...base,
      size: null,
      file: null,
      mirrors,
      shards: {
        app: { file: app.file, sha256: app.sha256, size: app.size },
        deps: { file: deps.file, sha256: deps.sha256, size: deps.size },
      },
    };
  }
  const only = source.parts[0];
  return { ...base, file: only.file, size: only.size, mirrors };
}

function samePin(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function main() {
  const config = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
  const pin = config.toolchain?.pin;
  if (!pin) throw new Error(`config 里没有 toolchain.pin：${CONFIG_PATH}`);

  const root = hostRoot();
  const verified = readVerified(root);
  console.log(`宿主工具链：${verified.version}  ${verified.platformArch}`);
  console.log(`  整包身份 ${verified.sha256}`);
  console.log(`  当前 pin：${pin.version}  ${pin.sha256}`);

  if (pin.sha256?.toLowerCase() === verified.sha256.toLowerCase() && pin.version === verified.version) {
    console.log('pin 已经对本机这一版，不用动。');
    return;
  }

  const manifestOverride = arg('manifest');
  let sources;
  if (manifestOverride) {
    const m = JSON.parse(readFileSync(resolve(manifestOverride), 'utf8'));
    const parsed = readManifest(m, verified.platformArch);
    if (!parsed) throw new Error(`这份清单里没有 ${verified.platformArch} 的分发实录：${manifestOverride}`);
    sources = [{ label: `file:${manifestOverride}`, ...parsed }];
  } else {
    sources = await collectManifests(pin, verified);
  }
  if (!sources.length) throw new Error('官方公开源里一份可用的清单都没拿到（网络或限流），可以下载 train.json 后用 --manifest 指定');

  const source = pickSource(sources, verified);
  if (!source) {
    const seen = sources.map((s) => `${s.label}(${s.version ?? '?'})`).join('、');
    throw new Error(`没有哪份官方清单对得上本机这一版（${verified.version}）。看过的：${seen}。`
      + '这通常意味着该版本官方还没发启动分片，只能等官方补发，或先别升这一版再打包。');
  }

  const next = buildPin(pin, verified, source);
  console.log(`来源：${source.label}（schema ${source.schema}）`);
  for (const part of source.parts) console.log(`  ${part.role}: ${part.file}  ${part.sha256}  ${part.size ?? '?'}`);

  if (samePin(next, pin)) {
    console.log('生成的 pin 与现有的一致，不用写。');
    return;
  }
  if (flag('check')) {
    console.log('--check：只报告，未写盘。');
    return;
  }

  config.toolchain.pin = next;
  writeFileSync(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  console.log(`已写回 ${CONFIG_PATH}`);

  // 自检：跟 pack 走同一条校验路径，过不了就当没成功。
  const verifiedTools = resolveToolchain({ toolsRoot: root, pin: next });
  console.log(`自检通过：${verifiedTools.version ?? '?'} ${verifiedTools.platformArch ?? ''}`.trim());
}

main().catch((error) => {
  console.error(`sync-pin 失败：${error.message}`);
  process.exitCode = 1;
});
