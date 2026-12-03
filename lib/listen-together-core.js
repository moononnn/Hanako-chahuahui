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
export const TOGETHER_ACTIONS = ["accept", "decline", "leave", "invite", "next", "pick"];

/** 切歌的节制（2026-12-03）：她说直接切，不用问过她，但一首歌刚放几秒就被切走那不叫有主见。 */
export const CUT_MIN_PROGRESS = 90;
/** 一场里最多连切几首。再往后它会一路跳到尾，得让歌活一会儿。 */
export const CUT_MAX_PER_SESSION = 3;
/** 退场的门槛：这场听够这么久，或者切过三首，才准走。 */
export const LEAVE_MIN_MINUTES = 15;
/** 同一首今天放到第四遍，谁都该烦了。 */
export const LEAVE_REPEAT_LIMIT = 4;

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
  { playback, musicLists = null, sendInvite = null, musicQueue = null, plays = null, judge = null, now = () => new Date() } = {},
  { agentId = "", action = "", reply = "", trackId = "", day = "" } = {},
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

  /*
   * 切歌（2026-12-03）：她定的规矩是双方都有权切，切别人的歌单也是从那份歌单里挑下一首，
   * 不跳到自己的。所以这里只在「这一场的那份歌单」里动，不越界。
   */
  if (what === "next" || what === "pick") {
    if (together.state !== "joined") return { ok: false, error: "你们现在没在一起听，没得切" };
    if (!musicQueue || typeof musicQueue.get !== "function") return { ok: false, error: "这边拿不到播放队列，先别切" };
    const queue = musicQueue.get();
    const current = queue?.current ?? queue?.tracks?.[queue.index] ?? null;
    if (!current) return { ok: false, error: "队列是空的，没什么可切" };
    /*
     * 找这一场那份歌单。together.listId 平时就有，但她是单曲直放（搜索结果里直接听）时
     * 队列的 source 是空的，这时候会变成空串；那就退回队列自己的来源，两边都空就只能如实说切不了。
     */
    const listId = String(together.listId || queue?.source?.listId || "");
    const list = listId && musicLists && typeof musicLists.get === "function"
      ? musicLists.get(listId) : null;

    const cuts = Math.max(0, Number(together.cuts) || 0);
    if (cuts >= CUT_MAX_PER_SESSION) {
      return { ok: false, error: `这一场你已经切了 ${cuts} 首，先让这一首好好放会儿` };
    }

    // 一看就是那种改编舞曲的，允许开头就切；其余的先放够一分钟再说。
    let dirty = false;
    try {
      const judged = judge && typeof judge.byTitle === "function" ? judge.byTitle(current) : null;
      dirty = judged?.verdict === "dirty";
    } catch { dirty = false; }
    const progress = Number(playback.get()?.progress) || 0;
    if (!dirty && progress < CUT_MIN_PROGRESS) {
      return { ok: false, error: `这首才放了 ${Math.round(progress)} 秒，再听一会儿；如果真的不对味，就直说难听，不用急着切` };
    }

    // 选下一首：队列里有多首就在队列里走；只剩一首就从歌单重建。
    const tracks = Array.isArray(queue.tracks) ? queue.tracks : [];
    let nextTrack = null;
    if (what === "pick") {
      nextTrack = tracks.find((one) => one.id === wanted)
        ?? (list?.tracks ?? []).find((one) => one.id === wanted)
        ?? null;
      if (!nextTrack) return { ok: false, error: "这一场里没这首，没法切" };
      if (nextTrack.id === current.id) return { ok: false, error: "现在放的就是这首" };
    } else if (tracks.length > 1) {
      const at = tracks.findIndex((one) => one.id === current.id);
      nextTrack = tracks[((at < 0 ? 0 : at) + 1) % tracks.length] ?? null;
    } else if (list?.tracks?.length > 1) {
      const at = list.tracks.findIndex((one) => one.id === current.id);
      nextTrack = list.tracks[((at < 0 ? 0 : at) + 1) % list.tracks.length] ?? null;
    }
    if (!nextTrack) return { ok: false, error: "这场只有这一首，后面没东西可切；想换得等她先放点别的" };

    const nextQueue = tracks.some((one) => one.id === nextTrack.id)
      ? musicQueue.setIndex(tracks.findIndex((one) => one.id === nextTrack.id))
      : musicQueue.fromList(list, nextTrack.id);
    if (!nextQueue) return { ok: false, error: "切不过去，队列没更新成功" };

    const stamp = new Date(now()).toISOString();
    const seq = Number(playback.get()?.steer?.seq) || 0;
    const next = playback.set({
      listId: String(nextQueue.source?.listId ?? together.listId ?? ""),
      index: Number(nextQueue.index) || 0,
      trackId: nextTrack.id,
      progress: 0,
      lyricsLine: "",
      lyricsAt: 0,
      together: { ...together, cuts: cuts + 1, trackId: nextTrack.id, listId: String(nextQueue.source?.listId ?? together.listId ?? "") },
      // 交个底给面板：这首是 ta 换的，不是它自己掉线了。
      steer: { seq: seq + 1, by: "partner", trackId: nextTrack.id, at: stamp, reason: note },
    });

    return {
      ok: true,
      state: "skipped",
      from: { id: current.id, title: current.title },
      track: { id: nextTrack.id, title: nextTrack.title, artists: nextTrack.artists },
      immediate: dirty,
      together: next.together,
    };
  }

  if (what === "leave") {
    if (together.state !== "joined") return { ok: false, error: "你们现在没有在一起听，不用退出" };
    /*
     * 退场得有门槛（2026-12-03 她定的）。不然模型会把它演成「动不动就走」，那不是脾气，是廉价。
     * 三条依据都是账面能查的：切过三首、这首今天已经第四遍、这场听够十五分钟。
     */
    const cuts = Math.max(0, Number(together.cuts) || 0);
    const repeats = plays && typeof plays.countOf === "function" ? plays.countOf(together.trackId, day) : 0;
    const minutes = together.since ? (now() - new Date(together.since)) / 60000 : 0;
    const allowed = cuts >= CUT_MAX_PER_SESSION
      || repeats >= LEAVE_REPEAT_LIMIT
      || minutes >= LEAVE_MIN_MINUTES;
    if (!allowed) {
      return {
        ok: false,
        error: `这会儿还不能走：才听了 ${Math.round(minutes)} 分钟，这首今天第 ${repeats || 1} 遍，也一首都没切过。想说话就说话，真不爱听就切，别直接散场`,
      };
    }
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