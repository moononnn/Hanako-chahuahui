/**
 * lib/listen-together-core.js — 「一起听」的动作本体（2026-12-03）。
 *
 * 为什么单独抽出来：这一件事有两个入口。
 *
 *   ① 宿主工具 `chahuahui_listen_together`（ctx.tools.register）：给宿主那边的助手用；
 *   ② 聊天内的工具（同一套动作，走 App 自己的对话循环）：茶话会里的伙伴说话走的是
 *      App 自己的模型调用，只带 chatTools 里的那几个工具，宿主注册的工具它根本看不见。
 *
 * 以前只有 ①，结果她点了邀请，那边的伙伴嘴上说「走嘛我跟着听」，状态一动不动——
 * 它压根没拿到这个工具。现在两条口都走这一份，规则只有一处，不会再分叉。
 *
 * 纪律不变：只改「一起听」这一件事的状态。不替她放歌、不替她切歌，
 * 也不替 ta 说话——reply 只是留在这件事上的备注，不会自动变成聊天内容。
 */
export const TOGETHER_ACTIONS = ["accept", "decline", "leave", "invite"];

/** 备注只留一句话，去掉控制字符，长度封顶。 */
export function cleanTogetherReply(value) {
  return String(value ?? "").replace(/[\u0000-\u001F\u007F]/gu, " ").trim().slice(0, 200);
}

/**
 * 执行一个「一起听」动作。
 *
 * @returns {Promise<{ok: true, [key: string]: unknown} | {ok: false, error: string}>}
 */
export async function performTogetherAction(
  { playback, musicLists = null, sendInvite = null } = {},
  { agentId = "", action = "", reply = "", trackId = "" } = {},
) {
  const who = String(agentId ?? "").trim();
  const what = String(action ?? "").trim();
  const note = cleanTogetherReply(reply);
  const wanted = String(trackId ?? "").trim().slice(0, 32);

  if (!TOGETHER_ACTIONS.includes(what)) return { ok: false, error: "action 只能是 accept、decline、leave 或 invite" };
  if (!who) return { ok: false, error: "认不出你是哪位伙伴" };
  if (!playback || typeof playback.get !== "function") return { ok: false, error: "播放状态这会儿读不到" };

  const current = playback.get();
  const together = current?.together;

  /**
   * 主动邀她。
   *
   * 歌必须来自自己那份歌单：ta 没有歌单就先别邀，空手邀过去她点了也没有东西放。
   * 这一场只记状态和「放哪首」，队列等她答应了才换——她可能正在听别的，不该被打断。
   */
  if (what === "invite") {
    const lists = musicLists && typeof musicLists.of === "function" ? musicLists.of(who) : [];
    const list = (Array.isArray(lists) ? lists : []).find((one) => Array.isArray(one.tracks) && one.tracks.length) ?? null;
    if (!list) return { ok: false, error: "你手上还没有自己的歌单，这会儿邀过去她点开也没东西放；先别邀。" };
    const track = (wanted && list.tracks.find((one) => one.id === wanted)) || list.tracks[0];
    if (!track) return { ok: false, error: "这个歌单里没有能放的歌" };

    if (together && together.agentId === who && together.state === "invited") {
      return { ok: false, error: "你已经邀过一次了，正在等她回话，别重复发。" };
    }
    if (together && together.agentId === who && together.state === "joined") {
      return { ok: false, error: "你们已经在一起听了。想换个听法，先把这一场结束再来。" };
    }

    const next = playback.set({
      together: {
        agentId: who,
        state: "invited",
        since: new Date().toISOString(),
        reply: note,
        by: "partner",
        listId: list.id,
        trackId: track.id,
      },
    });

    let delivered = false;
    if (typeof sendInvite === "function") {
      try {
        delivered = await sendInvite({
          agentId: who,
          listId: list.id,
          listName: list.name,
          track,
          note,
        }) !== false;
      } catch {
        delivered = false;
      }
    }

    return {
      ok: true,
      state: "invited",
      to: "her",
      listId: list.id,
      listName: list.name,
      track: { id: track.id, title: track.title, artists: track.artists },
      delivered,
      together: next.together,
    };
  }

  if (!together || together.agentId !== who) {
    return { ok: false, error: "这会儿没有给你的邀请，或者你不是这件事里的人" };
  }

  if (what === "leave") {
    if (together.state !== "joined") return { ok: false, error: "你们现在没有在一起听，不用退出" };
    const next = playback.set({ together: { ...together, state: "declined", reply: note } });
    return { ok: true, state: "left", together: next.together };
  }

  // accept / decline 只答她那一边发起的邀请。ta 自己邀的那场，回话的是她。
  if (together.by !== "user") {
    return { ok: false, error: "这一场是你邀的她，等她在那边回你，不用自己答" };
  }
  if (together.state !== "invited") {
    return { ok: false, error: together.state === "joined" ? "已经在一起听了" : "这条邀请已经回过了" };
  }

  const state = what === "accept" ? "joined" : "declined";
  const next = playback.set({ together: { ...together, state, reply: note } });
  return { ok: true, state, together: next.together };
}