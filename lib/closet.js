/**
 * 她的衣橱（2026-11-27）。
 *
 * 起于一个反复绕不过去的问题：让人填"我平时穿什么"，永远填不全——
 * 风格千人千面，列多少都漏，填表成本还全压在她身上。
 *
 * 所以改成"风格锚点"：
 *   ① 只列一小把风格，男女都落得进去；
 *   ② 每个风格第一次由模型出一版，只画衣服、不画人；
 *   ③ 那一版从此当这个风格的参考图，以后画她穿这类衣服都照着它，不随场乱换；
 *   ④ 不满意就重新生成，但必须"继承版型、只改她点名的那一处"，不许整体推翻。
 *
 * 为什么用图当锚：文字写"白色运动套装"，每次画出来都是另一套；
 * 给一张图，模型守得住。伙伴的形象照一直是这个逻辑，这里只是把它从「人」扩到「衣服」。
 */

/**
 * 风格清单故意短：九个，男女都有得选，再多就回到「选得头疼」。
 * brief 是第一次生成用的基础配方——不能真随机，否则第一版跑偏了要一直锁着它。
 */
export const CLOSET_STYLES = Object.freeze([
  {
    id: "home",
    name: "居家",
    brief: "睡衣或家居服，宽松棉质，常见是两件套或长袖长裤，颜色干净，不追求造型",
  },
  {
    id: "casual",
    name: "休闲",
    brief: "卫衣或T恤配牛仔，版型松散，鞋是运动鞋或帆布鞋，日常出门的样子",
  },
  {
    id: "sport",
    name: "运动",
    brief: "运动套装或冲锋衣，速干面料，跑鞋，配色偏亮或纯黑，看得出是去运动",
  },
  {
    id: "work",
    name: "通勤",
    brief: "衬衫配西裤或及膝裙，外面一件挺括的西装外套，鞋是皮鞋或低跟",
  },
  {
    id: "neutral",
    name: "中性",
    brief: "无性别版型，宽松直筒，颜色灰黑米白，配件克制，不强调身体线条",
  },
  {
    id: "school",
    name: "学院",
    brief: "JK 制服那一类：水手服或衬衫配百褶裙，或针织开衫配格裙，鞋是乐福鞋配中筒袜",
  },
  {
    id: "sweet",
    name: "甜美",
    brief: "洛丽塔或软妹风：蕾丝、蝴蝶结、蓬蓬裙或背带裙，浅色系，层次多，气质是甜的",
  },
  {
    id: "retro",
    name: "复古",
    brief: "老派剪裁：格纹、灯芯绒、高腰阔腿，颜色偏沉，有年代感但不做戏服",
  },
  {
    id: "cool",
    name: "酷",
    brief: "机车夹克或工装外套，深色为主，金属配件，版型利落，气质是硬的",
  },
  {
    // 不生成的一格：直接用她传的那张形象图当这一套，省一步也省一次生图（2026-11-27）。
    id: "own",
    name: "用我这身",
    own: true,
    brief: "直接用你自己那张形象图里穿的这身，不再另外生成",
  },
]);

/** 自定义那一格：不走生成，只认她已经传的那张图。 */
export const CLOSET_OWN_ID = "own";

export function closetStyleOf(id) {
  const key = String(id ?? "").trim();
  return CLOSET_STYLES.find((row) => row.id === key) ?? null;
}

/**
 * 衣橱的账：每个风格最多一套。
 *
 * 存的是"这一套长什么样"的凭据（参考图），不是一堆设定文字。
 * image 为 true 才有图；没图的风格等于还没定过，第一次画她要先把它生成出来。
 */
export function normalizeCloset(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const styles = {};
  for (const style of CLOSET_STYLES) {
    const row = source.styles?.[style.id];
    if (!row || typeof row !== "object" || row.image !== true) continue;
    styles[style.id] = {
      image: true,
      prompt: String(row.prompt ?? "").trim().slice(0, 400),
      at: String(row.at ?? "").trim().slice(0, 40),
    };
  }
  const wanted = closetStyleOf(source.active)?.id ?? "";
  // 没图的那套不能当“现在穿的”；自定义那一格由调用方另外核实有没有图
  const active = wanted && (wanted === CLOSET_OWN_ID || styles[wanted]?.image === true) ? wanted : "";
  return { active, styles };
}

/** 有图的那些风格。切风格只能在这些里面切。 */
export function closetReadyStyles(closet) {
  const list = normalizeCloset(closet);
  return CLOSET_STYLES.filter((style) => list.styles[style.id]?.image === true).map((style) => style.id);
}

/** 生成接口不能接这一格：它没东西可画，用的是现成的图。 */
export function closetIsOwn(styleId) {
  return String(styleId ?? "").trim() === CLOSET_OWN_ID;
}

/** 性别对衣服版型有影响；没填就按中性画，不替她选一边。 */
function bodyLine(gender) {
  if (gender === "male") return "按男装版型画";
  if (gender === "female") return "按女装版型画";
  return "没有性别设定，按中性版型画，不要硬套某一边的剪裁";
}

/**
 * 第一版：只画衣服，不画人。
 *
 * 这一条是硬要求。参考图里一旦有人，换了衣服脸也跟着换，
 * 之后画她的时候就会跟着那张脸走——那是最难查的那种错。
 */
export function closetFirstPrompt(styleId, { gender = "unset", wish = "", styleRef = false } = {}) {
  const style = closetStyleOf(styleId);
  if (!style) return "";
  const ask = String(wish ?? "").trim().slice(0, 200);
  return [
    `画一整套「${style.name}」风格的服装，作为之后长期沿用的标准款。`,
    // 这条是关键：一堆备选件不能当锚，模型每次挑的都不一样就白定了。
    "只画一套。上衣一件、下装一件、鞋一双，配饰最多两件。不要画备选件、不要画同款的其他颜色或款式、不要画两性的两个版本。",
    `要求：${style.brief}。`,
    // 她自己写了想要什么，就按她的来；没写才全靠配方。
    ask ? `她自己想要的是：${ask}。在符合这个风格的前提下照这个画，别把风格丢掉。` : "",
    `${bodyLine(gender)}。`,
    // 传了形象图就让它定画风：不然画出来是照片风，之后跟二次元的她拼不到一起。
    styleRef
      ? "画风跟随附那张参考图保持一致。那张图只提供画风，图里的人物绝对不要出现在画面里，也不要把人物的衣着搬过来。"
      : "",
    "画面里只有这套衣服本身，按穿在身上的顺序从上到下摆好，看得清每一件的款式和颜色。",
    "不出现人物，不出现脸和手，不要文字水印，不要边框。",
  ].filter(Boolean).join("\n");
}

/**
 * 重新生成：继承版型，只改她点名的那一处。
 *
 * 不这么写的话，「换白色」会被当成重新来过，新一套跟旧一套毫无关系，
 * 每次改都飘，永远调不到她想要的那一版。
 */
export function closetRedoPrompt(styleId, { change = "", gender = "unset", styleRef = false } = {}) {
  const style = closetStyleOf(styleId);
  if (!style) return "";
  const ask = String(change ?? "").trim().slice(0, 200);
  return [
    `参考图里是「${style.name}」这套衣服的标准款。以它为基准重画一版。`,
    styleRef ? "参考图有两张：第一张是这套衣服本身，第二张只提供画风。第二张里的人物绝对不要出现在画面里。" : "参考图就是这套衣服本身。",
    // 旧图是照片风时会把画风拖回去，这句话把它掰回来。
    styleRef ? "画风以第二张（形象参考）为准：就算第一张是实物照片，也要画成第二张那种画风。" : "",
    // 一堆备选件不能当锚：一张图里只允许一套。
    "只画一套：上衣一件、下装一件、鞋一双，配饰最多两件。不要加备选件，不要画同款的其他颜色或款式。",
    ask ? `只改这一处：${ask}。其它版型、剪裁、构成、件数都保持原样。` : "保持版型和构成不变，把细节画得更清楚、更完整。",
    `${bodyLine(gender)}。`,
    "仍然只画衣服本身：从上到下摆成一套，不出现人物、脸和手，不要文字水印。",
  ].filter(Boolean).join("\n");
}

/**
 * 画她的时候怎么用这套：衣服照这张，人照她自己的形象照。
 *
 * 两句必须分开写，合成一句模型就会把衣服那张图里的人一起搬过来。
 */
export function closetWearHint(styleId) {
  const style = closetStyleOf(styleId);
  if (!style) return "";
  return [
    `【她身上这套衣服】这一轮她穿的是「${style.name}」，具体款式照着随附的服装参考图，版型、颜色、件数都不要改。`,
    "服装参考图只管衣服，不管人物：她的脸、发型、身高体型一律以她的形象参考照为准。",
    "两张参考图冲突时，以服装图定衣服、以形象照定人。",
  ].join("\n");
}

/** 给设置页看的摘要：哪几套已经定下来了，现在穿的是哪套。 */
export function closetSummary(closet) {
  const list = normalizeCloset(closet);
  return {
    active: list.active,
    styles: CLOSET_STYLES.map((style) => ({
      id: style.id,
      name: style.name,
      ready: list.styles[style.id]?.image === true,
      at: list.styles[style.id]?.at ?? "",
    })),
  };
}