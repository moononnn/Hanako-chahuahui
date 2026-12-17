import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSystemPrompt, replyScene } from '../lib/prompt.js';
import { buildMemoryBlock } from '../lib/memory.js';
import { togetherPersonaBrief, togetherFollowUpSpec } from '../lib/together-invite.js';
import { proactiveSpec } from '../lib/compose.js';
import { callAnswerSpec } from '../lib/call-dial.js';
import { callInviteSpec } from '../lib/call-invite.js';
import { profileSpec } from '../lib/summarize.js';

test('日常收起穿搭，近期提及或有视觉现场再给出', () => {
  for (const ruleProfile of ['legacy', 'compact-v1']) {
    const build = scene => buildSystemPrompt({ ruleProfile, scene, selfAppearanceText: '栗色头发', personaText: '爱听雨' });
    assert.doesNotMatch(build(replyScene('到啦')), /你穿什么|栗色头发/);
    for (const scene of [replyScene('这件外套呢'), replyScene('这张呢', { visual: true })]) {
      assert.match(build(scene), /你穿什么/);
      assert.match(build(scene), /栗色头发/);
      assert.match(build(scene), /爱听雨/);
    }
  }
  assert.ok(replyScene('', { skinChanged: true }).skin);
});

test('普通聊天保留近两天，旧话按主题唤起或显式回顾，不改原账', () => {
  const memory = { ledger: ['蓝色纸风筝','黄色小雨衣','新的杯子','桂花开了'].map((text,i) => ({day:'2026-10-1'+i,text})) };
  const build = query => buildMemoryBlock(memory, {query,sceneAware:true});
  assert.doesNotMatch(build('嗨'), /纸风筝|小雨衣/);
  assert.match(build('嗨'), /新的杯子[\s\S]*桂花开了/);
  assert.match(build('蓝色纸风筝'), /蓝色纸风筝/);
  assert.match(build('上周呢'), /黄色小雨衣/);
  assert.equal(memory.ledger.length, 4);
});

test('邀歌优先用自画像与启用性格，等待时记得自己说过哪句', () => {
  const voice = togetherPersonaBrief({tags:['旧']}, {portrait:[{text:'慢热'}], derivatives:[{on:false,text:'跑调'},{on:true,text:'轻声'}]});
  assert.equal(voice, '慢热；轻声');
  assert.match(togetherFollowUpSpec({previousNote:'有首歌给你'}).userText, /有首歌给你/);
});

test('招呼、待办不加载兴趣分享脚本，兴趣分享仍有依据要求', () => {
  for (const scene of [{ greetingOnly: true }, { todoNudge: '检查日程' }]) {
    assert.doesNotMatch(proactiveSpec(scene).systemPrompt, /原生兴趣|问题—分析—结论/);
  }
  assert.match(proactiveSpec({ discovery: { focus: '星空' } }).systemPrompt, /原生兴趣/);
});

test('电话两端均区分没有时间证据与刚刚说过话', () => {
  for (const spec of [callInviteSpec, callAnswerSpec]) {
    assert.doesNotMatch(spec({ lastTalkMinutes: null }).userText, /最近一次说话|今天还没说过话/);
    assert.match(spec({ lastTalkMinutes: 0 }).userText, /最近一次说话/);
  }
});

test('主动打电话先有由头：带上最近聊过的几句，没具体的事就别打', () => {
  const spec = callInviteSpec({
    lastTalkMinutes: 30,
    lastUserLine: '好哇，来靠着姐姐！',
    recentLines: ['你：裁合照我眼睛老先落在人手上', '她：好哇，来靠着姐姐！'],
  });
  assert.match(spec.systemPrompt, /想听听她的声音/);
  assert.match(spec.systemPrompt, /好久没聊/);
  assert.match(spec.systemPrompt, /说不清为什么想打就 call 写 false/);
  assert.match(spec.systemPrompt, /看得出这通电话是来说什么的/);
  assert.match(spec.userText, /你们最近聊过的（旧在前）/);
  assert.match(spec.userText, /你：裁合照我眼睛老先落在人手上/);
  assert.match(spec.userText, /她：好哇，来靠着姐姐！/);
  assert.doesNotMatch(spec.userText, /她那句是/, '已经带了最近几句，就不再重复塞这一句');
});

test('有既存判断时才给档案整理任务注入延续边界', () => {
  const build = judgment => profileSpec('', [], '听众', '', '伙伴', judgment);
  assert.doesNotMatch(build('').systemPrompt + build('').userText, /重新裁决/);
  assert.match(build('保留旧判断').userText, /重新裁决.*不抄进关系档案/);
});
