/** 伙伴照片设置；候选、当前照和付费生成分开操作。 */
// 档位名一张表：可用的档位 id 由后端给（公开版四档，本机开发模式多一个测试档）。
const TIER_LABELS = { off: "关闭", less: "少一些", normal: "适中", more: "多一些", test: "测试" };
const BASE_TIERS = ["off", "less", "normal", "more"];
function node(tag, className = "", text = "") {
  const el = document.createElement(tag); el.className = className; el.textContent = text; return el;
}
function button(text, action, className = "soft-button") {
  const el = node("button", className, text); el.type = "button"; el.addEventListener("click", action); return el;
}
export function mountPartnerImageSettings(host, { agentId, api, apiWith, fetchImage, saveTier, isCurrent }) {
  let disposed = false, busy = false, data = null, selectedId = null, style = "", pendingGeneration = null;
  let generation = 0, refreshRevision = 0, pollTimer = null, pollFailures = 0, localBusy = false;
  let historyLimit = 8;
  const urls = new Set();
  const alive = () => !disposed && isCurrent();
  const encoded = encodeURIComponent(agentId);
  const tiers = node("div", "seg image-tier-options");
  tiers.setAttribute("role", "group"); tiers.setAttribute("aria-label", "这位伙伴的聊天照片档位");
  const tierHint = node("small", "detail-field-note image-tier-note", "全局总上限关闭或额度用完就不发，档位仍保留。开启自查时，审不过或审图不可用只发文字。生成即计次，作废不退，本地零点重置。");
  const usage = node("p", "detail-field-note image-usage-note", "正在读取照片设置…");
  const note = node("p", "detail-field-note image-operation-note"); note.setAttribute("role", "status");
  const preview = node("div", "reference-preview");
  const history = node("div", "reference-history");
  const description = node("textarea"); description.maxLength = 4000;
  description.placeholder = "不填则参考现有外貌；可写：头发长一点、眼睛偏绿…";
  description.setAttribute("aria-label", "外貌描述或本次调整");
  const styles = node("div", "seg reference-style-options");
  styles.setAttribute("role", "group"); styles.setAttribute("aria-label", "参考照画风");
  const customStyle = node("input"); customStyle.type = "text"; customStyle.maxLength = 500;
  customStyle.placeholder = "比如 清透水彩"; customStyle.hidden = true;
  customStyle.setAttribute("aria-label", "自定义画风");
  for (const [value, label] of [["", "跟随设定"], ["二次元插画", "二次元"], ["写实摄影", "写实"], ["custom", "自定义"]]) {
    const pick = button(label, () => {
      style = value; customStyle.hidden = value !== "custom";
      for (const child of styles.children) { const on = child === pick; child.classList.toggle("on", on); child.setAttribute("aria-pressed", String(on)); }
    }, value === "" ? "on" : "");
    pick.setAttribute("aria-pressed", String(value === ""));
    styles.append(pick);
  }
  const input = node("input"); input.type = "file"; input.accept = "image/png,image/jpeg,image/gif,image/webp"; input.hidden = true;
  const controls = node("div", "detail-actions reference-actions");
  const upload = button("上传图片", () => input.click());
  const fresh = button("生成新参考照", () => generate(false));
  const adjust = button("按这张调整", () => generate(true));
  const choose = button("用这张作为参考", select, "primary-button");
  controls.append(upload, fresh, adjust, choose);
  const confirmation = node("div", "reference-cost-confirm"); confirmation.hidden = true;
  confirmation.setAttribute("role", "group"); confirmation.setAttribute("aria-label", "确认本次生图花费");
  const confirmationActions = node("div", "detail-actions");
  const cancelGeneration = button("先不生成", () => {
    if (busy || !alive()) return;
    dismissConfirmation();
    if (alive()) note.textContent = "已取消，没有提交。";
  });
  const confirmGeneration = button("确认生成", async () => {
    if (!pendingGeneration || busy || !alive()) return;
    const payload = { ...pendingGeneration, prompt: description.value.trim(), style: style === "custom" ? customStyle.value.trim() : style, confirm: true };
    await operation(() => apiWith("POST", `image/reference/${encoded}/generate`, payload, 12000), true);
  }, "primary-button");
  confirmationActions.append(cancelGeneration, confirmGeneration);
  confirmation.append(node("p", "detail-field-note", "会消耗 Hana 生图额度，不占聊天每日次数；确认后才提交，不会自动重试。"), confirmationActions);
  const cost = node("p", "detail-field-note", "新图先存为候选，点「用这张作为参考」才会选用。生成与调整消耗 Hana 生图额度，不占聊天每日次数，每次单独确认。");
  const heading = node("h4", "", "参考照");
  const refreshCandidates = button("刷新候选", async () => {
    if (!alive()) return;
    refreshCandidates.disabled = true;
    try { await refresh(); if (alive() && !referenceRunning() && !data?.referenceGeneration) note.textContent = "候选已更新，没有重新生图。"; }
    catch (error) { if (alive()) note.textContent = `候选没读到：${error.message}。没有重新生图。`; }
    finally { if (alive()) refreshCandidates.disabled = false; }
  });
  const referenceHeading = node("div", "reference-heading"); referenceHeading.append(heading, refreshCandidates);
  const referenceSection = node("div", "reference-block"); referenceSection.append(referenceHeading, preview, history);
  const composeSection = node("div", "reference-compose"); composeSection.append(styles, customStyle, description, controls, confirmation, cost);
  host.append(tiers, tierHint, usage, referenceSection, composeSection, input, note);
  // 档位按钮按后端给的清单画；清单变了才重建，不每掁重绑事件。
  let tierSignature = "";
  function renderTiers(list) {
    const ids = (Array.isArray(list) && list.length ? list : BASE_TIERS).map(String);
    const signature = ids.join(",");
    if (signature === tierSignature) return;
    tierSignature = signature;
    tiers.replaceChildren();
    for (const value of ids) {
      const pick = button(TIER_LABELS[value] || value, async () => {
        if (busy || !alive()) return;
        setBusy(true); note.textContent = "正在保存…";
        try {
          if (await saveTier(value)) { await refresh(); if (alive()) note.textContent = "已保存"; }
          else if (alive()) note.textContent = "没能保存，原来的档位未变。";
        } catch (error) { if (alive()) note.textContent = error.message; }
        finally { if (alive()) setBusy(false); }
      });
      pick.dataset.tier = value; tiers.append(pick);
    }
  }
  renderTiers(BASE_TIERS);
  function dismissConfirmation() { pendingGeneration = null; confirmation.hidden = true; }
  const referenceRunning = () => data?.referenceGeneration?.status === "running";
  function setBusy(value) {
    localBusy = value;
    busy = value || referenceRunning();
    if (busy) dismissConfirmation();
    confirmGeneration.disabled = busy;
    cancelGeneration.disabled = busy;
    for (const el of [...controls.querySelectorAll("button"), ...tiers.querySelectorAll("button")]) el.disabled = busy;
    if (!busy) { adjust.disabled = !selectedId; choose.disabled = !selectedId || selectedId === data?.reference?.currentId; }
    fresh.textContent = referenceRunning() ? "参考照生成中…" : busy ? "请稍等…" : "生成新参考照";
  }
  function clearUrls() { for (const url of urls) URL.revokeObjectURL(url); urls.clear(); }
  async function imageInto(img, id, version) {
    try {
      const response = await fetchImage(`image/reference/${encoded}/${encodeURIComponent(id)}`);
      if (!response.ok) throw new Error("图片没能读取");
      const blob = await response.blob();
      if (!alive() || generation !== version) return;
      const url = URL.createObjectURL(blob); urls.add(url); img.src = url;
    } catch { if (alive() && generation === version) img.alt = "参考照暂时没能读取"; }
  }
  function paint() {
    if (!alive()) return;
    if (pendingGeneration) note.textContent = "本次还没提交，需要时重新点生成或调整。";
    dismissConfirmation();
    const version = ++generation;
    clearUrls(); preview.replaceChildren(); history.replaceChildren();
    renderTiers(data?.tiers);
    for (const child of tiers.children) { const on = child.dataset.tier === (data?.tier || "off"); child.classList.toggle("on", on); child.setAttribute("aria-pressed", String(on)); }
    const u = data?.usage;
    usage.textContent = data?.quotaError ? `${data.quotaError}。参考照仍可管理，聊天生图暂停。` : data?.globalTier === "off" ? "全局总上限已关闭，这位伙伴的档位仍保留。" : `这位伙伴今天已出 ${u?.partnerUsed ?? 0} 张（等待结果 ${u?.partnerPending ?? 0}）；全体 ${u?.globalUsed ?? 0} 张（等待结果 ${u?.globalPending ?? 0}）。`;
    const rows = data?.reference?.history || [];
    if (!rows.some(row => row.id === selectedId)) selectedId = data?.reference?.currentId || rows[0]?.id || null;
    const selected = rows.find(row => row.id === selectedId);
    if (selected) {
      const image = node("img"); image.alt = "当前查看的参考照候选";
      preview.append(image, node("small", "detail-field-note", selectedId === data.reference.currentId ? "正在使用" : "候选 · 未选用"));
      void imageInto(image, selected.id, version);
    } else preview.append(node("p", "detail-field-note", "还没有参考照。仍可拍物件和风景，不会凭空生成自己的脸。"));
    for (const row of rows.slice(0, historyLimit)) {
      const thumb = button("", () => { if (!busy) { selectedId = row.id; paint(); } }, `reference-thumb${row.id === selectedId ? " on" : ""}`);
      const image = node("img"); image.alt = row.id === data.reference.currentId ? "当前参考照" : "历史候选";
      thumb.setAttribute("aria-label", `${image.alt}，${row.source === "upload" ? "上传" : "生成"}`);
      thumb.append(image); history.append(thumb); void imageInto(image, row.id, version);
    }
    if (rows.length > historyLimit) history.append(button("更多候选", () => { if (!busy) { historyLimit += 8; paint(); } }));
    setBusy(localBusy);
  }
  function schedulePoll() {
    clearTimeout(pollTimer); pollTimer = null;
    if (!alive() || !referenceRunning() || pollFailures >= 3) return;
    pollTimer = setTimeout(async () => {
      pollTimer = null;
      try { await refresh(); }
      catch (error) {
        if (!alive()) return;
        pollFailures++;
        note.textContent = `进度没读到：${error.message}。不会重新生图，可点「刷新候选」。`;
        schedulePoll();
      }
    }, 1500);
  }
  async function refresh(next) {
    clearTimeout(pollTimer); pollTimer = null;
    const revision = ++refreshRevision;
    const result = next || await api("GET", `image/partner/${encoded}`);
    if (!alive() || revision !== refreshRevision) return;
    if (!Array.isArray(result?.reference?.history)) throw new Error("候选列表回包不完整");
    const head = result.reference.history[0]?.id;
    const changed = JSON.stringify(data) !== JSON.stringify(result);
    if (!data || head !== data.reference?.history?.[0]?.id) selectedId = head || null;
    data = result; pollFailures = 0;
    if (changed) paint(); else setBusy(localBusy);
    if (referenceRunning()) note.textContent = "参考照正在后台生成，完成后会显示，不要重复生成。";
    else if (data.referenceGeneration?.status === "succeeded") note.textContent = "新候选已显示，没有自动选用。";
    else if (data.referenceGeneration?.status === "failed") note.textContent = `本次没取回结果：${data.referenceGeneration.error || "请查看应用诊断"}。未自动重试。`;
    schedulePoll();
  }
  async function operation(action, candidate = false) {
    if (busy || !alive()) return;
    const beforeHead = data?.reference?.history?.[0]?.id;
    const beforeJob = data?.referenceGeneration?.id;
    setBusy(true); note.textContent = "正在处理，请稍候…";
    try {
      const result = await action();
      if (alive()) {
        if (candidate) selectedId = result?.reference?.history?.[0]?.id || selectedId;
        await refresh(result);
        if (!referenceRunning() && data?.referenceGeneration?.status !== "failed") note.textContent = "已保存，没有替换当前参考照。";
      }
    } catch (error) {
      if (alive()) {
        // 提交回包丢失不等于生成失败；只重新读取状态，绝不重发POST。
        try { await refresh(); } catch { /* 留下原错误和手动只读刷新入口 */ }
        if (alive() && !referenceRunning() && data?.reference?.history?.[0]?.id === beforeHead && data?.referenceGeneration?.id === beforeJob) note.textContent = `没能完成：${error.message}。未自动重试。`;
      }
    }
    finally { if (alive()) setBusy(false); }
  }
  function generate(useBase) {
    if (busy || (useBase && !selectedId) || !alive()) return;
    pendingGeneration = useBase ? { baseId: selectedId } : {};
    confirmation.hidden = false;
    note.textContent = "请确认本次花费，确认前不会提交。";
  }
  async function select() {
    if (!selectedId) return;
    await operation(() => api("PUT", `image/reference/${encoded}`, { referenceId: selectedId }));
  }
  input.addEventListener("change", () => {
    const file = input.files?.[0]; input.value = "";
    if (!file || busy) return;
    if (file.size > 10 * 1024 * 1024) { note.textContent = "单张图片上限 10MB。"; return; }
    void operation(async () => {
      const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error("图片读取失败")); reader.readAsDataURL(file); });
      return api("POST", `image/reference/${encoded}`, { image: { name: file.name, mimeType: file.type, data: dataUrl } });
    }, true);
  });
  setBusy(true);
  void refresh().catch(error => { if (alive()) note.textContent = `照片设置没读出来：${error.message}`; }).finally(() => { if (alive()) setBusy(false); });
  const dispose = () => { disposed = true; dismissConfirmation(); clearTimeout(pollTimer); refreshRevision++; generation++; clearUrls(); window.removeEventListener("pagehide", dispose); };
  window.addEventListener("pagehide", dispose, { once: true });
  return dispose;
}
