/**
 * 聊天气泡的装扮清单。
 *
 * 像 QQ 的付费气泡那样，气泡不再只是「一张纸」，而是一套有边框、
 * 有渐变、有尾巴的壳。清单放这里，后端认白名单、设置页照着画预览，
 * 两边不会各认一套。
 *
 * 界面上真正长什么样在 ui/assets/bubble-skins.css：那边的
 * [data-bubble-skin-me="id"] 给「我」这一侧一组变量，
 * [data-bubble-skin-ta="id"] 给伙伴那一侧一组变量，跟这里的 id 一一对应。
 *
 * 分组只影响设置页怎么摆（group 那一栏），不影响存的是哪一套：
 * 淡雅那几套压得住长文，可爱那几套适合短句，花哨那几套自己会发光。
 *
 * 2026-10-28 按作者的意思删掉十二套（便签、宣纸、亚麻、缎带、糖果、
 * 奶油泡芙、猫爪、云朵、液态金属、星球、极光、烈焰）。删掉的那几套
 * 变量原文留在临时目录的 bubble-skins-24-full-20261028.css 里，
 * 要往回捡随时能捡。存过它们的配置读出来会回原味，不报错。
 *
 * 2026-10-28 晚：两侧拆开。以前一套皮肤同时决定两个人长什么样，
 * 现在「我」在设置页里挑自己的，伙伴那侧由 ta 按当天心情自己换
 * （见 lib/bubble-skin-mood.js）。这一节新增的 moods 就是给那条线用的：
 * 每套皮肤自己说「什么心境下我愿意长这样」，伙伴挑的时候照它挑。
 *
 * 以后加新样式只需要两步：这里加一行（带 label / hint / moods），
 * CSS 里补 [data-bubble-skin-me="新id"] 和 [data-bubble-skin-ta="新id"] 两组变量。
 * 伙伴那边不用改逻辑，只要 moods 里有它的心情就有机会被挑中。
 *
 * 2026-11-15 新增 art-* 八款（新画廊）：它们不挤进 ui/assets/bubble-skins.css，
 * 另走 ui/assets/bubble-gallery.css，两边互不覆盖。变量名沿用同一套约定
 * （[data-me-skin="id"] / [data-ta-skin="id"]），所以设置页与聊天页的挂法不用改。
 *
 * 2026-12-07 下架一款像素气泡皮肤：它随包带了一份点阵字，
 * 那份字体的授权不许随软件分发，改授权说明也绕不过去。她说不折腾了，
 * 整款删掉，像素风以后重做一版。存过它的设置读出来会调回留白，不报错。
 *
 * 2026-12-17 按她的意思下架六款非插画（描边、樱花、波点、镭射、赛博、像素心跳）
 * 和插画里的晴空云糖：非插画只留彩虹糖，空出来的位置之后用插画补；原味改名「留白」。
 * 原 CSS 与素材保留，存过旧款的设置读出来会回到留白，不报错。
 */

import { dayKey, daysBetween } from "./days.js";

/** id、名字、分组、还有一句说给用户听的话（设置页上写在那儿）。
 * 插画装饰再多一层「小类」（subs），只给设置页筛选用；每款插画用 sub 认领自己的小类。
 * addedOn 是上新日期（YYYY-MM-DD）：只给伙伴提示「最近上新」用，不参与存值。 */
export const BUBBLE_SKIN_GROUPS = [
  { id: "everyday", label: "日常简约" },
  { id: "illustrated", label: "插画装饰", subs: [
    { id: "animals", label: "小动物" },
    { id: "waterside", label: "水边小景" },
    { id: "flora", label: "花草风物" },
    { id: "food", label: "吃喝" },
  ] },
  { id: "effects", label: "光效" },
];

// 只收当前可选款；下架款自动归回留白，原素材保留，方便恢复。
// moods 供伙伴按心情挑皮肤；没写的留白只供手选与兜底。
export const BUBBLE_SKINS = [
  { id: "plain", group: "everyday", label: "留白", hint: "什么都不加，气泡颜色跟着聊天背景走" },
  { id: "qunqing", group: "everyday", label: "群青", addedOn: "2026-12-18", hint: "偏紫的蓝，颜料加水后的淡彩", moods: ["calm", "missing", "tired"] },
  { id: "shiqing", group: "everyday", label: "石青", addedOn: "2026-12-18", hint: "偏青绿的蓝，矿物色的清透淡彩", moods: ["calm", "happy", "bored"] },
  { id: "shilv", group: "everyday", label: "石绿", addedOn: "2026-12-18", hint: "矿物青绿，稳当又安静", moods: ["calm", "happy", "tired"] },
  { id: "zhilv", group: "everyday", label: "汁绿", addedOn: "2026-12-18", hint: "藤黄调花青的嫩绿，像新叶的淡彩", moods: ["happy", "calm", "excited"] },
  { id: "tenghuang", group: "everyday", label: "藤黄", addedOn: "2026-12-18", hint: "暖黄淡彩，像旧纸上化开的藤黄", moods: ["happy", "bliss", "bored"] },
  { id: "zhusha", group: "everyday", label: "朱砂", addedOn: "2026-12-18", hint: "淡朱红，暖调里有精神", moods: ["happy", "excited", "moved"] },
  { id: "yanzhi", group: "everyday", label: "胭脂", addedOn: "2026-12-18", hint: "偏紫的玫红，软而清透", moods: ["bliss", "moved", "missing"] },

  { id: "ill-croc", group: "illustrated", sub: "animals", label: "团团小鳄", hint: "小爪先后轻扒框沿，下角叶片轻摇，动一阵歇一阵", moods: ["happy", "excited", "calm"] },
  { id: "ill-fox", group: "illustrated", sub: "animals", label: "杏桃小狐", hint: "耳尖、尾尖偶尔轻动，闭眼安静地歇着", moods: ["calm", "moved", "missing"] },
  { id: "ill-berry", group: "illustrated", sub: "food", label: "草莓奶霜", hint: "叶片轻摇，奶油心微微亮起，动完歇一会儿", moods: ["happy", "bliss", "excited"] },
  { id: "ill-whale", group: "illustrated", sub: "waterside", label: "奶蓝云鲸", hint: "尾巴和鳍轻动，偶尔冒泡，动一阵歇一阵", moods: ["calm", "tired", "missing", "sad"] },
  { id: "art-rabbit", group: "illustrated", sub: "animals", label: "桃桃垂耳兔", hint: "耳朵轻轻摆两下，趴着等你回话", moods: ["happy", "moved", "hurt"] },
  { id: "art-capybara", group: "illustrated", sub: "animals", label: "奶茶水豚", hint: "头顶叶子轻晃一阵，再安静歇一会儿", moods: ["calm", "tired", "missing"] },
  { id: "art-chick", group: "illustrated", sub: "animals", label: "黄油小鸡", hint: "翅膀扑两下就停，黄油色暖烘烘的", moods: ["happy", "excited", "bliss"] },
  { id: "art-jellyfish", group: "illustrated", sub: "waterside", label: "月光水母", hint: "触须轻轻浮着，光从里头透出来", moods: ["calm", "moved", "sad"] },
  { id: "art-mossdeer", group: "illustrated", sub: "animals", label: "苔藓小鹿", hint: "白花边暖光慢慢呼吸，几点萤光在角上轻轻飘起", moods: ["calm", "anxious", "moved"] },
  { id: "art-paperduck", group: "illustrated", sub: "waterside", label: "纸船小鸭", hint: "水面水光一闪一闪，几颗小水珠轻轻浮起来", moods: ["happy", "bored", "calm"] },
  { id: "art-patchbear", group: "illustrated", sub: "animals", label: "拼布小熊", hint: "纽扣旁暖光呼吸，偶尔闪一颗小星点", moods: ["moved", "hurt", "tired"] },
  { id: "art-pixelcat", group: "illustrated", sub: "animals", label: "像素小橘", hint: "像素星点一格一格地闪，猫身旁有暖光呼吸", moods: ["excited", "annoyed", "angry"] },
  { id: "art-silldaisy", group: "illustrated", sub: "flora", label: "窗台雏菊", hint: "花心暖光一呼一吸，几点花粉轻轻飘起来", moods: ["calm", "happy", "tired"] },
  { id: "art-lilybird", group: "illustrated", sub: "flora", label: "铃兰小鸟", hint: "铃兰边暖光呼吸，浅黄光点慢慢浮起", moods: ["happy", "excited", "moved"] },
  { id: "art-mintlime", group: "illustrated", sub: "food", label: "薄荷青柠", hint: "杯里的小气泡往上冒，薄荷叶边泛一点冷光", moods: ["bored", "calm", "happy"] },
  { id: "art-mintchime", group: "illustrated", sub: "flora", label: "薄荷风铃", hint: "玻璃风铃和露珠闪几下，薄荷叶旁凉光轻轻亮", moods: ["calm", "missing", "tired"] },
  { id: "art-crochetflower", group: "illustrated", sub: "flora", label: "钩织小花", hint: "纽扣旁暖光呼吸，绒毛光点慢慢飘起来", moods: ["moved", "hurt", "calm"] },

  { id: "rainbow", group: "effects", label: "彩虹糖", hint: "七色光边慢慢绕着气泡转，里面透一点呼吸的彩光，白底彩框", moods: ["happy", "bliss", "excited"] },
  { id: "liuli", group: "effects", label: "琉璃", addedOn: "2026-12-18", hint: "水彩琉璃感的气泡，浅青白底，一道水光慢慢扫过", moods: ["calm", "moved", "missing"] },
  { id: "zheguang", group: "effects", label: "折光", addedOn: "2026-12-18", hint: "玻璃折光感的气泡，奶白偏青，水光缓缓滑过", moods: ["happy", "calm", "excited", "bliss"] },
  { id: "xinghe", group: "effects", label: "星河", addedOn: "2026-12-18", hint: "深蓝水彩星夜气泡，几颗星错开轻闪，星云慢慢呼吸", moods: ["calm", "missing", "sad", "moved"] },
  { id: "jinbo", group: "effects", label: "金箔", addedOn: "2026-12-18", hint: "暖象牙纸面嵌碎金，金箔上的光点细细闪，暖金微亮", moods: ["moved", "happy", "bliss"] },
  { id: "jiguang", group: "effects", label: "极光", addedOn: "2026-12-18", hint: "哑光纸边绕着薄荷青绿与淡蓝紫的极光带，光带光晕慢慢流动", moods: ["calm", "happy", "excited", "tired"] },
  { id: "liuying", group: "effects", label: "流萤", addedOn: "2026-12-18", hint: "暮色苔绿的水彩夜气泡，几只萤火在草边各自游着、错开明灭", moods: ["calm", "missing", "moved", "tired"] },
  { id: "zhubei", group: "effects", label: "珠贝", addedOn: "2026-12-18", hint: "暖奶白珠母贝气泡，边沿泛着粉蓝紫珠光，细碎闪粉错开亮起", moods: ["bliss", "moved", "calm", "happy"] },
];

const SKIN_IDS = new Set(BUBBLE_SKINS.map((skin) => skin.id));
const BY_ID = new Map(BUBBLE_SKINS.map((skin) => [skin.id, skin]));

/** 认得的那套原样退回；不认得的（老数据、手改的）回原味，不凭空造样式。 */
export function normalizeBubbleSkin(value) {
  const id = String(value ?? "").trim();
  return SKIN_IDS.has(id) ? id : "plain";
}

export function bubbleSkinById(id) {
  return BY_ID.get(String(id ?? "").trim()) ?? null;
}

/** 伙伴自己那一侧能挑的池子：写了 moods 的才算一种"打扮"。 */
export const PARTNER_SKIN_IDS = Object.freeze(
  BUBBLE_SKINS.filter((skin) => Array.isArray(skin.moods) && skin.moods.length).map((skin) => skin.id),
);

/** 新出的气泡在「最近上新」里留多久（天）。 */
export const FRESH_SKIN_DAYS = 14;

/**
 * 最近上新的、伙伴能挑的气泡。按 addedOn 算，满 14 天后自动不再提；
 * 只给提示词用，不改变候补池和选择规则。
 */
export function freshBubbleSkins(now = new Date(), days = FRESH_SKIN_DAYS) {
  const today = dayKey(now);
  if (!today) return [];
  return BUBBLE_SKINS.filter((skin) => {
    if (!skin.addedOn || !Array.isArray(skin.moods) || !skin.moods.length) return false;
    const age = daysBetween(skin.addedOn, today);
    return age !== null && age >= 0 && age <= days;
  });
}

/**
 * 某个心情下伙伴可能长什么样。
 * 心情落不到任何一套上（比如「委屈」「生气」这种还没人认领的），回空数组，
 * 调用方保住上一套不动——不为了"有变化"硬塞一套不搭的。
 */
export function skinsForMood(moodId) {
  const mood = String(moodId ?? "").trim();
  if (!mood) return [];
  return PARTNER_SKIN_IDS.filter((id) => BY_ID.get(id)?.moods.includes(mood));
}
