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

// 只用于安排模型的动作选择；文字命中本身不授权发卡。
export function asksMusicInvite(input) {
  const ask = String(input ?? '');
  return !/别邀|不要邀|不用邀|不想|算了|取消|群|游戏|会议|房间|通话|怎么邀|如何邀|为什么|为啥|歌词|举例|假如/u.test(ask)
    && /邀(?:请)?我|来邀(?:请)?|发(?:个|一下|张)?(?:一起听)?邀请|再邀一次/u.test(ask);
}

export function unconfirmedInvite(ask, reply, confirmed = false) {
  if (confirmed) return false;
  const text = String(reply ?? '');
  const direct = asksMusicInvite(ask);
  const music = /一起听|听歌|听这首|合听|点.{0,3}来听|《[^》]+》/u;
  if (!direct && !music.test(text) && !music.test(ask)) return false;
  if (direct && /^(?:要得|好[的啊呀哇啦嘞]?|行啊?|可以|没问题|来啦|马上|这就|我再点)(?:[\s，。！~～]|$)/u.test(text.trim()) &&
      !/不想|不行|不方便|等会|稍后|改天|晚点|没在放|先不|拒绝|暂时不/u.test(text)) return true;
  return text.split(/[，。！？；\n]/u).some(line => {
    if (/没发|没邀|别邀|不邀|发不|失败|等会|稍后|如果|还未|无法|等你|再邀|没有发|不能|发不了|不想|不许/u.test(line)) return false;
    return /(?:我|正式)(?:正式)?邀?请你.{0,8}一起听|(?:邀请卡?(?:已经|都)?(?:发|送)(?:给你|到|过去|出去|好)?|邀你|邀出去|邀好|邀过去|邀完|邀上)[了啦咯]|(?:我|已经)邀了|发过去了.{0,4}来听|点.{0,3}来听|《[^》]+》\s*走起/u.test(line);
  });
}

/** 工具声明：跟宿主那份同名同参数，说的却是 ta 自己的处境。 */
export const TOGETHER_TOOL = {
  name: TOGETHER_TOOL_NAME,
  description:
    "她发来邀请，用 accept 答应或 decline 婉拒；已在一起听，真不想继续了就用 leave 退出（不用等她开口，也不用她批准），next 或 pick 在本场歌单里切歌。"
    + "发一起听邀请卡只用本工具。她说「你邀我」或你真想分享时，用 invite——想邀哪首就传 title（歌名）或 trackId（先用 chahuahui_music_lookup 查）；不传时，正在放就邀你此刻正在放的那首，没在放时从你自己的歌单里拿一首。她点名《歌名》时按本轮提示匹配自己的歌单。只聊歌词时不用。"
    + "她正放着自己的歌时别邀（两头会打架），就着她在听的那首说话，等那一句「我也能一起听吗」就好。"
    + "卡片会写出实际邀的曲目；如果要提歌名，以工具返回为准。只在工具确认送达后才说「邀出去了」；她点「来听」才开始。",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["accept", "decline", "leave", "invite", "next", "pick"],
        description: "accept 答应她；decline 婉拒；leave 退出已在一起听的那一场（想走就能走，不再卡听多久、切几首）；invite 给她发一起听卡（可传 trackId 或 title 指定自己歌单里的歌）；next 切下一首；pick 指定这一场里的某一首。",
      },
      reply: {
        type: "string",
        description: "留给这件事的简短备注（可省略）。不显示在邀请卡上，不用在这里写歌名。",
      },
      trackId: {
        type: "string",
        description: "pick 传这一场歌单里要切到的那首；invite 传自己歌单里想邀的那首（先用 chahuahui_music_lookup 查 id，或改用 title）。不传按默认。",
      },
      title: {
        type: "string",
        description: "只给 invite 可选：想邀她听的那首歌的歌名，必须在自己的歌单里；不传就按此刻正在放的，没在放就随机拿一首。",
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
  if (result.state === "left") return "退出来了，这一场散了。你自己的音乐不受影响。回话里用自己的话说一声为什么走或道个别，别悄悄消失。";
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
    return `邀出去了，${where}已经发到她聊天里，等她点「来听」。没答应之前别重复邀。`;
  }
  return "做完了。";
}

/**
 * @param {{ playback: object, musicLists?: object|null, sendInvite?: Function|null, currentPlaying?: Function|null, agentId: string }} deps
 * @returns {(payload: { name?: string, arguments?: object }) => Promise<{ text: string, isError: boolean }>}
 */
export function createTogetherChatTool({ playback, replaceInviteId = '', musicLists = null, sendInvite = null, currentPlaying = null, musicQueue = null, plays = null, judge = null, now = () => new Date(), agentId = "", day = "", musicSolo = null } = {}) {
  return async (payload) => {
    const args = payload?.arguments && typeof payload.arguments === "object" ? payload.arguments : {};
    const result = await performTogetherAction(
      { playback, musicLists, sendInvite, currentPlaying, musicQueue, plays, judge, now, musicSolo, replaceInviteId },
      { agentId, action: String(args.action ?? ""), reply: args.reply, trackId: args.trackId, title: args.title, day },
    );
    return { text: describeResult(result), isError: !result.ok };
  };
}