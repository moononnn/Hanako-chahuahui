/**
 * 今日穿搭：一天一套，跨天作废。
 *
 * 这里只管两件事：那份「今天穿的是什么」的状态怎么读、以及给模型的话怎么说。
 * 生图本身仍然走 prepareChatImage 那一条，不新开通道、不另算额度。
 *
 * 为什么要有这个状态：生图提示词每一轮都是模型现写的，它不记得上一张照片里
 * 自己穿了什么。同一天里发两张自拍就换两套衣服，一眼就穿帮。把当天这套记下来，
 * 后面所有出镜都读它，照片才像一个人在同一天里拍的。
 *
 * 存在 proactiveState 里（跟 photoOpportunity、streetView 那些同层），
 * 不新建文件：这一层本来就是「机器自己跑出来的运行账」。
 */

/** 一套穿搭描述的字数上限：只写衣服本身，不写场景和镜头。 */
export const OUTFIT_LOOK_LIMIT = 200;

/**
 * 读今天的这一套。日期对不上就当没有（跨天作废，不沿用昨天的衣服）。
 * 形状坏了也返回 null，由调用方回落到「今天还没定」。
 */
export function readTodayLook(raw, day) {
  if (!raw || typeof raw !== "object") return null;
  const date = String(raw.date ?? "").trim();
  if (!date || !day || date !== String(day)) return null;
  const look = String(raw.look ?? "").replace(/\s+/g, " ").trim().slice(0, OUTFIT_LOOK_LIMIT);
  if (!look) return null;
  return { date, look, at: raw.at ?? null, photoAt: raw.photoAt ?? null };
}

/**
 * 这一轮要不要走穿搭照。
 *
 * 不用抽签，用确定条件：今天定过这一套、今天还没拍过这套、生图可用、有外貌参考。
 * 这样一天里第一张自己的照片就是「今天这身」，拍过一张就回到普通照片。
 * 不另引一个随机数，是因为普通照片的行为本来就有一层抽签，再叠一层会让
 * 「这一轮会不会出图」变得没人能复现。
 *
 * 今天还没定过就不拍：那一套是她在聊天或上一次自拍里自己定下来的，
 * 系统不替她先编一套衣服。
 */
export function shouldShareOutfit({ enabled = false, hasReference = false, sentToday = false, look = null } = {}) {
  if (!enabled || !hasReference || sentToday) return false;
  return Boolean(String(look?.look ?? "").trim());
}

/**
 * 穿搭照这一轮的提示词。
 * 与普通生活照的区别：画面主体是「穿的这身」，构图靠局部和随手拍，不摆模特。
 */
export function outfitPhotoPrompt({ look = null, hasReference = false } = {}) {
  const lines = [
    "【今日穿搭】这一轮发的是一张关于你今天穿什么的照片，不是随便一个情景。",
    "拍法按你此刻的情形自己挑：对着镜子用手机挡半边脸、低头拍裙摆和鞋、抬手拍耳环或包带、坐在床边拍袜子和地板。要的是随手拍的生活感：不摆姿势、不盯镜头、不棚拍、不全身立在画正中。",
  ];
  if (look?.look) {
    lines.push(`你今天穿的是这套：${look.look}。照片必须和这套一致，不许换衣服，也不能说成新买的。`);
  } else {
    lines.push("今天还没定穿什么：先在心里定一套（上衣、下装、鞋、配饰、发型），拍照时按这套来，并把这一套写进标记的 outfit 字段。");
  }
  lines.push(hasReference
    ? "可以露脸、用手机挡脸，也可以只出局部（裙摆、鞋、手、耳环）；只要画面里有你本人，一律 self=true。角色长相和画风只由参考照决定，不另写外貌。"
    : "你还没有外貌参考，这一轮只能拍衣服和配饰（self=false），不拍脸、身体和背影。");
  lines.push("配文是炫耀的一半：说一句具体的小得意（这双鞋攒了好久、这条裙子等了一个月、这个颜色试了三次才敢穿）。只写「今天穿这样」等于没说话。");
  lines.push('决定发时在正文末尾追加且只追加一个标记：[生图:{"prompt":"具体画面描述","self":true,"outfit":"上衣、下装、鞋、配饰，一句话"}]. outfit 只写穿搭本身，不写场景、不写镜头。当天后面再出镜就沿用这一套。');
  lines.push("一天最多一张穿搭照。今天这身没什么可说的就写普通文字，不硬凑。");
  return lines.join("\n");
}

/**
 * 当天后续自拍的「你得穿这一套」一行。
 * 拼进任何一份照片提示词里都成立，空字符串表示今天还没定，不加这一句。
 */
export function outfitConsistencyHint(look) {
  const text = String(look?.look ?? "").trim();
  return text ? `你今天穿的是：${text}。你出镜的照片要和这套一致，不另换衣服。` : "";
}

/**
 * 聊天里的「你今天穿的」+ 「她的评价只是建议」。
 *
 * 为什么单写一段：外形是最容易滑向「你觉得怎样我就怎样」的地方。
 * 她已经穿上了这一套，这不归对方决定；被说一句不好看就立刻换，
 * 跟被指出事实错误就立刻改口是同一个毛病。
 */
export function apparelContextText(look, userName = "她") {
  const text = String(look ?? "").trim();
  if (!text) return "";
  const name = String(userName ?? "").trim() || "她";
  return [
    `【你今天穿的】${text}。这是你自己挑的一身，不是等她点头才定的。`,
    `如果说哪件不好看、让你换一套，那只是建议：不合你的口味可以不换，把你的理由说出来；觉得她说到点上了，也可以改，但改是因为你自己也这么觉得，不是为了让她高兴。`,
    `回应也别走两个极端：一句「好丑」就立刻「那我换」，像在等评分；也不要为了显得有主见就把${name}的审美踩一脚。`,
  ].join("\n");
}