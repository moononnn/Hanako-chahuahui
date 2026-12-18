import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../lib/store.js';
import { skinsForMood, bubbleSkinById } from '../lib/bubble-skins.js';
import {
  VALENCE_JUMP, SELF_CHANGE_GAP_MS, SELF_CHANGE_WEEK_MAX, SKIN_CHANGE_MARK, HER_CHANGE_WINDOW_MS,
  readSkinChangeBook, planSkinChange, parseSkinChange, bubbleContextText,
  noteSelfSkinChange, noteHerSkin, herSkinJustChanged, asksBubbleChange,
} from '../lib/skin-change.js';

/** 气泡换装的自主权（2026-11-26）：只在心情跨线那天放权，一天一次、两天一间隔、一周三回封顶。 */

const NOW = new Date('2026-11-26T10:00:00+08:00');
const moodDay = (moodId, { settled = true, date = '2026-11-26' } = {}) => ({
  date, moodId, intensity: 0.8, valence: 0, baseline: 0, streak: 0,
  settledAt: settled ? `${date}T07:00:00.000Z` : null, updatedAt: null, events: 0,
});
const skinBook = (skin, moodId, pickedAt = '2026-11-20T02:00:00.000Z') => ({ skin, moodId, dayKey: '2026-11-20', pickedAt });
const emptyBook = { lastSelfAt: null, recent: [], hers: { skin: null, at: null, changedAt: null } };

test('心情还没结算就不给自主换装的机会', () => {
  const plan = planSkinChange({ skinBook: skinBook('art-capybara', 'tired'), moodDay: moodDay('happy', { settled: false }), changeBook: emptyBook, now: NOW });
  assert.equal(plan.allowed, false);
  assert.equal(plan.reason, 'no-mood');
});

test('小波动不动：累到平静差不到门槛，保留现在的这套', () => {
  const plan = planSkinChange({ skinBook: skinBook('art-capybara', 'tired'), moodDay: moodDay('calm'), changeBook: emptyBook, now: NOW });
  assert.equal(plan.allowed, false);
  assert.equal(plan.reason, 'no-turn');
  assert.equal(plan.direction, null);
});

test('由沉转扬且跨过门槛：放权，方向朝上，候选不含现在这套', () => {
  const mine = 'art-capybara';
  const plan = planSkinChange({ skinBook: skinBook(mine, 'tired'), moodDay: moodDay('excited'), changeBook: emptyBook, now: NOW });
  assert.equal(plan.allowed, true);
  assert.equal(plan.direction, 'up');
  assert.equal(plan.intent, 'showcase');
  assert.ok(plan.pool.length > 0);
  assert.ok(plan.pool.every((row) => row.id !== mine));
  assert.ok(plan.pool.every((row) => skinsForMood('excited').includes(row.id)));
  assert.ok(plan.pool.every((row) => bubbleSkinById(row.id)?.label === row.label));
  assert.ok(plan.pool.every((row) => bubbleSkinById(row.id)?.hint === row.hint), '候选池要带每款一句样子描述');
  assert.ok(Math.abs(plan.jump) >= VALENCE_JUMP);
});

test('由扬转沉：也放权，但目标是只穿着不显摆', () => {
  const plan = planSkinChange({ skinBook: skinBook('art-chick', 'excited'), moodDay: moodDay('sad'), changeBook: emptyBook, now: NOW });
  assert.equal(plan.allowed, true);
  assert.equal(plan.direction, 'down');
  assert.equal(plan.intent, 'commiserate');
});

test('今天已经自己换过就不再放权，一天只换一次', () => {
  const book = noteSelfSkinChange(emptyBook, { from: 'art-capybara', to: 'art-chick', moodId: 'excited', valence: 2.2, now: NOW });
  const plan = planSkinChange({ skinBook: skinBook('art-chick', 'tired', NOW.toISOString()), moodDay: moodDay('excited'), changeBook: book, now: NOW });
  assert.equal(plan.allowed, false);
  assert.equal(plan.reason, 'already-today');
});

test('两次之间不到 48 小时拦住，超过就放行', () => {
  const yesterday = new Date(NOW.getTime() - 12 * 3600_000);
  const book = noteSelfSkinChange(emptyBook, { from: 'art-capybara', to: 'art-chick', moodId: 'excited', valence: 2.2, now: yesterday });
  const blocked = planSkinChange({ skinBook: skinBook('art-chick', 'tired', yesterday.toISOString()), moodDay: moodDay('excited'), changeBook: book, now: NOW });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'gap');
  const later = new Date(NOW.getTime() + SELF_CHANGE_GAP_MS);
  const ok = planSkinChange({ skinBook: skinBook('art-chick', 'tired', yesterday.toISOString()), moodDay: moodDay('excited'), changeBook: book, now: later });
  assert.equal(ok.allowed, true);
});

test('一周三回封顶，第四回不给', () => {
  let book = emptyBook;
  for (let i = 0; i < SELF_CHANGE_WEEK_MAX; i += 1) {
    // 相邻两次隔 2.2 天（超过 48 小时），三次都落在七天窗口内。
    const at = new Date(NOW.getTime() - (i + 1) * 2.2 * 24 * 3600_000);
    book = noteSelfSkinChange(book, { from: 'art-jellyfish', to: 'art-chick', moodId: 'excited', valence: 2.2, now: at });
  }
  const plan = planSkinChange({ skinBook: skinBook('art-chick', 'tired'), moodDay: moodDay('excited'), changeBook: book, now: NOW });
  assert.equal(plan.allowed, false);
  assert.equal(plan.reason, 'weekly-cap');
});

test('今天这套心情下没有别的候选就不放权，不硬塞不合适的', () => {
  // 「无聊」目前只有纸船小鸭一套，正好拿来验没有备选的分支
  const pool = skinsForMood('bored');
  assert.ok(pool.length >= 1);
  const plan = planSkinChange({ skinBook: skinBook(pool[0], 'bliss'), moodDay: moodDay('bored'), changeBook: emptyBook, now: NOW });
  if (pool.length === 1) assert.equal(plan.reason, 'no-candidate');
  else assert.equal(plan.allowed, true);
});

test('标记认得出来，坏 id 和半截标记都摘干净，不留在正文里', () => {
  const good = parseSkinChange('我换了个新的\n[换气泡: art-chick]\n你看出来没');
  assert.equal(good.skinId, 'art-chick');
  assert.doesNotMatch(good.text, /换气泡/);
  assert.match(good.text, /我换了个新的/);
  assert.match(good.text, /你看出来没/);

  const bad = parseSkinChange('换了个新气泡【换气泡：art-not-exist】你猜');
  assert.equal(bad.skinId, null);
  assert.doesNotMatch(bad.text, /换气泡/);

  const half = parseSkinChange('我换了[换气泡: art');
  assert.equal(half.skinId, null);
  assert.doesNotMatch(half.text, /换气泡/);

  assert.deepEqual(parseSkinChange('今天天气不错'), { text: '今天天气不错', skinId: null });
});

test('放权那天才写换装说明；不换也明确说可以', () => {
  const idle = bubbleContextText({ mine: 'art-capybara', hers: 'art-sakura', plan: { allowed: false, reason: 'no-turn' }, herName: '她' });
  assert.match(idle, /奶茶水豚/);
  assert.match(idle, /不是这轮要汇报/);
  assert.doesNotMatch(idle, new RegExp(`\\[${SKIN_CHANGE_MARK}`));

  const plan = planSkinChange({ skinBook: skinBook('art-capybara', 'tired'), moodDay: moodDay('excited'), changeBook: emptyBook, now: NOW });
  const on = bubbleContextText({ mine: 'art-capybara', hers: 'art-capybara', hersChanged: true, plan, herName: '她' });
  assert.match(on, new RegExp(`\\[${SKIN_CHANGE_MARK}: 皮肤id\\]`));
  assert.match(on, /不换也完全可以/);
  assert.match(on, /别把它念出来/);
  // 撞衫这件事得说出来，那是白给的梗。
  assert.match(on, /撞了同一套/);
  assert.match(on, /跟你上次看到的那套不一样/);
  const withHint = plan.pool.find((row) => row.hint);
  assert.ok(withHint, '放权候选里至少要有一款带描述');
  assert.ok(on.includes(withHint.hint), '候选池里要把每款的样子/动效描述一并递给它');
});

test('最近上新的气泡写进提示词：候选里标出来，愿意试新可以优先，过期自动不提', () => {
  const freshNow = new Date(2026, 11, 18, 10, 0, 0);
  const freshDay = moodDay('excited', { date: '2026-12-18' });
  const plan = planSkinChange({ skinBook: skinBook('art-capybara', 'tired'), moodDay: freshDay, changeBook: emptyBook, now: freshNow });
  assert.ok(plan.allowed);
  assert.ok(plan.fresh.some((row) => row.id === 'zheguang'), '折光刚上新，应在清单里');
  assert.ok(plan.pool.some((row) => row.fresh), '今天心情合适的候选里应有刚上新的款');
  const text = bubbleContextText({ mine: 'art-capybara', hers: 'jiguang', plan, herName: '她' });
  assert.match(text, /气泡分三类：日常简约、插画装饰、光效/);
  assert.match(text, /插画装饰里再分小动物、水边小景、花草风物、吃喝/);
  assert.match(text, /最近上新了几套气泡/);
  assert.match(text, /日常简约有群青/);
  assert.match(text, /光效有琉璃/);
  assert.ok(text.includes('朱砂') && text.includes('折光'), '上新清单要带名字');
  assert.match(text, /光效·折光：玻璃折光感的气泡/);
  assert.match(text, /最近上新）/);
  assert.match(text, /要是想试新/);
  assert.match(text, /不用为了试新而换/);

  const stale = planSkinChange({ skinBook: skinBook('art-capybara', 'tired'), moodDay: freshDay, changeBook: emptyBook, now: new Date(2027, 0, 2, 10, 0, 0) });
  assert.equal(stale.fresh.length, 0);
  const staleText = bubbleContextText({ mine: 'art-capybara', hers: 'jiguang', plan: stale, herName: '她' });
  assert.doesNotMatch(staleText, /最近上新/);
});

test('认得出她明确让换气泡的说法，但不把随口夸气泡当成命令', () => {
  assert.equal(asksBubbleChange('光效的那几款，你选一个你喜欢的换上吧？'), true);
  assert.equal(asksBubbleChange('我可给你换不了，得你自己换呀'), true);
  assert.equal(asksBubbleChange('你换个气泡试试'), true);
  assert.equal(asksBubbleChange('把气泡换成极光'), true);
  assert.equal(asksBubbleChange('这个气泡挺好看'), false);
  assert.equal(asksBubbleChange('晚上吃的啥呀'), false);
});

test('她明确让换气泡：跨当天心情候选、跳过 48 小时间隔，仍守一天一次', () => {
  const now = new Date('2026-12-18T15:15:00+08:00');
  const book = {
    lastSelfAt: '2026-12-17T08:28:45.529Z',
    recent: [{ at: '2026-12-17T08:28:45.529Z', from: 'ill-croc', to: 'art-mintlime', moodId: 'calm', valence: 0 }],
    hers: { skin: 'zheguang', at: '2026-12-18T07:08:49.708Z', changedAt: '2026-12-18T07:08:49.708Z' },
  };
  const plan = planSkinChange({
    skinBook: skinBook('art-pixelcat', 'annoyed', '2026-12-17T22:54:07.976Z'),
    moodDay: moodDay('annoyed', { date: '2026-12-18' }),
    changeBook: book, now, allowTopic: true, allowRequest: true,
  });
  assert.equal(plan.allowed, true);
  assert.equal(plan.reason, 'request');
  assert.equal(plan.requested, true);
  // 今天心情「烦躁」原本只配像素小橘（还正穿在身上），点名让换后应放宽到全部候选
  assert.ok(plan.pool.some((row) => row.id === 'liuli'), '光效款要能挑');
  assert.ok(plan.pool.some((row) => row.id === 'zheguang'), '其他光效也要能挑');
  assert.ok(plan.pool.every((row) => row.id !== 'art-pixelcat'), '身上这套仍排除');
  const text = bubbleContextText({ mine: 'art-pixelcat', hers: 'zheguang', plan, herName: '她' });
  assert.match(text, /明确让你自己挑一套喜欢的气泡换上/);
  assert.match(text, /liuli（光效·琉璃/);
  assert.match(text, /别假装已经换好了/);

  // 同一天再点名也不给第二次；且要提前说穿换不了，别再答应或假装换了
  const used = noteSelfSkinChange(book, { from: 'art-pixelcat', to: 'liuli', moodId: 'annoyed', valence: -0.59, now });
  const again = planSkinChange({
    skinBook: skinBook('liuli', 'annoyed', now.toISOString()),
    moodDay: moodDay('annoyed', { date: '2026-12-18' }),
    changeBook: used, now: new Date(now.getTime() + 3600_000), allowRequest: true,
  });
  assert.equal(again.allowed, false);
  assert.equal(again.reason, 'already-today');
  assert.equal(again.requested, true);
  const blockedText = bubbleContextText({ mine: 'liuli', hers: 'zheguang', plan: again, herName: '她' });
  assert.match(blockedText, /今天已经自己换过一次了/);
  assert.match(blockedText, /别假装已经换了/);
});

test('普通聊天她聊到气泡：不跨心境线也可放行，但冷却照旧', () => {
  const day = moodDay('tired');
  const blocked = planSkinChange({ skinBook: skinBook('art-capybara', 'tired'), moodDay: day, changeBook: emptyBook, now: NOW });
  assert.equal(blocked.allowed, false);
  const topic = planSkinChange({ skinBook: skinBook('art-capybara', 'tired'), moodDay: day, changeBook: emptyBook, now: NOW, allowTopic: true });
  assert.equal(topic.allowed, true);
  assert.equal(topic.reason, 'topic');
  assert.equal(topic.direction, null);
  assert.ok(topic.pool.length > 0);
  assert.ok(topic.pool.every((row) => row.id !== 'art-capybara'));
  assert.ok(topic.pool.every((row) => skinsForMood('tired').includes(row.id)));
  const ctx = bubbleContextText({ mine: 'art-capybara', hers: 'art-mossdeer', plan: topic, herName: '她' });
  assert.match(ctx, new RegExp(`\\[${SKIN_CHANGE_MARK}: 皮肤id\\]`));
  assert.match(ctx, /她这轮聊到了气泡/);
  const withHint = topic.pool.find((row) => row.hint);
  assert.ok(withHint && ctx.includes(withHint.hint));
  // 频率闸门在聊天气泡这条路上照旧：今天换过就不给第二次
  const used = noteSelfSkinChange(emptyBook, { from: 'art-capybara', to: 'art-chick', moodId: 'tired', now: NOW });
  const again = planSkinChange({ skinBook: skinBook('art-chick', 'tired', NOW.toISOString()), moodDay: day, changeBook: used, now: NOW, allowTopic: true });
  assert.equal(again.allowed, false);
  assert.equal(again.reason, 'already-today');
  // 48 小时内也不给
  const earlier = new Date(NOW.getTime() - 12 * 3600_000);
  const gapBook = noteSelfSkinChange(emptyBook, { from: 'art-capybara', to: 'art-chick', moodId: 'tired', now: earlier });
  const gap = planSkinChange({ skinBook: skinBook('art-chick', 'tired', earlier.toISOString()), moodDay: day, changeBook: gapBook, now: NOW, allowTopic: true });
  assert.equal(gap.allowed, false);
  assert.equal(gap.reason, 'gap');
});

test('账本读得进坏数据：不明皮肤丢掉，时间认不出就当没记过', () => {
  const book = readSkinChangeBook({
    lastSelfAt: 'not-a-date',
    recent: [{ at: '2026-11-20T02:00:00.000Z', from: 'nope', to: 'art-chick' }, { at: '坏时间', to: 'art-chick' }, null],
    hers: { skin: 'nope', at: 42 },
  });
  assert.equal(book.recent.length, 1);
  assert.equal(book.recent[0].to, 'art-chick');
  assert.equal(book.recent[0].from, null);
  assert.equal(book.lastSelfAt, '2026-11-20T02:00:00.000Z');
  assert.deepEqual(book.hers, { skin: null, at: null, changedAt: null });
  assert.deepEqual(readSkinChangeBook(null), emptyBook);
});

test('她换了气泡这件事在三天内都算数，不是只给一轮机会', () => {
  let book = noteHerSkin(emptyBook, { skin: 'art-chick', now: NOW });
  assert.equal(book.hers.skin, 'art-chick');
  assert.equal(book.hers.changedAt, NOW.toISOString());
  assert.equal(herSkinJustChanged(book, { now: NOW }), true);
  assert.equal(herSkinJustChanged(book, { now: new Date(NOW.getTime() + 2 * 24 * 3600_000) }), true);
  assert.equal(herSkinJustChanged(book, { now: new Date(NOW.getTime() + 4 * 24 * 3600_000) }), false);
  // 同一个值再记一遍不算又换了一次，changedAt 不能往前跑。
  book = noteHerSkin(book, { skin: 'art-chick', now: new Date(NOW.getTime() + 3600_000) });
  assert.equal(book.hers.changedAt, NOW.toISOString());
  // 真的又换一套：窗口重新起算。
  const later = new Date(NOW.getTime() + 5 * 24 * 3600_000);
  book = noteHerSkin(book, { skin: 'art-jellyfish', now: later });
  assert.equal(book.hers.changedAt, later.toISOString());
  assert.equal(herSkinJustChanged(book, { now: later }), true);
  // 没记过就没有这回事。
  assert.equal(herSkinJustChanged(emptyBook, { now: NOW }), false);
});

test('记她那一套：不明皮肤不写，写过的能跨进程读回来', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chahuahui-skin-change-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createStore(root);
  store.saveSkinChangeBook('a', noteHerSkin(emptyBook, { skin: 'art-chick', now: NOW }));
  assert.equal(createStore(root).getSkinChangeBook('a').hers.skin, 'art-chick');

  store.saveSkinChangeBook('a', noteHerSkin(store.getSkinChangeBook('a'), { skin: 'nope', now: NOW }));
  assert.equal(createStore(root).getSkinChangeBook('a').hers.skin, 'art-chick');

  store.savePartnerSkinBook('a', { skin: 'art-chick', moodId: 'excited', dayKey: '2026-11-26', pickedAt: NOW.toISOString() });
  store.saveSkinChangeBook('a', noteSelfSkinChange(store.getSkinChangeBook('a'), { from: 'art-capybara', to: 'art-chick', moodId: 'excited', valence: 2.2, now: NOW }));
  const disk = createStore(root);
  assert.equal(disk.getPartnerSkinBook('a').skin, 'art-chick');
  const book = disk.getSkinChangeBook('a');
  assert.equal(book.recent.length, 1);
  assert.equal(book.recent[0].to, 'art-chick');
  assert.equal(book.lastSelfAt, NOW.toISOString());
  assert.equal(book.hers.skin, 'art-chick');
});