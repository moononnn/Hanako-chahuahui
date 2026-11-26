import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../lib/store.js';
import { newsShareLimit, NEWS_MAX_PER_DAY } from '../lib/news-feed.js';

/** 新闻每日上限进设置页（2026-11-26）：跟视频同一把口径，各自算各自的天。 */

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chahuahui-news-settings-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, store: createStore(root), reopen: () => createStore(root) };
}

test('没配过就按默认 4 条，不是关掉', (t) => {
  const f = fixture(t);
  assert.equal(NEWS_MAX_PER_DAY, 4);
  assert.equal(f.store.getGlobalSettings().newsShareMaxPerDay, 4);
  assert.equal(f.reopen().getGlobalSettings().newsShareMaxPerDay, 4);
});

test('选了条数就按条数生效，重开还在', (t) => {
  const f = fixture(t);
  for (const value of [1, 2, 3, 4]) {
    f.store.setGlobalSettings({ newsShareMaxPerDay: value });
    assert.equal(f.store.getGlobalSettings().newsShareMaxPerDay, value);
    assert.equal(f.reopen().getGlobalSettings().newsShareMaxPerDay, value);
  }
});

test('选 0 是真的关掉，跟视频同一口径', (t) => {
  const f = fixture(t);
  f.store.setGlobalSettings({ newsShareMaxPerDay: 0 });
  assert.equal(f.store.getGlobalSettings().newsShareMaxPerDay, 0);
  assert.equal(f.reopen().getGlobalSettings().newsShareMaxPerDay, 0);
});

test('越界与小数一律不收，按关掉处理；空串当没配过', (t) => {
  const f = fixture(t);
  f.store.setGlobalSettings({ newsShareMaxPerDay: 2 });
  for (const value of [5, -1, 1.5]) {
    f.store.setGlobalSettings({ newsShareMaxPerDay: value });
    assert.equal(f.store.getGlobalSettings().newsShareMaxPerDay, 0);
  }
  // 空串是「没配过」，回到默认 4；坏值不当没配，否则一句空话就把额度放大回去了。
  f.store.setGlobalSettings({ newsShareMaxPerDay: '  ' });
  assert.equal(f.store.getGlobalSettings().newsShareMaxPerDay, 4);
});

test('新闻额度与视频额度互不影响', (t) => {
  const f = fixture(t);
  f.store.setGlobalSettings({ videoShareMaxPerDay: 3, newsShareMaxPerDay: 2 });
  const disk = f.reopen();
  assert.equal(disk.getGlobalSettings().videoShareMaxPerDay, 3);
  assert.equal(disk.getGlobalSettings().newsShareMaxPerDay, 2);
  f.store.setGlobalSettings({ newsShareMaxPerDay: 0 });
  assert.equal(f.reopen().getGlobalSettings().videoShareMaxPerDay, 3);
  assert.equal(f.reopen().getGlobalSettings().newsShareMaxPerDay, 0);
});

test('改了新闻上限不动伙伴设置和其他全局项', (t) => {
  const f = fixture(t);
  f.store.setPartnerSettings('p1', { videoSharingEnabled: true, tier: 'often' });
  f.store.setGlobalSettings({ rhythmProactiveEnabled: false });
  f.store.setGlobalSettings({ newsShareMaxPerDay: 1 });
  const disk = f.reopen();
  assert.equal(disk.getGlobalSettings().newsShareMaxPerDay, 1);
  assert.equal(disk.getGlobalSettings().rhythmProactiveEnabled, false);
  assert.equal(disk.getPartnerSettings('p1').videoSharingEnabled, true);
  assert.equal(disk.getPartnerSettings('p1').tier, 'often');
});

test('设置页真的有这一项，且只给四档，不摆条数', () => {
  const html = fs.readFileSync(new URL('../ui/settings.html', import.meta.url), 'utf8');
  assert.match(html, /id="news-share-card"/);
  const newsChoices = html.match(/const NEWS_SHARE_CHOICES = (\[.*?\]\]);/s);
  assert.ok(newsChoices, "设置页应该有新闻上限的选项常量");
  const parsed = JSON.parse(newsChoices[1]);
  assert.deepEqual(parsed.map(([value]) => value), [0, 2, 3, 4]);
  // 页面上只露体感词，不露具体几条。
  assert.deepEqual(parsed.map(([, label]) => label), ['关闭', '少一些', '差不多', '多一些']);
  assert.doesNotMatch(newsChoices[0], /\d+条/);
  assert.match(html, /newsShareMaxPerDay: Number\(value\)/);
  assert.doesNotMatch(html, /现在实际生效：所有伙伴合计一天最多/);
});