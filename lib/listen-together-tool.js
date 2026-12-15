/**
 * lib/listen-together-tool.js — 伙伴对「一起听」的回应口（2026-12-01，2026-12-02 双向，2026-12-03 抽核）。
 *
 * 这里只是宿主那边的一层壳：动作规则全在 lib/listen-together-core.js，
 * 跟聊天内那个同名工具共用一份，改规则不用改两处。
 *
 * 现在的规矩是两边都能开这一场：
 *
 *   她邀 ta：她放歌、点邀请 → together = invited/by=user → ta 用这个工具 accept / decline，加入之后想走用 leave。
 *   ta 邀她：ta 用 invite，挑自己歌单里的一首 → together = invited/by=partner
 *            同时给她发一条消息（走消息流，不只在面板里亮牌）→ 她点「来听」才算成。
 */
import { safePartnerId } from "./partner-id.js";
import { TOGETHER_ACTIONS, performTogetherAction } from "./listen-together-core.js";

export function registerListenTogetherTool(ctx, {
  playback,
  musicLists = null,
  /** 这位伙伴此刻在放什么（官方 partnerPlayingFor + 所属歌单）；没在放时邀请回落到自己的歌单。 */
  currentPlaying = null,
  /** 发一条消息流邀请（走茶话会的聊天，不是只在面板里亮牌）。没给就只能响在面板上。 */
  sendInvite = null,
  /** 队列与「她自己的队列」那本账：ta 发起的一场散场时要还回去（2026-12-05）。 */
  musicQueue = null,
  musicSolo = null,
} = {}) {
  ctx.tools.register({
    name: "chahuahui_listen_together",
    description:
      "一起听。她放歌并点了邀请时，你这轮会看到这件事，用 accept 答应、decline 婉拒；加入后真不想继续了可以自己用 leave 退出，不用等她开口；在一起听时还能 next 切下一首、pick 指定本场歌单里的某一首。"
      + "你也可以主动邀她：用 invite，想邀哪首就用 title（歌名）或 trackId（先用 chahuahui_music_lookup 查）指定自己歌单里的一首；不指定时，正在放就邀你此刻正在放的那首，没在放时从自己的歌单里拿一首，会在聊天里给她发一条邀请，她点「来听」才算成；她正放着自己的歌时别邀。"
      + "只改一起听这一件事（进/退这一场、在本场歌单里切歌），不改她的歌单。",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: TOGETHER_ACTIONS,
          description:
            "accept 答应她的一起听；decline 婉拒她；leave 退出已经加入的一起听（想走就能走）；invite 邀她听一首歌（可传 trackId 或 title 指定自己歌单里的歌）；ask 她放歌时问一句能不能一起听；next 切下一首；pick 指定这一场里的某一首。",
        },
        trackId: {
          type: "string",
          description: "pick 传这一场歌单里要切到的那首；invite 传自己歌单里想邀的那首（先用 chahuahui_music_lookup 查 id，或改用 title）。",
        },
        title: {
          type: "string",
          description: "只给 invite 可选：想邀她听的那首歌的歌名，必须在自己的歌单里。",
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

      const result = await performTogetherAction(
        { playback, musicLists, sendInvite, currentPlaying, musicQueue, musicSolo },
        {
          agentId,
          action: String(args.action ?? ""),
          reply: args.reply,
          trackId: args.trackId,
          title: args.title,
        },
      );

      if (!result.ok) {
        return {
          isError: true,
          content: [{ type: "text", text: JSON.stringify(result) }],
        };
      }
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    },
  });
}