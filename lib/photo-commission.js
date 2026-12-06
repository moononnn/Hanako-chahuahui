/**
 * 生图委托：这一轮不等图，图在后台拍，好了再单独发一条。
 *
 * 为什么要它：现场生图要十几秒到一分钟，挂在回复回合里等于让那条消息干等；
 * 而模型知道要等，就干脆不写标记（实机近两日 60 次机会 59 次没写，一次都没成）。
 * 委托制把「要不要拍」和「什么时候送到」拆开：这一轮只回一句话，拍摄转到后台，
 * 拍完再作为一条新消息送出去。回复不慢，图也还是真的。
 *
 * 这个模块只管纯逻辑：不碰文件、不调模型、不画图。
 */

/** 同时挂着的委托上限：一轮里连着委托好几张，后台会被塞满，也说不清先后。 */
export const COMMISSION_CAP = 3;

/** 委托最长有效期：过了这个点还没拍好，就当没答应过（她也不该一直等一张不来的图）。 */
export const COMMISSION_MAX_AGE_MS = 30 * 60_000;

/** 已经交付或已经失败的，最多留几条账，纯为了事后能查。 */
export const COMMISSION_HISTORY_CAP = 5;

const short = (value, max) => String(value ?? "").trim().slice(0, max);

/**
 * 委托账本归一。
 *
 * 只认自己那几种状态；在挂的最多留 COMMISSION_CAP 条（丢掉最旧的），
 * 完事的那几条只留最近几条当记录，不占在挂名额。
 */
export function normalizeCommissions(raw, { cap = COMMISSION_CAP, historyCap = COMMISSION_HISTORY_CAP } = {}) {
  const rows = Array.isArray(raw) ? raw : [];
  const seen = new Set();
  const open = [];
  const done = [];
  for (const row of rows) {
    const id = short(row?.id, 80);
    const status = String(row?.status ?? "");
    if (!id || seen.has(id)) continue;
    if (!["pending", "sent", "failed"].includes(status)) continue;
    if (!short(row?.prompt, 4000)) continue;
    seen.add(id);
    const entry = {
      id,
      status,
      prompt: short(row.prompt, 4000),
      self: row?.self === true,
      outfit: short(row?.outfit, 200),
      caption: short(row?.caption, 200),
      // 参考照编号：出镜的委托靠它作废（换了一张参考照，这张就不该发了）。
      referenceId: short(row?.referenceId, 80),
      createdAt: short(row?.createdAt, 40),
      // 系统定好的画面与由头分类：后台要照原样重建，不能归一时丢。
      ...(row?.scene && typeof row.scene === "object" ? { scene: row.scene } : {}),
      // 自制表情的动作参考：归一化以前把它丢了，后台只能用角色参考画一张普通照片（2026-12-02 修）。
      ...(row?.sticker && typeof row.sticker === "object" && short(row.sticker.path, 400)
        ? { sticker: {
          path: short(row.sticker.path, 400),
          title: short(row.sticker.title, 120),
          sourceAttachmentId: short(row.sticker.sourceAttachmentId, 120),
          sourceStickerId: short(row.sticker.sourceStickerId, 120),
        } }
        : {}),
      ...(row?.meta && typeof row.meta === "object" ? { meta: row.meta } : {}),
      ...(row?.attachmentId ? { attachmentId: short(row.attachmentId, 120) } : {}),
    };
    if (status === "pending") open.push(entry);
    else done.push(entry);
  }
  const keptOpen = open.slice(-cap);
  const keptDone = done.slice(-historyCap);
  const keepIds = new Set([...keptOpen, ...keptDone].map((row) => row.id));
  return rows.filter((row) => keepIds.has(String(row?.id ?? ""))).map((row) => {
    const hit = [...keptOpen, ...keptDone].find((entry) => entry.id === String(row?.id ?? ""));
    return hit;
  }).filter(Boolean);
}

/**
 * 这条委托现在还该不该继续拍。
 *
 * 换了参考照、档位被关了、或者挂太久了，都算作废：那时候画出来的图已经对不上，
 * 拍完也不该发出去。
 */
export function commissionStillValid(row, {
  referenceId = "", tier = "normal", now = Date.now(), maxAgeMs = COMMISSION_MAX_AGE_MS,
} = {}) {
  if (!row || row.status !== "pending") return false;
  if (!short(row.prompt, 4000)) return false;
  if (String(tier ?? "") === "off") return false;
  if (row.self && referenceId && String(row.referenceId ?? "") !== String(referenceId)) return false;
  const at = Date.parse(String(row.createdAt ?? ""));
  if (Number.isFinite(at) && now - at > maxAgeMs) return false;
  return true;
}

/**
 * 这一轮先发的那句话。
 *
 * 模型写了什么就发什么，一个字不改。
 *
 * 以前这里会把「给你看看」这类预告整句换掉，换成写死的一句「我去拍一张，等会儿发你哈～」——
 * 结果她连着好几轮看到一模一样的两句话，模型自己想说的话反而从来没露过面（2026-12-03 她点出来）。
 * 系统可以决定拍不拍、什么时候送，但不该替它开口。
 * 正文本来就空的话也不塞台词：图随后自己会到，不需要先喊一句。
 */
export function commissionOpeningText({ caption = "" } = {}) {
  return String(caption ?? "").trim();
}

/**
 * 自制表情那一轮的开场话。
 *
 * 表情不是照片，不能拿「我去拍一张」充数：实机（2026-12-02 13:10）它这么一说，
 * 下一轮那句话又被当成照片承诺，又多开了一单相机，两条线路挤在一轮里。
 */
export function stickerOpeningText(caption = "") {
  const text = String(caption ?? "").trim();
  // 正文已经有话说就照讲，不再因为它说了「弄一张」就整句换掉（2026-12-03）。
  if (text) return text;
  return "我这就去弄我那张表情，弄好丢给你看";
}

/** 图到了但手上没有现成的话时，最短的交代（2026-12-06）。 */
export const STICKER_DELIVERY_FALLBACK = "我那张弄好了，给你看";

/**
 * 自制表情送到时那句话。
 *
 * 表情没有「附件」这个外壳，只丢一张图过去她很蒙：得有一句交代是在给她看这件东西。
 *
 * 2026-12-06：她要求图真的到了就必须有一句交代，不能只丢一张图。
 * 但这句话不再复述上一轮那句承诺（她听过了）——复述一遍就像卡住重发。
 * 只有真答应过做一张时才补这一句；只是闲聊几句的返回空串，由调用点用
 * STICKER_DELIVERY_FALLBACK 兜底，图不会一声不响地到。
 */
export function stickerDeliveryText(caption = "") {
  const text = String(caption ?? "").trim();
  // 一个字都没写：这一句就是唯一的交代（跟旧口径一致）。
  if (!text) return STICKER_DELIVERY_FALLBACK;
  // 只是闲聊几句的不硬凑：没有答应过，就没有「弄好了」这回事。
  if (!/弄好|做好|给你|甩给|交差|做一张|弄一张|答应/u.test(text)) return "";
  // 不替她断定「跟说的一模一样」：没亲眼核对过就只说做好了、请她看。
  return "我那张表情做好了，你看看像不像。";
}

/** 完成进度只看最近这一段：再老的单已经不是她此刻要问的那张。 */
export const STICKER_STATUS_RECENT_MS = 24 * 60 * 60_000;

/**
 * 自制表情委托的完成进度（2026-12-06）。
 *
 * 她要知道的是「答应过的那张到底到没到」。只读账本和当前窗口，不写任何消息——
 * 这是给 ta 的上下文，不是聊天历史。
 *
 * 只认最近几张自制表情单（账本自己就有在挂/历史的数量上限）：
 *   · pending：还在后台做，没送到；
 *   · sent：只有当前聊天窗口里真能找到那个表情气泡，才算「刚送到」；
 *   · failed：这次没做出来。
 */
export function stickerCommissionStatusText(rows, { visibleStickerIds = null, limit = 3, now = Date.now(), recentMs = STICKER_STATUS_RECENT_MS } = {}) {
  const visible = visibleStickerIds instanceof Set ? visibleStickerIds : new Set();
  // 在挂的永远算（它本来就活不过半小时）；完事的只看最近这段，没有时点的算上。
  const stickerRows = (Array.isArray(rows) ? rows : []).filter((row) => {
    if (!row?.sticker) return false;
    if (row.status === "pending") return true;
    const at = Date.parse(String(row?.createdAt ?? ""));
    return !Number.isFinite(at) || now - at <= recentMs;
  });
  const lines = [];
  for (const row of stickerRows.slice(-limit)) {
    if (row.status === "pending") {
      lines.push("你答应她的那张自制表情还在后台做，没送到；别再说「我这就去弄」，也别当已经给她了。");
    } else if (row.status === "failed") {
      lines.push("你答应她的那张自制表情这次没做出来；她问起就说没成，别再说「马上弄好」。");
    } else if (row.status === "sent") {
      const id = String(row.attachmentId ?? "").trim();
      lines.push(id && visible.has(id)
        ? "你那张自制表情刚送到（还没确认她看到）；她问起就说已经发了，别重做。"
        : "账上记着你那张自制表情已发送，但当前聊天窗口里没找到它；别凭印象说「刚发了」。");
    }
  }
  if (!lines.length) return "";
  return `【自制表情的进度】${lines.join(" ")}`;
}

/**
 * 图拍好之后那条消息的配文。
 *
 * 一律只发图，不补字。
 *
 * 她这一轮已经把话说完了，那句原话不能再用一次——同一句话连着发两遍，
 * 后面那条还顶着图，看着就像卡住重发了一次（2026-11-28 实机）。
 * 当初预告过「给你看看」的，图本身就把它兑现了，不用再补一句「拍好了，给你看看～」：
 * 那句写死的话反复出现，看着像复读（2026-12-03 她点出来）。
 */
export function commissionCaptionText() {
  return "";
}
