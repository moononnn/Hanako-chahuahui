import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AsyncResource } from "node:async_hooks";

import { createStore } from "../../lib/store.js";
import { DAILY_SYSTEM, PROFILE_SYSTEM, SEGMENT_SYSTEM } from "../../lib/summarize.js";

/**
 * 记忆维护（分段/日账/关系档案）和聊天回复走的是同一个模型出口。
 * 它们会在第一轮对话后自己跑一次，算进“这轮发了几个请求”会把账数错，
 * 所以按系统提示词认出来单独排掉。
 */
const MEMORY_SYSTEMS = new Set([SEGMENT_SYSTEM, DAILY_SYSTEM, PROFILE_SYSTEM]);

/**
 * 委托送图那一步会多调一次模型写配文（2026-12-09）。
 * 用例没给这一条接话时，别让它们干等六秒超时：给一句中性默认答复。
 * 要验配文内容的用例自己在 models.answer 里注册规则，优先于这里。
 */
const PHOTO_CAPTION_DEFAULT = "就这个样子";

/**
 * 一个只覆盖茶话会实际用到那点接口的路由宿主。
 *
 * 茶话会不自带 hono：路由由 ctx.routes.register(app => ...) 注册进来。
 * 这里补的形状就是那几行代码真正用到的东西——app.get/post/put/delete/use/onError、
 * c.req.{json,param,query,method,path}、c.json、c.body。
 * 补得刚好够真跑，不多造一层假抽象。
 */

function compile(pattern) {
  const names = [];
  const source = String(pattern)
    .split("/")
    .map((seg) => {
      if (seg.startsWith(":")) {
        names.push(seg.slice(1));
        return "([^/]+)";
      }
      if (seg === "*") {
        names.push("wildcard");
        return "(.*)";
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  return { re: new RegExp(`^${source}$`), names };
}

function matchOne(compiled, pathValue) {
  const found = compiled.re.exec(pathValue);
  if (!found) return null;
  const params = {};
  compiled.names.forEach((name, index) => { params[name] = decodeURIComponent(found[index + 1] ?? ""); });
  return params;
}

export function createHost() {
  const middlewares = [];
  const routes = [];
  let onError = null;

  const register = (method) => (pattern, handler) => { routes.push({ method, ...compile(pattern), handler }); };
  const app = {
    use(pattern, handler) { middlewares.push({ ...compile(pattern), handler }); },
    onError(handler) { onError = handler; },
    get: register("GET"),
    post: register("POST"),
    put: register("PUT"),
    patch: register("PUT"),
    delete: register("DELETE"),
  };

  async function dispatch(method, url, { json, searchParams, headers } = {}) {
    const [rawPath, rawQuery = ""] = String(url).split("?");
    const query = new Map(new URLSearchParams(rawQuery));
    const requestHeaders = new Headers(headers);
    let payload = json;
    let failed = false;
    const c = {
      req: {
        method,
        path: rawPath,
        param: (name) => c.__params[name] ?? "",
        query: (name) => query.get(name) ?? undefined,
        async json() { return payload; },
        header: (name) => requestHeaders.get(name) ?? undefined,
      },
      __params: {},
      json(body, status, headers) { return { status: status ?? 200, body, ...(headers ? { headers } : {}) }; },
      // 带上响应头（只有真给了头才有这个字段，不给的回包形状不变）。
      body(value, status, headers) { return { status: status ?? 200, body: value, ...(headers ? { headers } : {}) }; },
      text(value, status, headers) { return { status: status ?? 200, body: value, ...(headers ? { headers } : {}) }; },
    };

    const chain = [...middlewares, null];
    let index = -1;
    const next = async () => {
      index += 1;
      if (index >= middlewares.length) {
        const route = routes.find((row) => row.method === method && matchOne(row, rawPath));
        if (!route) return { status: 404, body: { ok: false, error: { message: "not found" } } };
        c.__params = matchOne(route, rawPath) ?? {};
        return route.handler(c);
      }
      const mw = middlewares[index];
      const params = matchOne(mw, rawPath);
      if (!params) return next();
      c.__params = params;
      return mw.handler(c, next);
    };
    void chain;
    try {
      return (await next()) ?? { status: 204, body: null };
    } catch (error) {
      failed = true;
      if (onError) return onError(error, c);
      throw error;
    } finally {
      void failed;
    }
  }

  return { app, dispatch, routes, middlewares };
}

/** 可控的模型出口：stream 挂起，由测试自己决定什么时候回、回什么。 */
function createModelStub() {
  const pending = [];
  const calls = [];
  const cancelled = [];
  const rules = [];
  // 目录可换：降级链的用例要摆好几档，看它是不是真按顺序往下换。
  const catalog = { models: [{ provider: "test-provider", model: "test-model" }] };
  const safeMatch = (match, request) => {
    try { return Boolean(match(request)); } catch { return false; }
  };
  const stub = {
    calls,
    pending,
    cancelled,
    rules,
    /** 换模型目录，给降级链用例用。 */
    setCatalog(models) {
      catalog.models = Array.isArray(models) ? models : [];
      return stub;
    },
    /** 等到第 n 次（从0起）stream 请求挂起为止。 */
    async waitForCall(index = 0, timeoutMs = 4000) {
      const deadline = Date.now() + timeoutMs;
      while (stub.calls.length <= index) {
        if (Date.now() > deadline) throw new Error(`等待第 ${index} 次模型调用超时（实际 ${stub.calls.length} 次）`);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      return stub.calls[index];
    },
    /**
     * 注册「这类请求一到就用这段文字回答」的规则。
     * 慢响应下同一轮可能被重来一次，靠一次性 release 会让重来的那条永远挂着，
     * 同伙伴的下一轮生成就排不进来——这里让同类请求自动拿到同一个答案。
     */
    answer(match, text) {
      const rule = { match, text };
      rules.push(rule);
      for (const entry of calls) {
        if (entry.settled) continue;
        if (safeMatch(match, entry.request)) entry.resolve({ ndjson: text });
      }
      return rule;
    },
    /**
     * 等第一条满足条件的 stream 请求挂起为止。
     * 用例里有定时器（走神提醒、发言防抖）时会插在中间，靠「第几次」定位会整体错位一格，
     * 这里改成按请求内容认领，谁先谁后都不影响。
     */
    async waitForCallWhere(match, what = "目标", timeoutMs = 4000) {
      const deadline = Date.now() + timeoutMs;
      while (true) {
        const hit = stub.calls.find((entry) => safeMatch(match, entry.request));
        if (hit) return hit;
        if (Date.now() > deadline) throw new Error(`等待${what}的模型调用超时（实际 ${stub.calls.length} 次）`);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    },
    release(target, text) {
      const entry = typeof target === "number" ? stub.calls[target] : target;
      if (!entry) throw new Error(`没有第 ${target} 次模型调用`);
      entry.resolve({ ndjson: text });
    },
    /** 只要聊天回复那几次生成；后台记忆维护不算。 */
    replyCalls() {
      return stub.calls.filter((entry) => !MEMORY_SYSTEMS.has(String(entry.request?.systemPrompt ?? "")));
    },
    /** 回一个带错的空包：走「模型接不上」那条判定。 */
    releaseError(target, code = "APP_MODEL_QUOTA_EXCEEDED", message = "quota exceeded") {
      const entry = typeof target === "number" ? stub.calls[target] : target;
      if (!entry) throw new Error(`没有第 ${target} 次模型调用`);
      entry.resolve({ ndjson: JSON.stringify({ type: "error", code, message }), asEvent: true });
    },
    list: async () => ({ models: [...catalog.models] }),
    stream(request) {
      const index = stub.calls.length;
      const entry = { index, request, resolve: null, settled: false };
      stub.calls.push(entry);
      return new Promise((resolve) => {
        entry.resolve = (payload) => {
          if (entry.settled) return;
          entry.settled = true;
          resolve({
            text: async () => (payload.asEvent ? payload.ndjson : [
              { type: "text-delta", requestId: request.requestId, delta: payload.ndjson },
              { type: "done", requestId: request.requestId, stopReason: "stop", assistant: { role: "assistant", content: [{ type: "text", text: payload.ndjson }] } },
            ].map((event) => JSON.stringify(event)).join("\n") + "\n"),
            json: async () => ({}),
          });
        };
        const hit = rules.find((rule) => safeMatch(rule.match, request));
        if (hit) entry.resolve({ ndjson: hit.text });
        else if (/【照片配文】/.test(String(request?.systemPrompt ?? ""))) entry.resolve({ ndjson: PHOTO_CAPTION_DEFAULT });
      });
    },
    utility: async () => ({ requestId: "utility-test", text: "" }),
    cancel: async (requestId) => { cancelled.push(requestId); },
  };
  void pending;
  return stub;
}

/**
 * 可控的网络出口：语音合成真正走的就是 ctx.network.fetch
 * （synthesizeVoice → synthesizeChat → postJson → ctx.network.fetch），
 * 不是猜的——它就是 lib/voice.js 里唯一的外部出口。
 */
function createNetworkStub() {
  const calls = [];
  const stub = {
    calls,
    async waitForCall(index = 0, timeoutMs = 4000) {
      const deadline = Date.now() + timeoutMs;
      while (stub.calls.length <= index) {
        if (Date.now() > deadline) throw new Error(`等待第 ${index} 次网络请求超时（实际 ${stub.calls.length} 次）`);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      return stub.calls[index];
    },
    /** 放行：给一个最小合法 WAV 的 base64，够 decodeAudio 与字幕回退走通。 */
    release(index, payload) {
      const entry = stub.calls[index];
      if (!entry) throw new Error(`没有第 ${index} 次网络请求`);
      entry.resolve({
        ok: true,
        status: 200,
        json: async () => payload,
        text: async () => JSON.stringify(payload),
      });
    },
    fetch(url, options = {}) {
      const index = stub.calls.length;
      const entry = { index, url: String(url), options, resolve: null };
      stub.calls.push(entry);
      return new Promise((resolve, reject) => {
        entry.resolve = resolve;
        entry.reject = reject;
      });
    },
  };
  return stub;
}

/** 44 字节头 + 一小段静音，够 WAV 解析走通。 */
export function fakeWavBase64() {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + 8, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(32000, 24);
  header.writeUInt32LE(64000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(8, 40);
  return Buffer.concat([header, Buffer.alloc(8)]).toString("base64");
}

/**
 * 起一个真装载的茶话会：走真的 apply(ctx)，路由是真的，数据目录是临时的。
 * 只有宿主接口是假的（模型、伙伴列表、网络）。
 */
export async function bootChahuahui({ seed, entryUrl = new URL("../../index.js", import.meta.url), resources = null, partners = null, dataDir = null } = {}) {
  // 传同一个 dataDir 可以拿同一份真账本再启动一次（比如验证启动清理能重复跑）。
  const dataDirValue = dataDir ? String(dataDir) : fs.mkdtempSync(path.join(os.tmpdir(), "chahuahui-routes-"));
  fs.mkdirSync(dataDirValue, { recursive: true });
  const store = createStore(dataDirValue);
  const models = createModelStub();
  const toolRegistry = new Map();
  const net = createNetworkStub();
  const emittedAppEvents = [];
  const serviceHandlers = new Map();
  const serviceCalls = [];
  // 真实宿主以独立RPC进入服务；不能让mock直接继承工具的短命调用上下文。
  const serviceScope = new AsyncResource("AppHarnessService");

  const partner = { id: "nova", name: "小花", description: "测试用伙伴", personality: "嘴上不饶人，但心里有数" };
  // 多位伙伴的用例（比如各自的生活城市）需要两份名单。
  const partnerList = Array.isArray(partners) && partners.length ? partners : [partner];
  const ctx = {
    dataDir: dataDirValue,
    routes: { register(callback) { callback(host.app); } },
    logger: { info() {}, warn() {}, error() {} },
    bus: {
      request: async (type, payload, options = {}) => {
        if (String(type).startsWith("app:chahuahui/")) {
          const handler = serviceHandlers.get(type.slice("app:chahuahui/".length));
          if (!handler) throw new Error(`没有本App服务: ${type}`);
          serviceCalls.push({ type, payload, options });
          return serviceScope.runInAsyncScope(() => handler(payload, {
            requestId: `service-${serviceCalls.length}`, callerAppId: "chahuahui",
            signal: options.signal ?? new AbortController().signal,
          }));
        }
        if (type === "agent:list") return { agents: partnerList };
        if (type === "agent:profile") {
          const wanted = String(payload?.agentId ?? payload?.id ?? "");
          return { agent: partnerList.find((row) => row.id === wanted) ?? partnerList[0] };
        }
        return { agents: [] };
      },
      subscribe() { return () => {}; },
      handle(method, handler, options = {}) {
        if (serviceHandlers.has(method)) throw new Error(`服务重复: ${method}`);
        serviceHandlers.set(method, handler);
        return () => serviceHandlers.delete(method);
      },
    },
    models,
    network: { fetch: net.fetch },
    resources: resources ?? { read: async () => null, list: async () => [] },
    // 工具注册也要能收：心情探针这类只读工具只在这里被验过，没它就只能靠手点。
    tools: {
      call: async () => null,
      register(def) {
        if (def?.name) toolRegistry.set(def.name, def);
        return def;
      },
      list: () => [...toolRegistry.values()],
    },
    appEvents: {
      async emit(type, payload) {
        emittedAppEvents.push({ type, payload });
        return { ok: true };
      },
    },
    inputBanner: null,
  };
  const host = createHost();

  if (typeof seed === "function") seed(store, ctx);
  const { apply } = await import(entryUrl);
  apply(ctx);

  const request = (method, url, options) => host.dispatch(method, url, options);
  return { dataDir: dataDirValue, store, models, net, ctx, request, host, emittedAppEvents, serviceCalls, serviceHandlers, tools: toolRegistry };
}

/** 临时目录下的真账本读回：证明写进去的是文件里的东西，不是内存里的残留。 */
export function reopenThread(dataDir, agentId) {
  return createStore(dataDir).getThread(agentId).messages;
}
