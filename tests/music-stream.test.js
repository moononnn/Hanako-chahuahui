import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { cleanCookie, resolveAudioUrl, inspectAudioBytes, readTrialInfo, sanitizeAudioAddress, AUDIO_STATE } from "../lib/netease.js";
import { bootChahuahui } from "./helpers/app-harness.js";

/**
 * 点歌这条腿的回归（2026-11-30）。
 *
 * 起因是实机基线：歌曲 530995556 的官方 API 给了地址，HTTPS CDN 却是 403，
 * 公共节点只给 481115 字节的试听。旧代码只要看见官方给了 url 就标 full，
 * 于是「其实是试听」被当成「完整版」对外说；音频还落了一份不分登录态的
 * 磁盘缓存；上游回错误页时照样建 blob，播不出来看着像播放器坏了。
 *
 * 这里只测能测的：官方成功、官方被拒、官方明说试听、错误页、截断。
 * 真实 403 是不是会员/版权/地址失效，不猜，也不去绕。
 */

const SONG_ID = "530995556";

/** 一段带 ID3 头的假 MP3，够过音频形状检查。 */
function fakeMp3(size = 128) {
  return Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]), Buffer.alloc(size)]);
}

function headersOf(map) {
  const lower = new Map(Object.entries(map).map(([key, value]) => [key.toLowerCase(), String(value)]));
  return { get: (name) => lower.get(String(name).toLowerCase()) ?? null };
}

function audioReply(bytes, extraHeaders = {}) {
  return {
    ok: true,
    status: 200,
    headers: headersOf({ "content-type": "audio/mpeg", "content-length": bytes.length, ...extraHeaders }),
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
  };
}

function htmlReply() {
  const body = Buffer.from("<!DOCTYPE html><html><head><title>403</title></head><body>Forbidden</body></html>", "utf8");
  return {
    ok: true,
    status: 200,
    headers: headersOf({ "content-type": "text/html; charset=utf-8", "content-length": body.length }),
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length),
  };
}

function jsonReply(payload) {
  return { ok: true, status: 200, headers: headersOf({ "content-type": "application/json" }), json: async () => payload };
}

function refusedReply(status) {
  return { ok: false, status, headers: headersOf({ "content-type": "text/html" }), arrayBuffer: async () => new ArrayBuffer(0) };
}

/** 按地址里的关键字回不同的东西。 */
function serve(app, rules) {
  let served = 0;
  const timer = setInterval(() => {
    while (served < app.net.calls.length) {
      const entry = app.net.calls[served++];
      const rule = rules.find((one) => entry.url.includes(one.match));
      if (!rule) {
        entry.reject(new Error(`没给这条请求准备回包：${entry.url}`));
        continue;
      }
      entry.resolve(rule.reply(entry));
    }
  }, 5);
  return () => clearInterval(timer);
}

/** 读诊断日志（只挑事件名，不读全文）。 */
function diagnosticsOf(app) {
  const file = path.join(app.dataDir, "v2", "diagnostics.jsonl");
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => {
    try { return JSON.parse(line); } catch { return {}; }
  });
}

async function bootWithCookie() {
  return bootChahuahui({
    seed: (store) => {
      // 明文 cookie（没加密前缀的那一种）：unprotectKey 会原样还回来，
      // 所以官方那条路在测试里是真跑的，不是被跳过的。
      store.setGlobalSettings({ music: { cookie: "MUSIC_U=test-token" } });
    },
  });
}

// ── lib/netease.js：状态判定 ─────────────────────────────

test("接受播放器的配置整行，只把其中的 Cookie 交给网易云", () => {
  assert.equal(cleanCookie("NETEASE_COOKIE=MUSIC_U=sample; __csrf=sample-csrf"), "MUSIC_U=sample; __csrf=sample-csrf");
  assert.equal(cleanCookie("  NETEASE_COOKIE=sample  "), "MUSIC_U=sample");
  assert.equal(cleanCookie("Cookie: MUSIC_U=sample"), "MUSIC_U=sample");
  assert.equal(cleanCookie("NETEASE_COOKIE="), "");
});

test("官方给了地址又明说试听：那是试听，不是完整版", async () => {
  const network = async (url) => {
    assert.match(url, /enhance\/player\/url/u);
    return jsonReply({
      data: [{
        url: "http://m10.music.126.net/song.mp3",
        size: 481115,
        br: 320000,
        freeTrialInfo: { start: 0, end: 30000 },
      }],
    });
  };
  const audio = await resolveAudioUrl(network, { id: SONG_ID, cookie: "MUSIC_U=test-token" });
  assert.equal(audio.candidates[0].state, AUDIO_STATE.PREVIEW);
  assert.equal(audio.candidates[0].full, false);
  assert.equal(audio.state, AUDIO_STATE.PREVIEW);
  assert.deepEqual(audio.reasons.map((one) => one.code), ["official-trial"]);
});

test("官方明确无试听限制且有预期长度：可作为完整版候选", async () => {
  const network = async () => jsonReply({
    data: [{ url: "http://m10.music.126.net/full.mp3", size: 5000000, freeTrialInfo: null }],
  });
  const audio = await resolveAudioUrl(network, { id: SONG_ID, cookie: "MUSIC_U=test-token" });
  assert.equal(audio.candidates[0].state, AUDIO_STATE.FULL);
  assert.equal(audio.candidates[0].full, true);
  assert.equal(audio.state, AUDIO_STATE.FULL);
  assert.equal(audio.full, true);
});

test("缺少试听字段只算未知；明确拒绝不采用返回的地址", async () => {
  const resolve = (row) => resolveAudioUrl(async () => jsonReply({ code: 200, data: [row] }), {
    id: SONG_ID, cookie: "MUSIC_U=test-token",
  });
  const row = { url: "https://m10.music.126.net/test.mp3", size: 5000000 };
  assert.equal((await resolve(row)).state, AUDIO_STATE.UNKNOWN);
  const refused = await resolve({ ...row, code: 403, freeTrialInfo: null });
  assert.equal(refused.candidates.some((one) => one.url === row.url), false);
  assert.deepEqual(refused.reasons.map((one) => one.code), ["official-api-refused"]);
});

test("官方没给地址：记一句原因，剩下的只是试听兜底", async () => {
  const network = async () => jsonReply({ data: [{ url: null, fee: 4 }] });
  const audio = await resolveAudioUrl(network, { id: SONG_ID, cookie: "MUSIC_U=test-token" });
  assert.equal(audio.candidates.length, 3, "公共节点现在只留实测还活的三家");
  assert.equal(audio.candidates.every((one) => one.state === AUDIO_STATE.PREVIEW), true);
  assert.equal(audio.candidates.every((one) => one.full === false), true);
  assert.equal(audio.state, AUDIO_STATE.PREVIEW);
  assert.deepEqual(audio.reasons.map((one) => one.code), ["official-no-address"]);
  assert.equal(JSON.stringify(audio.reasons).includes("MUSIC_U"), false);
});

test("官方请求被拒：记状态码，不当成没这歌", async () => {
  const network = async () => refusedReply(503);
  const audio = await resolveAudioUrl(network, { id: SONG_ID, cookie: "MUSIC_U=test-token" });
  assert.deepEqual(audio.reasons.map((one) => one.code), ["official-http-503"]);
  assert.equal(audio.candidates.every((one) => one.state === AUDIO_STATE.PREVIEW), true);
});

test("freeTrialInfo 认得两种写法；字段不在就没有试听", () => {
  assert.equal(readTrialInfo({ freeTrialInfo: { start: 1000, end: 31000 } }).durationMs, 30000);
  // 字段在就算上游明说试听（区间空着就说不出多长），字段不在才是没有。
  assert.equal(readTrialInfo({ freeTrialInfo: {} }).durationMs, 0);
  assert.equal(readTrialInfo({}), null);
  assert.equal(readTrialInfo(null), null);
});

test("音频形状：空、错误页、截断都不是音频", () => {
  assert.equal(inspectAudioBytes(Buffer.alloc(0)).ok, false);
  assert.equal(inspectAudioBytes(Buffer.from("<!DOCTYPE html><html></html>")).reason, "html-page");
  assert.equal(inspectAudioBytes(Buffer.from("{}"), headersOf({ "content-type": "application/json" })).reason, "not-audio-content-type");
  const truncated = inspectAudioBytes(fakeMp3(8), headersOf({ "content-type": "audio/mpeg", "content-length": "9999" }));
  assert.equal(truncated.ok, false);
  assert.equal(truncated.reason, "truncated");
  assert.equal(inspectAudioBytes(fakeMp3(8), headersOf({ "content-type": "audio/mpeg", "content-length": "18" })).ok, true);
  // 压缩过的正文验不了，也不放行（浏览器同样放不了）。
  assert.equal(inspectAudioBytes(Buffer.from([0x1f, 0x8b, 0x08, 0x00])).reason, "compressed-body");
});

test("配置名为空值不清除已保存的网易云凭据", async () => {
  const app = await bootWithCookie();
  const bad = await app.request("POST", "/music/cookie", { json: { cookie: "NETEASE_COOKIE=" } });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error.message, /只有配置名/u);
  const saved = await app.request("GET", "/settings");
  assert.equal(saved.body.global?.music?.hasCookie ?? saved.body.globalSettings?.music?.hasCookie, true);
});

// ── 同源分段媒体 ────────────────────────────────────────

const CHUNK = 2 * 1024 * 1024;

function rangedMp3(bytes, entry, changes = {}) {
  const raw = new Headers(entry.options.headers).get("range");
  const [, from, to] = /^bytes=(\d+)-(\d+)$/u.exec(raw ?? "") ?? [];
  assert.ok(from !== undefined, "媒体请求须带有明确起止的 Range");
  const start = Number(from);
  const end = Math.min(Number(to), bytes.length - 1);
  return {
    ...audioReply(bytes.subarray(start, end + 1), {
      "content-range": `bytes ${start}-${end}/${bytes.length}`,
      etag: '"music-source"', ...changes,
    }),
    status: 206,
  };
}

test("同源分段保留首段、续接同一个音源，并能随机取片", async (t) => {
  const app = await bootWithCookie();
  const bytes = fakeMp3(CHUNK * 2 + 17);
  bytes.fill(77, CHUNK);
  const upstream = [];
  t.after(serve(app, [
    { match: "enhance/player/url", reply: () => jsonReply({ data: [{ url: "https://m10.music.126.net/authorized.mp3", size: bytes.length, freeTrialInfo: null }] }) },
    { match: "music.126.net", reply: (entry) => { upstream.push(entry); return rangedMp3(bytes, entry); } },
  ]));
  const prepared = await app.request("GET", `/music/prepare?id=${SONG_ID}`);
  assert.equal(prepared.status, 200);
  assert.equal(prepared.body.full, true);
  assert.equal(Object.keys(prepared.body).sort().join(","), "account,full,ok,playbackId,reason");
  const url = `/music/stream?playbackId=${prepared.body.playbackId}`;
  const head = await app.request("GET", url, { headers: { Range: "bytes=0-" } });
  assert.equal(head.status, 206);
  assert.equal(head.headers["content-range"], `bytes 0-${CHUNK - 1}/${bytes.length}`);
  assert.equal(head.body.length, CHUNK);
  assert.equal(upstream.length, 1, "首段不应重下");
  const middle = await app.request("GET", url, { headers: { Range: `bytes=${CHUNK + 120}-${CHUNK + 220}` } });
  assert.equal(middle.status, 206);
  assert.equal(middle.headers["content-range"], `bytes ${CHUNK + 120}-${CHUNK + 220}/${bytes.length}`);
  assert.equal(middle.body.length, 101);
  assert.equal(middle.body[0], 77);
  assert.equal(upstream.length, 2);
  assert.equal(new Headers(upstream[1].options.headers).has("cookie"), false);
  const invalid = await app.request("GET", url, { headers: { Range: `bytes=${bytes.length}-` } });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers["content-range"], `bytes */${bytes.length}`);
  const whole = await app.request("GET", url);
  assert.equal(whole.status, 200);
  const received = Buffer.from(await new Response(whole.body).arrayBuffer());
  assert.ok(received.equals(bytes));
  assert.equal((await app.request("POST", "/music/cookie", { json: { cookie: "" } })).status, 200);
  const invalidated = await app.request("GET", url, { headers: { Range: "bytes=0-" } });
  assert.equal(invalidated.status, 404);
});

test("分段请求被官方拒绝时退到公开试听、不带登录凭据、不跳转", async (t) => {
  const app = await bootWithCookie();
  const preview = fakeMp3(300);
  t.after(serve(app, [
    { match: "enhance/player/url", reply: () => jsonReply({ data: [{ url: "https://m10.music.126.net/full.mp3", size: 5000000, freeTrialInfo: null }] }) },
    { match: "music.126.net", reply: () => refusedReply(403) },
    { match: "meting", reply: (entry) => {
      assert.equal(new Headers(entry.options.headers).has("cookie"), false);
      return audioReply(preview);
    } },
  ]));
  const prepared = await app.request("GET", `/music/prepare?id=${SONG_ID}`);
  assert.equal(prepared.status, 200);
  assert.equal(prepared.body.full, false);
  const res = await app.request("GET", `/music/stream?playbackId=${prepared.body.playbackId}`, { headers: { Range: "bytes=-10" } });
  assert.equal(res.status, 206);
  assert.equal(res.body.length, 10);
  assert.equal(res.headers.location, undefined);
  const failure = diagnosticsOf(app).find((e) => e.event === "music.range.candidate.failed" && e.code === "http-403");
  assert.equal(failure?.sourceState, "full");
  assert.equal(failure?.expectedBytes, 5000000);
  assert.doesNotMatch(JSON.stringify(failure), /https?:|test-token|MUSIC_U/u);
  assert.equal(app.net.calls.filter((entry) => entry.url.includes("enhance/player/url")).length, 2);
  assert.equal(app.net.calls.filter((entry) => entry.url.includes("/full.mp3")).length, 1);
});

test("官方这次没给、只剩片段时，起播前再问一次官方，拿到整首就换掉", async (t) => {
  const app = await bootWithCookie();
  const bytes = fakeMp3(CHUNK + 512);
  let asked = 0;
  t.after(serve(app, [
    { match: "enhance/player/url", reply: () => {
      asked += 1;
      // 第一次当作官方抖了一下（未登录码），第二次给整首。
      if (asked === 1) return jsonReply({ data: [{ url: null, code: -110, size: 0, freeTrialInfo: null }] });
      return jsonReply({ data: [{ url: "https://m10.music.126.net/late-full.mp3", size: bytes.length, freeTrialInfo: null }] });
    } },
    { match: "music.126.net", reply: (entry) => rangedMp3(bytes, entry) },
    { match: "meting", reply: () => audioReply(fakeMp3(300)) },
  ]));

  const prepared = await app.request("GET", `/music/prepare?id=${SONG_ID}`);
  assert.equal(prepared.status, 200);
  assert.equal(prepared.body.full, true);
  assert.equal(asked, 2);
  assert.equal(app.net.calls.some((entry) => entry.url.includes("meting")), false, "能拿到整首就不该去碰公共节点");
  const ready = diagnosticsOf(app).filter((entry) => entry.event === "music.range.ready").at(-1);
  assert.equal(ready.via, "music.163.com");
  assert.equal(ready.full, true);
  assert.equal(diagnosticsOf(app).some((entry) => entry.event === "music.range.upgrade" && entry.ok === true), true);
});

test("官方两次都不给：只多问一次，然后老实放片段", async (t) => {
  const app = await bootWithCookie();
  const preview = fakeMp3(300);
  let asked = 0;
  t.after(serve(app, [
    { match: "enhance/player/url", reply: () => {
      asked += 1;
      return jsonReply({ data: [{ url: null, code: -110, size: 0, freeTrialInfo: null }] });
    } },
    { match: "meting", reply: () => audioReply(preview) },
  ]));

  const prepared = await app.request("GET", `/music/prepare?id=${SONG_ID}`);
  assert.equal(prepared.status, 200);
  assert.equal(prepared.body.full, false);
  assert.equal(asked, 2, "只在第一次轮到片段时多问一次，不循环重试");
});

test("节点先给片段、后面有节点给整首：不拿片段凑数", async (t) => {
  const app = await bootWithCookie();
  const whole = fakeMp3(CHUNK + 512);
  const clip = fakeMp3(300);
  t.after(serve(app, [
    { match: "enhance/player/url", reply: () => jsonReply({ data: [{ url: null, code: -110, size: 0, freeTrialInfo: null }] }) },
    { match: "qijieya", reply: () => audioReply(clip) },
    { match: "liiiu", reply: (entry) => rangedMp3(whole, entry) },
  ]));

  const prepared = await app.request("GET", `/music/prepare?id=${SONG_ID}`);
  assert.equal(prepared.status, 200);
  // 后面的节点给的是整首，就不该把前面那三十秒片段拿来充数。
  assert.equal(prepared.body.short, undefined);
  const ready = diagnosticsOf(app).filter((entry) => entry.event === "music.range.ready").at(-1);
  assert.equal(ready.via, "met.liiiu.cn");
  assert.equal(ready.total, whole.length);
});

test("所有节点都只有片段：放第一个能用的，并如实标成片段", async (t) => {
  const app = await bootWithCookie();
  const clip = fakeMp3(300);
  t.after(serve(app, [
    { match: "enhance/player/url", reply: () => jsonReply({ data: [{ url: null, code: -110, size: 0, freeTrialInfo: null }] }) },
    { match: "meting", reply: () => audioReply(clip) },
  ]));

  const prepared = await app.request("GET", `/music/prepare?id=${SONG_ID}`);
  assert.equal(prepared.status, 200);
  assert.equal(prepared.body.full, false);
  assert.equal(prepared.body.short, true, "短片段要如实标出来，不能让前端以为它能放完");
  const ready = diagnosticsOf(app).filter((entry) => entry.event === "music.range.ready").at(-1);
  assert.equal(ready.short, true);
  assert.equal(app.net.calls.filter((entry) => entry.url.includes("/meting") || entry.url.includes("meting/")).length, 3, "三家都试过才回来用第一个");
});

test("首段拒绝后只尝试一次网易云重新发的地址", async (t) => {
  const app = await bootWithCookie();
  const bytes = fakeMp3(CHUNK + 256);
  let attempts = 0;
  t.after(serve(app, [
    { match: "enhance/player/url", reply: () => jsonReply({ data: [{
      url: `https://m10.music.126.net/source-${++attempts}.mp3`, size: bytes.length, freeTrialInfo: null,
    }] }) },
    { match: "source-1.mp3", reply: () => refusedReply(403) },
    { match: "source-2.mp3", reply: (entry) => rangedMp3(bytes, entry) },
  ]));
  const prepared = await app.request("GET", `/music/prepare?id=${SONG_ID}`);
  assert.equal(prepared.status, 200);
  assert.equal(prepared.body.full, true);
  assert.equal(attempts, 2);
  assert.equal(app.net.calls.some((entry) => entry.url.includes("meting")), false);
});

test("续片验证资源身份；中途被拒或标签变化就失败、不去换试听", async (t) => {
  const app = await bootWithCookie();
  const bytes = fakeMp3(CHUNK + 256);
  let requests = 0;
  t.after(serve(app, [
    { match: "enhance/player/url", reply: () => jsonReply({ data: [{ url: "https://m10.music.126.net/audio.mp3", size: bytes.length, freeTrialInfo: null }] }) },
    { match: "music.126.net", reply: (entry) => {
      requests++;
      if (requests === 2) return refusedReply(403);
      return rangedMp3(bytes, entry, requests === 3 ? { etag: '"other-source"' } : {});
    } },
  ]));
  const prepared = await app.request("GET", `/music/prepare?id=${SONG_ID}`);
  assert.equal(prepared.status, 200);
  const url = `/music/stream?playbackId=${prepared.body.playbackId}`;
  for (let n = 0; n < 2; n++) {
    assert.equal((await app.request("GET", url, { headers: { Range: `bytes=${CHUNK}-` } })).status, 502);
  }
  assert.equal(app.net.calls.some((entry) => entry.url.includes("meting")), false);
});

// ── /music/stream：旧客户端的无 Range 兼容 ────────────────────

test("官方 CDN 403 就退到试听：不说完整，也不落盘", async () => {
  const app = await bootWithCookie();
  const stop = serve(app, [
    { match: "enhance/player/url", reply: () => jsonReply({ data: [{ url: "http://m10.music.126.net/song.mp3", size: 481115, br: 320000 }] }) },
    { match: "music.126.net", reply: () => refusedReply(403) },
    { match: "meting", reply: () => audioReply(fakeMp3(256)) },
  ]);
  const res = await app.request("GET", `/music/stream?id=${SONG_ID}`);
  stop();

  assert.equal(res.status, 200);
  assert.equal(res.body.length, 266);
  assert.equal(res.body.subarray(0, 3).toString("latin1"), "ID3");
  assert.equal(res.headers["x-music-full"], "0");
  assert.equal(res.headers["accept-ranges"], undefined);

  // 磁盘缓存这一层去掉了：不分登录态的缓存不该留着。
  assert.equal(fs.existsSync(path.join(app.dataDir, "v2", "music-cache")), false);

  const events = diagnosticsOf(app);
  const failed = events.filter((one) => one.event === "music.stream.candidate.failed");
  assert.equal(failed.some((one) => one.code === "http-403"), true);
  const all = JSON.stringify(events);
  assert.equal(all.includes("MUSIC_U"), false);
  assert.equal(all.includes("test-token"), false);
});

test("官方成功取到整首：这次可以说完整", async () => {
  const app = await bootWithCookie();
  const stop = serve(app, [
    { match: "enhance/player/url", reply: () => jsonReply({ data: [{ url: "http://m10.music.126.net/full.mp3", size: 522, freeTrialInfo: null }] }) },
    { match: "music.126.net", reply: () => audioReply(fakeMp3(512)) },
  ]);
  const res = await app.request("GET", `/music/stream?id=${SONG_ID}`);
  stop();

  assert.equal(res.status, 200);
  assert.equal(res.headers["x-music-full"], "1");
  assert.equal(res.body.length, 522);
  // 这一层缓存去掉了：按歌曲 ID 存、不分登录态，A 的东西会被 B 拿去用。
  assert.equal(fs.existsSync(path.join(app.dataDir, "v2", "music-cache")), false);
});

test("取回的长度与官方标记不符时不能标为完整", async (t) => {
  const app = await bootWithCookie();
  t.after(serve(app, [
    { match: "enhance/player/url", reply: () => jsonReply({ data: [{ url: "https://m10.music.126.net/full.mp3", size: 5000000, freeTrialInfo: null }] }) },
    { match: "music.126.net", reply: () => audioReply(fakeMp3(512)) },
  ]));
  const res = await app.request("GET", `/music/stream?id=${SONG_ID}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers["x-music-full"], undefined);
});

test("官方明说试听：照放，但不当完整版", async () => {
  const app = await bootWithCookie();
  const stop = serve(app, [
    {
      match: "enhance/player/url",
      reply: () => jsonReply({ data: [{ url: "http://m10.music.126.net/trial.mp3", size: 481115, br: 320000, freeTrialInfo: { start: 0, end: 30000 } }] }),
    },
    { match: "music.126.net", reply: () => audioReply(fakeMp3(256)) },
  ]);
  const res = await app.request("GET", `/music/stream?id=${SONG_ID}`);
  stop();

  assert.equal(res.status, 200);
  assert.equal(res.headers["x-music-full"], "0");
  const events = diagnosticsOf(app);
  assert.equal(events.some((one) => one.event === "music.stream.candidates" && (one.reasons ?? []).includes("official-trial")), true);
});

test("上游回的是错误页：不当成功，接口回 502", async () => {
  const app = await bootWithCookie();
  const stop = serve(app, [
    { match: "enhance/player/url", reply: () => jsonReply({ data: [{ url: "http://m10.music.126.net/song.mp3", size: 481115, br: 320000 }] }) },
    { match: "music.126.net", reply: () => htmlReply() },
    { match: "meting", reply: () => htmlReply() },
  ]);
  const res = await app.request("GET", `/music/stream?id=${SONG_ID}`);
  stop();

  assert.equal(res.status, 502);
  assert.equal(res.body.ok, false);
  assert.match(res.body.error.message, /没有返回可播放的音频/u);
});

test("音频被截断：不当成功，接口回 502", async () => {
  const app = await bootWithCookie();
  const stop = serve(app, [
    { match: "enhance/player/url", reply: () => jsonReply({ data: [{ url: "http://m10.music.126.net/song.mp3", size: 481115, br: 320000 }] }) },
    { match: "music.126.net", reply: () => audioReply(fakeMp3(8), { "content-length": "999999" }) },
    { match: "meting", reply: () => audioReply(fakeMp3(8), { "content-length": "999999" }) },
  ]);
  const res = await app.request("GET", `/music/stream?id=${SONG_ID}`);
  stop();

  assert.equal(res.status, 502);
  assert.equal(res.body.ok, false);
  assert.match(res.body.error.message, /没有返回可播放的音频/u);
});

/**
 * 官方地址里的 authSecret（2026-12-01 实机）。
 *
 * 带它的地址一律 403 `auth failed - origin failed`，同一个对象剥掉立刻 206；
 * 不剥的话整首歌会一路退到节点的三十秒试听。
 */
test("官方地址剥掉 authSecret，其余参数与 https 保留", () => {
  const raw = "http://m704.music.126.net/obj/13cd/3ba2.mp3?vuutv=abc&authSecret=000001a230603308&cdntag=bWFy";
  const clean = sanitizeAudioAddress(raw);

  assert.equal(clean, "https://m704.music.126.net/obj/13cd/3ba2.mp3?vuutv=abc&cdntag=bWFy");
  assert.doesNotMatch(clean, /authSecret/u);
});

test("authSecret 在首位或末位都能剥干净，不留孤零零的标记", () => {
  assert.equal(sanitizeAudioAddress("https://a.b/c.mp3?authSecret=x&cdntag=y"), "https://a.b/c.mp3?cdntag=y");
  assert.equal(sanitizeAudioAddress("https://a.b/c.mp3?vuutv=z&authSecret=x"), "https://a.b/c.mp3?vuutv=z");
  assert.equal(sanitizeAudioAddress("https://a.b/c.mp3?authSecret=x"), "https://a.b/c.mp3");
});

test("没有查询串或空地址原样对待，不凭空造字符", () => {
  assert.equal(sanitizeAudioAddress("https://a.b/c.mp3"), "https://a.b/c.mp3");
  assert.equal(sanitizeAudioAddress(""), "");
  assert.equal(sanitizeAudioAddress(null), "");
});

/* ── B 站那一路（2026-12-02）──────────────────────────── */

/** 一段带 ftyp 头的假 m4a，够过音频形状检查。 */
function fakeM4a(size = 256) {
  const head = Buffer.alloc(16);
  head.writeUInt32BE(16, 0);
  head.write("ftyp", 4, "latin1");
  head.write("M4A ", 8, "latin1");
  return Buffer.concat([head, Buffer.alloc(size)]);
}

function rangedMp4(bytes, entry) {
  const raw = new Headers(entry.options.headers).get("range");
  const [, from, to] = /^bytes=(\d+)-(\d+)$/u.exec(raw ?? "") ?? [];
  assert.ok(from !== undefined, "媒体请求须带有明确起止的 Range");
  const start = Number(from);
  const end = Math.min(Number(to), bytes.length - 1);
  return {
    ok: true,
    status: 206,
    headers: headersOf({
      "content-type": "audio/mp4",
      "content-range": `bytes ${start}-${end}/${bytes.length}`,
      "content-length": end - start + 1,
    }),
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset + start, bytes.byteOffset + end + 1),
  };
}

test("B 站：现取直链、带 Referer 分段、不落盘", async (t) => {
  const app = await bootChahuahui({});
  const bytes = fakeM4a(CHUNK + 777);
  const upstream = [];
  t.after(serve(app, [
    {
      match: "player/playurl",
      reply: () => jsonReply({ code: 0, data: { dash: { audio: [{ bandwidth: 192000, baseUrl: "https://xy1x.bilivideo.com/a.m4a" }] } } }),
    },
    { match: "bilivideo.com", reply: (entry) => { upstream.push(entry); return rangedMp4(bytes, entry); } },
  ]));

  const trackId = "bv:BV1n7JU69EQA:900001";
  const prepared = await app.request("GET", `/music/prepare?id=${encodeURIComponent(trackId)}`);
  assert.equal(prepared.status, 200);
  assert.equal(prepared.body.full, true, "B 站这条拿到的就是完整音轨");
  assert.ok(prepared.body.playbackId);

  // 上游那次请求必须带 Referer，不带一律 403
  const playurl = app.net.calls.find((one) => one.url.includes("player/playurl"));
  assert.match(String(playurl.options.headers.Referer), /bilibili\.com/u);
  assert.equal(playurl.options.headers.Cookie, undefined, "媒体域名不认登录态，凭据不许往外带");

  const url = `/music/stream?playbackId=${prepared.body.playbackId}`;
  const head = await app.request("GET", url, { headers: { Range: "bytes=0-" } });
  assert.equal(head.status, 206);
  assert.equal(head.headers["content-range"], `bytes 0-${CHUNK - 1}/${bytes.length}`);
  assert.equal(head.body.length, CHUNK);

  const tail = await app.request("GET", url, { headers: { Range: `bytes=${CHUNK}-${bytes.length - 1}` } });
  assert.equal(tail.status, 206);
  assert.equal(tail.body.length, bytes.length - CHUNK, "尾段要按续接取，不能重下首段");
  // 第二段也得带 Referer
  assert.match(String(upstream[upstream.length - 1].options.headers.Referer), /bilibili\.com/u);

  // 不落盘：缓存目录里不该出现这条曲目
  const cacheDir = path.join(app.dataDir, "v2", "music-cache");
  const files = fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir) : [];
  assert.equal(files.filter((name) => name.includes("bv") || name.includes(":")).length, 0, "B 站音频不许进缓存目录");
});

test("B 站：取不到音轨时如实报错，不吐半截", async (t) => {
  const app = await bootChahuahui({});
  t.after(serve(app, [
    { match: "player/playurl", reply: () => jsonReply({ code: -404, message: "啥都木有" }) },
  ]));
  const res = await app.request("GET", `/music/prepare?id=${encodeURIComponent("bv:BV1n7JU69EQA:900001")}`);
  assert.equal(res.status, 502);
  assert.match(res.body.error.message, /取不到音轨/u);
  const failed = diagnosticsOf(app).find((entry) => entry.event === "music.bili.resolve.failed");
  assert.equal(failed?.reason, "playurl-refused");
});

test("B 站：曲目 ID 坏了不发请求", async (t) => {
  const app = await bootChahuahui({});
  let called = 0;
  t.after(serve(app, [{ match: "player/playurl", reply: () => { called += 1; return jsonReply({ code: 0, data: { dash: { audio: [] } } }); } }]));
  const res = await app.request("GET", `/music/prepare?id=${encodeURIComponent("bv:坏号:1")}`);
  assert.equal(res.status, 400);
  assert.equal(called, 0);
});
