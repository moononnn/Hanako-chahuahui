/**
 * 伙伴发来的待回应一起听邀请浮条（2026-12-15）。
 *
 * 这里跑 panel.html 里真实的内联函数（不是抄一份），只补假 DOM、假状态与假 API；
 * 不联网、不碰真实数据。重点盯住：
 *   · 只在当前伙伴发来 invited 时显示，显示伙伴名与真实歌名；
 *   · 15 分钟过期、切伙伴、已响应、来电响铃时让位；
 *   · 来听/拒绝复用 accept / decline，并把浮条当时那一场的身份带上；
 *   · 旧请求不拿新卡的身份，也不把新卡打乱；
 *   · asked 原有的「一起听」逻辑不被浮条抢走；
 *   · 回到底部按钮会被浮条高度抬起，不被压住。
 */
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";

const panel = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../ui/assets/panel.css", import.meta.url), "utf8");

function functionSource(source, name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `缺少函数 ${name}`);
  const end = source.indexOf("\n    }", start);
  assert.ok(end >= start, `函数 ${name} 结尾没找到`);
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
    this.disabled = false;
    this.className = "";
    this._text = "";
    this.style = {
      values: {},
      setProperty(k, v) { this.values[k] = String(v); },
      removeProperty(k) { delete this.values[k]; },
    };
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
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  removeAttribute(k) { delete this.attributes[k]; }
  appendChild(n) { n.remove(); this.children.push(n); n.parentElement = this; return n; }
  append(...ns) { ns.forEach((n) => this.appendChild(n)); }
  replaceChildren(...ns) { this.children = []; ns.forEach((n) => this.appendChild(n)); }
  remove() {
    if (!this.parentElement) return;
    const p = this.parentElement;
    p.children.splice(p.children.indexOf(this), 1);
    this.parentElement = null;
  }
  querySelector(s) { return this.querySelectorAll(s)[0] || null; }
  querySelectorAll(s) {
    const descend = (node) => node.children.flatMap((n) => [n, ...descend(n)]);
    const all = descend(this);
    return s.startsWith(".") ? all.filter((n) => s.slice(1).split(".").every((c) => n.classList.contains(c))) : [];
  }
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };

const NOW = Date.now();
const isoAgo = (ms) => new Date(NOW - ms).toISOString();
const FakeDate = class extends Date {
  static now() { return harnessClock.now; }
};
const harnessClock = { now: NOW };

function partnerInvite({ agentId = "nova", inviteId = "inv-A", trackId = "901", title = "旧歌", since = isoAgo(60_000), state = "invited", by = "partner" } = {}) {
  return {
    together: { agentId, by, state, inviteId, trackId, since, listId: "lst-nova" },
    message: {
      id: `m-${inviteId}`,
      kind: "music-invite",
      musicInvite: {
        by: "partner",
        inviteId,
        listName: "ta 的歌单",
        track: { id: trackId, title, artists: "某人" },
      },
    },
  };
}

function harness() {
  let root = new Node();
  root.root = true;
  const el = new Proxy({}, { get: (obj, k) => obj[k] ||= root.appendChild(new Node()) });
  el.musicInviteFloat.hidden = true;
  el.musicInviteFloatName = root.appendChild(new Node("span"));
  el.musicInviteFloatNote = root.appendChild(new Node("span"));
  el.musicInviteFloatAccept = root.appendChild(new Node("button"));
  el.musicInviteFloatReject = root.appendChild(new Node("button"));

  const state = {
    current: "nova",
    musicPlayback: null,
    partners: [{ id: "nova", name: "小花" }, { id: "luna", name: "小月" }],
    currentMessages: [],
    callInviteShowing: false,
    musicInviteFloat: { timer: null, inviteId: "", trackId: "", agentId: "", since: 0, busyKey: "" },
    musicQueue: { tracks: [], index: 0, current: null, source: { listId: "" } },
    musicTrack: null,
    musicLists: [],
    musicPlaybackLoaded: () => true,
    renderingAll: false,
    scrollAnim: null,
    requests: [],
    statuses: [],
    startedTracks: [],
    refreshCalls: 0,
  };
  let apiImpl = async () => ({});
  const stateKeys = ["current", "musicPlayback", "partners", "currentMessages", "callInviteShowing", "musicInviteFloat",
    "musicQueue", "musicTrack", "musicLists", "renderingAll", "scrollAnim"];
  harnessClock.now = NOW;
  const sandbox = {
    console,
    Date: FakeDate,
    setTimeout: (fn, ms) => { const id = Symbol("timer"); state.timers.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => { state.timers.delete(id); },
    document: { createElement: (tag) => new Node(tag) },
    el,
    api: (method, path, body) => {
      state.requests.push({ method, path, body: body ? JSON.parse(JSON.stringify(body)) : body });
      return apiImpl(method, path, body);
    },
    setStatus: (text) => state.statuses.push(text),
    MUSIC_INVITE_FLOAT_TTL_MS: 15 * 60 * 1000,
    applyMusicQueue: (queue) => { state.musicQueue = queue; },
    paintMusicTracks: () => {},
    startTrack: async (track) => { state.startedTracks.push(track); },
    refreshTogetherInviteCards: () => {},
    refreshMusicTogether: async () => { state.refreshCalls += 1; },
    paintChatMusic: () => {},
    setMarqueeText: (box, text) => { if (box) box.textContent = text; },
    myLists: () => [],
  };
  state.timers = new Map();
  for (const key of stateKeys) {
    Object.defineProperty(sandbox, key, {
      get: () => state[key],
      set: (value) => { state[key] = value; },
      configurable: true,
    });
  }
  const context = vm.createContext(sandbox);
  const names = [
    "togetherInviteIdOf",
    "togetherInviteSameAsLive",
    "musicInviteFloatKey",
    "musicInviteFloatPartnerMessage",
    "hideMusicInviteFloat",
    "paintMusicTogether",
    "paintMusicInviteFloat",
    "acceptTogetherInvite",
    "declineListenTogether",
    "playingTitleText",
    "answerMusicInviteFloat",
  ];
  vm.runInContext(names.map((n) => functionSource(panel, n)).join("\n"), context);
  const run = (name) => vm.runInContext(name, context);
  return {
    el, state, run,
    setApi(fn) { apiImpl = fn; },
    setInvite(inv = {}) {
      const built = partnerInvite(inv);
      state.musicPlayback = { together: built.together, playing: false };
      state.currentMessages = [built.message];
      return built;
    },
  };
}

test("桌面 DOM 与样式：浮条在输入框上方、聊天卡照旧，来听/拒绝明确", () => {
  const quoteAt = panel.indexOf('id="pending-quote"');
  const floatAt = panel.indexOf('id="music-invite-float"');
  const callAt = panel.indexOf('id="call-invite"');
  const rowAt = panel.indexOf('id="composer-row"');
  assert.ok(quoteAt > 0 && floatAt > quoteAt && callAt > floatAt && rowAt > callAt,
    "浮条放在待发引用之后、来电浮条之前、输入行上方");
  assert.match(panel, /<div class="music-invite-float" id="music-invite-float" hidden>/);
  assert.match(panel, /id="music-invite-float-reject"[^>]*>暂时不行<\/button>/);
  assert.match(panel, /id="music-invite-float-accept"[^>]*>来听<\/button>/);
  assert.match(css, /\.music-invite-float \{[\s\S]{0,300}display: flex;/);
  assert.match(css, /\.music-invite-float\[hidden\] \{ display: none; \}/);
  assert.match(css, /\.music-invite-float-btn\.is-reject \{/);
  assert.match(css, /\.music-invite-float-btn\.is-accept \{/);
  assert.match(panel, /el\.musicInviteFloatAccept\?\.addEventListener\("click"/);
  assert.match(panel, /el\.musicInviteFloatReject\?\.addEventListener\("click"/);
  assert.match(panel, /function renderMusicInviteCard\(row, m\)/, "聊天里的邀请卡保留");
  assert.match(css, /\.music-invite-card \{/, "聊天卡样式保留");
  assert.match(panel, /callInviteShowing = true;[\s\S]{0,160}paintMusicInviteFloat/, "来电响铃时让浮条让位");
  assert.match(panel, /function hideCallInvite\([\s\S]{0,320}callInviteShowing = false;[\s\S]{0,120}paintMusicInviteFloat/, "来电收起后浮条可以回来");
  assert.match(panel, /current = agentId;[\s\S]{0,200}if \(typeof paintMusicInviteFloat === "function"\) paintMusicInviteFloat\(\);/, "切伙伴当场重画浮条");
});

test("只显示当前伙伴发来的 invited，带伙伴名与真实歌名；asked/已响应/切伙伴/过期都不出", () => {
  const h = harness();
  h.setInvite({ agentId: "nova", inviteId: "inv-A", trackId: "901", title: "旧歌" });
  h.run("paintMusicInviteFloat")();
  assert.equal(h.el.musicInviteFloat.hidden, false);
  assert.equal(h.el.musicInviteFloatName.textContent, "小花");
  assert.match(h.el.musicInviteFloatNote.textContent, /旧歌/u);
  assert.equal(h.el.musicInviteFloatAccept.disabled, false);
  assert.equal(h.el.musicInviteFloatReject.disabled, false);

  // 歌名从对应的那张伙伴卡取；别的场次的卡不串过来。
  h.state.currentMessages = [partnerInvite({ inviteId: "inv-other", title: "别的歌" }).message];
  h.run("paintMusicInviteFloat")();
  assert.doesNotMatch(h.el.musicInviteFloatNote.textContent, /别的歌/u);
  assert.match(h.el.musicInviteFloatNote.textContent, /邀你一起听这首歌/u, "找不到对应卡就不编歌名");

  // 切到别的伙伴/别人那一场：隐藏。
  h.setInvite({ inviteId: "inv-A", title: "旧歌" });
  h.run("paintMusicInviteFloat")();
  h.state.current = "luna";
  h.run("paintMusicInviteFloat")();
  assert.equal(h.el.musicInviteFloat.hidden, true, "切伙伴就收起来");
  h.state.current = "nova";

  // 已响应/已加入：隐藏。
  for (const state of ["joined", "declined"]) {
    h.setInvite({ inviteId: `inv-${state}`, title: "旧歌", state });
    h.run("paintMusicInviteFloat")();
    assert.equal(h.el.musicInviteFloat.hidden, true, `${state} 不再显示`);
  }
  // 她自己发的邀请：浮条不该出现。
  h.setInvite({ inviteId: "inv-mine", title: "旧歌", by: "user" });
  h.run("paintMusicInviteFloat")();
  assert.equal(h.el.musicInviteFloat.hidden, true, "by=user 不显示");

  // 过期 15 分钟：隐藏（后端/聊天卡规则不动）。
  h.setInvite({ inviteId: "inv-old", title: "旧歌", since: isoAgo(15 * 60_000 + 1000) });
  h.run("paintMusicInviteFloat")();
  assert.equal(h.el.musicInviteFloat.hidden, true, "超过 15 分钟就不冒头");
  h.setInvite({ inviteId: "inv-fresh", title: "新歌", since: isoAgo(14 * 60_000) });
  h.run("paintMusicInviteFloat")();
  assert.equal(h.el.musicInviteFloat.hidden, false);
  assert.ok(h.state.timers.size >= 1, "还没到点就挂一个到期收起的定时器");
  const lastTimer = [...h.state.timers.values()].at(-1);
  assert.ok(lastTimer.ms <= 60_000 + 100, "定时器按剩余时间挂，不干等下一轮轮询");
});

test("定时器到点自己收起；来电响铃优先让位，响了回来", () => {
  const h = harness();
  h.setInvite({ inviteId: "inv-A", title: "旧歌", since: isoAgo(15 * 60_000 - 100) });
  h.run("paintMusicInviteFloat")();
  assert.equal(h.el.musicInviteFloat.hidden, false);
  const timer = [...h.state.timers.values()].at(-1);
  harnessClock.now = NOW + 1000;
  timer.fn();
  assert.equal(h.el.musicInviteFloat.hidden, true, "到 15 分钟自动收起");
  harnessClock.now = NOW;

  h.setInvite({ inviteId: "inv-B", title: "旧歌" });
  h.run("paintMusicInviteFloat")();
  assert.equal(h.el.musicInviteFloat.hidden, false);
  h.state.callInviteShowing = true;
  h.run("paintMusicInviteFloat")();
  assert.equal(h.el.musicInviteFloat.hidden, true, "来电响着时先让位");
  h.state.callInviteShowing = false;
  h.run("paintMusicInviteFloat")();
  assert.equal(h.el.musicInviteFloat.hidden, false, "来电散场后还在有效期内就回来");
});

test("来听复用 accept，带上浮条那一场的 expectInviteId / expectTrackId", async () => {
  const h = harness();
  h.setInvite({ inviteId: "inv-A", trackId: "901", title: "旧歌" });
  h.run("paintMusicInviteFloat")();
  const response = deferred();
  h.setApi(() => response.promise);
  const task = h.run("answerMusicInviteFloat")(h.run("acceptTogetherInvite"));
  assert.equal(h.state.requests.length, 1);
  assert.equal(h.state.requests[0].path, "music/together");
  assert.deepEqual(h.state.requests[0].body, {
    action: "accept", agentId: "nova", expectInviteId: "inv-A", expectTrackId: "901",
  });
  assert.equal(h.el.musicInviteFloatAccept.disabled, true, "等回包的时候两颗按钮先按住");
  response.resolve({
    playback: { together: { ...h.state.musicPlayback.together, state: "joined" }, playing: true },
    queue: { tracks: [{ id: "901", title: "旧歌" }], index: 0, current: { id: "901", title: "旧歌" }, source: { listId: "lst-nova" } },
    track: { id: "901", title: "旧歌" },
  });
  assert.equal(await task, true);
  await flush();
  assert.equal(h.el.musicInviteFloat.hidden, true, "接上之后自己收起");
  assert.equal(h.state.musicPlayback.together.state, "joined");
});

test("拒绝复用 decline（不是 reject），也带同一场身份；旧请求不会拿新卡去操作", async () => {
  const h = harness();
  h.setInvite({ inviteId: "inv-A", trackId: "901", title: "旧歌" });
  h.run("paintMusicInviteFloat")();
  const decline = deferred();
  h.setApi(() => decline.promise);
  const declinedTask = h.run("answerMusicInviteFloat")(h.run("declineListenTogether"));
  assert.equal(h.state.requests.length, 1);
  assert.deepEqual(h.state.requests[0].body, {
    action: "decline", agentId: "nova", expectInviteId: "inv-A", expectTrackId: "901",
  });
  assert.ok(!("expectInviteId" in h.state.requests[0].body && false));
  decline.resolve({ playback: { together: { ...h.state.musicPlayback.together, state: "declined" } } });
  assert.equal(await declinedTask, true);
  await flush();
  assert.equal(h.el.musicInviteFloat.hidden, true, "拒掉之后自己收起");
  assert.equal(h.state.musicPlayback.together.state, "declined");

  // 旧请求还在路上时来了新邀请 B：旧回包不能把 B 当成 A 处理；新卡仍按 B 的身份显示。
  const h2 = harness();
  h2.setInvite({ inviteId: "inv-A", trackId: "901", title: "旧歌" });
  h2.run("paintMusicInviteFloat")();
  const oldCall = deferred();
  h2.setApi(() => oldCall.promise);
  const oldTask = h2.run("answerMusicInviteFloat")(h2.run("acceptTogetherInvite"));
  const builtB = partnerInvite({ inviteId: "inv-B", trackId: "902", title: "新歌" });
  h2.state.musicPlayback = { together: builtB.together };
  h2.state.currentMessages = [...h2.state.currentMessages, builtB.message];
  h2.run("paintMusicTogether")();
  assert.equal(h2.el.musicInviteFloat.hidden, false);
  assert.match(h2.el.musicInviteFloatNote.textContent, /新歌/u, "新卡显示新歌");
  assert.equal(h2.el.musicInviteFloatAccept.disabled, false, "新卡不被旧请求卡住");
  oldCall.reject(new Error("这条邀请已经过去了"));
  assert.equal(await oldTask, false);
  await flush();
  assert.equal(h2.state.requests[0].body.expectInviteId, "inv-A", "旧请求只认自己当时的场次");
  assert.equal(h2.state.requests[0].body.expectTrackId, "901");
  assert.equal(h2.state.musicPlayback.together.inviteId, "inv-B", "旧回包没动新的一场");
  assert.equal(h2.el.musicInviteFloat.hidden, false);
  assert.match(h2.el.musicInviteFloatNote.textContent, /新歌/u);
});

test("asked 原有逻辑不被破坏：不出浮条，仍走「一起听」和 join", async () => {
  const h = harness();
  h.setInvite({ inviteId: "inv-ask", trackId: "901", title: "正在听的歌", state: "asked" });
  h.run("paintMusicTogether")();
  assert.equal(h.el.musicInviteFloat.hidden, true, "asked 不冒邀请浮条");
  assert.equal(h.el.musicInvite.textContent, "一起听", "主按钮沿用原来的问听文案");
  assert.equal(h.el.musicDecline.hidden, false);

  const response = deferred();
  h.setApi(() => response.promise);
  const task = h.run("acceptTogetherInvite")({ expectInviteId: "inv-ask", expectTrackId: "901", asked: true });
  assert.equal(h.state.requests[0].body.action, "join", "asked 仍走 join，不换成 accept");
  response.resolve({ playback: { together: { ...h.state.musicPlayback.together, state: "joined" } }, queue: { current: null, tracks: [] } });
  await task;
});

test("回到底部按钮会被浮条/来电浮条抬起，不被压住", () => {
  const root = new Node();
  root.root = true;
  const el = new Proxy({}, { get: (obj, k) => obj[k] ||= root.appendChild(new Node()) });
  el.stream.scrollHeight = 1000;
  el.stream.clientHeight = 300;
  el.composerRow.getBoundingClientRect = () => ({ top: 600, height: 50 });
  el.musicInviteFloat.hidden = false;
  el.musicInviteFloat.getBoundingClientRect = () => ({ top: 500, height: 80 });
  el.pendingQuote.hidden = true;
  el.pendingImage.hidden = true;
  el.pendingSticker.hidden = true;
  el.callInvite.hidden = true;
  el.musicStage.hidden = true;
  const sandbox = {
    console, Date,
    el,
    renderingAll: false,
    scrollAnim: null,
    isAtBottom: () => false,
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(functionSource(panel, "updateJumpBottom"), context);
  vm.runInContext("updateJumpBottom()", context);
  assert.equal(el.jumpBottom.hidden, false);
  assert.equal(el.jumpBottom.style.values["--jump-lift"], "100px", "按钮抬到浮条顶边之上");
  assert.match(panel, /jumpLiftObserver\.observe\(el\.musicInviteFloat\)/);
  assert.match(panel, /for \(const panel of \[el\.callInvite, el\.musicInviteFloat\]\)/);
});
