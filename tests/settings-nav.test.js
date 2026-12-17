/**
 * 桌面设置：返回按走过的路退（2026-12-17 改）。
 *
 * 1. 从齿轮进设置：总目录 → 分项 → 返回总目录 → 返回聊天，和以前一样。
 * 2. 从聊天点自己头像空降「关于我」：返回栈里只有聊天 → 一下回聊天。
 * 3. 从聊天点伙伴头像空降伙伴目录：返回栈里只有聊天和这位伙伴 → 一下回聊天；
 *    点进分项再退，回伙伴目录，再退回聊天，每一步都是她真走过的。
 * 4. 伙伴名单/伙伴表达这些结构照旧：名单只落名单，分项不另摆返回。
 *
 * 导航函数原样抠出来跑（假 DOM、假状态），不抄一份实现。
 */
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";

const html = fs.readFileSync(new URL("../ui/settings.html", import.meta.url), "utf8");
const plain = (value) => JSON.parse(JSON.stringify(value));
const chat = () => ({ kind: "chat" });
const index = () => ({ kind: "index" });
const partnersList = () => ({ kind: "partners-list" });
const tab = (name) => ({ kind: "tab", tab: name });
const partner = (agentId, detailTab = "directory") => ({ kind: "partner", agentId, detailTab });

/** 从设置页里把某个函数原样抠出来。 */
function extractFunction(name) {
  const at = html.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `设置页里找不到函数 ${name}`);
  const open = html.indexOf("{", html.indexOf(")", at));
  let depth = 0;
  for (let i = open; i < html.length; i += 1) {
    if (html[i] === "{") depth += 1;
    else if (html[i] === "}") {
      depth -= 1;
      if (!depth) return html.slice(at, i + 1);
    }
  }
  throw new Error(`函数 ${name} 没抠完整`);
}

const NAV_CODE = [
  "partnerLevel", "navViewKey", "pushNavView", "navViewBackName",
  "paintPartnerListVisibility", "paintIndexBackLabel", "showPartnerList", "restoreNavView", "stepBack",
].map(extractFunction).join("\n");

/** 装起导航那几个函数，状态可设；打开伙伴页、切 tab 是桩，只记被叫过什么。 */
function setup(options = {}) {
  const {
    activeSetting = "partners", currentId = null, currentDetailTab = "directory",
    seq = 0, partnerIds = [], stack = [chat(), index()], restoring = false,
  } = options;
  const calls = [];
  const focus = [];
  const partnerList = {
    querySelector(selector) {
      const hit = /^\[data-partner-id="(.+)"\]$/.exec(selector);
      if (!hit || !partnerIds.includes(hit[1])) return null;
      return { focus(opts) { focus.push({ partnerId: hit[1], options: opts }); } };
    },
  };
  const pageTitle = { textContent: "", focus(opts) { focus.push({ title: true, options: opts }); } };
  const indexBack = {
    textContent: "‹ 设置",
    attrs: {},
    setAttribute(name, value) { indexBack.attrs[name] = String(value); },
  };
  const partnerListView = { hidden: false };
  const partnerBody = { cleared: 0, replaceChildren() { partnerBody.cleared += 1; } };
  const context = vm.createContext({
    activeSetting, currentId, currentDetailTab, partnerRequestSeq: seq,
    navStack: stack, navRestoring: restoring,
    partners: partnerIds.map((id) => ({ id })),
    el: { partnerBody, partnerList, partnerListView },
    pageTitle, indexBack,
    window: { scrollTo: (x, y) => calls.push(["scrollTo", x, y]) },
    paintPartnerList: () => calls.push(["paintPartnerList"]),
    openPartner: (...args) => calls.push(["openPartner", ...args]),
    showIndex: () => calls.push(["showIndex"]),
    setTab: (...args) => calls.push(["setTab", ...args]),
    stopVideoQr: () => calls.push(["stopVideoQr"]),
    leaveSettingsForChat: () => calls.push(["leaveSettingsForChat"]),
  });
  vm.runInContext(NAV_CODE, context);
  return { context, calls, focus, indexBack, partnerListView, partnerBody, pageTitle };
}

test("抠出来的导航函数都在，且没有页内返回", () => {
  for (const name of [
    "partnerLevel", "navViewKey", "pushNavView", "navViewBackName",
    "paintPartnerListVisibility", "paintIndexBackLabel", "showPartnerList", "restoreNavView", "stepBack",
  ]) {
    assert.match(NAV_CODE, new RegExp(`function ${name}\\(`));
  }
  // 工具栏只有一个返回：分项页里不再另摆「‹ 返回」。
  assert.equal([...html.matchAll(/partner-back/g)].length, 0);
  assert.match(html, /indexBack\.addEventListener\("click", stepBack\)/);
});

test("三层：名单 → 某位伙伴的目录 → 某个分项", () => {
  assert.equal(setup({ currentId: null }).context.partnerLevel(), "list");
  assert.equal(setup({ currentId: "nova", currentDetailTab: "directory" }).context.partnerLevel(), "directory");
  assert.equal(setup({ currentId: "nova", currentDetailTab: "contact" }).context.partnerLevel(), "section");
  assert.equal(setup({ activeSetting: "chat", currentId: "nova", currentDetailTab: "contact" }).context.partnerLevel(), null);
});

test("名单和它的附属内容只在名单这一层出现", () => {
  const list = setup({ currentId: null });
  list.context.paintPartnerListVisibility();
  assert.equal(list.partnerListView.hidden, false);

  const directory = setup({ currentId: "nova", currentDetailTab: "directory" });
  directory.context.paintPartnerListVisibility();
  assert.equal(directory.partnerListView.hidden, true, "点进某位伙伴后名单要收起");

  const section = setup({ currentId: "nova", currentDetailTab: "city" });
  section.context.paintPartnerListVisibility();
  assert.equal(section.partnerListView.hidden, true);
});

test("返回键的文字按她走过的路变：空降的下一层是聊天", () => {
  // 点自己头像空降「关于我」：返回就是回聊天。
  const aboutMe = setup({ activeSetting: "aboutme", stack: [chat(), tab("aboutme")] });
  aboutMe.context.paintIndexBackLabel();
  assert.equal(aboutMe.indexBack.textContent, "← 返回聊天");
  assert.equal(aboutMe.indexBack.attrs["aria-label"], "返回聊天");

  // 点伙伴头像空降伙伴目录：返回同样是回聊天，不是去没走过的伙伴名单。
  const landedPartner = setup({ currentId: "nova", stack: [chat(), partner("nova")] });
  landedPartner.context.paintIndexBackLabel();
  assert.equal(landedPartner.indexBack.textContent, "← 返回聊天");
  assert.equal(landedPartner.indexBack.attrs["aria-label"], "返回聊天");

  // 从齿轮一层层走进来的：照旧是设置里的层级。
  const list = setup({ currentId: null, stack: [chat(), index(), partnersList()] });
  list.context.paintIndexBackLabel();
  assert.equal(list.indexBack.textContent, "‹ 设置");
  assert.equal(list.indexBack.attrs["aria-label"], "返回设置");

  const directory = setup({ currentId: "nova", stack: [chat(), index(), partnersList(), partner("nova")] });
  directory.context.paintIndexBackLabel();
  assert.equal(directory.indexBack.textContent, "‹ 返回");
  assert.equal(directory.indexBack.attrs["aria-label"], "返回伙伴名单");

  const section = setup({
    currentId: "nova", currentDetailTab: "city",
    stack: [chat(), index(), partnersList(), partner("nova"), partner("nova", "city")],
  });
  section.context.paintIndexBackLabel();
  assert.equal(section.indexBack.textContent, "‹ 返回");
  assert.equal(section.indexBack.attrs["aria-label"], "返回这位伙伴的设置");
});

test("空降「关于我」：点一下返回直接回聊天", () => {
  const h = setup({ activeSetting: "aboutme", stack: [chat(), tab("aboutme")] });
  h.context.stepBack();
  assert.deepEqual(plain(h.context.navStack), [{ kind: "chat" }]);
  assert.deepEqual(plain(h.calls), [["stopVideoQr"], ["leaveSettingsForChat"]]);
});

test("空降伙伴目录：点一下返回直接回聊天；点进分项才需要两步", () => {
  const dir = setup({ currentId: "nova", stack: [chat(), partner("nova")] });
  dir.context.stepBack();
  assert.deepEqual(plain(dir.context.navStack), [{ kind: "chat" }]);
  assert.deepEqual(plain(dir.calls), [["stopVideoQr"], ["leaveSettingsForChat"]]);

  const section = setup({
    currentId: "nova", currentDetailTab: "city", partnerIds: ["nova"],
    stack: [chat(), partner("nova"), partner("nova", "city")],
  });
  section.context.stepBack();
  // 退回伙伴目录：把焦点落回刚才点的那一行；返回栈只剩聊天和目录。
  assert.deepEqual(plain(section.calls).filter((call) => call[0] === "openPartner"), [["openPartner", "nova", "directory", { focusSection: "city" }]]);
  assert.deepEqual(plain(section.context.navStack), [chat(), partner("nova")]);
  section.context.paintIndexBackLabel();
  assert.equal(section.indexBack.textContent, "← 返回聊天");
  section.calls.length = 0;
  section.context.stepBack();
  assert.deepEqual(plain(section.calls), [["stopVideoQr"], ["leaveSettingsForChat"]]);
});

test("从齿轮走进去再退出：分项 → 目录 → 名单 → 总目录 → 聊天，一级不少", () => {
  const full = () => [chat(), index(), partnersList(), partner("nova"), partner("nova", "city")];

  // 分项：退回目录，焦点落回刚点的那一行。
  const section = setup({ currentId: "nova", currentDetailTab: "city", partnerIds: ["nova"], stack: full() });
  section.context.stepBack();
  assert.deepEqual(plain(section.calls).filter((call) => call[0] === "openPartner"), [["openPartner", "nova", "directory", { focusSection: "city" }]]);
  assert.deepEqual(plain(section.context.navStack), [chat(), index(), partnersList(), partner("nova")]);

  // 目录：退回名单，焦点落在该伙伴的名字上。
  const directory = setup({
    currentId: "nova", currentDetailTab: "directory", partnerIds: ["nova", "luna"],
    stack: [chat(), index(), partnersList(), partner("nova")],
  });
  directory.context.stepBack();
  assert.equal(directory.context.currentId, null);
  assert.equal(directory.context.partnerRequestSeq, 1, "回名单时把在途的伙伴页回包作废");
  assert.deepEqual(plain(directory.calls).filter((call) => call[0] === "paintPartnerList"), [["paintPartnerList"]]);
  assert.deepEqual(plain(directory.focus.at(-1)), { partnerId: "nova", options: { preventScroll: true } });
  assert.deepEqual(plain(directory.context.navStack), [chat(), index(), partnersList()]);

  // 名单：退回设置总目录。
  const list = setup({ currentId: null, stack: [chat(), index(), partnersList()] });
  list.context.stepBack();
  assert.deepEqual(plain(list.calls), [["showIndex"]]);
  assert.deepEqual(plain(list.context.navStack), [chat(), index()]);

  // 总目录：回聊天。
  const home = setup({ activeSetting: "", stack: [chat(), index()] });
  home.context.stepBack();
  assert.deepEqual(plain(home.calls), [["stopVideoQr"], ["leaveSettingsForChat"]]);
});

test("回到名单：清掉打开的那位、标题回到伙伴设置、滚动到顶、焦点有处可落", () => {
  const h = setup({ currentId: "nova", currentDetailTab: "contact", partnerIds: ["nova"] });
  h.context.showPartnerList();
  assert.equal(h.context.currentId, null);
  assert.equal(h.context.currentDetailTab, "directory");
  assert.equal(h.partnerBody.cleared, 1, "伙伴页内容要清掉，不给下一次留残页");
  assert.equal(h.partnerListView.hidden, false, "名单要回来");
  assert.equal(h.pageTitle.textContent, "伙伴设置");
  assert.deepEqual(plain(h.calls.filter((call) => call[0] === "scrollTo")), [["scrollTo", 0, 0]]);
  assert.deepEqual(plain(h.focus.at(-1)), { title: true, options: { preventScroll: true } });

  // 名单里还有那位时，焦点落在她的名字上。
  const withRow = setup({ currentId: "nova", currentDetailTab: "directory", partnerIds: ["nova"] });
  withRow.context.showPartnerList({ focusPartnerId: "nova" });
  assert.deepEqual(plain(withRow.focus.at(-1)), { partnerId: "nova", options: { preventScroll: true } });
});

test("删掉/移出伙伴后跳回名单：栈里不留指向已删伙伴的空页", () => {
  // 从齿轮进去的：截回原来那张名单，返回还能回总目录。
  const fromIndex = setup({
    currentId: "nova", currentDetailTab: "manage", partnerIds: ["luna"],
    stack: [chat(), index(), partnersList(), partner("nova"), partner("nova", "manage")],
  });
  fromIndex.context.showPartnerList({ focusPartnerId: "luna" });
  assert.deepEqual(plain(fromIndex.context.navStack), [chat(), index(), partnersList()]);

  // 空降的：摘掉伙伴页，压一张名单，返回回聊天。
  const landed = setup({
    currentId: "nova", currentDetailTab: "manage", partnerIds: ["luna"],
    stack: [chat(), partner("nova"), partner("nova", "manage")],
  });
  landed.context.showPartnerList({ focusPartnerId: "luna" });
  assert.deepEqual(plain(landed.context.navStack), [chat(), partnersList()]);
});

test("异步串页：退回名单后，晚到的伙伴页回包一律作废", () => {
  const h = setup({ currentId: "nova", currentDetailTab: "city", seq: 7 });
  const before = h.context.partnerRequestSeq;
  h.context.showPartnerList();
  assert.ok(h.context.partnerRequestSeq > before, "序号要往前走，晚到的回包才对不上");
  assert.equal(h.context.currentId, null);
});

test("结构：名单的附属内容包在名单层里，伙伴详情在它外面", () => {
  const panel = html.slice(html.indexOf('id="panel-partners"'), html.indexOf('id="panel-mobile"'));
  const viewStart = panel.indexOf('id="partner-list-view"');
  const viewEnd = panel.indexOf('id="partner-body"');
  assert.ok(viewStart > 0 && viewEnd > viewStart, "名单层要在伙伴详情前面");
  const listView = panel.slice(viewStart, viewEnd);
  for (const id of ["partner-heading", "new-local-entry", "removed-entry", "msg-refine-switch", "partner-list"]) {
    assert.match(listView, new RegExp(`id="${id}"`), `${id} 属于名单这一层`);
  }
  assert.match(panel.slice(viewEnd), /id="partner-body"/);
});
