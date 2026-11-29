/**
 * 「关于我」设置页（2026-11-27）。
 *
 * 单独一个文件挂进设置页：不挤进那个已经很大的内联脚本里，
 * 也不跟别的设置共用保存链路——它只做三件事：读出来、改、存回去。
 *
 * 传图那一步会让识图先填一遍，但只填还空着的项：她选过的，机器不许盖。
 *
 * 服装不做分类勾选（2026-11-27 改）：风格千人千面，列多少都会漏，
 * 填表的成本还全压在她身上。衣服交给「聊天里她自己说过的」+ 场景，不靠一张清单猜。
 */
import { hana as localHana } from "./sdk.js";

// 跟设置页主脚本用同一个解析：真的那个 hana 往往是父窗口注入的，
// 直接用 sdk 里的默认实例会找不到 appSurfaceSession，一传图就报错。
const hana = window.parent !== window && window.parent.__chahuahuiHana
  ? window.parent.__chahuahuiHana
  : localHana;

const CHOICES = {
  gender: [["female", "女"], ["male", "男"], ["other", "其他"], ["unset", "不想说"]],
  height: [["short", "偏矮"], ["medium", "中等"], ["tall", "偏高"], ["unset", "不想说"]],
  build: [["slim", "偏瘦"], ["normal", "匀称"], ["sturdy", "偏壮"], ["full", "丰润"], ["unset", "不想说"]],
  hairLength: [["short", "短发"], ["shoulder", "齐肩"], ["long", "长发"], ["unset", "不想说"]],
  hairStyle: [["straight", "直发"], ["wavy", "微卷"], ["curly", "卷发"], ["unset", "不想说"]],
};

const node = (id) => document.getElementById(id);
const selects = () => ({
  gender: node("profile-gender"),
  height: node("profile-height"),
  build: node("profile-build"),
  hairLength: node("profile-hair-length"),
  hairStyle: node("profile-hair-style"),
});
let photoUrl = "";

/**
 * 改完 select.value 得让美化过的那个下拉跟上。
 *
 * beautify-select 把原生 select 藏起来了，它盯的是 attribute 和子节点变化，
 * 不盯 value 这个 property；不 touch 一下，界面上还停在旧标签上。
 */
function syncSelect(select) {
  if (!select) return;
  select.setAttribute("data-profile-value", select.value);
}

async function request(method, sub, body, timeoutMs = 8000) {
  const init = { method, signal: AbortSignal.timeout(timeoutMs) };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const res = await hana.api.fetch(String(sub).replace(/^\//u, ""), init);
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { ok: false, error: { message: text.slice(0, 200) } }; }
  if (!res.ok || data?.ok === false) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return data;
}

function fillControls() {
  for (const [key, options] of Object.entries(CHOICES)) {
    const select = selects()[key];
    if (!select || select.children.length) continue;
    select.replaceChildren(...options.map(([value, label]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      return option;
    }));
  }
}

async function paintPhoto(profile) {
  const preview = node("profile-photo-preview");
  const img = node("profile-photo-img");
  const note = node("profile-photo-note");
  if (!preview || !img || !note) return;
  if (!profile?.photo) {
    preview.hidden = true;
    img.removeAttribute("src");
    if (photoUrl) { URL.revokeObjectURL(photoUrl); photoUrl = ""; }
    note.textContent = "还没传。";
    return;
  }
  note.textContent = `已存一张${profile.photoAt ? `（${String(profile.photoAt).slice(0, 10)}）` : ""}。只存在本机，只用来生成你出现的画面。`;
  preview.hidden = false;
  try {
    const res = await hana.api.fetch("profile/photo", { method: "GET" });
    if (!res.ok) throw new Error("read failed");
    const blob = await res.blob();
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = URL.createObjectURL(blob);
    img.src = photoUrl;
  } catch { preview.hidden = true; }
}

function paint(profile) {
  const p = profile ?? {};
  const nickname = node("profile-nickname");
  if (nickname) nickname.value = p.nickname ?? "";
  for (const [key, select] of Object.entries(selects())) {
    if (!select) continue;
    const value = String(p[key] ?? "unset");
    select.value = CHOICES[key].some(([option]) => option === value) ? value : "unset";
    syncSelect(select);
  }
  const note = node("profile-note");
  if (note) note.value = p.note ?? "";
  const signature = node("profile-signature");
  if (signature) signature.value = p.signature ?? "";
  void paintPhoto(p);
}

/** 识图只补空位：已经选好的项不被机器覆盖。 */
function applyPatch(patch) {
  if (!patch) return false;
  let touched = false;
  for (const [key, select] of Object.entries(selects())) {
    if (!select || select.value !== "unset") continue;
    const value = String(patch[key] ?? "unset");
    if (value !== "unset" && CHOICES[key].some(([option]) => option === value)) {
      select.value = value;
      syncSelect(select);
      touched = true;
    }
  }
  const note = node("profile-note");
  if (note && !note.value.trim() && patch.note) {
    note.value = String(patch.note).slice(0, 200);
    touched = true;
  }
  // 标志特征：识图能看出来的先填上，她自己写过的就不动。
  const signature = node("profile-signature");
  if (signature && !signature.value.trim() && patch.signature) {
    signature.value = String(patch.signature).slice(0, 80);
    touched = true;
  }
  return touched;
}

function readControls() {
  const fields = selects();
  return {
    nickname: node("profile-nickname")?.value ?? "",
    ...Object.fromEntries(Object.keys(CHOICES).map((key) => [key, fields[key]?.value ?? "unset"])),
    note: node("profile-note")?.value ?? "",
    signature: node("profile-signature")?.value ?? "",
  };
}

async function load() {
  fillControls();
  try {
    const data = await request("GET", "profile");
    paint(data.profile);
  } catch { /* 打不开就先空着，保存时再试 */ }
}

async function upload(file) {
  const note = node("profile-photo-note");
  if (note) note.textContent = "正在看图，顺手把能认出来的填上…";
  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(new Error("读不了这张图"));
      reader.readAsDataURL(file);
    });
    const data = await request("POST", "profile/photo", { image: { data: dataUrl } }, 60000);
    paint(data.profile);
    const filled = applyPatch(data.patch);
    if (note) {
      note.textContent = filled
        ? "图存上了，看到的几项已经填好，你改完记得保存。"
        : "图存上了。识图这轮没读到东西，手填也一样。";
    }
  } catch (error) {
    if (note) note.textContent = `没存上：${error.message}`;
  }
}

async function clearPhoto() {
  const note = node("profile-photo-note");
  try {
    const data = await request("DELETE", "profile/photo");
    paint(data.profile);
    if (note) note.textContent = "已经删掉了，画面上不会再出现你。";
  } catch (error) {
    if (note) note.textContent = `没删成：${error.message}`;
  }
}

async function save() {
  const feedback = node("profile-save-note");
  try {
    const data = await request("POST", "profile", { profile: readControls() });
    paint(data.profile);
    if (feedback) feedback.textContent = "已保存";
  } catch (error) {
    if (feedback) feedback.textContent = `没存上：${error.message}`;
  }
}

fillControls();
node("profile-save")?.addEventListener("click", () => void save());node("profile-photo-pick")?.addEventListener("click", () => node("profile-photo-input")?.click());
node("profile-photo-input")?.addEventListener("change", (event) => {
  const file = event.target?.files?.[0];
  if (event.target) event.target.value = "";
  if (file) void upload(file);
});
node("profile-photo-clear")?.addEventListener("click", () => void clearPhoto());
void load();

/* ── 衣橱（2026-11-27）──────────────────────────────
 * 九档风格，每套一张参考图。图是锚：定下来就不再随场乱换。
 * 不满意的用「想怎么改」写一句，重做时会把旧的当参考，只改那一处。
 */
let closetState = null;
let closetSelected = "";
let closetSignature = "";

function closetImageUrl(styleId, version = "") {
  const suffix = version ? `?t=${encodeURIComponent(version)}` : "";
  return `closet/${encodeURIComponent(styleId)}/image${suffix}`;
}

/**
 * 把图读成 blob 再挂上。
 *
 * 不能直接给 img.src 一个相对路径：那会按页面地址去拼，变成 ui/closet/...，
 * 结果就是一张裂图（2026-11-27 实机上碰到的就是这个）。
 */
const closetImageCache = new Map();

function paintClosetImage(img, styleId, version) {
  if (!img) return;
  // 「用我这身」用的是她那张形象图，没另外存一份。
  const isOwn = styleId === "own";
  const key = isOwn ? "own@photo" : `${styleId}@${version}`;
  const path = isOwn ? "profile/photo" : closetImageUrl(styleId, version);
  const cached = closetImageCache.get(key);
  if (cached) { img.src = cached; return; }
  void (async () => {
    try {
      const res = await hana.api.fetch(path, { method: "GET" });
      if (!res.ok) return;
      const blob = await res.blob();
      if (!blob.size) return;
      const url = URL.createObjectURL(blob);
      closetImageCache.set(key, url);
      if (img.isConnected) img.src = url;
    } catch { /* 读不到就先空着，下次轮询再试 */ }
  })();
}

function paintCloset(summary) {
  closetState = summary ?? null;
  const grid = node("closet-grid");
  if (!grid) return;
  // 轮询每两秒一次，状态没变就不重画：重建九格会让九张图跟着重拉。
  const signature = JSON.stringify(summary ?? null);
  if (signature === closetSignature) return;
  closetSignature = signature;
  const styles = Array.isArray(summary?.styles) ? summary.styles : [];
  grid.replaceChildren(...styles.map((row) => {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "closet-cell";
    cell.dataset.style = row.id;
    cell.dataset.ready = row.ready ? "true" : "false";
    cell.dataset.active = summary?.active === row.id ? "true" : "false";
    if (row.ready) {
      const img = document.createElement("img");
      img.className = "closet-thumb";
      img.alt = `${row.name}这套的参考图`;
      img.loading = "lazy";
      paintClosetImage(img, row.id, row.at);
      cell.append(img);
    } else {
      const blank = document.createElement("div");
      blank.className = "closet-thumb";
      cell.append(blank);
    }
    const name = document.createElement("span");
    name.className = "closet-name";
    name.textContent = row.name;
    const state = document.createElement("span");
    state.className = "closet-state";
    state.textContent = summary?.active === row.id ? "今天穿这套" : row.ready ? "已定" : "还没定";
    cell.append(name, state);
    // 「今天穿这套」得有个跟「已定」不一样的硬标记，光靠边框分不出来。
    if (summary?.active === row.id) {
      const badge = document.createElement("span");
      badge.className = "closet-badge";
      badge.textContent = "今天";
      cell.append(badge);
    }
    cell.addEventListener("click", () => {
      // 自定义那一格直接用她现成的图，不生成、不花额度。
      if (row.own) { void wearClosetOwn(row.id); return; }
      selectClosetStyle(row.id);
    });
    return cell;
  }));
  if (closetSelected) selectClosetStyle(closetSelected, { keepNote: true });
}

function selectClosetStyle(styleId, { keepNote = false } = {}) {
  closetSelected = styleId;
  const row = closetState?.styles?.find((item) => item.id === styleId) ?? null;
  const detail = node("closet-detail");
  if (!detail) return;
  // 没定过的也要打开：里面有一个明确的「生成这一套」，不靠点格子就默默花一次生图。
  detail.hidden = false;
  const ready = row?.ready === true;
  const img = node("closet-image");
  const preview = document.querySelector(".closet-preview");
  if (preview) preview.hidden = !ready;
  if (img && ready) paintClosetImage(img, row.id, row.at);
  const change = node("closet-change");
  if (change) {
    if (!keepNote) change.value = "";
    change.placeholder = ready
      ? "比如 颜色换成白色、裙子再长一点"
      : `想要什么样子？可以空着，比如 ${closetPlaceholderFor(styleId)}`;
  }
  const redo = node("closet-redo");
  if (redo) redo.textContent = ready ? "重新生成" : "生成这一套";
  const wear = node("closet-wear");
  const remove = node("closet-remove");
  // 正在穿的那套，「就穿这套」得退下去，不然她会以为还没换上。
  const isActive = closetState?.active === styleId;
  if (wear) {
    wear.hidden = !ready;
    wear.textContent = isActive ? "现在穿的就是这套" : "就穿这套";
    wear.disabled = isActive;
  }
  if (remove) remove.hidden = !ready;
  // 先说清楚“你现在看的是哪套”，再谈它穿没穿上。
  const head = node("closet-detail-head");
  if (head) {
    head.textContent = `正在看：${row?.name ?? ""}${isActive ? "（就是今天穿的这套）" : ready ? "（还没换上）" : "（还没定过）"}`;
  }
  const note = node("closet-note");
  if (note && !keepNote) {
    note.textContent = !ready
      ? "还没定过。点「生成这一套」让她画一套出来，只画衣服、不画人。"
      : isActive ? "现在画你时穿的就是这套。" : "点「就穿这套」之后，画你时才会换上它。";
  }
  for (const cell of document.querySelectorAll("#closet-grid .closet-cell")) {
    cell.dataset.selected = cell.dataset.style === styleId ? "true" : "false";
  }
}

/** 每一档给一句占位提示，不写也能生成。 */
function closetPlaceholderFor(styleId) {
  const hints = {
    home: "宽松棉质两件套",
    casual: "灰色卫衣配牛仔",
    sport: "速干运动套装配跑鞋",
    work: "衬衫西裤加一件外套",
    neutral: "宽松直筒、灰黑米白",
    school: "JK 水手服配百褶裙",
    sweet: "蕾丝蓬蓬裙那一类",
    retro: "格纹高腰阔腿裤",
    cool: "机车夹克、深色",
  };
  return hints[styleId] ?? "喜欢的颜色和款式";
}

function closetFeedback(text) {
  const note = node("closet-note");
  if (note) note.textContent = text;
}

async function loadCloset() {
  try {
    const data = await request("GET", "closet");
    paintCloset(data.closet);
  } catch { /* 打不开就先空着 */ }
}

async function generateClosetStyle(styleId, change) {
  closetSelected = styleId;
  const name = closetState?.styles?.find((row) => row.id === styleId)?.name ?? "这套";
  // 重做要认出“新版回来了”：只有 at 变了才算新的一张。
  const beforeAt = closetState?.styles?.find((row) => row.id === styleId)?.at ?? "";
  closetFeedback(`正在画「${name}」，要等一会儿…`);
  const buttons = ["closet-redo", "closet-wear", "closet-remove"]
    .map((id) => node(id)).filter(Boolean);
  buttons.forEach((button) => { button.disabled = true; });
  try {
    // 生图在那头是异步跑的：这里先拿到“已经开始”，再自己轮询看它画完没有。
    await request("POST", `closet/${encodeURIComponent(styleId)}/generate`, { change }, 30000);
    const deadline = Date.now() + 200000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const data = await request("GET", "closet");
      paintCloset(data.closet);
      const row = data.closet?.styles?.find((item) => item.id === styleId) ?? null;
      if (row?.ready && row.at !== beforeAt) {
        selectClosetStyle(styleId);
        closetFeedback(`「${name}」定下来了。不满意就在上面写一句想怎么改，再重做一版。`);
        return;
      }
      const failure = data.closet?.errors?.[styleId];
      if (failure) {
        closetFeedback(`没画成：${failure}`);
        return;
      }
      if (!(data.closet?.generating ?? []).includes(styleId)) {
        closetFeedback("这轮没拿到结果，再点一次试试。");
        return;
      }
    }
    closetFeedback("画得比平时久，还没回来。过一会儿再打开这一页看看。");
  } catch (error) {
    closetFeedback(`没画成：${error.message}`);
  } finally {
    // 「就穿这套」的解禁交给 selectClosetStyle：正在穿的那套本来就该是禁用的。
    for (const id of ["closet-redo", "closet-remove"]) {
      const button = node(id);
      if (button) button.disabled = false;
    }
    if (closetSelected) selectClosetStyle(closetSelected, { keepNote: true });
  }
}

async function wearClosetOwn(styleId) {
  try {
    const data = await request("POST", "closet/active", { styleId });
    paintCloset(data.closet);
    closetFeedback("以后画你就穿你自己那身了。");
  } catch (error) {
    closetFeedback(`没换成：${error.message}`);
  }
}

async function wearClosetStyle() {
  if (!closetSelected) return;
  try {
    const data = await request("POST", "closet/active", { styleId: closetSelected });
    paintCloset(data.closet);
    closetFeedback("以后画你就穿这套了。");
  } catch (error) {
    closetFeedback(`没换成：${error.message}`);
  }
}

async function removeClosetStyle() {
  if (!closetSelected) return;
  try {
    const data = await request("DELETE", `closet/${encodeURIComponent(closetSelected)}`);
    paintCloset(data.closet);
    node("closet-detail").hidden = true;
    closetSelected = "";
  } catch (error) {
    closetFeedback(`没删成：${error.message}`);
  }
}

node("closet-wear")?.addEventListener("click", () => void wearClosetStyle());
node("closet-remove")?.addEventListener("click", () => void removeClosetStyle());
node("closet-redo")?.addEventListener("click", () => {
  if (!closetSelected) return;
  const change = node("closet-change")?.value ?? "";
  void generateClosetStyle(closetSelected, change);
});
void loadCloset();