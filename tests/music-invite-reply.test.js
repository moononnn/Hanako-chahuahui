import test from 'node:test';
import assert from 'node:assert/strict';
import { unconfirmedInvite } from '../lib/listen-together-chat.js';

test('邀歌：口头承诺没有送达凭据', () => {
  const ask = '你没邀请我哇，来邀请！';
  for (const reply of ['我正式请你一起听这首《歌》', '邀请卡发啦，点来听', '已经邀你了', '发过去了，快点来听']) {
    assert.equal(unconfirmedInvite(ask, reply), true, reply);
    assert.equal(unconfirmedInvite(ask, reply, true), false, reply);
  }
  assert.equal(unconfirmedInvite('来听歌！', '《歌》走起'), true);
  assert.equal(unconfirmedInvite('你好', '一起听的邀请卡已经发过去了'), true);
  for (const reply of ['没发出去，等一下', '等会儿再邀你', '我不想听', '你发的邀请我收到了', '等你来了再一起听']) {
    assert.equal(unconfirmedInvite(ask, reply), false, reply);
  }
  assert.equal(unconfirmedInvite('邀请我进群', '已经邀你了'), false);
  assert.equal(unconfirmedInvite('来听歌！', '这歌的前奏好听'), false);
});
