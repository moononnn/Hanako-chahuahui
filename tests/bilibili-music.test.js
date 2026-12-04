import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  makeBiliTrackId,
  parseBiliTrackId,
  isBiliTrackId,
  videoToTracks,
  biliVideoToTracks,
  resolveBiliAudioUrl,
  durationToMs,
  isMusicAreaVideo,
  searchBiliMusic,
} from "../lib/bilibili-music.js";
import { createMusicLists, normalizeTrack } from "../lib/music-lists.js";

/**
 * B 站当第二个音源（2026-12-02）。
 *
 * 她定的两条规矩，这文件盯的就是这两条：
 *   · B 站和网易云**并列**，不合并结果，曲目各自记来源；
 *   · 合集**能拆就拆**，多 P 的投稿按 P 拆成一条条曲目。
 *
 * 还有一条底线：B 站那一路不落盘。音频只透传，不进缓存目录。
 */

const BVID = "BV1n7JU69EQA";

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-bili-"));
}

const MULTI_P_VIEW = {
  code: 0,
  data: {
    bvid: BVID,
    aid: 117446333699628,
    cid: 900001,
    title: "深夜歌单合集",
    desc: "十首歌",
    duration: 1000,
    owner: { name: "某个UP", mid: 1 },
    stat: { view: 10 },
    pic: "http://i0.hdslb.com/bfs/archive/cover.jpg",
    tags: [],
    pages: [
      { page: 1, cid: 900001, duration: 100, part: "第一首" },
      { page: 2, cid: 900002, duration: 200, part: "第二首" },
      { page: 3, cid: 900003, duration: 300, part: "" },
    ],
  },
};

const SINGLE_P_VIEW = {
  code: 0,
  data: {
    bvid: BVID,
    aid: 117446333699628,
    cid: 42774892143,
    title: "【高音质】某首歌 完整版",
    desc: "分享",
    duration: 245,
    owner: { name: "搬运工", mid: 2 },
    stat: { view: 1000 },
    pic: "http://i0.hdslb.com/bfs/archive/cover2.jpg",
    tags: [],
    pages: [{ page: 1, cid: 42774892143, duration: 245, part: "正片" }],
  },
};

function viewFetcher(view) {
  return async (url) => {
    if (url.includes("/view?")) return { ok: true, status: 200, url, async json() { return view; } };
    return { ok: false, status: 404 };
  };
}

test("曲目 ID 的形状：bv:视频号:分P 的 cid，别的都不收", () => {
  const id = makeBiliTrackId(BVID, 900001);
  assert.equal(id, `bv:${BVID}:900001`);
  assert.equal(isBiliTrackId(id), true);
  assert.deepEqual(parseBiliTrackId(id), { bvid: BVID, cid: 900001 });

  // 网易云那种纯数字 ID 不能被当成分 P
  assert.equal(isBiliTrackId("530995556"), false);
  assert.equal(parseBiliTrackId("530995556"), null);
  // 视频号少一位、cid 是 0、前缀写错，都不认
  assert.equal(makeBiliTrackId("BV1n7JU69EQ", 1), "");
  assert.equal(makeBiliTrackId(BVID, 0), "");
  assert.equal(isBiliTrackId(`bv:${BVID}`), false);
  assert.equal(isBiliTrackId(`bili:${BVID}:1`), false);
});

test("歌单曲目能装下 B 站那一条：来源分得清，坏的照样拒绝", () => {
  const bili = normalizeTrack({ id: `bv:${BVID}:900001`, source: "bilibili", title: "某首歌", artists: "某个UP" });
  assert.ok(bili);
  assert.equal(bili.source, "bilibili");
  assert.equal(bili.title, "某首歌");

  // 老数据没有 source，一律当网易云，不能被当成 B 站
  const netease = normalizeTrack({ id: "530995556", title: "晴天" });
  assert.equal(netease.source, "netease");

  // 标了 bilibili 却给个纯数字 ID，是数据坏了，不收
  assert.equal(normalizeTrack({ id: "530995556", source: "bilibili", title: "说" }), null);
  // 反过来也一样：网易云那条不能塞个 bv 号
  assert.equal(normalizeTrack({ id: `bv:${BVID}:1`, title: "说" }), null);
});

test("多 P 的投稿按 P 拆开，标题用每一 P 自己的名字，合集名放 album", async () => {
  const result = await biliVideoToTracks(viewFetcher(MULTI_P_VIEW), BVID, { page: 1 });

  assert.equal(result.ok, true);
  assert.equal(result.tracks.length, 3);
  assert.equal(result.tracks[0].title, "第一首");
  assert.equal(result.tracks[1].title, "第二首");
  // 第三 P 没名字：退回「合集名 P3」，不能三条都叫同一个名字
  assert.equal(result.tracks[2].title, "深夜歌单合集 P3");
  assert.equal(result.tracks[0].album, "深夜歌单合集");
  assert.equal(result.tracks[0].artists, "某个UP");
  assert.equal(result.tracks[0].durationMs, 100_000);
  assert.equal(result.tracks[0].source, "bilibili");
  assert.equal(result.tracks[0].id, `bv:${BVID}:900001`);
  // 第几 P 得存下来：不带 p 的链接点开只回到第一 P
  assert.equal(result.tracks[0].biliPage, 1);
  assert.equal(result.tracks[2].biliPage, 3);
});

test("单 P 的投稿就整条当一个曲目，标题用视频标题", async () => {
  const result = await biliVideoToTracks(viewFetcher(SINGLE_P_VIEW), BVID, { page: 1 });

  assert.equal(result.ok, true);
  assert.equal(result.tracks.length, 1);
  assert.equal(result.tracks[0].title, "【高音质】某首歌 完整版");
  assert.equal(result.tracks[0].album, "");
  assert.equal(result.tracks[0].durationMs, 245_000);
  assert.equal(result.tracks[0].id, `bv:${BVID}:42774892143`);
});

test("拆出来的曲目能直接进歌单，同一首不会因为重复展开多出一条", async () => {
  const dir = tempDir();
  const lists = createMusicLists(dir);
  const result = await biliVideoToTracks(viewFetcher(MULTI_P_VIEW), BVID, { page: 1 });

  const list = lists.createWithTracks({ agentId: "", name: "B站那张", tracks: result.tracks });
  assert.equal(list.tracks.length, 3);

  const again = lists.addTrack(list.id, result.tracks[0]);
  assert.equal(again.added, false, "同一首第二次加只更新元信息");
  assert.equal(lists.get(list.id).tracks.length, 3);
});

test("取播放地址：挑最高那一档，带上能过的 Referer，不带 Cookie", async () => {
  const seen = [];
  const fetcher = async (url, options) => {
    seen.push({ url, headers: options?.headers ?? {} });
    return {
      ok: true,
      status: 200,
      url,
      async json() {
        return {
          code: 0,
          data: {
            dash: {
              audio: [
                { bandwidth: 64000, baseUrl: "https://cdn.example/low.m4a" },
                { bandwidth: 192000, baseUrl: "https://cdn.example/high.m4a" },
                { bandwidth: 132000, baseUrl: "https://cdn.example/mid.m4a" },
              ],
            },
          },
        };
      },
    };
  };

  const result = await resolveBiliAudioUrl(fetcher, { bvid: BVID, cid: 900001 });
  assert.equal(result.ok, true);
  assert.equal(result.url, "https://cdn.example/high.m4a");
  assert.equal(result.bandwidth, 192000);
  assert.match(result.referer, new RegExp(BVID));
  assert.equal(seen.length, 1);
  assert.match(seen[0].url, /playurl\?/u);
  assert.equal(seen[0].headers.Cookie, undefined, "媒体域名不认登录态，凭据不许往外带");
  assert.match(seen[0].headers.Referer, /bilibili\.com/u);
});

test("取播放地址：没有音轨、非 https、接口拒绝，都如实说没拿到", async () => {
  const noAudio = async (url) => ({ ok: true, status: 200, url, async json() { return { code: 0, data: { dash: { audio: [] } } }; } });
  assert.equal((await resolveBiliAudioUrl(noAudio, { bvid: BVID, cid: 1 })).ok, false);

  const httpOnly = async (url) => ({
    ok: true, status: 200, url,
    async json() { return { code: 0, data: { dash: { audio: [{ bandwidth: 64000, baseUrl: "http://cdn.example/a.m4a" }] } } }; },
  });
  assert.equal((await resolveBiliAudioUrl(httpOnly, { bvid: BVID, cid: 1 })).ok, false);

  const refused = async (url) => ({ ok: true, status: 200, url, async json() { return { code: -404, message: "啥都木有" }; } });
  const r = await resolveBiliAudioUrl(refused, { bvid: BVID, cid: 1 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "playurl-refused");

  // 参数不合规就别发请求
  let called = 0;
  const counter = async () => { called += 1; return { ok: false, status: 404 }; };
  assert.equal((await resolveBiliAudioUrl(counter, { bvid: "坏号", cid: 1 })).ok, false);
  assert.equal(called, 0);
});

test("时长两种写法都要接：搜索给「3:56」，别处给数字", () => {
  // 2026-12-02 实机：搜索那一支直接把 "3:56" 丢给 Number，时长全是 0，
  // 界面上那一行就只剩播放量，看不出歌有多长。
  assert.equal(durationToMs("3:56"), 236_000);
  assert.equal(durationToMs("1:02:03"), 3_723_000);
  assert.equal(durationToMs(245), 245_000);
  assert.equal(durationToMs(""), 0);
  assert.equal(durationToMs("乱写的"), 0);
});

test("videoToTracks 对残缺的 meta 不给半截结果", () => {
  assert.deepEqual(videoToTracks(null), []);
  assert.deepEqual(videoToTracks({ bvid: "坏号", cid: 1 }), []);
  // 有 pages 但每条的 cid 都坏了：不猜，返回空
  assert.deepEqual(videoToTracks({ bvid: BVID, cid: 0, allPages: [{ page: 1, cid: 0 }] }), []);
});

/**
 * 歌单里混进「不是歌」的东西（2026-12-04）。
 *
 * 实案：她点开花生活动歌单，里面有一条「［×］世上真存在这么好听的念白嘛？」。
 * 那条是 typeid=183 影视剪辑区的投稿，B 站搜索里 tname 一直是空串，
 * 原来那条路根本不看分区，关键词沾边就当成歌收了。
 */
test("是不是音乐区：看分区，不看标题", () => {
  // 那条念白：影视剪辑
  assert.equal(isMusicAreaVideo({ typeid: 183, typename: "影视剪辑" }), false);
  // 敏捷梯教学：健身
  assert.equal(isMusicAreaVideo({ typeid: 164, typename: "健身" }), false);
  // 公路旅行：出行
  assert.equal(isMusicAreaVideo({ typeid: 250, typename: "出行" }), false);
  // 真正的歌：音乐综合 / MV / 音乐现场 / 翻唱
  assert.equal(isMusicAreaVideo({ typeid: 130, typename: "音乐综合" }), true);
  assert.equal(isMusicAreaVideo({ typeid: 193, typename: "MV" }), true);
  assert.equal(isMusicAreaVideo({ typeid: 29, typename: "音乐现场" }), true);
  assert.equal(isMusicAreaVideo({ typeid: 31, typename: "翻唱" }), true);
  // typeid 缺失时拿 typename 兜底；两边都没值就当不是
  assert.equal(isMusicAreaVideo({ typename: "音乐综合" }), true);
  assert.equal(isMusicAreaVideo({ tname: "翻唱" }), true);
  assert.equal(isMusicAreaVideo({}), false);
  assert.equal(isMusicAreaVideo(null), false);
});

/** wbi 那两个请求的桩：nav 给签名密钥，search 给预置条目。 */
function searchFetcher(rows) {
  return async (url) => {
    if (url.includes("/x/web-interface/nav")) {
      return {
        ok: true,
        status: 200,
        url,
        async json() {
          return {
            code: 0,
            data: {
              wbi_img: {
                img_url: "https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png",
                sub_url: "https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png",
              },
            },
          };
        },
      };
    }
    if (url.includes("/wbi/search/type")) {
      return { ok: true, status: 200, url, async json() { return { code: 0, data: { result: rows } }; } };
    }
    return { ok: false, status: 404 };
  };
}

test("B 站搜索只留音乐区：非音乐投稿不进候选", async () => {
  const rows = [
    { bvid: BVID, title: "<em class=\"keyword\">慢速公路</em>游戏（网页版）", author: "UP", duration: "42:15", typeid: 21, typename: "日常" },
    { bvid: "BV1xx411c7mD", title: "15个快速脚步训练", author: "UP", duration: "11:28", typeid: 164, typename: "健身" },
    { bvid: "BV1yy411c7mE", title: "世上真存在这么好听的念白嘛？", author: "UP", duration: "3:43", typeid: 183, typename: "影视剪辑" },
    { bvid: "BV1zz411c7mF", title: "【Hi-Res】某首歌", author: "UP", duration: "4:30", typeid: 130, typename: "音乐综合" },
  ];
  const found = await searchBiliMusic(searchFetcher(rows), "慢速公路");

  assert.equal(found.ok, true);
  assert.equal(found.scanned, 4);
  assert.equal(found.filtered, 3);
  assert.equal(found.results.length, 1);
  assert.equal(found.results[0].bvid, "BV1zz411c7mF");
  // 标题里的 <em> 标签得洗掉，不然界面上会露出高亮标记
  assert.equal(found.results[0].title, "【Hi-Res】某首歌");
  assert.equal(found.results[0].typeid, 130);
  assert.equal(found.results[0].typename, "音乐综合");
});

test("B 站搜索：给了时长上限就滤掉超长的循环合集，取不到时长的放行", async () => {
  const rows = [
    { bvid: BVID, title: "循环歌曲《晴天》", author: "UP", duration: "40:22", typeid: 193, typename: "MV" },
    { bvid: "BV1xx411c7mD", title: "晴天 MV", author: "UP", duration: "4:30", typeid: 193, typename: "MV" },
    { bvid: "BV1yy411c7mE", title: "时长没解析出来", author: "UP", duration: "", typeid: 130, typename: "音乐综合" },
  ];
  const found = await searchBiliMusic(searchFetcher(rows), "晴天", { maxDurationMs: 12 * 60 * 1000 });

  assert.equal(found.results.length, 2);
  assert.equal(found.filtered, 1);
  assert.deepEqual(found.results.map((r) => r.bvid), ["BV1xx411c7mD", "BV1yy411c7mE"]);
});