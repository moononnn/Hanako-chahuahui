import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createMusicLists } from "../lib/music-lists.js";
import {
  musicTasteSpec,
  musicGrowSpec,
  parseMusicTasteReply,
  parseMusicGrowReply,
  normalizeForMatch,
  trackLooksSame,
  verifyMusicTaste,
  createMusicTasteBook,
  MIN_TASTE_TRACKS,
  TASTE_RETRY_MS,
  GROW_TARGET_TRACKS,
  GROW_INTERVAL_MS,
  GROW_LIST_FULL,
} from "../lib/music-taste.js";

/**
 * ta 自己那份歌单（2026-12-02）。
 *
 * 这份文件只有一个目的：保证「真实的歌单」这四个字不是嘴上说说。
 * 模型报的歌必须逐首核对，搜不到的一律不进歌单——否则她点开就是一条死链。
 */

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-taste-"));
}

const song = (id, title, artists = "") => ({ id, title, artists, album: "", cover: "", durationMs: 200000 });

test("生成用的材料只取 ta 自己的东西，不带她的名字和聊过的话题", () => {
  const spec = musicTasteSpec({
    partnerName: "小花",
    personalityText: "偏好结构：爱较真、爱旧物",
    hobbies: [{ object: "八九十年代的老磁带", preference: "只收原版", ritual: "路过旧货摊要停一下", friction: "不碰翻录的" }],
    worldInterests: [{ name: "老唱片", domains: ["二手市场", "录音版本考据"] }],
  });

  assert.match(spec.userText, /小花/u);
  assert.match(spec.userText, /老磁带/u);
  assert.match(spec.userText, /老唱片/u);
  assert.doesNotMatch(spec.userText, /阿澈/u);
  // 提示词必须把「会被逐首核对」写进去，模型才会倾向报确定的歌。
  assert.match(spec.systemPrompt, /核对/u);
});

test("拆回复：代码块包着、外面垫一句话都能拆出来", () => {
  const wrapped = parseMusicTasteReply('```json\n{"listName":"夜里开车的","tracks":[{"title":"晴天","artists":"周杰伦","why":"放副驾那盘"}]}\n```');
  assert.equal(wrapped.listName, "夜里开车的");
  assert.equal(wrapped.tracks.length, 1);
  assert.equal(wrapped.tracks[0].why, "放副驾那盘");

  const chatty = parseMusicTasteReply('好的，这是歌单：{"listName":"杂","tracks":[{"title":"A","artists":"B"}]} 收好');
  assert.equal(chatty.listName, "杂");
  assert.equal(chatty.tracks.length, 1);

  assert.deepEqual(parseMusicTasteReply(""), { listName: "", tracks: [] });
  assert.deepEqual(parseMusicTasteReply("听不懂"), { listName: "", tracks: [] });
});

test("拆回复：重复的曲目只留一条，没歌名的丢掉", () => {
  const parsed = parseMusicTasteReply(JSON.stringify({
    listName: "x",
    tracks: [
      { title: "晴天", artists: "周杰伦" },
      { title: "晴天", artists: "周杰伦" },
      { title: "", artists: "谁" },
      { title: "稻香", artists: "周杰伦" },
    ],
  }));
  assert.equal(parsed.tracks.length, 2);
});

test("比对用的归一键：括号版本、现场版、feat 都得删掉", () => {
  assert.equal(normalizeForMatch("晴天（Live）"), normalizeForMatch("晴天"));
  assert.equal(normalizeForMatch("晴天 - Remastered 2019"), normalizeForMatch("晴天"));
  assert.equal(normalizeForMatch("Song (feat. Someone)"), normalizeForMatch("Song"));
  assert.notEqual(normalizeForMatch("晴天"), normalizeForMatch("稻香"));
});

test("认曲目：歌名歌手都对上才算，同名不同歌手不算", () => {
  const want = { title: "晴天", artists: "周杰伦" };

  assert.equal(trackLooksSame(want, song("1", "晴天", "周杰伦")), true);
  // 搜回来的标题带版本尾巴
  assert.equal(trackLooksSame(want, song("2", "晴天 (Live)", "周杰伦")), true);
  // 歌手串里带合唱，也算他
  assert.equal(trackLooksSame(want, song("3", "晴天", "周杰伦/杨瑞代")), true);
  // 同名翻唱不能冒充
  assert.equal(trackLooksSame(want, song("4", "晴天", "某翻唱歌手")), false);
  // 名字只是包含关系但是两首不同的歌
  assert.equal(trackLooksSame({ title: "爱", artists: "莫文蔚" }, song("5", "爱情", "莫文蔚")), false);
  assert.equal(trackLooksSame({ title: "稻香", artists: "周杰伦" }, song("6", "晴天", "周杰伦")), false);
});

test("核对：命中的留下，没命中的记账，冷却就停手", async () => {
  const wanted = [
    { title: "晴天", artists: "周杰伦", why: "开车听" },
    { title: "一首根本不存在的歌", artists: "查无此人", why: "" },
    { title: "稻香", artists: "周杰伦", why: "小时候" },
  ];
  const asked = [];
  const result = await verifyMusicTaste(wanted, {
    search: async (keyword) => {
      asked.push(keyword);
      if (keyword.startsWith("晴天")) return { songs: [song("100", "晴天", "周杰伦")] };
      if (keyword.startsWith("稻香")) return { songs: [song("101", "稻香", "周杰伦")] };
      return { songs: [] };
    },
  });

  assert.deepEqual(asked, ["晴天 周杰伦", "一首根本不存在的歌 查无此人", "稻香 周杰伦"]);
  assert.equal(result.tracks.length, 2);
  assert.equal(result.missed.length, 1);
  assert.equal(result.missed[0].reason, "not-found");
  // why 要跟着留在曲目上，ta 才知道自己当初为什么留这首
  assert.equal(result.tracks[0].why, "开车听");
  assert.equal(result.tracks[0].id, "100");
});

test("核对：撞上闸门冷却就停手，不硬顶着继续发请求", async () => {
  let calls = 0;
  const result = await verifyMusicTaste(
    [
      { title: "A", artists: "a" },
      { title: "B", artists: "b" },
      { title: "C", artists: "c" },
    ],
    {
      search: async () => {
        calls += 1;
        throw Object.assign(new Error("网易云刚才拒过一次"), { cooldown: true });
      },
    },
  );

  assert.equal(calls, 1, "冷却之后不该再发请求");
  assert.equal(result.stopped, true);
  assert.equal(result.tracks.length, 0);
  assert.match(result.missed[0].reason, /cooldown/u);
});

test("主源没有的歌问一句备用源，接下的照样得是真实曲目", async () => {
  const asked = [];
  const result = await verifyMusicTaste(
    [
      { title: "晴天", artists: "周杰伦", why: "开车听" },
      { title: "一首真没有的歌", artists: "查无此人" },
    ],
    {
      search: async () => ({ songs: [] }),
      fallback: async (want) => {
        asked.push(want.title);
        return want.title === "晴天"
          ? { id: "bv:BV1n7JU69EQA:900001", source: "bilibili", title: "晴天", artists: "某个UP", durationMs: 245000 }
          : null;
      },
    },
  );

  assert.deepEqual(asked, ["晴天", "一首真没有的歌"]);
  assert.equal(result.tracks.length, 1);
  assert.equal(result.tracks[0].source, "bilibili", "备用源收下的曲目要带自己的来源");
  assert.equal(result.tracks[0].why, "开车听", "why 要跟着从原需求带过来");
  assert.equal(result.missed.length, 1);
  assert.equal(result.missed[0].title, "一首真没有的歌");
});

test("备用源给的东西不合格，就当没有，不凑数", async () => {
  const bad = await verifyMusicTaste([{ title: "某首", artists: "某人" }], {
    search: async () => ({ songs: [] }),
    fallback: async () => ({ id: "坏 id", title: "某首" }),
  });
  assert.equal(bad.tracks.length, 0);
  assert.equal(bad.missed.length, 1);

  // 备用源自己抛错也不该把整份核对弄死
  const threw = await verifyMusicTaste([{ title: "某首", artists: "某人" }], {
    search: async () => ({ songs: [] }),
    fallback: async () => { throw new Error("B 站挂了"); },
  });
  assert.equal(threw.tracks.length, 0);
  assert.equal(threw.missed.length, 1);
});

test("核对：搜到够多就停，不把整份名单都跑一遍", async () => {
  const wanted = Array.from({ length: 20 }, (_, index) => ({ title: `歌${index}`, artists: "某人" }));
  let calls = 0;
  const result = await verifyMusicTaste(wanted, {
    maxTracks: 3,
    search: async (keyword) => {
      calls += 1;
      const title = keyword.split(" ")[0];
      return { songs: [song(String(calls), title, "某人")] };
    },
  });

  assert.equal(result.tracks.length, 3);
  assert.equal(calls, 3);
});

test("整份落盘：顺序不被倒过来，每首的 why 都留着", () => {
  const dir = tempDir();
  const lists = createMusicLists(dir);
  const list = lists.createWithTracks({
    agentId: "hana",
    name: "夜里开车的",
    tracks: [
      { id: "1", title: "第一首", artists: "A", why: "开场" },
      { id: "2", title: "第二首", artists: "B", why: "路上" },
    ],
  });

  assert.equal(list.tracks.length, 2);
  assert.equal(list.tracks[0].title, "第一首", "顺序必须跟生成时一致");
  assert.equal(list.tracks[0].why, "开场");

  const saved = lists.get(list.id);
  assert.equal(saved.tracks[1].title, "第二首");
  assert.equal(saved.agentId, "hana");
});

test("生成账：失败也算试过一次，不然会一直重试", () => {
  const book = createMusicTasteBook(tempDir());
  assert.equal(book.lastTryAt("hana"), 0);

  book.save("hana", { tried: 12, found: 5, missed: [{ title: "某首", artists: "某人", reason: "not-found" }] });
  const entry = book.get("hana");
  assert.equal(entry.found, 5);
  assert.equal(entry.missed.length, 1);
  assert.ok(Date.now() - book.lastTryAt("hana") < TASTE_RETRY_MS);
});

test("门槛常量跟提示词对得上：至少留一半才值得落库", () => {
  assert.ok(MIN_TASTE_TRACKS >= 5);
  assert.ok(TASTE_RETRY_MS >= 12 * 60 * 60 * 1000);
});

/**
 * 歌单自己长（2026-12-04 她定的）。
 *
 * 她要的不是「重新生成一张」，是像真人那样：隔一两天想起来添一首，
 * 心情变了另开一张，旧的也不消失。所以这里盯两件事：
 *   · 给模型看的材料里真的摆出了已有歌单（否则它会当新建，反复重建同一张）；
 *   · 模型报的 listId 不认账就丢掉，不能凭空添到别人的歌单里。
 */

test("生长那一步把已有歌单摆给模型看：名字、id、里面有什么", () => {
  const spec = musicGrowSpec({
    partnerName: "小花",
    personalityText: "听到好听的会不自觉停下来。",
    lists: [
      { id: "lst_a", name: "刚好被屋檐接住的那点干处", tracks: [{ title: "大裂缝", artists: "陈粒" }, { title: "Fix You", artists: "Coldplay" }] },
      { id: "lst_b", name: "雨天工位", tracks: [{ title: "夜曲", artists: "周杰伦" }] },
    ],
  });

  assert.match(spec.userText, /刚好被屋檐接住的那点干处/u);
  assert.match(spec.userText, /lst_a/u);
  assert.match(spec.userText, /大裂缝 - 陈粒/u);
  assert.match(spec.userText, /雨天工位/u);
  // 提示词里要明确「已有的一首也不要重复报」，不然每次长出来的都是同一批
  assert.match(spec.systemPrompt, /不要重复报/u);
  assert.match(spec.systemPrompt, new RegExp(String(GROW_TARGET_TRACKS)));
});

test("生长解析：认得下已有歌单的 listId，不认得的当没给", () => {
  const raw = JSON.stringify({
    listId: "lst_a",
    newListName: "",
    why: "这两天想听点闹的",
    tracks: [{ title: "某首", artists: "某人", why: "开车时" }],
  });
  const ok = parseMusicGrowReply(raw, { knownListIds: ["lst_a", "lst_b"] });
  assert.equal(ok.listId, "lst_a");
  assert.equal(ok.tracks.length, 1);
  assert.equal(ok.why, "这两天想听点闹的");

  // 模型报了一个不在 ta 手里的 id：不认，当它没点名
  const stranger = parseMusicGrowReply(JSON.stringify({ listId: "lst_别人的", tracks: [{ title: "某首" }] }), {
    knownListIds: ["lst_a"],
  });
  assert.equal(stranger.listId, "");
  assert.equal(stranger.tracks.length, 1);
});

test("生长解析：要开新歌单时把名字带出来；什么都没有就给空", () => {
  const open = parseMusicGrowReply(
    JSON.stringify({ listId: "", newListName: "雨停之后", why: "这些都太安静了", tracks: [{ title: "A" }, { title: "B" }] }),
    { knownListIds: ["lst_a"] },
  );
  assert.equal(open.listId, "");
  assert.equal(open.newListName, "雨停之后");
  assert.equal(open.tracks.length, 2);

  const empty = parseMusicGrowReply(JSON.stringify({ listId: "", newListName: "", why: "", tracks: [] }), { knownListIds: [] });
  assert.deepEqual(empty.tracks, []);
  assert.equal(empty.newListName, "");

  // 模型在外面垫了一句「好的」也照样能拆
  const chatty = parseMusicGrowReply('好的吧。\n{"listId":"lst_a","tracks":[{"title":"C"}]}', { knownListIds: ["lst_a"] });
  assert.equal(chatty.listId, "lst_a");
  assert.equal(chatty.tracks.length, 1);
});

test("生长之前先告诉它上次报了哪些没搜到，别反复报同一批", () => {
  const spec = musicGrowSpec({
    partnerName: "小花",
    lists: [{ id: "lst_a", name: "刚好被屋檐接住的那点干处", tracks: [{ title: "大裂缝", artists: "陈粒" }] }],
    missed: [
      { title: "小奖励", artists: "李友廷", reason: "not-found" },
      { title: "追问", artists: "Hello Nico", reason: "not-found" },
    ],
  });

  assert.match(spec.userText, /不要再报/u);
  assert.match(spec.userText, /小奖励 - 李友廷/u);
  assert.match(spec.userText, /追问 - Hello Nico/u);

  // 没有 missed 时不能出现这段，否则模型会以为「上次全错了」
  const clean = musicGrowSpec({ partnerName: "小花", lists: [], missed: [] });
  assert.doesNotMatch(clean.userText, /不要再报/u);
});

test("生长的节拍：不是整点、不是每五分钟，单张也有上限", () => {
  assert.ok(GROW_INTERVAL_MS.min >= 12 * 60 * 60 * 1000, "一天最多长两次");
  assert.ok(GROW_INTERVAL_MS.max > GROW_INTERVAL_MS.min, "给区间才不会像定时任务");
  assert.ok(GROW_LIST_FULL >= 15, "太早封顶就长不起来了");
});

test("生长账本：添歌时间和首次生成分开记，几个字段互不覆盖", () => {
  const book = createMusicTasteBook(tempDir());
  book.save("hana", { listId: "lst_a", nextGrowAt: "2026-12-05T10:00:00.000Z" });
  book.save("hana", { lastGrowAt: "2026-12-05T10:30:00.000Z", grown: 3 });

  const entry = book.get("hana");
  assert.equal(entry.listId, "lst_a");
  assert.equal(entry.nextGrowAt, "2026-12-05T10:00:00.000Z");
  assert.equal(entry.lastGrowAt, "2026-12-05T10:30:00.000Z");
  assert.equal(entry.grown, 3);
});