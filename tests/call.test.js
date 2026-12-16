/**
 * 打电话（2026-12-07；2026-12-12 拆成听、想、说三段）。
 *
 * 这一轮钉住三件事：
 * 1. 一句话分三步：/call/listen 只转写、/call/reply 只接话、/call/speak 只合成；
 * 2. 三步共用一个 turnId：重复请求不重跑模型和合成，并发重复的当场拒掉，挂了电话的回包不算数；
 * 3. 挂断先把归属认清楚再归档，记录里只有真的听到、真的接上的那几句。
 */

import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

import { bootChahuahui, reopenThread } from "./helpers/app-harness.js";

import { createMusicLists } from '../lib/music-lists.js';
import { createCallInviteBook } from '../lib/call-invite.js';
const AGENT = "nova";
const OTHER = "mika";
const WEBM = Buffer.from("1a45dfa3a3428681", "hex");
const TRANSCRIPT = "我今天走了一趟老街";
const REPLY = "老街那边晚上灯亮起来最好看";

const TTS_MODEL = { protocol: "tts", providerId: "deepseek", baseUrl: "https://api.deepseek.com", apiKey: "sk-test-1234567890" };
// 自定音色只在 OpenAI 兼容那套里能原样递过去，TTS 协议会把音色收成官方那两把。
const CHAT_MODEL = { protocol: "chat", providerId: "mimo", model: "mimo-audio", baseUrl: "https://api.mimo.example", apiKey: "sk-test-1234567890" };

function wavBytes() {
  const wav = Buffer.alloc(44 + 48000);
  wav.write("RIFF", 0, "ascii");
  wav.write("WAVE", 8, "ascii");
  wav.write("fmt ", 12, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(24000, 24);
  wav.writeUInt32LE(48000, 28);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(48000, 40);
  return wav;
}

function voiceBody(extra = {}) {
  return { data: WEBM.toString("base64"), mimeType: "audio/webm", durationMs: 1800, ...extra };
}

function asrReady(text = TRANSCRIPT) {
  return { ok: true, transcription: { status: "ready", text, providerId: "p", modelId: "m", protocolId: "x", durationMs: 1800 } };
}

function asrFailed(error = "听不清") {
  return { ok: true, transcription: { status: "failed", providerId: "p", modelId: "m", protocolId: "x", error } };
}

/**
 * 宿主对消息形状是真挑的（2026-12-12 14:07 现场）：
 * assistant 的正文只收 parts 数组，递字符串整条流当场打回——
 * `models.stream.failed` = 「assistant.content must be an array.」，紧跟着 `call.reply.failed`，
 * 那句回复压根没轮到合成。以前的桩子什么都收，所以这条路一直没人发现；
 * 这里按 app-contract 把形状钉住：user 给字符串，assistant 给 [{type:"text",text}]。
 */
function callShapeProblem(request) {
  for (const row of Array.isArray(request?.messages) ? request.messages : []) {
    if (row?.role === "assistant") {
      if (!Array.isArray(row.content)) return "assistant.content must be an array.";
      if (!row.content.length) return "assistant.content must not be empty.";
      for (const part of row.content) {
        if (part?.type !== "text" || typeof part.text !== "string") return "assistant.content only accepts text parts.";
      }
      continue;
    }
    if (row?.role === "user" && typeof row.content !== "string") return "user.content must be a string.";
  }
  return null;
}

/**
 * @param asr  转写出口；给函数就由用例自己决定回什么（也可以挂着不给）。
 * @param tts  "ok" 正常回一段 WAV；"fail" 让合成这条路直接报错。
 * @param answer 接话规则；给 false 就由用例自己在模型挂起时放行。
 * @param voice 伙伴的音色设置。
 * stages 记下三段实际发生的顺序：transcribe → model → tts。
 * shapeViolations 记下电话那条流递错的形状（桩子照宿主的原话把它打回去）。
 */
async function boot(t, { songs = false, asr = null, tts = "ok", answer = true, voiceModel = TTS_MODEL, voice = null } = {}) {
  const spoken = [];
  const stages = [];
  const shapeViolations = [];
  const app = await bootChahuahui({ seed(store, ctx) {
    store.setGlobalSettings({ voiceModel });
    if (songs) createMusicLists(ctx.dataDir).createWithTracks({ agentId: AGENT, name: '晚上听', tracks: [{ id: '12345', title: '晚风', artists: '歌手' }] });
    if (voice) store.setPartnerSettings(AGENT, { voice });
    const original = ctx.bus.request;
    ctx.bus.request = async (method, payload, ...rest) => {
      if (method === "media:transcribe-audio") {
        stages.push("transcribe");
        if (typeof asr === "function") return asr(payload, rest);
        return asrReady();
      }
      return original(method, payload, ...rest);
    };
    const rawFetch = ctx.network?.fetch;
    ctx.network = {
      ...(ctx.network ?? {}),
      fetch: async (url, init) => {
        const target = String(url);
        if (target.includes("/tools/tts") || target.endsWith("/chat/completions")) {
          stages.push("tts");
          if (tts === "fail") throw new Error("合成服务没回话");
          spoken.push(JSON.parse(init.body));
          if (target.endsWith("/chat/completions")) {
            return { ok: true, status: 200, json: async () => ({ choices: [{ message: { audio: { data: wavBytes().toString("base64") } } }] }) };
          }
          return { ok: true, status: 200, arrayBuffer: async () => wavBytes() };
        }
        if (typeof rawFetch === "function") return rawFetch(url, init);
        throw new Error("测试里没铺这条路");
      },
    };
  } });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  const rawStream = app.models.stream;
  app.models.stream = (request) => {
    if (/【电话里】/u.test(String(request?.systemPrompt ?? ""))) {
      stages.push("model");
      const problem = callShapeProblem(request);
      if (problem) {
        shapeViolations.push({ error: problem, messages: request.messages });
        return Promise.reject(new Error(problem));
      }
    }
    return rawStream(request);
  };
  if (answer) app.models.answer((request) => /【电话里】/u.test(String(request?.systemPrompt ?? "")), REPLY);
  return { app, spoken, stages, shapeViolations };
}

async function startCall(app, agentId = AGENT) {
  const res = await app.request("POST", "/call/start", { json: { agentId } });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  assert.ok(res.body.callId);
  return res.body.callId;
}

function listen(app, callId, { agentId = AGENT, ...extra } = {}) {
  return app.request("POST", "/call/listen", { json: { agentId, callId, voice: voiceBody(extra) } });
}

async function listenTurn(app, callId) {
  const res = await listen(app, callId);
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  assert.equal(res.body.transcript, TRANSCRIPT);
  assert.ok(String(res.body.turnId ?? "").length > 0);
  return res.body.turnId;
}

function reply(app, callId, turnId, agentId = AGENT) {
  return app.request("POST", "/call/reply", { json: { agentId, callId, turnId } });
}

function speak(app, callId, turnId, agentId = AGENT) {
  return app.request("POST", "/call/speak", { json: { agentId, callId, turnId } });
}

function phoneCalls(app) {
  return app.models.calls.filter((entry) => /【电话里】/u.test(String(entry.request?.systemPrompt ?? "")));
}

/** 等一个条件成立：只看已经发生过的事实，不猜时间。 */
async function waitFor(predicate, what = "条件", timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`等待${what}超时`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

for (const [line, hangup] of [['那先挂了，晚点聊。[[END_CALL]]', true], ['你刚刚说先挂了？', false], ['别挂，我还没说完。', false]]) {
  test(`通话结束决定只认本轮伙伴的末尾动作：${line}`, async t => {
    const { app, spoken } = await boot(t, { answer: false });
    app.models.answer(req => String(req.systemPrompt).includes('【电话里】'), line);
    const callId = await startCall(app);
    const id = await listenTurn(app, callId);
    const plain = line.replace('[[END_CALL]]', '');
    for (let i = 0; i < 2; i++) {
      const { body } = await reply(app, callId, id);
      assert.equal(body.replyText, plain);
      assert.equal(body.hangup, hangup);
    }
    assert.equal(phoneCalls(app).length, 1);
    assert.equal((await speak(app, callId, id)).body.ok, true);
    assert.doesNotMatch(spoken[0].text, /END_CALL/);
    await app.request('POST', '/call/end', { json: { agentId: AGENT, callId } });
    const receipt = reopenThread(app.dataDir, AGENT).find(row => row.kind === 'call');
    assert.equal(receipt.call.turns.at(-1).text, plain);
  });
}

for (const mode of ['promise', 'cancel', 'missing', 'implicit']) test(`挂断后邀歌：${mode}，归档一次、绝不提前发`, async t => {
  const { app } = await boot(t, { songs: true, answer: false });
  const callId = await startCall(app);
  const say = text => app.request('POST', '/call/say', { json: { agentId: AGENT, callId, text } });
  const end = () => app.request('POST', '/call/end', { json: { agentId: AGENT, callId } });
  const title = mode === 'missing' ? '不在库里' : '晚风';
  app.models.answer(req => String(req.systemPrompt).includes('【电话里】'), mode === 'implicit' ? '要得 我挂了哈' : '好，我挂了就邀你。[[INVITE_AFTER_CALL]][[END_CALL]]。');
  const said = await say(`挂了电话邀请我一起听《${title}》吧`);
  const res = await reply(app, callId, said.body.turnId);
  assert.equal(res.body.hangup, true);
  assert.doesNotMatch(res.body.replyText, /\[\[/);
  assert.equal(reopenThread(app.dataDir, AGENT).length, 0);
  if (mode === 'cancel') await say('算了，不用邀我了');
  const [a,b] = await Promise.all([end(), end()]);
  assert.ok(a.body.saved && b.body.saved);
  assert.equal(a.body.messageId, b.body.messageId);
  const thread = reopenThread(app.dataDir, AGENT);
  assert.equal(thread[0].kind, 'call');
  assert.equal(thread.length, mode === 'cancel' ? 1 : 2);
  if (mode === 'missing') assert.match(thread[1].text, /没在自己的歌单/);
  if (mode === 'promise' || mode === 'implicit') {
    assert.equal(thread[1].kind, 'music-invite');
    assert.equal(thread[1].musicInvite.track.title, '晚风');
  }
});

test('闲聊通电话里模型误加邀歌标记：挂断只归档，不补发一起听卡', async t => {
  const { app } = await boot(t, { songs: true, answer: false });
  const callId = await startCall(app);
  app.models.answer(req => String(req.systemPrompt).includes('【电话里】'), '那先这样哈，你忙你的。挂咯[[INVITE_AFTER_CALL]][[END_CALL]]');
  const said = await app.request('POST', '/call/say', { json: { agentId: AGENT, callId, text: '好吧，你先挂了吧。' } });
  const res = await reply(app, callId, said.body.turnId);
  assert.equal(res.body.hangup, true);
  assert.doesNotMatch(res.body.replyText, /INVITE_AFTER_CALL/);
  await app.request('POST', '/call/end', { json: { agentId: AGENT, callId } });
  const thread = reopenThread(app.dataDir, AGENT);
  assert.deepEqual(thread.map(row => row.kind), ['call'], '没聊听歌就不该多出一张音乐邀请');
  assert.equal(thread[0].call.initiatedBy, 'user', '她打来的这通要记对方向');
});

test('电话接话的提示词写清正在通话、这通是她打来的', async t => {
  const { app } = await boot(t);
  const callId = await startCall(app);
  const said = await app.request('POST', '/call/say', { json: { agentId: AGENT, callId, text: '你怎么打来了？' } });
  assert.equal((await reply(app, callId, said.body.turnId)).body.ok, true);
  const prompt = String(phoneCalls(app).at(-1)?.request?.systemPrompt ?? '');
  assert.match(prompt, /这通已经接通了/);
  assert.match(prompt, /这通电话是.+打给你（小花）的，你接了/);
  assert.match(prompt, /别喊她再打一通/);
  assert.match(prompt, /同音错别字/);
  assert.match(prompt, /按发音和上下文猜她的原意/);
  assert.match(prompt, /挂电话的分寸/);
  assert.match(prompt, /别每次她一说「那先挂了」/);
  assert.match(prompt, /你先挂嘛，我等你/);
});

test('ta 自己拨来的电话：提示词写清是它打去的，并带上接通时留的话', async t => {
  const app = await bootChahuahui({
    seed(store, ctx) {
      store.setGlobalSettings({ callInviteEnabled: true });
      const book = createCallInviteBook(ctx.dataDir);
      book.begin(AGENT, 'callinv_nova', new Date(), '醒了吗？想听听你声音。');
    },
  });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  app.models.answer(req => /你刚接起她的电话|你在给她打电话/u.test(String(req.systemPrompt ?? '')), '醒了吗？');
  app.models.answer(req => String(req.systemPrompt ?? '').includes('【电话里】'), '嗯，我在。');
  const accepted = await app.request('POST', '/call/invite/answer', { json: { agentId: AGENT, token: 'callinv_nova', action: 'accept' } });
  assert.equal(accepted.body.ok, true, JSON.stringify(accepted.body));
  const callId = accepted.body.callId;
  const said = await app.request('POST', '/call/say', { json: { agentId: AGENT, callId, text: '那你打电话过来干嘛？' } });
  assert.equal((await reply(app, callId, said.body.turnId)).body.ok, true);
  const prompt = String(phoneCalls(app).at(-1)?.request?.systemPrompt ?? '');
  assert.match(prompt, /这通电话是你（小花）打给.+的，她接了/);
  assert.match(prompt, /你拨这通电话时留的话是：「醒了吗？想听听你声音。」/);
  assert.doesNotMatch(prompt, /这通电话是.+打给你（小花）的/);
  assert.equal((await app.request('POST', '/call/end', { json: { agentId: AGENT, callId } })).body.saved, true);
  const receipt = reopenThread(app.dataDir, AGENT).find(row => row.kind === 'call');
  assert.equal(receipt.call.initiatedBy, 'partner', 'ta 打来的这通要记对方向');
});

test('电话转写先清碎标点：回包和通话记录都是整理后的句子', async t => {
  const { app } = await boot(t, { asr: () => asrReady('我在。海南。里面跟。你。在。鼓捣呢？等弄好了之后给你看啊。') });
  const callId = await startCall(app);
  const heard = await listen(app, callId);
  assert.equal(heard.body.ok, true, JSON.stringify(heard.body));
  assert.equal(heard.body.transcript, '我在海南里面跟你在鼓捣呢？等弄好了之后给你看啊。');
  await reply(app, callId, heard.body.turnId);
  await app.request('POST', '/call/end', { json: { agentId: AGENT, callId } });
  const receipt = reopenThread(app.dataDir, AGENT).find(row => row.kind === 'call');
  assert.equal(receipt.call.turns[0].text, '我在海南里面跟你在鼓捣呢？等弄好了之后给你看啊。');
});

test('语音通话中途答应邀歌，下一轮按口头道别收尾，先归档后发卡', async t => {
  const { app } = await boot(t, { songs: true, answer: false, asr: () => asrReady('挂完电话邀请我听歌吧') });
  const callId = await startCall(app);
  const heard = await listen(app, callId);
  app.models.answer(req => String(req.systemPrompt).includes('【电话里】') && !JSON.stringify(req.messages).includes('那你挂了吧'), '好，我挂了就邀你听《晚风》。');
  app.models.answer(req => String(req.systemPrompt).includes('【电话里】') && JSON.stringify(req.messages).includes('那你挂了吧'), '要得 我挂了哈');
  const first = await reply(app, callId, heard.body.turnId);
  assert.equal(first.body.hangup, false);
  const said = await app.request('POST', '/call/say', { json: { agentId: AGENT, callId, text: '好，那你挂了吧？' } });
  assert.equal((await reply(app, callId, said.body.turnId)).body.hangup, true);
  assert.equal(reopenThread(app.dataDir, AGENT).length, 0);
  await app.request('POST', '/call/end', { json: { agentId: AGENT, callId } });
  assert.deepEqual(reopenThread(app.dataDir, AGENT).map(row => row.kind), ['call','music-invite']);
});

test("一句话分三段走：先转写、再接话、最后才合成", async t => {
  const { app, spoken, stages } = await boot(t);
  const callId = await startCall(app);

  const listened = await listen(app, callId);
  assert.equal(listened.body.ok, true, JSON.stringify(listened.body));
  assert.equal(listened.body.transcript, TRANSCRIPT);
  assert.equal(listened.body.replyText, undefined, "听这一段不替她接话");
  assert.equal(listened.body.audio, undefined, "听这一段不合成");
  assert.deepEqual(stages, ["transcribe"], "只听这一下");
  assert.equal(spoken.length, 0);
  assert.equal(phoneCalls(app).length, 0, "还没到接话那步");
  assert.equal(reopenThread(app.dataDir, AGENT).length, 0, "通话中的字不往聊天里落");

  const turnId = listened.body.turnId;
  const replied = await reply(app, callId, turnId);
  assert.equal(replied.body.ok, true, JSON.stringify(replied.body));
  assert.equal(replied.body.replyText, REPLY);
  assert.equal(replied.body.audio, undefined, "接话这步不合成");
  assert.deepEqual(stages, ["transcribe", "model"]);
  assert.equal(spoken.length, 0);

  const spoke = await speak(app, callId, turnId);
  assert.equal(spoke.body.ok, true, JSON.stringify(spoke.body));
  assert.equal(spoke.body.audio?.format, "wav");
  assert.ok(spoke.body.audio?.data, "得把声音一起带回来，前端才播得出来");
  assert.deepEqual(stages, ["transcribe", "model", "tts"]);
  assert.equal(spoken.length, 1, "接的那句要真的合成一次");
  assert.match(String(spoken[0].text), /老街/u);

  const ended = await app.request("POST", "/call/end", { json: { agentId: AGENT, callId } });
  assert.equal(ended.body.ok, true);
  assert.equal(ended.body.saved, true);
  const receipt = reopenThread(app.dataDir, AGENT).find((row) => row.kind === "call");
  assert.ok(receipt, "挂断要留一份通话记录");
  assert.match(String(receipt.text), /通话/u);
  assert.equal(receipt.call?.turns?.length, 2, "一问一答都在记录里");
  assert.equal(receipt.call.turns[0].text, TRANSCRIPT);
  assert.equal(receipt.call.turns[1].text, REPLY);
});

test("还没接上话就要声音：不给合成，也不催模型", async t => {
  const { app, spoken } = await boot(t);
  const callId = await startCall(app);
  const turnId = await listenTurn(app, callId);

  const early = await speak(app, callId, turnId);
  assert.equal(early.body.ok, false);
  assert.equal(early.status, 409);
  assert.equal(early.body.error?.code, "CALL_REPLY_MISSING");
  assert.equal(spoken.length, 0, "没有那句可念的，别凭空合一段");
  assert.equal(phoneCalls(app).length, 0);
});

test("转写没听清：不落她那句，这一轮也认不回来", async t => {
  const { app } = await boot(t, { asr: () => asrFailed() });
  const callId = await startCall(app);

  const listened = await listen(app, callId);
  assert.equal(listened.body.ok, false);
  assert.equal(listened.status, 422);
  assert.equal(listened.body.error?.code, "VOICE_UNHEARD");

  const replied = await reply(app, callId, "turn_not_there");
  assert.equal(replied.body.ok, false);
  assert.equal(replied.status, 409);
  assert.equal(replied.body.error?.code, "CALL_TURN_UNKNOWN");

  const ended = await app.request("POST", "/call/end", { json: { agentId: AGENT, callId } });
  assert.equal(ended.body.saved, false, "没听清的一场不算通话");
  assert.equal(reopenThread(app.dataDir, AGENT).filter((row) => row.kind === "call").length, 0);
});

test("模型没接上：只留她已经说过的那句", async t => {
  const { app } = await boot(t, { answer: false });
  const callId = await startCall(app);
  const turnId = await listenTurn(app, callId);

  const pending = reply(app, callId, turnId);
  const call = await app.models.waitForCallWhere((request) => /【电话里】/u.test(String(request?.systemPrompt ?? "")), "电话接话");
  app.models.releaseError(call);
  const replied = await pending;
  assert.equal(replied.body.ok, false);
  assert.equal(replied.status, 503);
  assert.equal(replied.body.error?.code, "CALL_REPLY_EMPTY");

  const early = await speak(app, callId, turnId);
  assert.equal(early.status, 409, "没接上就没得念");

  const ended = await app.request("POST", "/call/end", { json: { agentId: AGENT, callId } });
  assert.equal(ended.body.saved, true);
  const receipt = reopenThread(app.dataDir, AGENT).find((row) => row.kind === "call");
  assert.equal(receipt.call.turns.length, 1, "只有转写能把她那句留在记录里");
  assert.equal(receipt.call.turns[0].role, "user");
  assert.equal(receipt.call.turns[0].text, TRANSCRIPT);
});

test("合成没成：字照回，声音给 null", async t => {
  const { app } = await boot(t, { tts: "fail" });
  const callId = await startCall(app);
  const turnId = await listenTurn(app, callId);
  assert.equal((await reply(app, callId, turnId)).body.ok, true);

  const spoke = await speak(app, callId, turnId);
  assert.equal(spoke.body.ok, true, "界面上有兜底：没声也要把字给她");
  assert.equal(spoke.body.audio, null);

  const ended = await app.request("POST", "/call/end", { json: { agentId: AGENT, callId } });
  assert.equal(ended.body.saved, true);
  assert.equal(reopenThread(app.dataDir, AGENT).find((row) => row.kind === "call").call.turns.length, 2);
});

test("挂了之后三段都不硬接", async t => {
  const { app, spoken } = await boot(t);
  const callId = await startCall(app);
  const turnId = await listenTurn(app, callId);
  const ended = await app.request("POST", "/call/end", { json: { agentId: AGENT, callId } });
  assert.equal(ended.body.saved, true);
  spoken.length = 0;

  for (const res of [
    await listen(app, callId),
    await reply(app, callId, turnId),
    await speak(app, callId, turnId),
  ]) {
    assert.equal(res.body.ok, false);
    assert.equal(res.status, 409);
    assert.equal(res.body.error?.code, "CALL_ENDED");
  }
  assert.equal(spoken.length, 0, "挂断之后别再合成");
  assert.equal(reopenThread(app.dataDir, AGENT).find((row) => row.kind === "call").call.turns.length, 1);
});

test("错 agent 来挂电话：不掐她的，也不删这一场", async t => {
  const { app } = await boot(t);
  const callId = await startCall(app);
  await listenTurn(app, callId);

  const wrong = await app.request("POST", "/call/end", { json: { agentId: OTHER, callId } });
  assert.equal(wrong.body.ok, false);
  assert.equal(wrong.status, 403);
  assert.equal(wrong.body.error?.code, "CALL_FORBIDDEN");
  assert.equal(reopenThread(app.dataDir, AGENT).filter((row) => row.kind === "call").length, 0, "别人的挂断不该留下记录");

  const still = await listen(app, callId, { agentId: AGENT });
  assert.equal(still.body.ok, true, "这一场还活着");
  const otherAgent = await listen(app, callId, { agentId: OTHER });
  assert.equal(otherAgent.status, 409, "别人的 agentId 认不到这一场");

  const ended = await app.request("POST", "/call/end", { json: { agentId: AGENT, callId } });
  assert.equal(ended.body.saved, true);
  assert.equal(reopenThread(app.dataDir, AGENT).find((row) => row.kind === "call").call.turns.length, 2);
});

test("同一个 turnId 再要一次：不重跑模型，也不重合声音", async t => {
  const { app, spoken } = await boot(t);
  const callId = await startCall(app);
  const turnId = await listenTurn(app, callId);

  assert.equal((await reply(app, callId, turnId)).body.replyText, REPLY);
  const again = await reply(app, callId, turnId);
  assert.equal(again.body.ok, true);
  assert.equal(again.body.replyText, REPLY);
  assert.equal(again.body.repeated, true);
  assert.equal(phoneCalls(app).length, 1, "模型只该跑一次");

  const spoke = await speak(app, callId, turnId);
  assert.equal(spoke.body.audio?.format, "wav");
  const spokeAgain = await speak(app, callId, turnId);
  assert.equal(spokeAgain.body.ok, true);
  assert.equal(spokeAgain.body.repeated, true);
  assert.equal(spokeAgain.body.audio?.data, spoke.body.audio?.data);
  assert.equal(spoken.length, 1, "TTS 只该跑一次");
});

test("接话还在路上：同一个 turnId 再递进来当场拒掉", async t => {
  const { app } = await boot(t, { answer: false });
  const callId = await startCall(app);
  const turnId = await listenTurn(app, callId);

  const first = reply(app, callId, turnId);
  const call = await app.models.waitForCallWhere((request) => /【电话里】/u.test(String(request?.systemPrompt ?? "")), "电话接话");
  const second = await reply(app, callId, turnId);
  assert.equal(second.body.ok, false);
  assert.equal(second.status, 409);
  assert.equal(second.body.error?.code, "CALL_BUSY");

  app.models.release(call, REPLY);
  const firstDone = await first;
  assert.equal(firstDone.body.ok, true);
  assert.equal(firstDone.body.replyText, REPLY);
  assert.equal(phoneCalls(app).length, 1);
});

test("听这一句还没回来时，下一句不并着听", async t => {
  let releaseAsr = null;
  const { app, stages } = await boot(t, { asr: () => new Promise((resolve) => { releaseAsr = resolve; }) });
  const callId = await startCall(app);

  const first = listen(app, callId);
  await waitFor(() => stages.includes("transcribe"), "这条录音走到转写出口");
  const second = await listen(app, callId);
  assert.equal(second.body.ok, false);
  assert.equal(second.status, 409);
  assert.equal(second.body.error?.code, "CALL_BUSY");

  releaseAsr(asrReady());
  const firstDone = await first;
  assert.equal(firstDone.body.ok, true);
  assert.equal(firstDone.body.transcript, TRANSCRIPT);
});

test("挂断竞态：接话还在路上她就挂了，这一轮不算", async t => {
  const { app } = await boot(t, { answer: false });
  const callId = await startCall(app);
  const turnId = await listenTurn(app, callId);

  const pendingReply = reply(app, callId, turnId);
  const call = await app.models.waitForCallWhere((request) => /【电话里】/u.test(String(request?.systemPrompt ?? "")), "电话接话");
  const ended = await app.request("POST", "/call/end", { json: { agentId: AGENT, callId } });
  assert.equal(ended.body.ok, true);
  assert.equal(ended.body.saved, true, "她已经说过的那句照样进记录");

  app.models.release(call, REPLY);
  const replied = await pendingReply;
  assert.equal(replied.body.ok, false);
  assert.equal(replied.status, 409);
  assert.equal(replied.body.error?.code, "CALL_ENDED", "挂断之后回来的话不算这一轮");

  const receipt = reopenThread(app.dataDir, AGENT).find((row) => row.kind === "call");
  assert.equal(receipt.call.turns.length, 1);
  assert.equal(receipt.call.turns[0].text, TRANSCRIPT);
  assert.equal(receipt.call.turns.some((row) => row.text === REPLY), false, "晚到的那句不许塞进归档");
});

test("音色沿用接通时定下的那把", async t => {
  const { app, spoken } = await boot(t, {
    voiceModel: CHAT_MODEL,
    voice: { enabled: true, voiceId: "clone_voice_01" },
  });
  const callId = await startCall(app);
  const turnId = await listenTurn(app, callId);
  // 通话中途她把音色换了：这一场不该跟着换。
  app.store.setPartnerSettings(AGENT, { voice: { enabled: true, voiceId: "clone_voice_02" } });
  assert.equal((await reply(app, callId, turnId)).body.ok, true);

  const spoke = await speak(app, callId, turnId);
  assert.equal(spoke.body.ok, true, JSON.stringify(spoke.body));
  assert.equal(spoken.length, 1);
  assert.equal(spoken[0].audio?.voice, "clone_voice_01");
});

test("接话带历史：她的照旧是字符串，ta 自己说过的那几句是 parts 数组", async t => {
  const { app, shapeViolations } = await boot(t);
  // 聊天记录里先有几句，ta 也说过一句：这段历史跟着电话一起递过去。
  app.store.appendMessage(AGENT, { role: "user", text: "今天有点累" });
  app.store.appendMessage(AGENT, { role: "assistant", text: "那就早点睡" });
  const callId = await startCall(app);

  const firstTurn = await listenTurn(app, callId);
  const replied = await reply(app, callId, firstTurn);
  assert.equal(replied.body.ok, true, JSON.stringify(replied.body));
  assert.equal(replied.body.replyText, REPLY);
  assert.deepEqual(shapeViolations.map((row) => row.error), [], "带近期历史的这条流不该被宿主认成错形状");

  // 下一轮：这一场里 ta 刚接的那句也要带进上下文，形状一样得对。
  const secondTurn = await listenTurn(app, callId);
  const again = await reply(app, callId, secondTurn);
  assert.equal(again.body.ok, true, JSON.stringify(again.body));
  assert.equal(again.body.replyText, REPLY);
  assert.deepEqual(shapeViolations.map((row) => row.error), [], "第二轮也不能再糊涂");

  const calls = phoneCalls(app);
  assert.equal(calls.length, 2, "两轮都走模型");
  for (const [index, entry] of calls.entries()) {
    const rows = entry.request.messages;
    const assistantRows = rows.filter((row) => row.role === "assistant");
    assert.ok(assistantRows.length > 0, `第 ${index + 1} 轮得真的带上 ta 说过的话`);
    for (const row of assistantRows) {
      assert.ok(Array.isArray(row.content), "ta 的正文要给 parts 数组");
      assert.equal(row.content[0]?.type, "text");
      assert.equal(typeof row.content[0]?.text, "string");
    }
    for (const row of rows.filter((one) => one.role === "user")) {
      assert.equal(typeof row.content, "string", "她说的照旧给字符串");
    }
  }
  // 第二轮该带上上一轮 ta 刚接的那句（不能只记住她说的）
  assert.ok(
    calls[1].request.messages.some((row) => row.role === "assistant" && row.content?.[0]?.text === REPLY),
    "同一边电话里的上一句也要进上下文",
  );
});

test("一句都没说的那场电话不落记录", async t => {
  const { app } = await boot(t);
  const callId = await startCall(app);
  const ended = await app.request("POST", "/call/end", { json: { agentId: AGENT, callId } });
  assert.equal(ended.body.ok, true);
  assert.equal(ended.body.saved, false);
  assert.equal(reopenThread(app.dataDir, AGENT).filter((row) => row.kind === "call").length, 0);
});
