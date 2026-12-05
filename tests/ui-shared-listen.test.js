/**
 * 一起听的两处界面（2026-12-05）：聊天标题下那条独立条 + 播放器里的两态。
 *
 * 这里跑的是 panel.html 里真实的内联函数（不是抄一份），
 * 只补假 DOM 与假状态；不联网、不碰真实数据。
 */
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";

const panel = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");

function functionSource(source, name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `缺少函数 ${name}`);
  const end = source.indexOf("\n    }", start);
  assert.ok(end >= start);
  return source.slice(start, end + 6);
}

class Node {
  constructor(tag = "div") {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.dataset = {};
    this.attributes = {};
    this.hidden = false;
    this.className = "";
    this._text = "";
    this.style = { setProperty() {}, removeProperty() {} };
    this.clientWidth = 0;
    this.scrollWidth = 0;
    this.classList = {
      contains: (c) => this.className.split(/\s+/).includes(c),
      add: (...cs) => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...cs])].join(" "); },
      remove: (...cs) => { this.className = this.className.split(/\s+/).filter((c) => !cs.includes(c)).join(" "); },
      toggle: (c, on) => { const next = on ?? !this.classList.contains(c); next ? this.classList.add(c) : this.classList.remove(c); return next; },
    };
  }
  get firstElementChild() { return this.children[0] || null; }
  get textContent() { return this._text + this.children.map((n) => n.textContent).join(""); }
  set textContent(v) { this._text = String(v ?? ""); this.replaceChildren(); }
  get innerHTML() { return ""; }
  set innerHTML(v) { this.replaceChildren(); }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  removeAttribute(k) { delete this.attributes[k]; }
  appendChild(n) { n.remove(); this.children.push(n); n.parentElement = this; return n; }
  replaceChildren(...ns) { this.children = []; ns.forEach((n) => this.appendChild(n)); }
  remove() { if (this.parentElement) { const p = this.parentElement; p.children.splice(p.children.indexOf(this), 1); this.parentElement = null; } }
  querySelector(s) { return this.querySelectorAll(s)[0] || null; }
  querySelectorAll(s) {
    const all = this.children.flatMap((n) => [n, ...n.querySelectorAll("*")]);
    return s.startsWith(".") ? all.filter((n) => s.slice(1).split(".").every((c) => n.classList.contains(c))) : [];
  }
}

function harness(names) {
  const root = new Node(); root.root = true;
  const el = new Proxy({}, { get: (obj, k) => obj[k] ||= root.appendChild(new Node()) });
  const state = {
    musicPlayback: null,
    musicTrack: null,
    musicQueue: { current: null },
    current: "nova",
    partners: [],
    musicLists: [],
    chatMusicTrack: null,
    lastTogetherPollAt: 0,
    calls: { refresh: 0, openPick: [], leave: 0, openStage: 0, status: [] },
    api: async () => ({}),
    followExternalTrack: () => {},
  };
  const sandbox = { console, setTimeout, clearTimeout, Date };
  // 这些是模块级状态：函数里读写的都是同一份，必须走 getter，不能拷一份值。
  for (const key of ["musicPlayback", "musicTrack", "musicQueue", "current", "partners", "musicLists", "chatMusicTrack", "lastTogetherPollAt"]) {
    Object.defineProperty(sandbox, key, {
      get: () => state[key],
      set: (value) => { state[key] = value; },
      configurable: true,
    });
  }
  Object.assign(sandbox, {
    el,
    musicReady: true,
    musicBarStowed: false,
    musicIsPreview: false,
    musicPreparing: false,
    musicResumeAt: 0,
    musicLyricRows: [],
    musicLyricPending: false,
    musicFmtTime: (s) => `${s}`,
    lyricAt: () => "",
    refreshTogetherInviteCards: () => {},
    refreshMusicTogether: () => { state.calls.refresh += 1; },
    setMarqueeText: (box, text, opts) => {
      if (!box) return;
      const value = String(text ?? "");
      box.textContent = "";
      const run = new Node("span"); run.className = "music-run";
      const seg = new Node("span"); seg.textContent = value;
      run.appendChild(seg); box.appendChild(run);
      if (opts?.always) box.dataset.playing = "1";
    },
    armMarquees: () => {},
    setStatus: (text) => state.calls.status.push(text),
    openMusicStage: () => { state.calls.openStage += 1; },
    leaveListenTogether: async () => { state.calls.leave += 1; return true; },
    myLists: () => state.musicLists.filter((one) => !one.agentId),
    loadMusicLists: async () => { state.musicLists = [{ id: "mine", name: "我喜欢的", agentId: "", tracks: [] }]; },
    openListPickFor: (track, opts) => state.calls.openPick.push({ track, opts }),
    playingTitleText: (t) => String(t ?? ""),
    api: (...args) => state.api(...args),
    followExternalTrack: (queue) => state.followExternalTrack(queue),
  });
  const context = vm.createContext(sandbox);
  const actual = names.map((n) => functionSource(panel, n)).join("\n");
  vm.runInContext(actual, context);
  const api = (name) => vm.runInContext(name, context);
  return { el, state, api };
}

const sharedSetup = () => {
  const h = harness(["paintChatMusic", "paintChatShared", "paintMusicTogether", "paintAddToSet", "addCurrentToMyLists"]);
  h.state.musicPlayback = { together: null, playing: true };
  h.state.musicQueue = { current: null, source: { listId: "" } };
  h.state.musicLists = [{ id: "mine", name: "我喜欢的", agentId: "", tracks: [] }];
  h.state.partners = [{ id: "nova", name: "小花", playing: null }];
  return h;
};

const joined = (h, { agentId = "nova", state = "joined", playing = true } = {}) => {
  h.state.musicPlayback = { together: { agentId, state, by: "user", trackId: "frozen" }, playing };
  h.api("paintChatMusic")();
  h.api("paintChatShared")();
  h.api("paintMusicTogether")();
};

test("收起面板也在看：只有真在一起听才跟着换，自己听不许因为轮询开声", async () => {
  const flush = async () => { for (let i = 0; i < 16; i += 1) await Promise.resolve(); };
  const joinedCase = harness(["refreshMusicTogether"]);
  const seen = [];
  joinedCase.state.api = async () => ({ playback: { together: { agentId: "nova", state: "joined" }, playing: true }, queue: { current: { id: "new" } } });
  joinedCase.state.followExternalTrack = (queue) => seen.push(queue.current.id);
  joinedCase.state.paintMusicTogether = () => {};
  joinedCase.state.paintChatShared = () => {};
  joinedCase.state.musicTrack = { id: "old", title: "旧" };
  await joinedCase.api("refreshMusicTogether")();
  await flush();
  assert.deepEqual(seen, ["new"], "在一起听时跟着换到权威队列那首");

  const solo = harness(["refreshMusicTogether"]);
  const soloSeen = [];
  solo.state.api = async () => ({ playback: { together: null, playing: true }, queue: { current: { id: "new" } } });
  solo.state.followExternalTrack = (queue) => soloSeen.push(queue.current.id);
  solo.state.paintMusicTogether = () => {};
  solo.state.paintChatShared = () => {};
  solo.state.musicTrack = { id: "old", title: "旧" };
  await solo.api("refreshMusicTogether")();
  await flush();
  assert.deepEqual(soloSeen, [], "自己听时轮询只读状态，不许开声");
});

test("刚冒出那条时先问一次（在节流内），不重复叫", () => {
  const h = sharedSetup();
  h.el.chatShared.hidden = true;
  h.state.lastTogetherPollAt = 0;
  joined(h);
  assert.equal(h.state.calls.refresh, 1, "刚出来问一次");
  const again = h.state.calls.refresh;
  h.api("paintChatShared")();
  assert.equal(h.state.calls.refresh, again, "已经显示过就不再重复问");
});

test("在一起听：标题下面出独立那条，分别听那条让开", () => {
  const h = sharedSetup();
  joined(h);
  assert.equal(h.el.chatShared.hidden, false);
  assert.equal(h.el.chatMusic.hidden, true, "在一起听时分别听那条不占位置");
  assert.match(h.el.chatSharedBadge.textContent, /一起听/);
  assert.ok(h.el.chatSharedLeave, "小的那颗退出按钮在");
  assert.doesNotMatch(panel, /id="chat-shared-open"/, "不再重复提供打开播放器");
});

test("在一起听：标题用真在放的那首，不用冻结的 together.trackId", () => {
  const h = sharedSetup();
  h.state.musicTrack = { id: "live", title: "现场那首" };
  joined(h);
  assert.equal(h.el.chatSharedTitle.textContent, "《现场那首》");
  assert.equal(h.el.chatSharedTitle.dataset.playing, "1");
  // 换一种来源：播放器没在放，但权威队列里有当前这首
  const h2 = sharedSetup();
  h2.state.musicTrack = null;
  h2.state.musicQueue = { current: { id: "q", title: "队列里的" }, source: { listId: "" } };
  joined(h2);
  assert.equal(h2.el.chatSharedTitle.textContent, "《队列里的》");
});

test("在一起听但不知道在放哪首：只说通称，不编歌名", () => {
  const h = sharedSetup();
  h.state.musicTrack = null;
  h.state.musicQueue = { current: null, source: { listId: "" } };
  joined(h);
  assert.equal(h.el.chatSharedTitle.textContent, "当前曲目暂不可用");
});

test("暂停了还算在一起听，并明说已暂停", () => {
  const h = sharedSetup();
  joined(h, { playing: false });
  assert.equal(h.el.chatShared.hidden, false);
  assert.match(h.el.chatSharedBadge.textContent, /已暂停/);
});

test("这一场是别人的：不露出一条，免得串台", () => {
  const h = sharedSetup();
  joined(h, { agentId: "luna" });
  assert.equal(h.el.chatShared.hidden, true);
  assert.equal(h.el.chatMusic.hidden, true);
});

test("这一场结束了：那条也收起来", () => {
  const h = sharedSetup();
  joined(h, { state: "declined" });
  assert.equal(h.el.chatShared.hidden, true);
});

test("自己听：分别听那条照旧，一起听那条不占位置", () => {
  const h = sharedSetup();
  h.state.partners[0].playing = { id: "p", title: "ta 在听", source: "netease" };
  h.api("paintChatMusic")();
  assert.equal(h.el.chatMusic.hidden, false);
  assert.equal(h.el.chatShared.hidden, true);
});

test("播放器只用薄荷状态条显示一起听，退出只留在聊天顶栏", () => {
  const solo = sharedSetup();
  solo.api("paintMusicTogether")();
  assert.equal(solo.el.musicTogetherBar.classList.contains("is-shared"), false);
  const shared = sharedSetup();
  joined(shared);
  assert.equal(shared.el.musicTogetherBar.classList.contains("is-shared"), true);
  assert.match(shared.el.musicTogetherText.textContent, /^一起听/u);
  assert.equal(shared.el.musicInvite.hidden, true);
  assert.equal(shared.el.musicDecline.hidden, true);
  assert.doesNotMatch(panel, /id="music-stage-shared"/);
});

test("自己的歌单不显示加入按钮，伙伴歌单仍能收进自己的歌单", async () => {
  const h = harness(["paintAddToSet", "addCurrentToMyLists"]);
  h.state.musicTrack = { id: "live", title: "现场那首" };
  h.state.musicLists = [{ id: "mine", agentId: "" }, { id: "theirs", agentId: "nova" }];
  h.state.musicQueue = { source: { listId: "mine" } };
  for (const state of ["invited", "joined"]) {
    h.state.musicPlayback = { together: { by: "user", agentId: "nova", state } };
    h.api("paintAddToSet")();
    assert.equal(h.el.musicStageAddToSet.hidden, true);
    assert.equal(h.el.musicBarAdd.hidden, true);
  }
  await h.api("addCurrentToMyLists")();
  assert.equal(h.state.calls.openPick.length, 0);
  h.state.musicQueue.source.listId = "theirs";
  h.api("paintAddToSet")();
  assert.equal(h.el.musicStageAddToSet.hidden, false);
  assert.equal(h.el.musicBarAdd.hidden, false);
  await h.api("addCurrentToMyLists")();
  assert.equal(h.state.calls.openPick[0].track.id, "live");
});

test("收进歌单：窄条和面板都摆出来，收的是此刻在放的那首；没歌先取回来再挑", async () => {
  const h = harness(["paintAddToSet", "addCurrentToMyLists"]);
  h.state.musicTrack = { id: "live", title: "现场那首" };
  h.api("paintAddToSet")();
  assert.equal(h.el.musicStageAddToSet.hidden, false);
  assert.equal(h.el.musicBarAdd.hidden, false);

  await h.api("addCurrentToMyLists")({ anchor: h.el.musicBarAdd });
  assert.equal(h.state.calls.openPick.length, 1);
  assert.equal(h.state.calls.openPick[0].track.id, "live");
  assert.equal(h.state.calls.openPick[0].opts.anchor, h.el.musicBarAdd);
});

test("收进歌单：没在放歌时两颗都不摆，点了也如实说没有", async () => {
  const h = harness(["paintAddToSet", "addCurrentToMyLists"]);
  h.api("paintAddToSet")();
  assert.equal(h.el.musicStageAddToSet.hidden, true);
  assert.equal(h.el.musicBarAdd.hidden, true);
  await h.api("addCurrentToMyLists")({});
  assert.equal(h.state.calls.openPick.length, 0);
  assert.match(h.state.calls.status.at(-1), /没有在放的歌/u);
});

test("窄条歌名：长标题也摆得下（交给跑马灯，不截死）", () => {
  const h = harness(["paintMusicBarOnly"]);
  h.state.musicTrack = { id: "t", title: "一首特别特别长的歌名".repeat(6), artists: "某人", cover: "" };
  h.api("paintMusicBarOnly")();
  const run = h.el.musicBarTitle.querySelector(".music-run");
  assert.ok(run, "长标题要交给跑马灯那套结构");
  assert.match(run.textContent, /一首特别特别长的歌名/u);
  assert.equal(h.el.musicBarTitle.textContent.length > 0, true);
});
