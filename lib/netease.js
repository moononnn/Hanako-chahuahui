/**
 * lib/netease.js — 网易云这一条腿：搜歌、取词、拿直链。
 *
 * 三条路各管一段，别指望一家包圆（2026-11-30 实测）：
 *
 *   搜索  官方 cloudsearch/pc。带个 Referer 就行，不要 Key、不要登录，
 *         297ms 回来，total 是真总数，offset 能翻页。公共 Meting 节点
 *         反而不行——四个节点里三个搜索回空，剩下那个永远只给 30 条，
 *         翻页参数当耳旁风。
 *
 *   歌词  官方 api/song/lyric。同样不要凭据，LRC 原文 + 翻译一起给。
 *         Meting 的 type=lrc 也能出同样内容，但多绕一跳，没必要。
 *
 *   直链  Meting 的 type=url，302 跳去 music.126.net 的 CDN。官方接口
 *         拿不到这个地址，只能借节点。四个节点的取直链实测全通，所以
 *         按顺序降级就行。
 *
 * 一个必须说清的坑：**不带登录态只给试听片段**。实测《十九岁》全长约
 * 250 秒却只回 0.46MB，《晴天》约 269 秒只回 0.69MB，按全长折算是
 * 15～21kbps，明显是三十秒的片段。想听完整就得带 MUSIC_U。所以这里
 * 所有函数都留 cookie 口子，填了就带、没填就走试听，不假装能播完整。
 */

/** 官方接口的固定头部。缺 Referer 会被拒。 */
const NETEASE_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
  Referer: "https://music.163.com",
};

const SEARCH_ENDPOINT = "https://music.163.com/api/cloudsearch/pc";
const LYRIC_ENDPOINT = "https://music.163.com/api/song/lyric";
const ACCOUNT_ENDPOINT = "https://music.163.com/api/nuser/account/get";
/** 官方取播放地址。**只有它认登录态**，Meting 节点不认。 */
const PLAYER_URL_ENDPOINT = "https://music.163.com/api/song/enhance/player/url";

/**
 * 取直链的节点，按顺序试。
 * 只留实测能出 302 的四个；搜索能力另算，不混为一谈。
 */
const URL_NODES = [
  "https://met.liiiu.cn/meting/api",
  "https://api.qijieya.cn/meting/",
  "https://metingapi.nanorocky.top/",
  "https://api.amarea.cn/meting/",
];

const SEARCH_TIMEOUT_MS = 9000;
const LYRIC_TIMEOUT_MS = 9000;
const URL_TIMEOUT_MS = 9000;
const SEARCH_MAX_BYTES = 4 * 1024 * 1024;
const LYRIC_MAX_BYTES = 512 * 1024;

/**
 * 官方接口的闸门。
 *
 * 网易云对高频请求会回 405 / 429，他们没有公开配额，踩到就是一段时间
 * 不能再用。所以两道限制：真请求之间至少隔 2 秒；撞到 405/429 就整体
 * 冷却 60 秒，冷却期内排队的请求直接拒掉，不在 60 秒后端着一堆请求
 * 一块儿补发（那样只会再撞一次）。
 *
 * 这层是进程内单例，搜索和取词共用同一道门。
 */
const GATE_MIN_INTERVAL_MS = 2000;
const GATE_COOLDOWN_MS = 60000;

const gate = {
  nextAt: 0,
  coolingUntil: 0,
  tail: Promise.resolve(),

  /** 等到轮到自己。冷却期内直接抛，不排队。 */
  wait() {
    const now = Date.now();
    if (this.coolingUntil > now) {
      const seconds = Math.ceil((this.coolingUntil - now) / 1000);
      throw Object.assign(new Error(`网易云刚才拒过一次，还要等 ${seconds} 秒`), {
        code: 429,
        cooldown: true,
        retryAfterMs: this.coolingUntil - now,
      });
    }
    const run = this.tail.catch(() => {}).then(async () => {
      const delay = Math.max(0, this.nextAt - Date.now());
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      this.nextAt = Date.now() + GATE_MIN_INTERVAL_MS;
    });
    this.tail = run;
    // 等的是排队顺序，不是请求完成，所以这里要同步返回一个已排好的 Promise。
    return run;
  },

  /** 撞到限流，整体冷却。返回还要等多少毫秒。 */
  cool() {
    this.coolingUntil = Math.max(this.coolingUntil, Date.now() + GATE_COOLDOWN_MS);
    return this.coolingUntil - Date.now();
  },

  /** 当前闸门状态，给设置页和日志看。 */
  state() {
    const now = Date.now();
    return {
      cooling: this.coolingUntil > now,
      retryAfterMs: Math.max(0, this.coolingUntil - now),
    };
  },
};

/** 宿主网络能力注入。没有就抛，绝不静默退回全局 fetch。 */
function resolveFetch(network) {
  const fn = typeof network === "function"
    ? network
    : network && typeof network.fetch === "function"
      ? network.fetch.bind(network)
      : null;
  if (!fn) {
    throw Object.assign(new Error("宿主网络能力不可用"), { code: 0, stage: "network" });
  }
  return fn;
}

/**
 * cookie 清洗。
 *
 * 两种写法都得接（2026-11-30 实机踩到）：
 *   1) 从「请求标头」复制来的整条：`MUSIC_U=00A8…; __csrf=…`，原样用。
 *   2) 从 Cookies 表格的 Value 列双击复制的**纯值**：`00A8…`，没键名。
 *
 * 第二种直接塞进 Cookie 头就是个废头（没有等号），服务器一律不认。
 * 所以看它有没有等号，没有就补上 MUSIC_U=。
 */
export function cleanCookie(value) {
  const text = String(value ?? "")
    .replace(/^[\s]*cookie[\s]*:/iu, "")
    .replace(/[\r\n]+/gu, " ")
    .trim()
    .slice(0, 4096);
  if (!text) return "";
  if (!text.includes("=")) return `MUSIC_U=${text}`;
  return text;
}

/**
 * 官方曲目 → 我们自己用的形状。
 * 官方字段：name / ar[].name / al.picUrl / dt(毫秒)
 * 我们统一用：title / artists / cover / durationMs
 */
function normalizeSong(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? "").trim();
  if (!id) return null;

  const artists = Array.isArray(raw.ar)
    ? raw.ar
    : Array.isArray(raw.artists)
      ? raw.artists
      : [];
  const album = raw.al || raw.album || {};
  const durationMs = Number(raw.dt ?? raw.duration ?? 0);

  return {
    id,
    title: String(raw.name ?? "").trim(),
    artists: artists.map((one) => String(one?.name ?? "").trim()).filter(Boolean).join(" / "),
    album: String(album?.name ?? "").trim(),
    cover: String(album?.picUrl ?? "").trim(),
    durationMs: Number.isFinite(durationMs) ? Math.max(0, Math.round(durationMs)) : 0,
    // 别名（fee）能看出这首歌是不是要靠会员/购买才能完整播放，界面可以用它提前说明。
    fee: Number(raw.fee ?? 0),
  };
}

/**
 * 搜歌。走官方 cloudsearch，真分页。
 * @returns {{ songs: Array, total: number, offset: number, limit: number }}
 */
export async function searchSongs(network, { keyword, offset = 0, limit = 30, cookie = "" } = {}) {
  const word = String(keyword ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").trim().slice(0, 80);
  if (!word) throw Object.assign(new Error("还没说要搜什么"), { code: 400 });

  const fetchImpl = resolveFetch(network);
  const off = Math.max(0, Number(offset) || 0);
  const lim = Math.min(Math.max(Number(limit) || 30, 1), 100);

  await gate.wait();

  const url = `${SEARCH_ENDPOINT}?s=${encodeURIComponent(word)}&type=1&offset=${off}&limit=${lim}`;
  const headers = { ...NETEASE_HEADERS };
  const saved = cleanCookie(cookie);
  if (saved) headers.Cookie = saved;

  const response = await fetchImpl(url, {
    method: "GET",
    headers,
    timeoutMs: SEARCH_TIMEOUT_MS,
    maxResponseBytes: SEARCH_MAX_BYTES,
  });

  if (response?.status === 405 || response?.status === 429) {
    gate.cool();
    throw Object.assign(new Error("网易云暂时拒绝了搜索请求"), {
      code: response.status,
      stage: "search",
      cooldown: true,
      retryAfterMs: gate.state().retryAfterMs,
    });
  }
  if (response?.ok === false) {
    throw Object.assign(new Error(`搜索失败，HTTP ${response.status}`), {
      code: Number(response.status) || 0,
      stage: "search",
    });
  }

  const data = await response.json();
  const result = data?.result || {};
  const songs = (Array.isArray(result.songs) ? result.songs : [])
    .map(normalizeSong)
    .filter(Boolean);

  return {
    songs,
    total: Number(result.songCount) || songs.length,
    offset: off,
    limit: lim,
    keyword: word,
  };
}

/**
 * 取歌词。官方接口，LRC 原文加翻译。
 * 纯音乐或没上词会返回空串，那不是错误，界面该显示「这首歌没词」。
 */
export async function fetchLyric(network, { id, cookie = "" } = {}) {
  const songId = String(id ?? "").trim();
  if (!songId) throw Object.assign(new Error("缺少歌曲 ID"), { code: 400 });

  const fetchImpl = resolveFetch(network);
  await gate.wait();

  const url = `${LYRIC_ENDPOINT}?id=${encodeURIComponent(songId)}&lv=-1&tv=-1&rv=-1`;
  const headers = { ...NETEASE_HEADERS };
  const saved = cleanCookie(cookie);
  if (saved) headers.Cookie = saved;

  const response = await fetchImpl(url, {
    method: "GET",
    headers,
    timeoutMs: LYRIC_TIMEOUT_MS,
    maxResponseBytes: LYRIC_MAX_BYTES,
  });

  if (response?.status === 405 || response?.status === 429) {
    gate.cool();
    throw Object.assign(new Error("网易云暂时拒绝了取词请求"), {
      code: response.status,
      stage: "lyric",
      cooldown: true,
      retryAfterMs: gate.state().retryAfterMs,
    });
  }
  if (response?.ok === false) {
    throw Object.assign(new Error(`取词失败，HTTP ${response.status}`), {
      code: Number(response.status) || 0,
      stage: "lyric",
    });
  }

  const data = await response.json().catch(() => null);
  return {
    lyric: String(data?.lrc?.lyric ?? ""),
    translation: String(data?.tlyric?.lyric ?? ""),
    // 逐字/罗马音有时给有时不给，缺了就是空串。
    roma: String(data?.romalrc?.lyric ?? ""),
  };
}

/**
 * 拿播放直链。
 *
 * 两条路，顺序不能弄反（2026-11-30 实机踩到）：
 *
 *   先问**官方**。只有它认登录态——带着你的 cookie 去问，会员歌才会
 *   给完整的那个地址。不带 cookie 它直接回 url:null，不跟你啰嗝。
 *
 *   官方不给，再退到 **Meting 节点**。节点是拿它自己的白嫆额去取的，
 *   跟你登没登录毫无关系，所以给回来只能是三十秒片段。
 *   先前把顺序漏了（只走节点），结果是 cookie 填了也白填。
 *
 * `full` 标这一条到底是完整还是片段，界面据此提醒她。
 */
export async function resolveAudioUrl(network, { id, cookie = "" } = {}) {
  const songId = String(id ?? "").trim();
  if (!songId) throw Object.assign(new Error("缺少歌曲 ID"), { code: 400 });

  const fetchImpl = resolveFetch(network);
  const saved = cleanCookie(cookie);
  const errors = [];
  const candidates = [];

  if (saved) {
    try {
      await gate.wait();
      const url = `${PLAYER_URL_ENDPOINT}?ids=[${encodeURIComponent(songId)}]&br=320000`;
      const response = await fetchImpl(url, {
        method: "GET",
        headers: { ...NETEASE_HEADERS, Cookie: saved },
        timeoutMs: URL_TIMEOUT_MS,
        maxResponseBytes: 128 * 1024,
      });
      if (response?.status === 405 || response?.status === 429) {
        gate.cool();
        throw Object.assign(new Error("网易云暂时拒绝了取地址请求"), {
          code: response.status,
          stage: "url",
          cooldown: true,
          retryAfterMs: gate.state().retryAfterMs,
        });
      }
      const data = await response.json().catch(() => null);
      const row = data?.data?.[0];
      const rawUrl = String(row?.url ?? "");
      /*
       * 官方给的地址是 http，而宿主 fetch 压根不放 http 过：
       *   Plugin network.fetch only allows HTTPS by default
       *   （PLUGIN_NETWORK_SCHEME_NOT_ALLOWED）
       * 之前一直拿着 http 地址去下载，每次都被拒，然后默默退回节点，
       * 听到的就永远是三十秒。网易云的 CDN 两个协议都支持，换成 https 就行。
       */
      const officialUrl = rawUrl.replace(/^http:\/\//iu, "https://");
      if (/^https:\/\//iu.test(officialUrl)) {
        candidates.push({
          url: officialUrl,
          via: "music.163.com",
          full: true,
          size: Number(row?.size) || 0,
          br: Number(row?.br) || 0,
        });
      } else {
        errors.push(`官方 → 没给地址（fee=${row?.fee ?? "?"}）`);
      }
    } catch (error) {
      if (error?.cooldown) throw error;
      errors.push(`官方 → ${error?.message || error}`);
    }
  }

  /*
   * 不再在这里“探活”了（2026-11-30 实机）：
   * 探活只看前两个字节，而 CDN 对 Range 的响应不一定老实，
   * 探不通不等于拿不到整首。上一版就是因为探活把一个好地址判死了，
   * 结果每次都退回三十秒片段。到底能不能用，让真正去下载的那一层说。
   *
   * 节点地址本身是 302，不必后端去跟（宿主会跟丢），直接当候选交出去，
   * 由 /music/stream 依次试。
   */
  for (const node of URL_NODES) {
    candidates.push({
      url: `${node}?server=netease&type=url&id=${encodeURIComponent(songId)}`,
      via: new URL(node).hostname,
      full: false,
    });
  }

  if (!candidates.length) {
    throw Object.assign(new Error(`没拿到播放地址：${errors.join("；")}`), {
      code: 502,
      stage: "url",
    });
  }

  // 官方排在前面，其余的依次兜底。url / via / full 保留在顶层，老的调用方不用改。
  return { candidates, ...candidates[0], errors };
}

/**
 * 探一下这个地址到底能不能取到音频。
 *
 * 只发一个 Range: bytes=0-1，不下载整个文件。官方给的地址看着没问题，
 * 但浏览器那边报 NotSupportedError——最常见的真因就是这地址其实回 403/404，
 * 浏览器拿到的是一张错误页，就当成“不支持的格式”。
 * 服务端先探一道，探不通就走节点，不要把一个死链交给播放器。
 */
async function probeAudioUrl(fetchImpl, url, cookie = "") {
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { ...NETEASE_HEADERS, Range: "bytes=0-1", ...(cookie ? { Cookie: cookie } : {}) },
      timeoutMs: 8000,
      maxResponseBytes: 128 * 1024,
    });
    const status = Number(response?.status) || 0;
    return { ok: status === 200 || status === 206, status };
  } catch (error) {
    // 宿主扔过来的是“超了响应体上限”之类，那也算探不通。
    return { ok: false, status: 0, error: String(error?.message || error).slice(0, 90) };
  }
}

/** 给界面看的闸门状态（冷却中就别让用户白点）。 */
export function gateState() {
  return gate.state();
}

/**
 * 音乐这一格的配置。
 *
 * cookie 存的是加密后的串（跟听音的 Key 用同一套 protectKey），所以这里
 * 只管形状，不管解密；解密在用到的那一处做。
 */
export function normalizeMusicConfig(value) {
  const src = value && typeof value === "object" ? value : {};
  const cookie = String(src.cookie ?? "");
  const status = src.status === "verified" ? "verified" : cookie ? "saved" : "";
  return {
    cookie,
    status,
    checkedAt: typeof src.checkedAt === "string" ? src.checkedAt : null,
    lastError: typeof src.lastError === "string" ? src.lastError.slice(0, 300) : null,
    // 验过一次就记住昵称，界面直接说「已登录：小满」，不用每次都问。
    nickname: typeof src.nickname === "string" ? src.nickname.slice(0, 60) : "",
  };
}

/**
 * 验 cookie 还有没有效，顺便拿昵称。
 *
 * 走 /api/nuser/account/get：登录着就回 profile，没登录回 code 301 或空
 * account。比拿歌曲能不能播来判干净得多——那个受版权影响，会把「歌不能播」
 * 误判成「cookie 失效」。
 */
export async function fetchAccount(network, { cookie = "" } = {}) {
  const saved = cleanCookie(cookie);
  if (!saved) return { ok: false, nickname: "", reason: "没填 cookie" };

  const fetchImpl = resolveFetch(network);
  await gate.wait();

  const response = await fetchImpl(ACCOUNT_ENDPOINT, {
    method: "GET",
    headers: { ...NETEASE_HEADERS, Cookie: saved },
    timeoutMs: LYRIC_TIMEOUT_MS,
    maxResponseBytes: 256 * 1024,
  });

  if (response?.status === 405 || response?.status === 429) {
    gate.cool();
    throw Object.assign(new Error("网易云暂时拒绝了查账号的请求"), {
      code: response.status,
      stage: "account",
      cooldown: true,
      retryAfterMs: gate.state().retryAfterMs,
    });
  }

  const data = await response.json().catch(() => null);
  const profile = data?.profile || null;
  const account = data?.account || null;
  const nickname = String(profile?.nickname ?? account?.userName ?? "").trim();

  if (!nickname && !profile?.userId) {
    return {
      ok: false,
      nickname: "",
      reason: "这串 cookie 网易云没认，或者已经过期了",
      // 留一份现场：下次再出事，日志里能看出到底是接口变了还是 cookie 真废了。
      detail: `code=${data?.code ?? "?"} account=${account ? "有" : "无"} profile=${profile ? "有" : "无"} cookieLen=${saved.length}`,
    };
  }
  return { ok: true, nickname, userId: String(profile?.userId ?? account?.id ?? "") };
}

/** 播放地址里带了时间戳，放久了会失效。界面据此决定要不要重新取。 */
export function urlLooksFresh(url, { maxAgeMs = 30 * 60 * 1000, now = Date.now() } = {}) {
  const stamp = /\/(\d{14})\//u.exec(String(url ?? ""));
  if (!stamp) return true; // 认不出时间戳就不拦，让播放器自己试
  const raw = stamp[1];
  const at = Date.UTC(
    Number(raw.slice(0, 4)),
    Number(raw.slice(4, 6)) - 1,
    Number(raw.slice(6, 8)),
    Number(raw.slice(8, 10)) - 8, // 这个时间戳是东八区
    Number(raw.slice(10, 12)),
    Number(raw.slice(12, 14)),
  );
  return Number.isFinite(at) ? now - at < maxAgeMs : true;
}