/**
 * lib/listen-together-tool.js — 伙伴对「一起听」的回应口（2026-12-01，2026-12-02 改成双向）。
 *
 * 现在的规矩是两边都能开这一场：
 *
 *   她邀 ta：她放歌、点邀请 → together = invited/by=user → 她下一轮看到这件事
 *            ta 用这个工具 accept / decline，加入之后想走用 leave。
 *   ta 邀她：ta 用这个工具的 invite，挑自己歌单里的一首 → together = invited/by=partner
 *            同时给她发一条消息（走消息流，不只在面板里亮牌）→ 她点「来听」才算成。
 *
 * 两条纪律：
 *
 * · 这个工具只改「一起听」这一件事的状态。不替她放歌，不替她切歌，
 *   也不替 ta 说话——reply 只是留在这件事上的备注，不会自动变成聊天内容。
 * · 谁发起就听谁的歌单。她发起时是她正在放的队列，ta 发起时是 ta 自己那份。
 */
import { safePartnerId } from "./partner-id.js";

const ACTIONS = ["accept", "decline", "leave", "invite"];

function outcome(ok, extra = {}) {
  return { ok, ...extra };
}

export function registerListenTogetherTool(ctx, {
  playback,
  musicLists = null,
  /** 发一条消息流邀请（走茶话会的聊天，不是只在面板里亮牌）。没给就只能响在面板上。 */
  sendInvite = null,
} = {}) {
  ctx.tools.register({
    name: "chahuahui_listen_together",
    description:
      "一起听。她放歌并点了邀请时，你这轮会看到这件事，用 accept 答应、decline 婉拒，加入后想走用 leave。"
      + "你也可以主动邀她听歌：用 invite，从你自己歌单里挑一首，会在聊天里给她发一条邀请，她点「来听」才算成。"
      + "只改一起听这一件事，不动播放器也不改歌单。",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ACTIONS,
          description:
            "accept 答应她的一起听；decline 婉拒她；leave 退出已经加入的一起听；invite 反过来邀她听你自己歌单里的一首。",
        },
        trackId: {
          type: "string",
          description: "invite 时用：从你自己歌单里挑的那首的 ID。不填就取歌单第一首。",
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
      const trackId = String(args.trackId ?? "").trim().slice(0, 32);

      const fail = (message) => ({
        isError: true,
        content: [{ type: "text", text: JSON.stringify(outcome(false, { error: message })) }],
      });
      const done = (payload) => ({
        content: [{ type: "text", text: JSON.stringify(outcome(true, payload)) }],
      });

      if (!ACTIONS.includes(action)) return fail("action 只能是 accept、decline、leave 或 invite");
      if (!agentId) return fail("认不出你是哪位伙伴；带上 agentId 再试一次");

      const current = playback.get();
      const together = current?.together;

      /**
       * 主动邀她。
       *
       * 歌必须来自自己那份歌单：ta 没有歌单就先别邀，空手邀过去她点了也没有东西放。
       * 这一场只记状态和「放哪首」，队列等她答应了才换——她可能正在听别的，不该被打断。
       */
      if (action === "invite") {
        const lists = musicLists && typeof musicLists.of === "function" ? musicLists.of(agentId) : [];
        const list = (Array.isArray(lists) ? lists : []).find((one) => Array.isArray(one.tracks) && one.tracks.length) ?? null;
        if (!list) {
          return fail("你手上还没有自己的歌单，这会儿邀过去她点开也没东西放；先别邀。");
        }
        const track = (trackId && list.tracks.find((one) => one.id === trackId)) || list.tracks[0];
        if (!track) return fail("这个歌单里没有能放的歌");

        if (together && together.agentId === agentId && together.state === "invited") {
          return fail("你已经邀过一次了，正在等她回话，别重复发。");
        }
        if (together && together.agentId === agentId && together.state === "joined") {
          return fail("你们已经在一起听了。想换个听法，先把这一场结束再来。");
        }

        const next = playback.set({
          together: {
            agentId,
            state: "invited",
            since: new Date().toISOString(),
            reply,
            by: "partner",
            listId: list.id,
            trackId: track.id,
          },
        });

        let delivered = false;
        if (typeof sendInvite === "function") {
          try {
            delivered = await sendInvite({
              agentId,
              listId: list.id,
              listName: list.name,
              track,
              note: reply,
            }) !== false;
          } catch {
            delivered = false;
          }
        }

        return done({
          state: "invited",
          to: "her",
          listId: list.id,
          listName: list.name,
          track: { id: track.id, title: track.title, artists: track.artists },
          delivered,
          together: next.together,
        });
      }

      if (!together || together.agentId !== agentId) {
        return fail("这会儿没有给你的邀请，或者你不是这件事里的人");
      }

      if (action === "leave") {
        if (together.state !== "joined") return fail("你们现在没有在一起听，不用退出");
        const next = playback.set({ together: { ...together, state: "declined", reply } });
        return done({ state: "left", together: next.together });
      }

      // accept / decline 只答她那一边发起的邀请。ta 自己邀的那场，回话的是她。
      if (together.by !== "user") {
        return fail("这一场是你邀的她，等她在那边回你，不用自己答");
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