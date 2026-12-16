import test from 'node:test';
import assert from 'node:assert/strict';
import { readCallAction, nextInvite, promisedTrack, callSceneNote } from '../lib/call-actions.js';

test('道别动作容忍尾标点；遗漏标记时只补明确、当下的伙伴道别', () => {
  for (const text of ['回见！[[END_CALL]]。','要得 我挂了哈 你把歌点起','那先挂了，明天见','好啦，我先挂电话啦','先挂了哈！','那我就先挂了哦']) {
    const action = readCallAction(text);
    assert.equal(action.hangup, true, text);
    assert.ok(!action.text.includes('END_CALL'));
  }
  for (const text of ['别挂','你先挂了吧？','我要不要先挂了？','我挂了你会不会生气','我挂了？','等下我挂了再聊','你说“我先挂了”','你刚刚说先挂了？','要是我挂了呢','我先不挂了','上次我挂了电话','电话里说「我先挂了」是什么意思','我挂了两件衣服','那你先挂嘛，我等你','好，你先挂，我等你']) assert.equal(readCallAction(text).hangup, false, text);
});

test('邀歌约定可跨轮保留、撤回，不把提问、反向邀请或延期变成承诺', () => {
  const ask = '挂了电话邀请我一起听《晚风》吧';
  const step = (prior, user, line) => nextInvite(prior, user, readCallAction(line));
  const promised = step(null, ask, '好呀，我挂了就邀你。');
  assert.equal(promised.title,'晚风');
  assert.deepEqual(step(promised,'那你先挂吧','好，先挂啦'), promised);
  for (const no of ['算了，先睡觉','不用邀请了','别发了','我不听了','取消吧']) assert.equal(step(promised,no,'知道啦'),null,no);
  for (const line of ['你来邀我吧','我可没答应','改天再说','那我要邀请你吗？','我不想听','好呀，明天再邀你','好呀，你发邀请我来听']) assert.equal(step(null,ask,line),null,line);
  assert.equal(step(null,'你要喝茶吗','好呀'),null);
  assert.equal(step(null,'我邀请你听歌好不好','好呀'),null);
  assert.equal(step(promised,'明天再邀请我听歌吧','好呀'),null);
  assert.equal(step(null,'明天邀请我听歌吧','好呀'), null);
  assert.equal(step(null,ask,'不想邀你[[INVITE_AFTER_CALL]]'),null);
  assert.equal(step(null,'你邀请我听歌，别打电话','我这就去点，你等我一下').title,'');
  assert.equal(step(null,'你好','回见[[END_CALL]]'),null);
  const action = readCallAction('我挂了就邀请你一起听《晚风》。[[INVITE_AFTER_CALL]][[END_CALL]]。');
  assert.equal(action.text,'我挂了就邀请你一起听《晚风》。');
  assert.ok(action.hangup && action.invite);
});

test('整通电话没聊听歌：模型自己加 [[INVITE_AFTER_CALL]] 不算约定', () => {
  const step = (prior, user, line) => nextInvite(prior, user, readCallAction(line));
  const stray = readCallAction('那先这样哈，你鼓捣你的弄好喊我。挂咯[[INVITE_AFTER_CALL]][[END_CALL]]');
  assert.ok(stray.hangup && stray.invite);
  assert.equal(step(null, '好吧，你就这样吧，你先挂了吧。', stray), null);
  assert.equal(step(null, '那你打电话过来干嘛？', stray), null);
  // 之前真答应过的约定，还是照旧保留到挂断。
  const promised = step(null, '挂完电话邀请我一起听《晚风》吧', '好，挂了就邀你。');
  assert.deepEqual(step(promised, '那你先挂吧', readCallAction('好，挂了[[INVITE_AFTER_CALL]][[END_CALL]]')), promised);
});

test('电话场景说明写清已经接通、谁打来的，以及别让她再拨一遍', () => {
  const partnerCalled = callSceneNote({ partnerName: '小花', userName: '阿青', initiatedBy: 'partner', note: '醒了吗？想听听你声音。' });
  assert.match(partnerCalled, /【电话里】/);
  assert.match(partnerCalled, /已经接通/);
  assert.match(partnerCalled, /这通电话是你（小花）打给阿青的/);
  assert.match(partnerCalled, /醒了吗？想听听你声音。/);
  assert.match(partnerCalled, /别喊她再打一通/);
  const userCalled = callSceneNote({ partnerName: '小花', userName: '阿青', initiatedBy: 'user' });
  assert.match(userCalled, /这通电话是阿青打给你（小花）的/);
  assert.doesNotMatch(userCalled, /你拨这通电话时留的话/);
});

test('约定曲目只从自己歌单精确匹配，没找到或同名不拿别的歌顶', () => {
  const lists = [{id:'l',name:'晚安',tracks:[{id:'x',title:'晚风'}]}];
  const now = {track:{id:'y',title:'夜晚'}};
  assert.equal(promisedTrack('', now, lists),now);
  assert.equal(promisedTrack('晚风', now, lists).track.id,'x');
  assert.equal(promisedTrack('不存在', now, lists),null);
  assert.equal(promisedTrack('晚风', now, [...lists,{tracks:[{id:'z',title:'晚风'}]}]),null);
});
