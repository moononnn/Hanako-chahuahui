/**
 * 她拨出去那两段（2026-12-14）：/call/dial 只回答接不接、几秒接；/call/answer 才真建一场。
 *
 * 尺子本身在 call-dial.test.js；这里验的是接线：拨号不建会话、接起来才有 callId 与开场白、
 * 同一个 dialId 用第二次得被拒。
 */
import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

import { bootChahuahui } from "./helpers/app-harness.js";
import { createCallInviteBook } from "../lib/call-invite.js";

const AGENT = "nova";

/** 熟到不用客气的程度：getStage 要跨日、轮次、亲密度、有信号的日子都够。 */
const CLOSE_RELATIONSHIP = {
  familiarity: { activeDays: 30, turns: 60 },
  intimacy: { score: 40, signalDays: 6 },
};

async function boot(t) {
  const app = await bootChahuahui({
    seed(store) {
      store.saveKnowing(AGENT, { relationship: CLOSE_RELATIONSHIP });
      store.appendMessage(AGENT, { role: "user", text: "我先去忙一会儿", at: new Date().toISOString() });
    },
  });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  return app;
}

test("她拨出去：先响着，接起来才有 callId 和一句现编的开场白", async (t) => {
  const app = await boot(t);
  app.models.answer((request) => /你刚接起她的电话/u.test(String(request?.systemPrompt ?? "")), "喂，怎么了？");

  const dial = await app.request("POST", "/call/dial", { json: { agentId: AGENT } });
  assert.equal(dial.body.ok, true, JSON.stringify(dial.body));
  assert.equal(dial.body.willAnswer, true, "熟到这份上不该接不起来");
  assert.ok(dial.body.dialId, "接了要给一个能认领的拨号编号");
  assert.ok(
    dial.body.answerAfterMs >= 800 && dial.body.answerAfterMs < 22_000,
    `响的时间越界：${dial.body.answerAfterMs}`,
  );

  const answered = await app.request("POST", "/call/answer", { json: { agentId: AGENT, dialId: dial.body.dialId } });
  assert.equal(answered.body.ok, true, JSON.stringify(answered.body));
  assert.ok(answered.body.callId, "接通才有会话");
  assert.match(String(answered.body.greeting), /喂/u, "开场白由 ta 自己说，不是固定那句");
  assert.ok(answered.body.greetingTurnId, "开场白得存成一个能拿去合成的回合（2026-12-14 晚）");

  // 同一个拨号编号只能认领一次：第二遍就是「这通电话已经过去了」。
  const again = await app.request("POST", "/call/answer", { json: { agentId: AGENT, dialId: dial.body.dialId } });
  assert.equal(again.status, 409);
});

test("没拨过的编号接不了；拨号本身不留会话", async (t) => {
  const app = await boot(t);

  const ghost = await app.request("POST", "/call/answer", { json: { agentId: AGENT, dialId: "dial_nope" } });
  assert.equal(ghost.status, 409);
  assert.match(String(ghost.body?.error?.message ?? ""), /已经过去/u);

  // 只拨不接：不该在账本里留下任何通话记录。
  const dial = await app.request("POST", "/call/dial", { json: { agentId: AGENT } });
  assert.equal(dial.body.ok, true);
  const rows = app.store.getThread(AGENT).messages.filter((row) => row.kind === "call");
  assert.equal(rows.length, 0, "没接通就不该落通话记录");
});

test("来电没接着：聊天里只留一条结果，不留那句「喂，是我」", async (t) => {
  const app = await bootChahuahui({
    seed(store, ctx) {
      const book = createCallInviteBook(ctx.dataDir);
      book.begin(AGENT, "callinv_once");
      store.appendMessage(AGENT, {
        role: "assistant", kind: "call-invite", text: "喂，是我。想听听你声音，没别的事。", proactive: true, form: "word",
        callInvite: { token: "callinv_once", state: "ringing", at: new Date().toISOString() },
      });
    },
  });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));

  const res = await app.request("POST", "/call/invite/answer", { json: { agentId: AGENT, token: "callinv_once", action: "reject" } });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));

  const rows = app.store.getThread(AGENT).messages.filter((row) => row.kind === "call-invite");
  assert.equal(rows.length, 1, "一条就够：不能又留原话又落结果");
  assert.equal(rows[0].callInvite.state, "rejected");
  assert.equal(rows[0].text, "来电被她挂断了");
  assert.equal(/想听听你声音/u.test(String(rows[0].text)), false, "原话不该留在聊天里");
});
