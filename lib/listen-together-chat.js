/**
 * lib/listen-together-chat.js — 聊天内的一起听工具（2026-12-03）。
 *
 * 出事的根因：茶话会里的伙伴说话走的是 App 自己的模型调用，只带 chatTools 里那几件工具。
 * 以前「一起听」只注册在宿主那边（ctx.tools.register），那是给宿主助手用的，这边的伙伴
 * 压根看不见。于是它只能嘴上应一句「走嘛我跟着听」，状态一动不动，她那边永远等 ta 回话。
 *
 * 这个文件把同一套动作接到聊天里。动作规则还是在 listen-together-core.js，不在这里重写。
 */

/** 动作规则在核心里，这里只借名字和参数。 */
import { performTogetherAction } from "./listen-together-core.js";

export const TOGETHER_TOOL_NAME = "chahuahui_listen_together";

/** 工具声明：跟宿主那份同名同参数，说的却是 ta 自己的处境。 */
export const TOGETHER_TOOL = {
  name: TOGETHER_TOOL_NAME,
  description:
    "一起听。她现在放的这首在邀你一起听时，用 accept 答应、decline 婉拒；"
    + "已经在一起听、想撤了就 leave；也能用 invite 从你自己歌单里挑一首邀她过来听（她点「来听」才算成）。"
    + "只动这一件事：不放歌、不切歌，也不替她做决定。光在嘴上说一句不算答应，状态得真改过去。"
    + "什么时候真用：她说想一起听、说「你放」「你邀我」，或者你自己这会儿真想让她听某一首。"
    + "什么时候别用：她只是在聊某句歌词、只是想让你讲这首歌，或者你们压根没在这件事上——别为了用工具而掏它。"
    + "还有一条：嘴上说「来听」但没调 invite，她那边什么都不会出现，那就是句空话。真开口就顺手调了。",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["accept", "decline", "leave", "invite", "next", "pick"],
        description: "accept 答应她；decline 婉拒；leave 退出已在一起听的那一场（有门槛）；invite 反过来邀她听你自己歌单里的一首；next 切下一首；pick 指定这一场里的某一首。",
      },
      reply: {
        type: "string",
        description: "想留在这件事上的一句话（可省略）。不会自动发到聊天里，要说话另外说。",
      },
      trackId: {
        type: "string",
        description: "pick 时用：这一场歌单里要切到的那首；invite 时用：从你自己歌单里选的那首。",
      },
    },
    required: ["action"],
    additionalProperties: false,
  },
};

/** 动作做成了之后给模型看的那句话，说人话，不丢一段 JSON 让它自己猜。 */
function describeResult(result) {
  if (!result.ok) return result.error;
  if (result.state === "joined") return "答应下来了，这一场开始了。她现在放的那首就是你们共用的坐标，接话就着那句来。";
  if (result.state === "declined") return "婉拒了，这件事就到这里；她自己的音乐照放，不用再提。";
  if (result.state === "left") return "退出来了，这一场散了。你自己的音乐不受影响。";
  if (result.state === "skipped") {
    const title = String(result.track?.title ?? "").trim();
    const from = String(result.from?.title ?? "").trim();
    const where = title ? `《${title}》` : "下一首";
    const why = result.immediate ? "这首一看就不对味，没听完就掐了" : "这首先放过去";
    return `切了：${from ? `《${from}》` : "刚才那首"}倒下，换成${where}（${why}）。她那边会跟着换，不用再说一次。`;
  }
  if (result.state === "invited") {
    const title = String(result.track?.title ?? "").trim();
    const where = title ? `《${title}》` : "一首";
    return result.delivered
      ? `邀出去了，${where}已经发到她聊天里，等她点「来听」。没答应之前别重复邀。`
      : `状态记下了，但那条邀请没发进聊天（${where}）。她那边看不到，别当成已经邀到了。`;
  }
  return "做完了。";
}

/**
 * @param {{ playback: object, musicLists?: object|null, sendInvite?: Function|null, agentId: string }} deps
 * @returns {(payload: { name?: string, arguments?: object }) => Promise<{ text: string, isError: boolean }>}
 */
export function createTogetherChatTool({ playback, musicLists = null, sendInvite = null, musicQueue = null, plays = null, judge = null, now = () => new Date(), agentId = "", day = "" } = {}) {
  return async (payload) => {
    const args = payload?.arguments && typeof payload.arguments === "object" ? payload.arguments : {};
    const result = await performTogetherAction(
      { playback, musicLists, sendInvite, musicQueue, plays, judge, now },
      { agentId, action: String(args.action ?? ""), reply: args.reply, trackId: args.trackId, day },
    );
    return { text: describeResult(result), isError: !result.ok };
  };
}