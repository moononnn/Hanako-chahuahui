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
import { restoreSoloQueue, queueIsSessionQueue } from "./music-solo.js";
import { promisedTrack } from "./call-actions.js";

export const TOGETHER_ACTIONS = ["accept", "decline", "leave", "invite", "ask", "next", "pick"];

/** 邀出去多久没回音就算过期（与 together-invite 的账本同口径）。 */
export const TOGETHER_INVITE_TTL_MS = 15 * 60 * 1000;

/** 每条邀请一个稳定身份：state 与消息用同一个 token；旧数据退回 since。 */
export function togetherInviteId(together) {
  return String(together?.inviteId ?? together?.since ?? "");
}

/** 新邀请的身份。测试里可以不关心具体值，只要稳定且唯一。 */
export function makeTogetherInviteId(now = new Date()) {
  return `${new Date(now).getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 只对 invited / asked 生效：过期了就算这一场过去了。 */
export function isTogetherInviteExpired(together, { now = () => new Date(), ttlMs = TOGETHER_INVITE_TTL_MS } = {}) {
  if (!together || (together.state !== "invited" && together.state !== "asked")) return false;
  const since = Date.parse(together.since ?? "") || 0;
  if (!since) return true;
  const nowMs = new Date(typeof now === "function" ? now() : now).getTime();
  return nowMs - since >= ttlMs;
}

/** 这一场现在是不是还占着（等回话或已经在听）。 */
export function isTogetherActive(together) {
  return Boolean(together && (together.state === "invited" || together.state === "joined"));
}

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
  { playback, musicLists = null, sendInvite = null, musicQueue = null, plays = null, judge = null, now = () => new Date(),
    currentPlaying = null, ttlMs = TOGETHER_INVITE_TTL_MS, musicSolo = null, replaceInviteId = "", rng = Math.random } = {},
  { agentId = "", action = "", reply = "", trackId = "", title = "", day = "" } = {},
) {
  const who = String(agentId ?? "").trim();
  const what = String(action ?? "").trim();
  const note = cleanTogetherReply(reply);
  const wanted = String(trackId ?? "").trim().slice(0, 32);
  const wantedTitle = String(title ?? "").trim().replace(/^《|》$/gu, "").trim().slice(0, 120);

  if (!TOGETHER_ACTIONS.includes(what)) return { ok: false, error: "action 只能是 accept、decline、leave、invite、ask、next 或 pick" };
  if (!who) return { ok: false, error: "认不出你是哪位伙伴" };
  if (!playback || typeof playback.get !== "function") return { ok: false, error: "播放状态这会儿读不到" };

  const current = playback.get();
  let together = current?.together;

  /**
   * 主动邀她。
   *
   * 她可以指定一首（trackId 或 title，只认自己歌单里的）：想邀哪首就真的邀那首，
   * 指定了但歌单里找不到就如实报错，不拿正在放的顶替。
   * 没指定时：正在放歌就邀「此刻自己正在放的那首」；没在放也能邀（2026-12-15 她定的：
   * 邀请没必要非得要求伙伴在听歌状态），从自己的歌单里拿一首，不碰她的歌单。
   * 这一场只记状态和「放哪首」，队列等她答应了才换——她可能正在听别的，不该被打断。
   */
  if (what === "invite") {
    // 过期邀请先作掉（不管是不是这位伙伴的），别让它挡着新一轮。
    if (together && together.state === "invited" && isTogetherInviteExpired(together, { now, ttlMs })) {
      together = playback.set({ together: { ...together, state: "declined", reply: "" } }).together;
    }
    // 挂着一句「我也能一起听吗」还没回话：别又发一场，覆盖掉它（2026-12-14 晚）。
    if (together && together.state === "asked") {
      return { ok: false, error: "你刚问过她「我也能一起听吗」，等她回话；先别再发一场邀请" };
    }
    // 她正在放歌时别邀她听自己的（2026-12-14）：两头同时放会打架，那是「问一句能不能一起听」的场景。
    const herNow = current;
    const herReported = Date.parse(String(herNow?.updatedAt ?? ""));
    const herPlayingFresh = herNow?.playing === true && Number.isFinite(herReported)
      && new Date(typeof now === "function" ? now() : now).getTime() - herReported <= 20 * 60_000;
    if (herPlayingFresh) {
      return { ok: false, error: "她正放着自己的歌呢，这会儿别邀她听你的（两头会打架）；就着她在听的那首说话就好" };
    }
    // 全局只有一场：别人正占着就先把那一局结束，不悄悄顶掉。
    if (isTogetherActive(together) && together.agentId !== who) {
      return { ok: false, error: "已经和别人在一起听（或等回话），先把那一局结束再邀。" };
    }

    const playing = typeof currentPlaying === "function" ? currentPlaying(who) : null;
    const ownLists = musicLists && typeof musicLists.of === "function" ? musicLists.of(who) : [];
    const ownPool = (Array.isArray(ownLists) ? ownLists : [])
      .flatMap((list) => (list?.tracks ?? []).filter((one) => one?.id)
        .map((one) => ({ track: one, listId: String(list.id ?? ""), listName: String(list.name ?? "") })));
    let picked = null;
    if (wanted) {
      picked = ownPool.find((entry) => String(entry.track.id) === wanted) ?? null;
      if (!picked) return { ok: false, error: "想邀的那首不在自己的歌单里，没发邀请。" };
    } else if (wantedTitle) {
      const matched = promisedTrack(wantedTitle, null, Array.isArray(ownLists) ? ownLists : []);
      if (!matched) return { ok: false, error: `自己的歌单里没能唯一确定想邀的《${wantedTitle}》，没发邀请。` };
      picked = { track: matched.track, listId: String(matched.listId ?? ""), listName: String(matched.listName ?? "") };
    }
    if (!picked && playing?.track?.id) picked = playing;
    if (!picked && ownPool.length) {
      const at = Math.min(ownPool.length - 1, Math.max(0, Math.floor((Number(rng()) || 0) * ownPool.length)));
      picked = ownPool[at];
    }
    const track = picked?.track ?? null;
    if (!track?.id) return { ok: false, error: "你这会儿没在放歌，歌单里也没有能邀的曲子；先放一首再邀。" };
    const listId = String(picked?.listId ?? "");
    const listName = String(picked?.listName ?? "");

    // 只允许业务层用本轮看到的旧邀请换新卡。模型参数无此权限，新卡没送达仍回滚到旧卡。
    const replacing = replaceInviteId && together?.by === 'partner' && together.state === 'invited'
      && together.agentId === who && togetherInviteId(together) === replaceInviteId;
    if (replaceInviteId && !replacing) return { ok: false, error: '刚才那条邀请已经变化了，不能再替换。' };
    if (!replacing && together && together.agentId === who && together.state === "invited") {
      return { ok: false, error: "你已经邀过一次了，正在等她回话，别重复发。" };
    }
    if (together && together.agentId === who && together.state === "joined") {
      return { ok: false, error: "你们已经在一起听了。想换个听法，先把这一场结束再来。" };
    }

    const inviteId = makeTogetherInviteId(new Date(now()));
    const next = playback.set({
      together: {
        agentId: who,
        state: "invited",
        since: new Date().toISOString(),
        reply: note,
        by: "partner",
        listId,
        trackId: String(track.id),
        inviteId,
      },
    });

    let delivered = false;
    if (typeof sendInvite === "function") {
      try {
        delivered = await sendInvite({
          agentId: who,
          listId,
          listName,
          track,
          note,
          inviteId,
        }) !== false;
      } catch {
        delivered = false;
      }
    }

    if (!delivered) {
      // 等待投递时可能已经换场或被回应，只撤销自己仍在等待的这一条。
      const live = playback.get()?.together;
      if (live?.state === 'invited' && live.by === 'partner' && live.agentId === who && live.inviteId === inviteId) {
        playback.set({ together: together ?? null });
      }
      return { ok: false, delivered: false, inviteId, error: '这次没发出去，邀请卡没发进聊天。稍后可以再试。' };
    }
    return {
      ok: true,
      state: "invited",
      to: "her",
      listId,
      listName,
      track: { id: track.id, title: track.title, artists: track.artists },
      inviteId,
      delivered,
      together: next.together,
    };
  }

  /**
   * 请求加入她正在放的那首（2026-12-14）。
   *
   * 来处：她放歌的时候最想有人一起听，但这时候 ta 不能把她自己的歌推过去——
   * 两头同时放会打架，也不礼貌。所以这里只递一句「我也能一起听吗」，
   * 她点了才算进来；队列、播放全不动，她接不接受都不扰她。
   */
  if (what === "ask") {
    // 过期邀请先作掉，别让它挡路。
    if (together && together.state === "invited" && isTogetherInviteExpired(together, { now, ttlMs })) {
      together = playback.set({ together: { ...together, state: "declined", reply: "" } }).together;
    }
    // asked 也有寿命（2026-12-14 晚）：她一直不回话，不能永远挡着下一轮。
    if (together && together.state === "asked" && isTogetherInviteExpired(together, { now, ttlMs })) {
      together = playback.set({ together: { ...together, state: "declined", reply: "" } }).together;
    }
    if (isTogetherActive(together) || together?.state === "asked") {
      return { ok: false, error: "已经有一场在等回话或已经在听，别再加一场" };
    }
    const her = current;
    const herTrack = String(her?.trackId ?? "");
    // 跟 herListeningNow 同一个口径：播放器每五秒上报一次，二十分钟没动静就是停了/App 关了。
    const reportedAt = Date.parse(String(her?.updatedAt ?? ""));
    const fresh = Number.isFinite(reportedAt) && new Date(now()).getTime() - reportedAt <= 20 * 60_000;
    if (!fresh || her?.playing !== true || !herTrack) {
      return { ok: false, error: "她这会儿没在放歌，没法一起听" };
    }
    const queueNow = musicQueue && typeof musicQueue.get === "function" ? musicQueue.get() : null;
    const currentId = String(queueNow?.current?.id ?? "");
    if (currentId && currentId !== herTrack) {
      return { ok: false, error: "她那边放的那首跟队列对不上，先别加" };
    }
    const inviteId = makeTogetherInviteId(new Date(now()));
    const next = playback.set({
      together: {
        agentId: who,
        state: "asked",
        since: new Date().toISOString(),
        reply: note,
        by: "partner",
        listId: String(queueNow?.source?.listId ?? ""),
        trackId: herTrack,
        inviteId,
        // 这一场是从「我也能一起听吗」来的：队列本来就是她的，散场时不许当 session 队列还回去。
        fromAsk: true,
      },
    });
    const track = queueNow?.current ?? null;
    return {
      ok: true,
      state: "asked",
      to: "her",
      track: { id: herTrack, title: String(track?.title ?? ""), artists: String(track?.artists ?? "") },
      inviteId,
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
    /*
     * ta 发起的一场（2026-12-05）：队列还是 ta 那一份时，散场把是她自己的还回去。
     * 她发起的一场、或她中途切回自己的歌，都不动；没有快照可还时，还回去只清掉 ta 的队列。
     */
    const queueNow = musicQueue && typeof musicQueue.get === "function" ? musicQueue.get() : null;
    const restored = together.by === "partner" && !together.fromAsk && queueIsSessionQueue(queueNow, together)
      ? restoreSoloQueue({ musicQueue, musicPlayback: playback, solo: musicSolo })
      : null;
    return {
      ok: true,
      state: "left",
      together: next.together,
      ...(restored ? { queue: restored.queue, playback: restored.playback, restored: restored.restored } : {}),
    };
  }

  // accept / decline 只答她那一边发起的邀请。ta 自己邀的那场，回话的是她。
  if (together.by !== "user") {
    return { ok: false, error: "这一场是你邀的她，等她在那边回你，不用自己答" };
  }
  // 过期邀请不接受，也不许复活（哪怕还是同一首）。
  if (isTogetherInviteExpired(together, { now, ttlMs })) {
    playback.set({ together: { ...together, state: "declined", reply: "" } });
    return { ok: false, error: "这条邀请已经过去了" };
  }
  if (together.state !== "invited") {
    return { ok: false, error: together.state === "joined" ? "已经在一起听了" : "这条邀请已经回过了" };
  }
  // 接受要放的就是当初冻结的那首：找不到就不落 joined，如实说接不了。
  if (what === "accept") {
    const trackId = String(together.trackId ?? "");
    if (!trackId) return { ok: false, error: "这条邀请没记下是哪首歌，接不了" };
    const listId = String(together.listId ?? "");
    if (listId) {
      const list = musicLists && typeof musicLists.get === "function" ? musicLists.get(listId) : null;
      const hit = list?.tracks?.find((one) => String(one.id) === trackId) ?? null;
      if (!hit) return { ok: false, error: "当初邀的那首已经找不到了，没法接着听" };
    }
  }

  const state = what === "accept" ? "joined" : "declined";
  const next = playback.set({ together: { ...together, state, reply: note } });
  return { ok: true, state, trackId: String(together.trackId ?? ""), together: next.together };
}
