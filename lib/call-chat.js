/**
 * lib/call-chat.js — 聊天里那个「给我打个电话」（2026-12-14）。
 *
 * 来电原来只有一个来源：后台巡检里 ta 自己想起来打。她在这边开口要，
 * 聊天这一轮手上没有任何能拨号的东西，于是只能嘴上应一句「好，打给你」，
 * 屏幕上一声不响——跟一起听当年一模一样，那个坑的注释还留在
 * listen-together-chat.js 顶上。
 *
 * 这里只管两件事：把「她开口要」翻成一次真的拨号，把结果说成人话。
 * 该不该拨的尺子放在 decideManualCall 里，纯函数，好测。
 *
 * 几条是她拍过板的（2026-12-14）：
 *   · 她开口要的电话不吃后台那套限流（一天 2 通、一周 7 通、隔 3 小时）——
 *     池子是防 ta 自己烦她的，不是防她的；
 *   · 但它仍有权不打：真不想才不打，不许拿「你可能在忙」当借口推脱；
 *   · 轻的三道留着：已经有一通挂着、来电关着、刚被她挂断半小时内。
 */

/** 刚被她挂断，这么久之内不硬拨。 */
export const MANUAL_CALL_COOLDOWN_MS = 30 * 60 * 1000;

export const CALL_TOOL_NAME = "chahuahui_call";

/**
 * 工具声明。
 *
 * 「别嘴上说打却不调」这句是必需的：不给这句，它会用一句体贴话替代拨号，
 * 她那边等半天没有铃响，比直说打不了还难受。
 *
 * 也把「什么时候别用」写死：这个口子只给「她要你打」和「她刚明确同意了」，
 * 它自己忽然想听声音不走这里——那条路是后台巡检，有自己的概率、关系门槛和
 * 拒接降温。不然自主来电就被这个口子架空了。
 */
export const CALL_TOOL = {
  name: CALL_TOOL_NAME,
  description:
    "给她打电话。拨出去她那边会响铃、浮出来电条，她接了才算通。"
    + "她说想听你说话、让你打电话过来，或者问你「要不要打给我」并且她已经答应了，就用它，别只在嘴上应一句就算了。"
    + "note 是响着时想让她看到的那一句，短，像真的在电话那头开口；不写她的名字和私事。"
    + "你自己忽然想打不用它，那不是这个口子的事；同时间只能有一通挂着。"
    + "她关着来电、或者刚挂掉一通时打不出去，那一刻就如实说，不要假装拨过了。",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["invite"],
        description: "invite 拨给她。不想打就别调这个工具，正常说话即可。",
      },
      note: {
        type: "string",
        description: "拨出去时想说的那一句，二十字以内；短句，不要旁白和动作描写。",
      },
    },
    required: ["action"],
    additionalProperties: false,
  },
};

/**
 * 此刻能不能替她拨出去。
 *
 * @param {object} input
 * @param {boolean} input.enabled  设置里「允许伙伴打电话过来」开着没有（全局总闸）
 * @param {boolean} input.partnerEnabled 这一位自己的开关（默认开，关掉就是单独掐掉 ta）
 * @param {boolean} input.pending  已经有一通挂在她屏幕上
 * @param {object}  input.agent    这一位的来电账 { lastAt, lastResult }
 * @param {Date}    input.now
 * @returns {{ok: boolean, reason: string}}
 */
export function decideManualCall({ enabled = false, partnerEnabled = true, pending = false, agent = {}, now = new Date() } = {}) {
  if (enabled !== true) return { ok: false, reason: "off" };
  if (partnerEnabled === false) return { ok: false, reason: "partner-off" };
  if (pending) return { ok: false, reason: "pending" };
  const last = Date.parse(String(agent?.lastAt ?? ""));
  if (agent?.lastResult === "rejected" && Number.isFinite(last)
    && new Date(now).getTime() - last < MANUAL_CALL_COOLDOWN_MS) {
    return { ok: false, reason: "just-rejected" };
  }
  return { ok: true, reason: "ok" };
}

/** 拨号结果说成一句模型能直接用的话：不许它把没拨的说成拨了。 */
export function describeManualCall(result = {}) {
  if (result.ok) {
    return "拨出去了，她那边的铃正在响。接起来才算通，别当成已经说上话了——先把这轮的话说完，等她接。";
  }
  switch (result.reason) {
    case "off":
      return "打不出去：她把「允许伙伴打电话过来」关着了。别应下来，也别假装拨过，如实跟她提一句这个开关关了。";
    case "partner-off":
      return "打不出去：她把你这一位的电话单独关着了（别的伙伴不受影响）。别应下来，也别假装拨过，如实说一句就好。";
    case "pending":
      return "打不出去：已经有一通挂在她屏幕上了，等她接或者挂断之前别再拨第二通。";
    case "just-rejected":
      return "打不出去：她刚把一通来电挂掉，这会儿别硬拨。过一阵你再说，或者就在这儿说话。";
    default:
      return "这通没拨出去。别跟她保证打过了，也别提一串技术原因，就说这回没接通。";
  }
}

/**
 * @param {{ place: (input: { note?: string }) => Promise<{ ok: boolean, reason?: string }> }} deps
 * @returns {(payload: { arguments?: object }) => Promise<{ text: string, isError: boolean }>}
 */
export function createCallChatTool({ place } = {}) {
  return async (payload) => {
    const args = payload?.arguments && typeof payload.arguments === "object" ? payload.arguments : {};
    const note = String(args.note ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 60);
    const result = await place({ note });
    return { text: describeManualCall(result), isError: !result?.ok };
  };
}
