/**
 * 聊天里那个「给我打个电话」（2026-12-14）。
 *
 * 盯三件事：
 *   ① 尺子本身：来电关着、已有一通挂着、刚被挂断，都不拨；
 *   ② 拨成了：账本真挂上一条、聊天里真落一笔，模型拿到的回执说「拨出去了」；
 *   ③ 拨不成：回执必须是「打不出去」，不许它把没拨的说成拨了。
 *
 * 真正的接听、铃声、通话页在 ui 与 /call/* 那一侧，这里不重复验。
 */
import test from "node:test";
import assert from "node:assert/strict";

import { decideManualCall, describeManualCall, CALL_TOOL_NAME } from "../lib/call-chat.js";
import { createCallInviteBook } from "../lib/call-invite.js";
import { bootChahuahui, reopenThread } from "./helpers/app-harness.js";

const ndjson = (...rows) => rows.map((row) => JSON.stringify(row)).join("\n") + "\n";

const inviteToolCall = (request, id = "call_now", note = "想听听你的声音") => ({
  ndjson: ndjson(
    { type: "tool-call", requestId: request.requestId, id, name: CALL_TOOL_NAME, arguments: { action: "invite", note } },
    { type: "done", requestId: request.requestId, stopReason: "toolUse", assistant: { role: "assistant", content: [{ type: "toolCall", id, name: CALL_TOOL_NAME, arguments: { action: "invite", note } }] } },
  ),
  asEvent: true,
});

test("尺子：来电关着不拨，挂着一通不拨，刚被挂断半小时内不拨", () => {
  const now = new Date("2026-12-14T20:00:00+08:00");
  assert.equal(decideManualCall({ enabled: false, now }).reason, "off");
  assert.equal(decideManualCall({ enabled: true, pending: true, now }).reason, "pending");
  assert.equal(decideManualCall({ enabled: true, partnerEnabled: false, now }).reason, "partner-off");
  assert.equal(
    decideManualCall({ enabled: true, now, agent: { lastResult: "rejected", lastAt: new Date(now.getTime() - 10 * 60_000).toISOString() } }).reason,
    "just-rejected",
  );
  // 半小时过了就能拨；没接（missed）不降温。
  assert.equal(
    decideManualCall({ enabled: true, now, agent: { lastResult: "rejected", lastAt: new Date(now.getTime() - 40 * 60_000).toISOString() } }).ok,
    true,
  );
  assert.equal(
    decideManualCall({ enabled: true, now, agent: { lastResult: "missed", lastAt: new Date(now.getTime() - 60_000).toISOString() } }).ok,
    true,
  );
});

test("回执：拨不成时说的是打不出去，不许它假装拨过", () => {
  assert.match(describeManualCall({ ok: true }), /拨出去了/u);
  assert.match(describeManualCall({ ok: true }), /接起来才算通/u);
  for (const reason of ["off", "pending", "just-rejected", "append"]) {
    const text = describeManualCall({ ok: false, reason });
    assert.match(text, /打不出去|没拨出去/u, text);
    assert.equal(/拨出去了/u.test(text), false, `${reason} 不能说得像拨过了`);
  }
});

test("她说「给我打个电话」，真挂上一通，聊天里也落一笔", async () => {
  const app = await bootChahuahui({
    seed(store) {
      store.setGlobalSettings({ callInviteEnabled: true });
      store.appendMessage("nova", { role: "assistant", text: "晚上好。" });
    },
  });
  const text = "你给我打个电话嘛";
  const sent = await app.request("POST", "/turns", { json: { agentId: "nova", text, watching: true } });
  assert.equal(sent.status, 200);
  const first = await app.models.waitForCallWhere((req) => req.messages?.at(-1)?.content === text, "本轮回复");
  assert.ok((first.request.tools ?? []).some((tool) => tool.name === CALL_TOOL_NAME), "聊天这轮要真拿到拨号工具");
  first.resolve(inviteToolCall(first.request));

  const second = await app.models.waitForCallWhere(
    (req) => req.requestId !== first.request.requestId && req.messages?.some((row) => row.role === "toolResult" && row.toolCallId === "call_now"),
    "拨号回执",
  );
  const receipt = second.request.messages.find((row) => row.role === "toolResult" && row.toolCallId === "call_now");
  assert.equal(receipt.isError, false, receipt.content[0].text);
  assert.match(receipt.content[0].text, /拨出去了/u);

  const pending = createCallInviteBook(app.dataDir).pending();
  assert.ok(pending, "账本里该有一通挂着的");
  assert.equal(pending.agentId, "nova");
  // 响铃期间不再往聊天里落字（2026-12-14 她指出）：只有账本上挂着，原话也挂在账上。
  const invites = reopenThread(app.dataDir, "nova").filter((row) => row.kind === "call-invite");
  assert.equal(invites.length, 0, "响铃时不往聊天里写，等有结果才落一条");
  assert.equal(pending.note, "想听听你的声音", "拨出去时想说的那句不能丢，接通时还要用它");
  const snap = createCallInviteBook(app.dataDir).snapshot("nova");
  assert.equal(snap.pool.dayCount, 0, "她开口要的那通不吃后台共享池");
  assert.equal(snap.pool.lastAt, "", "也不刷新后台的三小时间隔");
  assert.equal(pending.source, "manual");

  app.models.release(second, "打过去了，你接嘛。");
});

test("来电关着：工具还在手上，但回执是打不出去，账本一条不写", async () => {
  const app = await bootChahuahui({
    seed(store) {
      store.appendMessage("nova", { role: "assistant", text: "晚上好。" });
    },
  });
  const text = "给我打个电话";
  const sent = await app.request("POST", "/turns", { json: { agentId: "nova", text, watching: true } });
  assert.equal(sent.status, 200);
  const first = await app.models.waitForCallWhere((req) => req.messages?.at(-1)?.content === text, "本轮回复");
  assert.ok((first.request.tools ?? []).some((tool) => tool.name === CALL_TOOL_NAME));
  first.resolve(inviteToolCall(first.request, "call_off"));

  const second = await app.models.waitForCallWhere(
    (req) => req.messages?.some((row) => row.role === "toolResult" && row.toolCallId === "call_off"),
    "拨号回执",
  );
  const receipt = second.request.messages.find((row) => row.role === "toolResult" && row.toolCallId === "call_off");
  assert.equal(receipt.isError, true);
  assert.match(receipt.content[0].text, /关着了/u);
  assert.equal(createCallInviteBook(app.dataDir).pending(), null);
  assert.equal(reopenThread(app.dataDir, "nova").filter((row) => row.kind === "call-invite").length, 0);

  app.models.release(second, "你把来电关着了，我打不出去。");
});

test("已经挂着一通时不再拨第二通", async () => {
  const app = await bootChahuahui({
    seed(store, ctx) {
      store.setGlobalSettings({ callInviteEnabled: true });
      const book = createCallInviteBook(ctx.dataDir);
      book.begin("nova", "callinv_existing");
      store.appendMessage("nova", {
        role: "assistant", kind: "call-invite", text: "想给你打个电话", proactive: true, form: "word",
        callInvite: { token: "callinv_existing", state: "ringing", at: new Date().toISOString() },
      });
    },
  });
  const text = "再打一个嘛";
  const sent = await app.request("POST", "/turns", { json: { agentId: "nova", text, watching: true } });
  assert.equal(sent.status, 200);
  const first = await app.models.waitForCallWhere((req) => req.messages?.at(-1)?.content === text, "本轮回复");
  first.resolve(inviteToolCall(first.request, "call_dup"));

  const second = await app.models.waitForCallWhere(
    (req) => req.messages?.some((row) => row.role === "toolResult" && row.toolCallId === "call_dup"),
    "拨号回执",
  );
  const receipt = second.request.messages.find((row) => row.role === "toolResult" && row.toolCallId === "call_dup");
  assert.equal(receipt.isError, true);
  assert.match(receipt.content[0].text, /已经有一通/u);
  assert.equal(createCallInviteBook(app.dataDir).pending().token, "callinv_existing");

  app.models.release(second, "屏幕上已经有一通了，你先接嘛。");
});
