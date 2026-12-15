import test from 'node:test';
import assert from 'node:assert/strict';
import { bootChahuahui, reopenThread } from './helpers/app-harness.js';
import { createMusicLists } from '../lib/music-lists.js';
import { createMusicPlayback } from '../lib/music-playback.js';
import { performTogetherAction, isTogetherInviteExpired } from '../lib/listen-together-core.js';
import { INVITE_TTL_MS } from '../lib/together-invite.js';
import { promisedTrack } from '../lib/call-actions.js';

const agentId = 'nova';
const track = { id:'456', title:'【Official MV】阳台 - 郑兴  Feat.HUSH', artists:'频道' };
const pending = () => ({agentId, by:'partner', state:'invited', since:new Date().toISOString(), inviteId:'old', trackId:track.id});
test('15 分钟整过期，加入后不受邀约倒计时影响', () => {
  const t = pending();
  assert.equal(INVITE_TTL_MS, 900000);
  const end = Date.parse(t.since) + 900000;
  assert.equal(isTogetherInviteExpired(t,{now:end-1}), false);
  assert.equal(isTogetherInviteExpired(t,{now:end}), true);
  assert.equal(isTogetherInviteExpired({...t,state:'joined'},{now:end}), false);
});
test('自然歌名与视频标题：标注和歌手可省，同名冲突时不能猜', () => {
  const lists = [{tracks:[track]}];
  assert.equal(promisedTrack('阳台',null,lists)?.track.id,track.id);
  assert.equal(promisedTrack('阳',null,lists),null);
  lists[0].tracks.push({id:'another',title:'阳台 - 其他歌手'});
  assert.equal(promisedTrack('阳台',null,lists),null);
  assert.equal(promisedTrack('阳台',{track},lists),null);
});
test('重邀权限只认调用方快照，覆盖投递失败保留旧卡', async () => {
  const old = pending();
  let live = old;
  const playback = { get: () => ({together:live}), set: ({together}) => ({together:live=together}) };
  const run = (replaceInviteId, ok=true) => performTogetherAction({playback, currentPlaying:()=>({track}),sendInvite:async()=>ok,replaceInviteId},{agentId, action:'invite',replaceInviteId:'old'});
  assert.equal((await run('')).ok,false);
  assert.equal((await run('wrong')).ok,false);
  assert.equal((await run('old',false)).delivered,false);
  assert.deepEqual(live,old);
  assert.equal((await run('old')).ok,true);
  assert.notEqual(live.inviteId,'old');
  assert.equal((await run('old')).ok,false);
  live = {...old,by:'user'};
  assert.equal((await run('old')).ok,false);
  live = {...old,state:'joined'};
  assert.equal((await run('old')).ok,false);
});
test('旧邀未回，再次明确请邀：重放口头动作也能投递，旧卡点拒绝不会取消新卡', async () => {
  const app = await bootChahuahui({seed(store,ctx){
    const list = createMusicLists(ctx.dataDir).createWithTracks({agentId,name:'晚上听',tracks:[track]});
    createMusicPlayback(ctx.dataDir).set({together:{...pending(),listId:list.id}});
  }});
  const text = '来试一下邀请我听阳台/';
  const turns=[];
  app.models.answer(req=>{if(!String(req.messages?.at(-1)?.content).endsWith(text))return false;turns.push(req);return true;},'要得 我这就点 这回出不出得来嘛\n（点了个邀请出去）你那边冒出来没');
  await app.request('POST','/turns',{json:{agentId,text,watching:true}});
  const cards = () => reopenThread(app.dataDir,agentId).filter(m=>m.kind==='music-invite');
  for(let i=0;i<90 && !cards().length;i++)await new Promise(r=>setTimeout(r,40));
  assert.ok(turns[0]?.tools?.some(t=>t.name==='chahuahui_listen_together'));
  assert.equal(cards().length,1);
  const fresh=cards()[0].musicInvite;
  assert.notEqual(fresh.inviteId,'old');
  assert.equal(fresh.track.id,track.id);
  const answer = (expectInviteId,action='decline')=>app.request('POST','/music/together',{json:{agentId,action,expectInviteId,expectTrackId:track.id}});
  assert.equal((await answer('old')).status,409);
  assert.equal((await answer('old','accept')).status,409);
  assert.equal((await answer(fresh.inviteId)).body.playback.together.state,'declined');
});
