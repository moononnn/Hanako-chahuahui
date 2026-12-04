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
 *   音频  有登录态时先看网易云接口能否提供可用音源，再退到 Meting。
 *         公共节点不接收用户的登录凭据，按试听兜底处理。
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
 *
 * 2026-12-04 实测这四个的脾气（同一首歌、同一时刻）：
 *   api.qijieya.cn    给 11847097 字节整首，两段 Range 都老实回 206
 *   met.liiiu.cn      只给 481115 字节试听，越界请求 416
 *   api.amarea.cn     只给 481115 字节试听，越界请求 416
 *   metingapi.nanorocky.top  直接 418，不干了（已从名单里摸掉）
 *
 * 所以把能给整首的排前面；只给片段的那两家留在后面当最后兵，
 * 并且 music-range.js 会按实测长度识破它们，不会拿片段当作整首。
 */
const URL_NODES = [
  "https://api.qijieya.cn/meting/",
  "https://met.liiiu.cn/meting/api",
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
 * 没有键名就补上 MUSIC_U=；也接受从播放器配置中复制的 NETEASE_COOKIE 单行。
 */
export function cleanCookie(value) {
  const text = String(value ?? "")
    .replace(/^[\s]*cookie[\s]*:/iu, "")
    .replace(/^\s*NETEASE_COOKIE\s*=\s*/u, "")
    .replace(/[\r\n]+/gu, " ")
    .trim()
    .slice(0, 4096);
  if (!text) return "";
  if (!text.includes("=")) return `MUSIC_U=${text}`;
  return text;
}

/**
 * 官方曲目 → 我们自己用的形状。
 * 官方字段：name / ar[].name / al.picUrl / dt(毫秒) / alias（cloudsearch 里叫 alia）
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
  /*
   * 原唱还是翻唱（2026-12-04）。
   * 官方 cloudsearch 自带了 `originCoverType`：1 原唱、2 翻唱、0 未知（伴奏、改版、
   * 认不出来的山寨号都在 0）。以前这个字段解析完就丢了，于是搜「晴天 周杰伦」
   * 出来一屏翻唱与山寨号，界面一声不吹，看着像搜索坏了。
   */
  const coverType = Number(raw.originCoverType ?? 0);
  const coverOf = String(raw?.originSongSimpleData?.artists?.[0]?.name ?? "").trim().slice(0, 40);

  return {
    id,
    title: String(raw.name ?? "").trim(),
    artists: artists.map((one) => String(one?.name ?? "").trim()).filter(Boolean).join(" / "),
    album: String(album?.name ?? "").trim(),
    cover: String(album?.picUrl ?? "").trim(),
    durationMs: Number.isFinite(durationMs) ? Math.max(0, Math.round(durationMs)) : 0,
    /**
     * 别名（2026-12-03）。以前解析完就丢，于是「看名字就切」没有料可用。
     * 「DJ 版」「慢摇」「remix」「Live」这类东西就写在这里，是本地实测之下唯一
     * 不用听音频就能看出风格的线索（官方不给单曲曲风标签）。
     */
    alias: aliasOf(raw),
    // 别名（fee）能看出这首歌是不是要靠会员/购买才能完整播放，界面可以用它提前说明。
    fee: Number(raw.fee ?? 0),
    // 1 原唱、2 翻唱、0 未知；coverOf 是翻唱时官方给的原唱者。
    coverType: coverType === 1 || coverType === 2 ? coverType : 0,
    coverOf,
  };
}

/** 别名：cloudsearch 叫 alia，song/detail 叫 alias，都可能是数组或单串。 */
function aliasOf(raw) {
  const list = Array.isArray(raw?.alia) ? raw.alia : Array.isArray(raw?.alias) ? raw.alias : [raw?.alia ?? raw?.alias];
  return list.map((one) => String(one ?? "").trim()).filter(Boolean).join(" / ").slice(0, 120);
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
 * 播放地址的三种状态。
 *
 * 只有「完整」才许对外说完整；「试听」是上游明说的片段，或者公共节点的
 * 兜底（拿不到登录态，多半只有片段）；「说不准」是上游没给地址或者中途
 * 被拒——这时候不替它猜，宁可说不知道。
 */
export const AUDIO_STATE = Object.freeze({
  FULL: "full",
  PREVIEW: "preview",
  UNKNOWN: "unknown",
});

/**
 * 官方那一行里的明确试听字段。
 *
 * `freeTrialInfo` 一出现，就说明这条地址只给试听区间（start/end，毫秒）。
 * 这是上游自己说的，不是我猜的——所以它能把「完整」降成「试听」。
 * 字段在、区间是空的，也算试听，只是说不出多长。
 */
export function readTrialInfo(row) {
  const info = row?.freeTrialInfo;
  if (!info || typeof info !== "object") return null;
  const start = Number(info.start ?? info.startTime ?? 0);
  const end = Number(info.end ?? info.endTime ?? 0);
  const hasRange = Number.isFinite(start) && Number.isFinite(end) && end > start;
  return {
    startMs: Number.isFinite(start) && start > 0 ? Math.round(start) : 0,
    endMs: Number.isFinite(end) && end > 0 ? Math.round(end) : 0,
    durationMs: hasRange ? Math.round(end - start) : 0,
  };
}

/** 响应头取值：Headers 对象和普通对象都认。 */
function headerValue(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") return headers.get(name);
  const key = Object.keys(headers).find((one) => one.toLowerCase() === name);
  return key ? headers[key] : null;
}

/** 这堆字节开头像不像音频。 */
function hasAudioMagic(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) return "gzip";
  if (buffer.length >= 3 && buffer.toString("latin1", 0, 3) === "ID3") return true;
  if (buffer.length >= 4 && buffer.toString("latin1", 0, 4) === "fLaC") return true;
  if (buffer.length >= 4 && buffer.toString("latin1", 0, 4) === "OggS") return true;
  if (buffer.length >= 4 && buffer.toString("latin1", 0, 4) === "RIFF") return true;
  if (buffer.length >= 8 && buffer.toString("latin1", 4, 8) === "ftyp") return true;
  if (buffer.length >= 4 && buffer.readUInt32BE(0) === 0x1a45dfa3) return true;
  // MPEG 帧同步：0xFF 后面三位是 111。
  if (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return true;
  return false;
}

/**
 * 看看取回来的到底是音频，还是一张错误页或者半截。
 *
 * 上游被拒的时候回的是 HTML，不是歌；浏览器拿到 HTML 一样能建 blob，
 * 播出来是「不支持的格式」，看起来像播放器坏了，其实是服务器没给歌。
 * 所以这里先验一遍，验不过就当这一条取不到，别把假成功当成功。
 *
 * 只做最小判断：空、明显 HTML/JSON、声明长度对不上、开头不像音频。
 * 不去猜编码率，不去核对曲长——那属于越界。
 */
export function inspectAudioBytes(bytes, headers) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? []);
  if (!buffer.length) return { ok: false, reason: "empty" };

  const type = String(headerValue(headers, "content-type") || "").toLowerCase();
  if (type.includes("html") || type.includes("json") || type.includes("xml") || type.startsWith("text/")) {
    return { ok: false, reason: "not-audio-content-type" };
  }

  const head = buffer.subarray(0, 256).toString("latin1").trimStart().toLowerCase();
  if (head.startsWith("<!doctype") || head.startsWith("<html") || head.startsWith("<?xml") || head.startsWith("<body")) {
    return { ok: false, reason: "html-page" };
  }

  const declared = Number(headerValue(headers, "content-length") || 0);
  if (Number.isFinite(declared) && declared > 0 && buffer.length < declared) {
    return { ok: false, reason: "truncated", declared, got: buffer.length };
  }

  // 压缩过的正文验不了：浏览器也放不了（拿到的就是一段压缩流），所以不放行。
  const magic = hasAudioMagic(buffer);
  if (magic === "gzip") return { ok: false, reason: "compressed-body" };
  if (!magic) return { ok: false, reason: "not-audio-bytes" };
  return { ok: true, reason: "", bytes: buffer.length };
}

/**
 * 官方播放地址归一化：改 https，并剥掉 authSecret。
 *
 * 官方取链（enhance/player/url）会给地址配上 authSecret，它绑定取链那次请求的身份。
 * 实测（2026-12-01）：带 authSecret 的地址一律 403 `X-AUTH-MSG: auth failed - origin failed`，
 * 同一个对象把它剥掉立刻 206；vuutv / cdntag 保留不受影响。
 * CDN 上的对象本身是公开可取的，所以统一剥掉，
 * 免得整首歌卡在「官方说完整、地址却取不到，只能退到节点三十秒片段」。
 */
export function sanitizeAudioAddress(raw) {
  const value = String(raw ?? "").trim().replace(/^http:\/\//iu, "https://");
  if (!value) return "";
  const at = value.indexOf("?");
  if (at < 0) return value;
  const kept = value.slice(at + 1).split("&").filter((kv) => kv && !/^authSecret=/iu.test(kv));
  return kept.length ? `${value.slice(0, at)}?${kept.join("&")}` : value.slice(0, at);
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
  const reasons = [];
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
      if (response?.ok === false) {
        const status = Number(response?.status) || 0;
        reasons.push({ code: `official-http-${status || "error"}`, via: "music.163.com" });
      } else {
        const data = await response.json().catch(() => null);
        const row = data?.data?.[0];
        const rawUrl = String(row?.url ?? "");
        /*
         * 官方明说的试听区间最算数：freeTrialInfo 在，就只给片段，
         * 那就不能再标成完整（先前只看见有 url 就标 full，把片段当整首卖）。
         */
        const trial = readTrialInfo(row);
        // 宿主仅放行 HTTPS；authSecret 会招来 CDN 的 403，一并剥掉。
        const officialUrl = sanitizeAudioAddress(rawUrl);
        const rejected = [data?.code, row?.code].some((code) => code != null && Number(code) !== 200);
        if (rejected) {
          reasons.push({ code: "official-api-refused", via: "music.163.com" });
        } else if (/^https:\/\//iu.test(officialUrl)) {
          const size = Number(row?.size) || 0;
          const state = trial ? AUDIO_STATE.PREVIEW
            : row.freeTrialInfo === null && size > 0 ? AUDIO_STATE.FULL
              : AUDIO_STATE.UNKNOWN;
          candidates.push({ url: officialUrl, via: "music.163.com", state, full: state === AUDIO_STATE.FULL, size });
          if (trial) reasons.push({ code: "official-trial", via: "music.163.com" });
        } else {
          reasons.push({ code: row ? "official-no-address" : "official-no-row", via: "music.163.com" });
        }
      }
    } catch (error) {
      if (error?.cooldown) throw error;
      reasons.push({ code: "official-fetch-failed", via: "music.163.com" });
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
      /*
       * 公共节点拿不到登录态，给回来的多半是片段。它只是兜底，
       * 所以定位是「试听」，不许说完整——到底多长，也不替它保证。
       */
      state: AUDIO_STATE.PREVIEW,
      full: false,
    });
  }

  // 官方排在前面，其余的依次兜底，顶层保留老调用方所需字段。
  return { candidates, ...candidates[0], reasons };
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