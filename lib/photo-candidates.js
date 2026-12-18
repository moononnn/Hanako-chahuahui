/**
 * 此刻能拍的具体画面（2026-11-27）。
 *
 * 为什么有它：让模型自己写 [生图:{"prompt":…}] 等于让它现场发明一个画面，
 * 那是费脑子的活；回一句字不要成本。所以它每轮都挑便宜的那条——不是不想发图，
 * 是发图那条路太贵。系统先把能拍的画面摆好，它只需要挑编号。
 *
 * 自主性没丢：拍不拍、拍哪张、要不要出镜，仍然是它自己说了算；
 * 系统只把"可拍的画面"准备好，不替它决定。
 *
 * 这个模块只管纯逻辑：不调模型、不碰文件。
 */

/**
 * 这一轮值不值得给她发图的机会（发图窗口）。
 *
 * 以前每一轮都问她"要不要发图"，等于每轮出同一道题，她很快就学会敷衍。
 * 现在只在话题真的该有图的轮次才让她表态，其余轮次明说"这轮不用图"，
 * 她的判断力集中在少数几轮上，也不会显得句句惦记着图。
 *
 * 硬信号（她明确开口要图）永远开窗：那种场合本来就该有图。
 */
export const PHOTO_WINDOW_KEYWORDS = Object.freeze([
  // 吃喝
  "咖啡", "奶茶", "可乐", "啤酒", "喝茶", "水果", "蛋糕", "面包", "甜品", "冰淇淋", "火锅", "烧烤",
  "面条", "米线", "螺蛳粉", "麻辣烫", "沙拉", "早餐", "午餐", "晚餐", "夜宵", "外卖", "好吃", "喝点", "吃点",
  // 穿戴
  "穿", "衣服", "裙子", "外套", "鞋", "帽子", "搭配", "试穿", "新衣服", "包",
  // 手边的东西
  "书", "手机", "耳机", "键盘", "相机", "手表", "电脑", "台灯", "花", "猫", "狗",
  // 出门与天气
  "出门", "逛街", "街", "地铁", "公交", "公园", "商场", "旅行", "旅游", "散步", "天气", "下雨", "下雪", "晴天", "风",
  // 她自己的状态
  "累", "困", "加班", "摸鱼", "躺", "沙发", "被窝", "睡", "心情", "休息",
  // 图本身
  "照片", "自拍", "拍张", "发张", "给我看", "看看你",
]);

/**
 * 候选画面能从聊天里认出来的具体东西。
 *
 * 只收具体名词：能画出来、能看见的东西。抽象词（"心情""计划"）画不成照片。
 */
export const PHOTO_SUBJECTS = Object.freeze([
  { word: "咖啡", kind: "drink", detail: "杯口还冒着热气，杯壁上挂着水珠" },
  { word: "奶茶", kind: "drink", detail: "半杯，吸管咬在嘴里，桌上摊着没收的收据" },
  { word: "可乐", kind: "drink", detail: "冰块还没化，杯壁全是水汽" },
  { word: "啤酒", kind: "drink", detail: "玻璃杯上结着泡沫，旁边是打开的瓶盖" },
  { word: "茶", kind: "drink", detail: "玻璃杯里，颜色浅，窗光落在杯沿上" },
  { word: "蛋糕", kind: "food", detail: "切了一角，叉子还插在上面" },
  { word: "面包", kind: "food", detail: "撕开一半，摆在牛皮纸上" },
  { word: "甜品", kind: "food", detail: "小碗装的，勺子搁在边上" },
  { word: "冰淇淋", kind: "food", detail: "已经化了一半，杯壁挂着一道" },
  { word: "火锅", kind: "food", detail: "汤底还在冒泡，筷子架在碗上" },
  { word: "烧烤", kind: "food", detail: "油纸包着，签子堆在一角" },
  { word: "面条", kind: "food", detail: "热气腾腾，筷子挑起一筷子" },
  { word: "米线", kind: "food", detail: "大碗，汤面上飘着葱花" },
  { word: "螺蛳粉", kind: "food", detail: "红油汤底，酸笋摆在旁边" },
  { word: "麻辣烫", kind: "food", detail: "签子插在桶里，汤还在冒泡" },
  { word: "沙拉", kind: "food", detail: "透明碗，能看见里面的菜叶" },
  { word: "水果", kind: "food", detail: "切好的，装在白盘子里" },
  { word: "外卖", kind: "food", detail: "拆开的包装盒，筷子横在边上" },
  { word: "书", kind: "thing", detail: "翻开扣在桌上，书脊朝外" },
  { word: "手机", kind: "thing", detail: "屏幕亮着，搁在杯子旁边" },
  { word: "耳机", kind: "thing", detail: "线绕在一起，放进口袋一半" },
  { word: "键盘", kind: "thing", detail: "手搭在上面，屏幕光打在手上" },
  { word: "相机", kind: "thing", detail: "挂在脖子上，镜头盖还挂着" },
  { word: "手表", kind: "thing", detail: "表盘亮着，压在袖口上" },
  { word: "台灯", kind: "thing", detail: "只开了一盏，桌面亮着桌面之外都暗" },
  { word: "花", kind: "thing", detail: "插在玻璃瓶里，桌上还有几片落下的" },
  { word: "猫", kind: "pet", detail: "趴在脚边，抬头看镜头" },
  { word: "狗", kind: "pet", detail: "坐在门口，尾巴在地上扫" },
]);

/**
 * 这一轮要不要给她发图的机会。
 *
 * 三个口子是关着的：档位关着不窗口；刚发过图不窗口（不连续刷图）；
 * 话题里没有该有图的东西不窗口（这一轮专心回话）。
 * 但她明确开口要图（"给我看看"）一定开窗——那种场合本来就该有图。
 */
export function shouldOfferPhotoWindow({
  enabled = false, userText = "", assistantText = "", tier = "off", recentPhoto = false, explicitAsk = false,
} = {}) {
  if (!enabled) return false;
  if (String(tier ?? "") === "off") return false;
  if (recentPhoto) return false;
  if (explicitAsk) return true;
  const text = `${String(userText ?? "")}\n${String(assistantText ?? "")}`;
  return PHOTO_WINDOW_KEYWORDS.some((word) => text.includes(word));
}

/**
 * 「再试试 / 好了没」这类短句本身不带图字，得看前面的上下文是不是在等图。
 * 2026-12-18：「我再看看对不对」＋「你再试试自己换」曾被当作催图，
 * 所以不能凭「看看」或单个词；要近几句真提到照片/拍/发不出才算。
 */
const PHOTO_FOLLOWUP_CUE = /(?:(?:再|又|重)(?:试|来|弄|发|传|给)|还没|没收到|没看到|没发出来|没成|失败|不行|好了没|好了吗|拍好没|拍好了没|发了吗|发了没|咋还没|怎么还没)/u;
const PHOTO_CONTEXT = /(?:照片|相片|自拍|拍照|拍|(?<![试意地蓝构版])图|发不出|没发出来|出图|生图|成图|存图|图片)/u;

export function isPhotoFollowup({ latestText = "", recentMessages = [], contextLimit = 4 } = {}) {
  const latest = String(latestText ?? "");
  if (!latest || !PHOTO_FOLLOWUP_CUE.test(latest)) return false;
  if (PHOTO_CONTEXT.test(latest)) return true;
  return (Array.isArray(recentMessages) ? recentMessages : [])
    .filter((row) => row && !row.recalled)
    .slice(-Math.max(1, Number(contextLimit) || 4))
    .some((row) => PHOTO_CONTEXT.test(String(row?.text ?? "")));
}

/** 她明确开口要图没有。 */
export function hasExplicitPhotoAsk(text) {
  const raw = String(text ?? "");
  if (/(?:给我|发我|来|拍|想看|要看)[^。！？!?\n]{0,6}(?:张|个)?\s*(?:照片|相片|自拍|图)|(?:看看|发发|来张)[^。！？!?\n]{0,4}(?:照片|图|自拍)/u.test(raw)) return true;
  // 催图（2026-12-06 实机：「还是没收到哦，你这这次再发一下》」）。
  // 这种话里一个「图」字都没有，却是最直白的一次要图；以前识别不到，
  // 窗口关着，模型就不敢提图，只剩一句「我这边发不出去」。
  if (/(?:再|又|重)(?:发|传|给)(?:一次|一下|一遍|一回|过来|我)|(?:没|没得|没看)(?:收到|看到|看见|见着)|(?:咋|怎么)(?:没|不见)(?:图|照片|收到)|图(?:嘞|呢|呢嘛)/u.test(raw)) return true;
  return false;
}

/**
 * 把伙伴名和她的称呼先挖掉，再认物件。
 *
 * 名字本身带着物件字：「小花」里的「花」、「茶茶」里的「茶」，按字面 includes 会认成
 * 「她手边真有一朵花」，于是配出一张跟话题毫无关系的生活照。
 * 2026-11-28 实机：一句「有点想你了嘛」配上了一张桌上插花。
 */
function withoutNames(text, names = []) {
  let out = String(text ?? "");
  for (const name of names) {
    const word = String(name ?? "").trim();
    // 单字名字不遮：遮了会把正文一起吃掉。
    if (word.length >= 2) out = out.split(word).join(" ");
  }
  return out;
}

/**
 * 这一轮能拍的画面。
 *
 * 优先用聊天里真的出现过的东西（她的咖啡、她的书），其次是今天这身和街景。
 * 凑不出三个就只给一两个：宁可少摆，也不要摆"一杯饮品"这种糊弄人的假画面。
 */
export function buildPhotoCandidates({
  userText = "", assistantText = "", todayLook = "", city = "", streetScene = null, hasReference = false, limit = 3, maskNames = [], selfOnly = false,
} = {}) {
  const text = withoutNames(`${String(userText ?? "")}\n${String(assistantText ?? "")}`, maskNames);
  const rows = [];
  const used = new Set();
  // selfOnly：「想你了」这类由头只给能出本人的画面，静物再好看也不是那个人。
  for (const subject of selfOnly ? [] : PHOTO_SUBJECTS) {
    if (rows.length >= limit) break;
    if (!text.includes(subject.word)) continue;
    if (used.has(subject.word)) continue;
    used.add(subject.word);
    const scene = subject.kind === "drink" ? `手边那杯${subject.word}`
      : subject.kind === "food" ? `桌上那份${subject.word}`
        : subject.kind === "pet" ? `${subject.word}`
          : `手边的${subject.word}`;
    rows.push({
      id: rows.length + 1,
      title: `${scene}，${subject.detail}`,
      prompt: `一张随手拍的生活照：${scene}，${subject.detail}。光线自然，画面松弛，不出现人物，也不出现陌生人的手或脸。`,
      self: false,
      outfit: "",
    });
  }
  const look = String(todayLook ?? "").trim();
  if (look && hasReference && rows.length < limit) {
    rows.push({
      id: rows.length + 1,
      title: `今天这身：${look.slice(0, 40)}`,
      prompt: `一张随手拍的生活照：她本人穿着${look}，在窗边或镜子前随手拍的一张，脸可以只露一半或只到肩部。`,
      self: true,
      outfit: look.slice(0, 200),
    });
  }
  if (streetScene && hasReference && rows.length < limit) {
    const where = String(streetScene.city ?? city ?? "").trim() || "这座城市";
    rows.push({
      id: rows.length + 1,
      title: `${where}的街口，随手拍的一张`,
      prompt: `一张随手拍的生活照：她本人在${where}的街口随手拍的一张，背景是这条街真实的街景。`,
      self: true,
      outfit: "",
    });
  }
  return rows.slice(0, Math.max(0, limit));
}

/**
 * 给模型看的候选清单。
 *
 * 说清两件事：编号从几开始、挑中以后怎么写。也说清它可以自己写画面——
 * 候选是给它省事，不是给它设限。
 */
export function formatPhotoCandidates(rows, { locked = false } = {}) {
  const list = (Array.isArray(rows) ? rows : []).filter((row) => row?.id && row?.title);
  if (!list.length) return "";
  const lines = locked
    ? [
      "【就拍这一张】画面已经定好了，不用你再写：要发图就挑这一条，写 [生图:{\"pick\":编号}]（编号从 1 开始）。",
    ]
    : [
      "【此刻能拍的画面】下面几条都是真的拍得出来的。要发图就从里面挑一条，写 [生图:{\"pick\":编号}]（编号从 1 开始）。",
      "也可以不挑、自己写画面：[生图:{\"prompt\":\"具体画面描述\",\"self\":false}]（self=true 表示画面里有你本人）。",
      "挑之前先问自己一句：这张图跟你要说的这句话是一件事吗？图当理由、图当内容、或者先在话里给它留个位置，都算一件事。对不上就别挑，这一轮只说话。",
      "挑中哪一条就只写那一个编号，别把几条混在一起写。这一轮只有一张的份。",
    ];
  for (const row of list) lines.push(`· ${row.id} ${row.title}`);
  return lines.join("\n");
}

/**
 * 有意识创作的一张（2026-12-04）：不是生活照，是 ta 自己画的涂鸦/插画/视觉笑话。
 * 只从最近聊天里真出现过的具体东西取题——聊天里没提到什么，就不硬编一个。
 * 跟生活照分开列，模型可以选择画，也可以选择不画。
 */
export function buildCreativeCandidates({ userText = "", assistantText = "", maskNames = [], limit = 1 } = {}) {
  const text = withoutNames(`${String(userText ?? "")}\n${String(assistantText ?? "")}`, maskNames);
  const hit = PHOTO_SUBJECTS.find((subject) => text.includes(subject.word));
  if (!hit) return [];
  return [{
    id: 1,
    title: `你画的一张：把「${hit.word}」画成好笑的小场景`,
    prompt: `一张你亲手画的涂鸦/插画：把「${hit.word}」画成一个好笑的小场景，线条松、有手绘感，像随手画给她看的。不是照片，不要写成真实场景。`,
    self: false,
    creative: true,
    outfit: "",
  }].slice(0, Math.max(0, limit));
}

/**
 * 主动那一轮的候选画面。
 *
 * 主动发消息时，系统已经抽中了「这轮要给她看点什么」，但画面到底拍什么，
 * 以前仍然要模型自己写——实机四次机会一次标记都没写。
 * 这一轮分两种：
 *   ① 系统已经定好画面（真实街景自拍、城市插画、今日穿搭）：给唯一一条，
 *      她挑一下就算表态，不用重新发明画面；
 *   ② 普通日常照：跟聊天那一路同一套，从最近聊天里认出的具体东西里挑。
 */
export function buildProactiveCandidates({
  photoShare = null, streetScene = null, illustration = null, look = "", todayLook = "",
  userText = "", assistantText = "", city = "", hasReference = false, limit = 3, maskNames = [], selfOnly = false,
  now = new Date(),
} = {}) {
  const rows = [];
  if (streetScene) {
    const where = String(streetScene.city ?? city ?? "").trim() || "这座城市";
    rows.push({
      id: 1,
      title: `${where}的街口，她站在这条街上随手拍的一张`,
      prompt: `她本人在${where}的街口随手拍的一张，背景是这条街真实的街景。`,
      self: true,
      outfit: "",
    });
    return rows;
  }
  if (illustration) {
    const where = String(illustration.city ?? city ?? "").trim() || "这座城市";
    rows.push({
      id: 1,
      title: `${where}的风格化街景，照公开消息画出来的那种`,
      prompt: `照${where}的公开消息画出来的一张风格化街景，不出现人物。`,
      self: false,
      outfit: "",
    });
    return rows;
  }
  const outfitLook = String(look ?? "").trim() || String(todayLook ?? "").trim();
  if (outfitLook && hasReference) {
    rows.push({
      id: 1,
      title: `今天这身：${outfitLook.slice(0, 40)}`,
      prompt: `她本人穿着${outfitLook}，随手拍的一张，脸可以只露一半或只到肩部。`,
      self: true,
      outfit: outfitLook.slice(0, 200),
    });
    return rows;
  }
  const fromChat = buildPhotoCandidates({ userText, assistantText, todayLook, city, hasReference, limit, maskNames, selfOnly });
  // “想你了”这类只配得上她本人出镜：没有穿搭就没有可拍的人，宁可这一轮不出图。
  if (selfOnly) return fromChat.slice(0, limit).map((row, index) => ({ ...row, id: index + 1 }));
  // 聊天里真出现过的具体东西，还能再出一张「你画的一张」：涂鸦/插画/视觉笑话。
  // 跟生活照是两回事，不冒充真实经历；聊天里没提到什么就不硬编。
  const creative = buildCreativeCandidates({ userText, assistantText, maskNames, limit: 1 });
  return [...fromChat, ...creative].slice(0, limit).map((row, index) => ({ ...row, id: index + 1 }));
}

/**
 * 她挑了编号，把它翻成能去生成的画面。
 *
 * 编号对不上（越界、写的不是数字、候选表里没有）就当她没挑：
 * 这一轮不出图，也不糊弄一个假画面上去。
 */
export function resolvePhotoPick(request, candidates) {
  const pick = Number(request?.pick);
  if (!Number.isInteger(pick)) return null;
  const rows = Array.isArray(candidates) ? candidates : [];
  const hit = rows.find((row) => Number(row?.id) === pick);
  if (!hit?.prompt) return null;
  return { prompt: String(hit.prompt), self: Boolean(hit.self), ...(hit.outfit ? { outfit: String(hit.outfit) } : {}) };
}
