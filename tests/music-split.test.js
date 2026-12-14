/**
 * 歌单分家（2026-12-14）。
 *
 * 她要的是「随时间慢慢多长出别的歌单」，不是硬塞一张。
 * 新歌一次只来一两首，为那点开新张不划算，所以模型从来不开口；
 * 真正常发生的是分家：一张堆久了，把属于另一个时刻的那组挪出去。
 *
 * 这里钉三件：模型挑的歌能不能对回真歌、门槛数字自洽、回包不够明确时不分。
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  matchSplitPicks,
  parseMusicSplitReply,
  musicSplitSpec,
  SPLIT_MIN_TRACKS,
  SPLIT_MIN_MOVED,
  SPLIT_MIN_KEEP,
} from "../lib/music-taste.js";

const tracks = [
  { id: "1", title: "小步舞曲", artists: "陈绮贞" },
  { id: "2", title: "鱼", artists: "陈绮贞" },
  { id: "3", title: "雨水一盒", artists: "陈绮贞" },
  { id: "4", title: "大裂缝", artists: "陈粒" },
  { id: "5", title: "水手", artists: "郑智化" },
  { id: "6", title: "Fix You", artists: "Coldplay" },
];

test("把挑的歌对回真歌：长短标题都认，对不上就跳过，不重复收", () => {
  const picked = matchSplitPicks(tracks, [
    { title: "小步舞曲", artists: "陈绮贞" },
    { title: "雨水一盒", artists: "陈绮贞" },
    { title: "不存在的歌", artists: "某人" },
    { title: "小步舞曲（Live）", artists: "陈绮贞" }, // 同一首，不该收两遍
  ]);
  assert.deepEqual(picked, ["1", "3"]);
});

test("门槛数字得自洽：搬走几张、留几张，加起来放得进一张刚够分的歌单", () => {
  assert.ok(SPLIT_MIN_MOVED + SPLIT_MIN_KEEP <= SPLIT_MIN_TRACKS,
    `${SPLIT_MIN_MOVED} + ${SPLIT_MIN_KEEP} 应该 <= ${SPLIT_MIN_TRACKS}，否则永远分不成`);
});

test("回包：不明确说要分的一律当不分", () => {
  assert.equal(parseMusicSplitReply("不分").split, false);
  assert.equal(parseMusicSplitReply('{"split":false,"picks":[{"title":"鱼"}]}').split, false);
  const yes = parseMusicSplitReply('{"split":true,"newListName":"走路时听的","why":"这些更适合路上","picks":[{"title":"鱼","artists":"陈绮贞"}]}');
  assert.equal(yes.split, true);
  assert.equal(yes.newListName, "走路时听的");
  assert.equal(yes.picks.length, 1);
});

test("给它的材料：这张歌单里有什么，问的就是要不要分", () => {
  const spec = musicSplitSpec({
    partnerName: "小花",
    list: { name: "刚好被屋檐接住的那点干处", tracks },
  });
  assert.match(spec.userText, /小花/u);
  assert.match(spec.userText, /刚好被屋檐接住的那点干处/u);
  assert.match(spec.userText, /雨水一盒/u);
  assert.match(spec.userText, /另一个时刻/u);
  assert.match(spec.systemPrompt, /split:false/u, "说不清就别分");
});
