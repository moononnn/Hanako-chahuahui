import test from "node:test";
import assert from "node:assert/strict";

import { startMobileClient, writeTokenState } from "../ui/assets/mobile-client.js";

// 手机来电/通话页的最小 DOM fake：与 mobile-ui.test.js 同款，补了通话页用到的
// appendChild / replaceChildren。只在本文件里用，不改别的测试。
function makeDom() {
  const ids = new Map();
  const makeEl = (tag = "div") => {
    const classes = new Set();
    const styleProps = new Map();
    const el = {
      tag,
      id: "",
      hidden: false,
      disabled: false,
      value: "",
      files: null,
      style: {
        setProperty(name, value) { styleProps.set(String(name), String(value ?? "")); },
        removeProperty(name) { styleProps.delete(String(name)); },
        getPropertyValue(name) { return styleProps.has(String(name)) ? styleProps.get(String(name)) : ""; },
      },
      dataset: {},
      attrs: {},
      children: [],
      parent: null,
      get parentNode() { return el.parent; },
      handlers: {},
      isConnected: true,
      scrollTop: 0,
      scrollHeight: 0,
      clientHeight: 0,
      _rect: { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 },
      getBoundingClientRect() { return el._rect; },
      contains(node) {
        let walk = node || null;
        while (walk) {
          if (walk === el) return true;
          walk = walk.parentNode || null;
        }
        return false;
      },
      _text: "",
      _html: "",
      get className() { return [...classes].join(" "); },
      set className(value) {
        classes.clear();
        for (const name of String(value ?? "").split(/\s+/)) if (name) classes.add(name);
      },
      classList: {
        add(...names) { for (const name of names) classes.add(name); },
        remove(...names) { for (const name of names) classes.delete(name); },
        toggle(name, force) {
          const on = force === undefined ? !classes.has(name) : Boolean(force);
          if (on) classes.add(name); else classes.delete(name);
          return on;
        },
        contains(name) { return classes.has(name); },
      },
      append(...nodes) {
        for (const node of nodes) {
          if (node?.parent) node.parent.children = node.parent.children.filter((each) => each !== node);
          node.parent = el;
          el.children.push(node);
        }
      },
      appendChild(node) { el.append(node); return node; },
      replaceChildren(...nodes) {
        for (const child of el.children) child.parent = null;
        el.children = [];
        el.append(...nodes);
      },
      prepend(...nodes) {
        for (const node of [...nodes].reverse()) {
          node.parent = el;
          el.children.unshift(node);
        }
      },
      remove() {
        if (el.parent) el.parent.children = el.parent.children.filter((each) => each !== el);
        el.parent = null;
        el.isConnected = false;
      },
      replaceWith() { el.isConnected = false; },
      setAttribute(key, value) { el.attrs[key] = String(value); },
      removeAttribute(key) { delete el.attrs[key]; },
      querySelectorAll() { return []; },
      addEventListener(type, fn) { (el.handlers[type] ||= []).push(fn); },
      removeEventListener(type, fn) {
        el.handlers[type] = (el.handlers[type] || []).filter((each) => each !== fn);
      },
      click() { for (const fn of el.handlers.click ?? []) fn(); },
      focus() { doc.activeElement = el; },
      get textContent() {
        if (el._text) return el._text;
        return el.children.map((child) => child.textContent ?? "").join("");
      },
      set textContent(value) {
        el._text = String(value ?? "");
        el.children = [];
        el._html = "";
      },
      get innerHTML() { return el._html; },
      set innerHTML(value) {
        el._html = String(value ?? "");
        el.children = [];
        el._text = "";
      },
    };
    return el;
  };
  const docListeners = {};
  const doc = {
    visibilityState: "visible",
    defaultView: { innerWidth: 390, innerHeight: 640 },
    getSelection: () => ({ isCollapsed: true, rangeCount: 0, toString: () => "" }),
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    getElementById(id) {
      if (!ids.has(id)) {
        const el = makeEl();
        el.id = id;
        ids.set(id, el);
      }
      return ids.get(id);
    },
    addEventListener(type, fn) { (docListeners[type] ||= []).push(fn); },
    removeEventListener(type, fn) {
      docListeners[type] = (docListeners[type] || []).filter((each) => each !== fn);
    },
  };
  return { doc, ids, el: (id) => doc.getElementById(id), listeners: docListeners };
}

const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const realSetInterval = globalThis.setInterval;
const realClearInterval = globalThis.clearInterval;

const tick = (ms = 0) => new Promise((resolve) => realSetTimeout(resolve, ms));

async function waitFor(check, message = "等待超时", timeoutMs = 1500) {
  const start = Date.now();
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error(message);
    await tick(2);
  }
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function makeNet() {
  const calls = [];
  const handlers = new Map();
  const ok = (data) => ({ status: 200, ok: true, json: async () => ({ ok: true, data }) });
  const fetchStub = async (url, init = {}) => {
    const path = String(url);
    const body = init.body ? JSON.parse(init.body) : null;
    const row = { path, init, body };
    calls.push(row);
    const key = path.startsWith("/api/") ? path.slice(5) : path;
    const name = key.split("?")[0];
    const handler = handlers.get(name);
    if (handler) return handler(row);
    if (name === "partners.list") return ok([]);
    if (name === "stickers.list") return ok({ stickers: [], groups: [] });
    if (name === "music.together") return ok({ together: null });
    return ok({});
  };
  return {
    calls,
    fetch: fetchStub,
    ok,
    set(name, handler) { handlers.set(name, handler); },
    rows(name) { return calls.filter((row) => row.path.includes(`/${name}`) || row.path.includes(`.${name}`)); },
  };
}

async function withClient(t) {
  const dom = makeDom();
  const net = makeNet();
  const saved = {
    fetch: globalThis.fetch,
    localStorage: globalThis.localStorage,
    EventSource: globalThis.EventSource,
    Audio: globalThis.Audio,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  };
  const store = new Map();
  store.set("ch_mobile_auth", writeTokenState("tk-test"));
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  globalThis.fetch = net.fetch;
  globalThis.EventSource = class {
    constructor() { this.onopen = null; this.onmessage = null; this.onerror = null; }
    close() {}
  };

  // 拦截 >=500ms 的定时器：3 秒自动挂断由用例手动“走过”，不真等；
  // 0ms 的挂断调度仍走真定时器，能测到“播完后下一拍才挂”。
  const fakeTimeouts = new Map();
  let timerSeq = 0;
  globalThis.setTimeout = (fn, ms, ...args) => {
    const delay = Number(ms) || 0;
    if (delay < 500) return realSetTimeout(fn, delay, ...args);
    const handle = {
      __fakeTimer: true,
      id: (timerSeq += 1),
      ms: delay,
      fn,
      args,
      unref() { return handle; },
      ref() { return handle; },
      hasRef() { return true; },
    };
    fakeTimeouts.set(handle.id, handle);
    return handle;
  };
  globalThis.clearTimeout = (handle) => {
    if (handle?.__fakeTimer) {
      fakeTimeouts.delete(handle.id);
      return;
    }
    realClearTimeout(handle);
  };

  const intervals = [];
  globalThis.setInterval = (fn, ms) => {
    const handle = { __fakeInterval: true, fn, ms: Number(ms) || 0, cleared: false };
    intervals.push(handle);
    return handle;
  };
  globalThis.clearInterval = (handle) => {
    if (handle?.__fakeInterval) { handle.cleared = true; return; }
    realClearInterval(handle);
  };

  const audios = [];
  let audioPlayReject = false;
  globalThis.Audio = class {
    constructor(src) {
      this.src = String(src ?? "");
      this.paused = true;
      this.listeners = {};
      this.playCalls = 0;
      audios.push(this);
    }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    emit(type) { for (const fn of [...(this.listeners[type] ?? [])]) fn({ type }); }
    play() {
      this.paused = false;
      this.playCalls += 1;
      if (audioPlayReject && this.src.startsWith("data:audio")) {
        return Promise.reject(new Error("autoplay blocked"));
      }
      return Promise.resolve();
    }
    pause() { this.paused = true; }
  };

  let client = null;
  t.after(async () => {
    try { client?.destroy(); } catch { /* 已在收尾 */ }
    await tick(5);
    globalThis.fetch = saved.fetch;
    globalThis.localStorage = saved.localStorage;
    globalThis.EventSource = saved.EventSource;
    globalThis.Audio = saved.Audio;
    globalThis.setTimeout = saved.setTimeout;
    globalThis.clearTimeout = saved.clearTimeout;
    globalThis.setInterval = saved.setInterval;
    globalThis.clearInterval = saved.clearInterval;
  });

  client = startMobileClient(dom.doc, {
    analyzeBackground: async () => ({ red: 0, green: 0, blue: 0, brightness: 0 }),
    createTools: () => ({ reset() {} }),
  });
  await tick(5);

  const el = (id) => dom.el(id);
  const inviteAnswers = new Map();
  net.set("call.invite", () => net.ok({ invite: net.invite }));
  net.set("call.inviteAnswer", ({ body }) => {
    const plan = inviteAnswers.get(body?.token);
    if (!plan) return net.ok({ accepted: false });
    return net.ok({ accepted: true, callId: plan.callId, greeting: plan.greeting ?? "喂" });
  });
  net.set("call.end", () => net.ok({}));

  const triggerCallWatch = () => {
    const watch = intervals.filter((row) => row.ms === 4000 && !row.cleared).at(-1);
    assert.ok(watch, "应该挂着 4 秒一次的来电轮询");
    watch.fn();
  };
  const answerCall = async (callId, token, greeting = "喂") => {
    net.invite = {
      agentId: "A",
      token,
      name: "阿岚",
      note: "想跟你说两句",
      expiresAt: new Date(Date.now() + 1000).toISOString(),
    };
    inviteAnswers.set(token, { callId, greeting });
    const inviteCalls = net.calls.filter((row) => row.path.includes("/call.invite")).length;
    triggerCallWatch();
    await waitFor(
      () => net.calls.filter((row) => row.path.includes("/call.invite")).length > inviteCalls
        && el("callInvite").hidden === false
        && el("callInviteWho").textContent === "阿岚",
      "来电没弹出来",
    );
    el("callInviteAccept").click();
    await waitFor(
      () => el("callPage").hidden === false
        && el("callPageWho").textContent === "阿岚"
        && el("callPageLines").children.some((row) => row.textContent === greeting),
      "通话页没打开",
    );
  };
  const say = (text) => {
    el("callSayInput").value = text;
    el("callSaySend").click();
  };
  const replyAudios = () => audios.filter((audio) => audio.src.startsWith("data:audio"));
  const endCalls = () => net.calls.filter((row) => row.path.includes("/api/call.end"));
  const fakeTimersWith = (ms) => [...fakeTimeouts.values()].filter((handle) => handle.ms === ms);
  const timers3000 = () => fakeTimersWith(3000);
  const timers500 = () => fakeTimersWith(500);
  const fireDoc = (type, event = {}) => {
    for (const fn of [...(dom.listeners[type] ?? [])]) fn(event);
  };
  const runTimer = (handle) => {
    assert.ok(fakeTimeouts.has(handle.id), "定时器应该还在等");
    fakeTimeouts.delete(handle.id);
    handle.fn(...handle.args);
  };

  return {
    net,
    client,
    el,
    audios,
    replyAudios,
    endCalls,
    timers3000,
    timers500,
    runTimer,
    fireDoc,
    answerCall,
    say,
    setAudioReject(value) { audioPlayReject = Boolean(value); },
    lines: () => el("callPageLines").children.map((row) => row.textContent),
  };
}

test("hangup:true：最后一句播完才挂，重复 ended/error 也只发一次 call.end", async (t) => {
  const h = await withClient(t);
  h.net.set("call.say", () => h.net.ok({ turnId: "t1" }));
  h.net.set("call.reply", () => h.net.ok({
    replyText: "那我先睡啦，晚安",
    hangup: true,
    audio: { data: "QUJD", mimeType: "audio/wav" },
  }));

  await h.answerCall("c1", "tok1");
  h.say("我先睡啦");
  await waitFor(() => h.replyAudios().length === 1, "最后一句的声音没响起来");
  await waitFor(() => h.lines().includes("那我先睡啦，晚安"), "字幕没出来");

  await tick(15);
  assert.equal(h.endCalls().length, 0, "声音还没播完，不许提前挂");
  assert.equal(h.el("callPage").hidden, false, "通话页还开着");

  h.say("再等一下");
  await tick(10);
  assert.equal(h.replyAudios().length, 1, "道别期间不再开下一轮");
  const sound = h.replyAudios()[0];
  sound.emit("ended");
  await waitFor(() => h.endCalls().length === 1, "播完后应该自动挂断");
  assert.deepEqual(h.endCalls()[0].body, { agentId: "A", callId: "c1" });
  assert.equal(h.el("callPage").hidden, true, "挂断后收起通话页");

  sound.emit("ended");
  sound.emit("error");
  await tick(20);
  assert.equal(h.endCalls().length, 1, "重复回调不许再发 call.end");
});

test("无音频 / 播放失败：字幕留约 3 秒再挂，各只挂一次", async (t) => {
  const h = await withClient(t);
  h.net.set("call.say", () => h.net.ok({ turnId: "t1" }));

  // ① 没有音频
  h.net.set("call.reply", () => h.net.ok({ replyText: "就这样吧，拜拜", hangup: true }));
  await h.answerCall("c1", "tok1");
  h.say("好");
  await waitFor(() => h.timers3000().length === 1 && h.el("callPageLines").children.some((row) => row.textContent === "就这样吧，拜拜"), "应该留字幕等 3 秒");
  assert.equal(h.timers3000()[0].ms, 3000);
  await tick(15);
  assert.equal(h.endCalls().length, 0, "3 秒没到不许挂");
  h.runTimer(h.timers3000()[0]);
  await waitFor(() => h.endCalls().length === 1, "3 秒到了应该挂断");
  assert.deepEqual(h.endCalls()[0].body, { agentId: "A", callId: "c1" });

  // ② 音频存在但浏览器拒绝播放
  h.setAudioReject(true);
  h.net.set("call.reply", () => h.net.ok({
    replyText: "放不出来也得说再见",
    hangup: true,
    audio: { data: "QUJD", mimeType: "audio/wav" },
  }));
  await h.answerCall("c2", "tok2");
  h.say("嗯");
  await waitFor(() => h.replyAudios().length === 1 && h.timers3000().length === 1, "播放失败后也应等 3 秒");
  await tick(15);
  assert.equal(h.endCalls().length, 1, "新一场还没到 3 秒，不许提前挂");
  h.runTimer(h.timers3000()[0]);
  await waitFor(() => h.endCalls().length === 2, "播放失败 3 秒后应该挂断");
  assert.deepEqual(h.endCalls()[1].body, { agentId: "A", callId: "c2" });

  // ③ 音频事件报错（不是 play 直接 reject）
  h.setAudioReject(false);
  h.net.set("call.reply", () => h.net.ok({
    replyText: "断了",
    hangup: true,
    audio: { data: "QUJD", mimeType: "audio/wav" },
  }));
  await h.answerCall("c3", "tok3");
  h.say("喂");
  await waitFor(() => h.replyAudios().length === 2, "第三场的声音没建出来");
  h.replyAudios()[1].emit("error");
  await waitFor(() => h.timers3000().length === 1, "播放报错后应走 3 秒兜底");
  h.replyAudios()[1].emit("ended");
  await tick(15);
  assert.equal(h.endCalls().length, 2, "报错后 ended 迟到也不许提前挂或重复挂");
  h.runTimer(h.timers3000()[0]);
  await waitFor(() => h.endCalls().length === 3, "报错 3 秒后应该挂断");
});

test("手动挂断优先：重复点只发一次，旧通话的声音结束不影响新通话", async (t) => {
  const h = await withClient(t);
  h.net.set("call.say", () => h.net.ok({ turnId: "t1" }));
  h.net.set("call.reply", () => h.net.ok({
    replyText: "那我等你打回来",
    hangup: true,
    audio: { data: "QUJD", mimeType: "audio/wav" },
  }));

  await h.answerCall("c1", "tok1");
  h.say("先挂了");
  await waitFor(() => h.replyAudios().length === 1, "第一场声音没出来");

  const oldSound = h.replyAudios()[0];
  h.el("callHangup").click();
  h.el("callHangup").click();
  await waitFor(() => h.endCalls().length === 1, "手动挂断应该立刻发 call.end");
  assert.equal(oldSound.paused, true, "手动挂断打断道别语音");
  await tick(15);
  assert.equal(h.endCalls().length, 1, "连点两下也只挂一次");
  assert.equal(h.el("callPage").hidden, true);

  await h.answerCall("c2", "tok2");
  oldSound.emit("ended");
  oldSound.emit("error");
  await tick(20);
  assert.equal(h.endCalls().length, 1, "旧通话的回调不许挂掉新通话");
  assert.equal(h.el("callPage").hidden, false, "新通话应该还开着");
  assert.ok(h.lines().includes("喂"), "新通话页面还在");
});

test("旧 call.reply 迟到：不写字、不播音、不挂新通话", async (t) => {
  const h = await withClient(t);
  const oldReply = deferred();
  h.net.set("call.say", () => h.net.ok({ turnId: "t1" }));
  h.net.set("call.reply", () => oldReply.promise);

  await h.answerCall("c1", "tok1");
  h.say("还在吗");
  await waitFor(() => h.net.calls.some((row) => row.path.includes("/api/call.reply")), "旧 reply 应该已经发出");

  h.el("callHangup").click();
  await waitFor(() => h.endCalls().length === 1, "手动挂断旧通话");
  await h.answerCall("c2", "tok2");

  oldReply.resolve(h.net.ok({
    replyText: "旧的那句回来了",
    hangup: true,
    audio: { data: "QUJD", mimeType: "audio/wav" },
  }));
  await tick(30);
  assert.equal(h.endCalls().length, 1, "旧 reply 不许挂新通话");
  assert.equal(h.el("callPage").hidden, false, "新通话还开着");
  assert.equal(h.replyAudios().length, 0, "旧 reply 的声音不许放");
  assert.ok(!h.lines().includes("旧的那句回来了"), "旧 reply 不许写进新通话");
});

test("手动挂断清掉 3 秒兜底：旧定时器到点也不挂新通话", async (t) => {
  const h = await withClient(t);
  h.net.set("call.say", () => h.net.ok({ turnId: "t1" }));
  h.net.set("call.reply", () => h.net.ok({ replyText: "没声也要挂", hangup: true }));

  await h.answerCall("c1", "tok1");
  h.say("好");
  await waitFor(() => h.timers3000().length === 1, "兜底挂断定时器应该挂上");
  const pending = h.timers3000()[0];

  h.el("callHangup").click();
  await waitFor(() => h.endCalls().length === 1, "手动挂断");
  assert.equal(h.timers3000().length, 0, "手动挂断后旧兜底定时器应该清掉");

  await h.answerCall("c2", "tok2");
  runFakeTimerIfPending(h, pending);
  await tick(30);
  assert.equal(h.endCalls().length, 1, "旧兜底定时器不许再挂新通话");
  assert.equal(h.el("callPage").hidden, false, "新通话应该还开着");
});

function runFakeTimerIfPending(h, handle) {
  if (h.timers3000().some((row) => row.id === handle.id)) h.runTimer(handle);
}

test("普通通话不变：没有 hangup:true 时播完也不自动挂", async (t) => {
  const h = await withClient(t);
  h.net.set("call.say", () => h.net.ok({ turnId: "t1" }));
  h.net.set("call.reply", () => h.net.ok({
    replyText: "我在听呢",
    audio: { data: "QUJD", mimeType: "audio/wav" },
  }));

  await h.answerCall("c1", "tok1");
  h.say("我跟你说");
  await waitFor(() => h.replyAudios().length === 1, "声音没出来");
  h.replyAudios()[0].emit("ended");
  await tick(30);
  assert.equal(h.endCalls().length, 0, "普通通话不该自动挂");
  assert.equal(h.timers3000().length, 0, "普通通话不该挂兜底挂断");
  assert.equal(h.el("callPage").hidden, false, "通话页还开着");
});

test("call.end 失败：短延时只重试一次，固定原 callId，不无限重试", async (t) => {
  const h = await withClient(t);
  h.net.set("call.end", () => { throw new Error("offline"); });

  await h.answerCall("c1", "tok1");
  h.el("callHangup").click();
  await waitFor(() => h.endCalls().length === 1 && h.timers500().length === 1, "第一次失败后应排一次重试");
  assert.equal(h.endCalls()[0].init.keepalive, undefined, "手动挂断的首次请求不带 keepalive");
  assert.equal(h.timers500()[0].ms, 500);
  await tick(20);
  assert.equal(h.endCalls().length, 1, "还没到重试时间");

  h.runTimer(h.timers500()[0]);
  await waitFor(() => h.endCalls().length === 2, "500ms 后应该重试一次");
  assert.deepEqual(h.endCalls()[1].body, { agentId: "A", callId: "c1" }, "重试还是原来那一场");
  await tick(30);
  assert.equal(h.endCalls().length, 2, "重试也失败就停，不再无限重试");
  assert.equal(h.timers500().length, 0, "不再排第三次重试");
  assert.equal(h.el("callPage").hidden, true);
});

test("失败重试固定旧 callId：期间开新通话也不误挂", async (t) => {
  const h = await withClient(t);
  let failed = false;
  h.net.set("call.end", ({ body }) => {
    if (!failed && body?.callId === "c1") { failed = true; throw new Error("offline"); }
    return h.net.ok({});
  });

  await h.answerCall("c1", "tok1");
  h.el("callHangup").click();
  await waitFor(() => h.endCalls().length === 1 && h.timers500().length === 1, "旧通话挂断失败后等着重试");

  await h.answerCall("c2", "tok2");
  h.runTimer(h.timers500()[0]);
  await waitFor(() => h.endCalls().length === 2, "重试请求应该发出");
  assert.deepEqual(h.endCalls()[1].body, { agentId: "A", callId: "c1" }, "重试只挂旧的那一场");
  await tick(20);
  assert.equal(h.endCalls().length, 2);
  assert.equal(h.el("callPage").hidden, false, "新通话还开着");
  assert.equal(h.el("callPageWho").textContent, "阿岚");
});

test("pagehide：真正离开用 keepalive 结束；bfcache 不算离开；已结束不重复", async (t) => {
  const h = await withClient(t);

  await h.answerCall("c1", "tok1");
  h.fireDoc("pagehide", { persisted: true });
  await tick(20);
  assert.equal(h.endCalls().length, 0, "进 bfcache 还会回来，不许挂断");
  assert.equal(h.el("callPage").hidden, false, "通话页还开着");

  h.fireDoc("pagehide", { persisted: false });
  await waitFor(() => h.endCalls().length === 1, "真正离开时应该结束已接通通话");
  assert.equal(h.endCalls()[0].init.keepalive, true, "离开页面走 keepalive");
  assert.deepEqual(h.endCalls()[0].body, { agentId: "A", callId: "c1" });
  assert.equal(h.el("callPage").hidden, true);

  h.fireDoc("pagehide", { persisted: false });
  await tick(20);
  assert.equal(h.endCalls().length, 1, "已经结束的场次不许重复挂");
});
