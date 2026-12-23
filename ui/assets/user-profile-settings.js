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
  note.textContent = `已存一张${profile.photoAt ? `（${String(profile.photoAt).slice(0, 10)}）` : ""}。仅本机，仅用于含你的画面。`;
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
    paintStatus(data.status, data.statusChoices, data.autoStatus);
  } catch { /* 打不开就先空着，保存时再试 */ }
}

async function upload(file) {
  const note = node("profile-photo-note");
  if (note) note.textContent = "正在识图，自动填入空项…";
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
        ? "已存入，识别的项目已填入，记得保存。"
        : "已存入，这轮没识别出内容，可手动填写。";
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
    if (note) note.textContent = "已删除，之后画你不再用这张图。";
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

/* ── 我的状态（2026-12-17）──────────────────────────
 * 她自己挂的牌子：预设、自定义、不挂。挂在聊天里她自己的头像角上，伙伴读得到。
 * 选了就存，不跟着下面那个「保存」按钮：换个状态不该还得记着去点别的。
 */
let myStatus = null;
let myStatusChoices = [];
let myAutoStatus = null;

/** 预设胶囊上的小图标：跟聊天里角标同一套路径（小芽套 2026-12-22），选的时候一眼看出长啥样。 */
const STATUS_ICON_PATHS = {
  chat: [
    "M5.2 7.2c0-1.4 1.1-2.5 2.5-2.5h8.6c1.4 0 2.5 1.1 2.5 2.5v6c0 1.4-1.1 2.5-2.5 2.5h-4.1L8.2 19.4v-3.7H7.7c-1.4 0-2.5-1.1-2.5-2.5Z",
    "M9 10.2h.01",
    "M12 10.2h.01",
    "M14.9 10.2h.01",
  ],
  bloom: [
    "M9.25 7.9a2.75 2.75 0 1 0 5.5 0a2.75 2.75 0 1 0 -5.5 0Z",
    "M13.43 10.94a2.75 2.75 0 1 0 5.5 0a2.75 2.75 0 1 0 -5.5 0Z",
    "M11.84 15.86a2.75 2.75 0 1 0 5.5 0a2.75 2.75 0 1 0 -5.5 0Z",
    "M6.66 15.86a2.75 2.75 0 1 0 5.5 0a2.75 2.75 0 1 0 -5.5 0Z",
    "M5.07 10.94a2.75 2.75 0 1 0 5.5 0a2.75 2.75 0 1 0 -5.5 0Z",
    "M9.8 12.3a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0Z",
    "M11.15 12.3a.85 .85 0 1 0 1.7 0a.85 .85 0 1 0 -1.7 0Z",
  ],
  idle: [
    "M3.9 12c2.6-3.7 7.2-4.7 10.7-2.6 1.4.9 2.3 1.8 2.8 2.6-.5.8-1.4 1.7-2.8 2.6-3.5 2.1-8.1 1.1-10.7-2.6Z",
    "M17.2 12c1.4-1.6 2.8-2.3 3.7-2.4-.5 1.5-.5 3.3 0 4.8-.9-.1-2.3-.8-3.7-2.4Z",
    "M7.7 11.3h.01",
  ],
  gamepad: [
    "M7.3 8.1h9.4a4.1 4.1 0 0 1 3.9 4.9l-.7 3.1a2.1 2.1 0 0 1-3.8.8l-1.2-1.7H9.1l-1.2 1.7a2.1 2.1 0 0 1-3.8-.8l-.7-3.1a4.1 4.1 0 0 1 3.9-4.9Z",
    "M8.3 11.1v2.4M7.1 12.3h2.4",
    "M15.1 11.5h.01",
    "M16.9 13h.01",
  ],
  check: ["M5.2 12.7l4.3 4.2L18.9 7.4"],
  quiet: [
    "M12 19.5C8.1 16.3 4.8 13.5 4.8 9.6a3.7 3.7 0 0 1 7.2-1.6 3.7 3.7 0 0 1 7.2 1.6c0 3.9-3.3 6.7-7.2 9.9Z",
  ],
  away: [
    "M4.7 18.6 5.7 15 16.4 4.3a1.8 1.8 0 0 1 2.5 0l.8.8a1.8 1.8 0 0 1 0 2.5L9 18.3l-4.3.3Z",
    "M14.8 5.9l3.3 3.3",
  ],
  resting: [
    "M5.2 10.6h10.6v4.3a4.1 4.1 0 0 1-4.1 4.1H9.3a4.1 4.1 0 0 1-4.1-4.1Z",
    "M15.8 11.7h1.2a2.2 2.2 0 0 1 0 4.4h-1.2",
    "M9.6 4.3c-.8 1.3.8 2.2 0 3.6",
    "M13 4.9c-.6 1 .6 1.8 0 3",
    "M5.4 20h12.2",
  ],
  sleeping: [
    "M19.6 14.5A8 8 0 1 1 11.2 4a6.8 6.8 0 0 0 8.4 10.5Z",
    "M17 3.7c.36 1.8 1.14 2.58 2.94 2.94-1.8.36-2.58 1.14-2.94 2.94-.36-1.8-1.14-2.58-2.94-2.94 1.8-.36 2.58-1.14 2.94-2.94Z",
  ],
  tired: [
    "M5.2 8.2h12.4a2 2 0 0 1 2 2v3.6a2 2 0 0 1-2 2H5.2a2 2 0 0 1-2-2v-3.6a2 2 0 0 1 2-2Z",
    "M20.6 10.6v3.6",
    "M6.4 10.8v3.2",
  ],
  dots: ["M7 12h.01", "M12 12h.01", "M17 12h.01"],
  custom: [
    "M11 4.2c.6 3.9 2.1 5.4 6 6-3.9.6-5.4 2.1-6 6-.6-3.9-2.1-5.4-6-6 3.9-.6 5.4-2.1 6-6Z",
    "M18.3 15.4c.25 1.1.75 1.6 1.8 1.8-1.05.25-1.55.75-1.8 1.8-.25-1.05-.75-1.55-1.8-1.8 1.05-.2 1.55-.7 1.8-1.8Z",
  ],
};

function statusIcon(name) {
  const key = STATUS_ICON_PATHS[name] ? name : "custom";
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", `state-ico state-ico--${key}`);
  for (const d of STATUS_ICON_PATHS[key]) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

function statusLabelOf(status) {
  return status ? String(status.type === "custom" ? status.title : status.label ?? "") : "";
}

function paintStatus(status, choices = myStatusChoices, autoStatus = myAutoStatus) {
  myStatus = status ?? null;
  myAutoStatus = autoStatus && typeof autoStatus === "object" ? autoStatus : null;
  if (Array.isArray(choices)) myStatusChoices = choices;
  const list = node("my-status-chips");
  if (list) {
    const currentId = myStatus?.type === "common" ? myStatus.id : "";
    const chips = myStatusChoices.map((row) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `my-status-chip${row.id === currentId ? " on" : ""}`;
      chip.dataset.tone = row.tone || "";
      // 跟聊天里一样的小圆片图标：没选前就看得出挂上是什么样子。
      const mark = document.createElement("span");
      mark.className = "my-status-mark";
      mark.setAttribute("aria-hidden", "true");
      mark.appendChild(statusIcon(row.icon || row.id));
      const text = document.createElement("span");
      text.textContent = row.label;
      chip.append(mark, text);
      if (row.description) chip.title = row.description;
      chip.addEventListener("click", () => {
        // 再点一下已经挂着的，就是摘掉。
        void saveStatus(row.id === currentId ? null : { type: "common", id: row.id });
      });
      return chip;
    });
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = `my-status-chip my-status-clear${myStatus ? "" : " on"}`;
    clear.textContent = "不挂";
    clear.addEventListener("click", () => void saveStatus(null));
    chips.push(clear);
    list.replaceChildren(...chips);
  }
  const titleInput = node("my-status-title");
  if (titleInput) titleInput.value = myStatus?.type === "custom" ? (myStatus.title ?? "") : "";
  const descInput = node("my-status-desc");
  if (descInput) descInput.value = myStatus?.type === "custom" ? (myStatus.description ?? "") : "";
  const note = node("my-status-note");
  if (note) {
    if (myAutoStatus) {
      // 听歌时系统自动顶上来（2026-12-18）：手动那块还在，歌停了/散场了会自动露回去。
      const autoLabel = statusLabelOf(myAutoStatus);
      const manualLabel = myStatus ? statusLabelOf(myStatus) : "";
      const what = myAutoStatus.id === "together" ? "正和人一起听歌" : "正在听歌";
      note.textContent = `这会儿${what}，头像上自动显示「${autoLabel}」${manualLabel ? `；停下后回到你挂的「${manualLabel}」` : "；停下后不挂状态"}。`;
    } else if (myStatus) {
      note.textContent = `现在挂着：「${statusLabelOf(myStatus)}」`;
    } else {
      note.textContent = "现在没挂状态。";
    }
  }
}

async function saveStatus(status) {
  const note = node("my-status-note");
  try {
    const data = await request("POST", "profile/status", { status });
    paintStatus(data.status, data.statusChoices, data.autoStatus);
  } catch (error) {
    if (note) note.textContent = `没存上：${error.message}`;
  }
}

node("my-status-custom-save")?.addEventListener("click", () => {
  const title = String(node("my-status-title")?.value ?? "").trim();
  const note = node("my-status-note");
  if (!title) {
    if (note) note.textContent = "先写个名字，比如 在赶工。";
    return;
  }
  void saveStatus({ type: "custom", title, description: String(node("my-status-desc")?.value ?? "").trim() });
});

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
    state.textContent = summary?.active === row.id ? "在穿" : row.ready ? "已定" : "未定";
    cell.append(name, state);
    // 「在穿」得有个跟「已定」不一样的硬标记，光靠边框分不出来。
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
      ? "比如 改成白色、再长一点"
      : `可空着，比如 ${closetPlaceholderFor(styleId)}`;
  }
  const redo = node("closet-redo");
  if (redo) redo.textContent = ready ? "重做" : "生成";
  const wear = node("closet-wear");
  const remove = node("closet-remove");
  // 正在穿的那套，「换上」得退下去，不然她会以为还没换上。
  const isActive = closetState?.active === styleId;
  if (wear) {
    wear.hidden = !ready;
    wear.textContent = isActive ? "正在穿" : "换上";
    wear.disabled = isActive;
  }
  if (remove) remove.hidden = !ready;
  // 先说清楚“你现在看的是哪套”，再谈它穿没穿上。
  const head = node("closet-detail-head");
  if (head) {
    head.textContent = `${row?.name ?? ""}${isActive ? " · 在穿" : ready ? " · 已定" : " · 未定"}`;
  }
  const note = node("closet-note");
  if (note && !keepNote) {
    note.textContent = !ready
      ? "还没定过。点「生成」只画衣服、不画人，会消耗 Hana 生图额度。"
      : isActive ? "画你时穿的就是这套。" : "点「换上」后，画你时才穿这套。";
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
    sport: "速干运动套装",
    work: "衬衫西裤加外套",
    neutral: "宽松直筒、灰黑米白",
    school: "水手服配百褶裙",
    sweet: "蕾丝蓬蓬裙",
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
  closetFeedback(`正在画「${name}」…`);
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
        closetFeedback(`「${name}」已定。想改就写一句，再点「重做」。`);
        return;
      }
      const failure = data.closet?.errors?.[styleId];
      if (failure) {
        closetFeedback(`没画成：${failure}`);
        return;
      }
      if (!(data.closet?.generating ?? []).includes(styleId)) {
        closetFeedback("这次没拿到结果，再试一次。");
        return;
      }
    }
    closetFeedback("等得有点久，稍后再打开这页看看。");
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
    closetFeedback("之后画你穿你这一身。");
  } catch (error) {
    closetFeedback(`没换成：${error.message}`);
  }
}

async function wearClosetStyle() {
  if (!closetSelected) return;
  try {
    const data = await request("POST", "closet/active", { styleId: closetSelected });
    paintCloset(data.closet);
    closetFeedback("之后画你穿这套。");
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