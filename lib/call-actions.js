// 仅解释当前伙伴的通话回复，未说出口的控制标记不进语音、字幕和记录。
const marker = /\[\[(END_CALL|INVITE_AFTER_CALL|CANCEL_INVITE)\]\]/gu;
const suffix = /(?:\[\[(?:END_CALL|INVITE_AFTER_CALL|CANCEL_INVITE)\]\][\s。.!！~～]*)+$/u;

export function readCallAction(raw) {
  const line = String(raw ?? '').trim();
  const tail = line.match(suffix)?.[0] ?? '';
  const text = line.slice(0, line.length - tail.length).replace(marker, '').trim();
  // 省略协议时只接受独立的第一人称告别句，不拿对方的话、问题或转述触发。
  const farewell = /^(?:(?:好[啦的啊呀嘞]?|要得|行[啊吧]?|嗯嗯?|拜拜|回见|那)[\s，,。！!~～]*)*(?:那)?(?:我(?:就)?)?先?挂(?:断)?(?:电话)?(?:了|啦|咯)(?:哈|哦|啊|噢|嘛|呀|哟)?(?:$|[\s，,。！!~～])/u;
  return {
    text,
    hangup: tail.includes('[[END_CALL]]') || (farewell.test(text) && !/会不会|要不要|[?？]|开玩笑|先不挂|等等|不挂了/u.test(text)),
    invite: tail.includes('[[INVITE_AFTER_CALL]]'),
    cancel: tail.includes('[[CANCEL_INVITE]]'),
  };
}

export function withdrawsInvite(text) {
  return /算了|不听了|取消|别(?:再)?(?:发|邀)|不(?:用|要|必)(?:再)?(?:发|邀)|改天再听|下次再听|^不用了[。！!，,\s]*$/u.test(text);
}

export function nextInvite(previous, user, action) {
  const { text, invite, cancel } = action;
  if (cancel || withdrawsInvite(user) || /不邀了|不发了|改天再邀|明天再邀/u.test(text)) return null;
  const music = /听歌|一起听|合听|听这首|听首歌|听一下|放歌|放一首|放首歌|一首歌|歌单|音乐|歌曲|歌名|《[^》]+》/u;
  const named = requestedSong(user);
  const asked = (named || music.test(user)) && /邀(?:请)?我|你.{0,6}邀|发.{0,4}卡|发.{0,6}邀请|挂.{0,6}邀请/u.test(user) &&
    !/我(?:来|给你)?邀(?:请)?你|为什么|怎么邀|之前|昨天/u.test(user);
  const agreed = /^(?:好[呀的啊嘞]?|要得|行啊?|可以|没问题|我这就去点)(?:$|[\s，,。！!~～])/u.test(text);
  const promise = /我.{0,8}(?:邀(?:请)?你|给你发邀请)|挂(?:了|断|完).{0,6}(?:邀你|邀请你|发邀请)/u.test(text);
  const deferred = /明天|改天|下次|过几天|下周|晚点再/u;
  if (deferred.test(user) || deferred.test(text)) return /邀|一起听|听歌/u.test(user + text) ? null : previous;
  if (/你(?:来|给我)?发邀请|你来邀|不想听|不想邀|没答应/u.test(text)) return null;
  // 约定必须先来自她在这通电话里提过听歌、邀歌；模型在无关闲聊里
  // 自己加出来一个 [[INVITE_AFTER_CALL]] 不算（2026-12-16 现场：整通电话没聊歌，挂断却发了 Fix You）。
  if (!asked) return previous;
  if (!invite && (!(agreed || (promise && music.test(user + text))) ||
      /[？?]|不想|不行|不方便|如果|要是/u.test(text))) return previous;
  const title = named || text.match(/《([^》]+)》/u)?.[1] || previous?.title || '';
  return { title: title.trim() };
}

/**
 * 电话里递一句「此刻的真实处境」，让 ta 分得清正在通电话、也分得清是谁打来的。
 * 2026-12-16 现场：ta 自己打过去的电话，接通后却把她的「给我打电话」当成新请求，
 * 回了一句「要得，打过来，我接」；后面还说是她让打的。方向写清楚，不许再反。
 */
export function callSceneNote({ partnerName = "我", userName = "对方", initiatedBy = "user", note = "" } = {}) {
  const fromPartner = initiatedBy === "partner";
  const origin = fromPartner
    ? `这通电话是你（${partnerName}）打给${userName}的，她接了。`
    : `这通电话是${userName}打给你（${partnerName}）的，你接了。`;
  const lines = [
    `【电话里】你是${partnerName}，正跟${userName}打电话，她刚说完，直接接话。`,
    `这通已经接通了，你们此刻就在电话里，不是在聊天窗口，也不是正要拨号。${origin}`,
  ];
  const heard = String(note ?? "").trim();
  if (fromPartner && heard) lines.push(`你拨这通电话时留的话是：「${heard.slice(0, 80)}」。`);
  lines.push("谁打的这通电话一定记清，别把主动方说反。她若说「给我打电话」「打过来」「打给我」之类，是在说这通电话，顺着她的话回，别喊她再打一通。");
  return lines.join("\n");
}

export function requestedSong(input) {
  const text = String(input ?? '');
  const quoted = text.match(/《([^》]+)》/u)?.[1];
  if (quoted) return quoted.trim();
  const raw = text.match(/邀(?:请)?我(?:一起)?听(?:一下|一首)?\s*([^，。！？,!?\n/]+)/u)?.[1] ?? '';
  const title = raw.trim().replace(/(?:好不好|可以吗|吧|嘛|吗|啦|呀|哈|啊|哦|[~～])+$/u, '').trim();
  return /^(?:歌|音乐|首歌|这首歌?|那首歌?|一次|一下|两首歌?)$/u.test(title) ? '' : title;
}

const normalized = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();
function songName(value) {
  return normalized(value)
    .replace(/^[【[(]\s*(?:official\s*)?(?:music video|mv|官方\s*mv|官方音乐录像带|官方版|lyrics? video)\s*[】\])]/iu, '')
    .replace(/\s+[-–—]\s+.+$/u, '').trim();
}

// 完整标题优先，再比较移除视频标注与歌手后缀的歌名。不做子串猜测。
export function promisedTrack(title, playing, lists) {
  if (!title) return playing;
  const exact = new Map(), short = new Map();
  const wanted = normalized(title);
  for (const list of lists ?? []) {
    for (const track of list.tracks ?? []) {
      if (!track.id) continue;
      const row = { track, listId: list.id, listName: list.name };
      if (normalized(track.title) === wanted) exact.set(String(track.id), row);
      else if (songName(track.title) === wanted) short.set(String(track.id), row);
    }
  }
  const hits = exact.size ? exact : short;
  return hits.size === 1 ? hits.values().next().value : null;
}
