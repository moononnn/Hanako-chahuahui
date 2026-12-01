/**
 * lib/listen-together-tool.js — 伙伴对「一起听」的回应口（2026-12-01）。
 *
 * 以前 `music/together` 那几个接口写好了却没人调用，前端那个「邀请 ta 一起听」
 * 也只是个显示开关——点下去什么都不发生，伙伴那边压根收不到这件事。
 *
 * 现在补上闭环：
 *   她点邀请 → together = invited → 下一轮注入里告诉 ta「她在邀你听这首」
 *   ta 用这个工具答 accept / decline → together = joined / declined
 *   加入之后，注入里那句「听到第几句」就成了两个人共用的坐标。
 *
 * 只改一个状态字段，不碰播放、不碰歌单，也不替 ta 说话。
 */
import { safePartnerId } from "./partner-id.js";

const ACTIONS = ["accept", "decline", "leave"];

function outcome(ok, extra = {}) {
  return { ok, ...extra };
}

export function registerListenTogetherTool(ctx, { playback }) {
  ctx.tools.register({
    name: "chahuahui_listen_together",
    description:
      "回应她「一起听」的邀请。她用播放器放歌并点了邀请时，你这轮会看到这件事；用 accept 答应、decline 婉拒，"
      + "加入之后想退出用 leave。只改这一件事的状态，不动播放器也不改歌单。没有邀请的时候调用会返回没有待回应的邀请。",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ACTIONS,
          description: "accept 答应一起听；decline 婉拒；leave 退出已经加入的一起听。",
        },
        reply: {
          type: "string",
          description: "你回应时想顺口说的那一句（可省略）。只作为记录留在这件事上，不会自动发到聊天里。",
        },
        agentId: {
          type: "string",
          description: "你自己的伙伴编号。通常可以省略，会按调用方身份推断。",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
    execute: async (input) => {
      const args = input && typeof input === "object" ? input : {};
      const context = args.context && typeof args.context === "object" ? args.context : {};
      const agentId = safePartnerId(context.agentId || context.agent?.id || args.agentId || "");
      const action = String(args.action ?? "").trim();
      const reply = String(args.reply ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").trim().slice(0, 200);

      const fail = (message) => ({
        isError: true,
        content: [{ type: "text", text: JSON.stringify(outcome(false, { error: message })) }],
      });
      const done = (payload) => ({
        content: [{ type: "text", text: JSON.stringify(outcome(true, payload)) }],
      });

      if (!ACTIONS.includes(action)) return fail("action 只能是 accept、decline 或 leave");
      if (!agentId) return fail("认不出你是哪位伙伴；带上 agentId 再试一次");

      const current = playback.get();
      const together = current?.together;
      if (!together || together.agentId !== agentId) {
        return fail("这会儿没有给你的邀请，或者你不是这件事里的人");
      }

      if (action === "leave") {
        if (together.state !== "joined") return fail("你们现在没有在一起听，不用退出");
        const next = playback.set({ together: { ...together, state: "declined", reply } });
        return done({ state: "left", together: next.together });
      }

      if (together.state !== "invited") {
        return fail(together.state === "joined" ? "已经在一起听了" : "这条邀请已经回过了");
      }

      const state = action === "accept" ? "joined" : "declined";
      const next = playback.set({ together: { ...together, state, reply } });
      return done({ state, together: next.together });
    },
  });
}