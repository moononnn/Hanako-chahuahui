import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { bootChahuahui, reopenThread } from "./helpers/app-harness.js";
import { createStore } from "../lib/store.js";

const dev = /const DEV_TOOLS = true;/.test(fs.readFileSync(new URL("../index.js", import.meta.url), "utf8"));
const day = "2026-06-10";
const key = `${day}#rain`;
const partners = [{ id: "nova", name: "甲" }, { id: "peer", name: "乙" }];

async function fixture(t, { quiet = false, globalOff = false, off = [], prior = false, failure = false, draft = "" } = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 5, 10, 13, 0) });
  let forecastCalls = 0;
  const app = await bootChahuahui({ partners, seed(store, ctx) {
    for (const { id } of partners) {
      store.saveKnowing(id, { ...store.getKnowing(id), personality: { surface: { tags: ["俏皮"], signals: [] } } });
      store.setPartnerSettings(id, { proactiveEnabled: !off.includes(id), sleep: { shape: 2, start: "22:00", hours: 7, nap: { start: "17:00", minutes: 20 } } });
      store.setProactiveState(id, { nextDueAt: new Date(Date.now() + 4 * 3_600_000).toISOString() });
    }
    const never = { day, count: 100 };
    store.setGlobalRuntime({ lastAnySentAt: new Date().toISOString(), sentToday: never,
      ...(prior ? { publicEvents: { weather: { day: "2026-06-09", ownerId: "nova", eventKey: key, sentAt: new Date(2026, 5, 9, 21).toISOString() } } } : {}) });
    store.setGlobalSettings({ rhythmProactiveEnabled: !globalOff, quiet: quiet ? { start: "12:00", end: "14:00" } : { start: "23:00", end: "05:00" },
      weatherEnabled: true, weatherAlertEnabled: true, weatherLocation: "邢台市襄都区", weatherArea: { code: "130502" }, daybookEnabled: false });
    ctx.network.fetch = async (url) => {
      const params = new URL(url).searchParams;
      if (params.has("current")) return { current: { temperature_2m: 18, weather_code: 0, is_day: 1 } };
      assert.ok(params.has("hourly"));
      forecastCalls++;
      if (failure) throw new Error("test-forecast-outage");
      return {
        timezone: "Asia/Shanghai", utc_offset_seconds: 28800,
        hourly: { time: [`${day}T15:00`], temperature_2m: [18], apparent_temperature: [18], weather_code: [61], precipitation_probability: [90], wind_gusts_10m: [0] },
        daily: { time: [day, "2026-06-11"], weather_code: [61, 0], temperature_2m_max: [18, 18], temperature_2m_min: [18, 18], precipitation_probability_max: [90, 0], wind_gusts_10m_max: [0, 0] },
      };
    };
  } });
  app.models.answer(() => true, draft || "测试用后台回复");
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  return {
    app,
    async tick() {
      const res = await app.request("POST", "/proactive/tick", { json: { force: false } });
      assert.equal(res.body.ok, true, JSON.stringify(res.body));
      return res.body.result;
    },
    all: () => partners.flatMap(({ id }) => reopenThread(app.dataDir, id).map((row) => ({ ...row, who: id }))),
    runtime: () => createStore(app.dataDir).getGlobalRuntime(),
    forecastCalls: () => forecastCalls,
  };
}

test("天气专线：没到闲聊落点、刚发过且没闲聊额度，仍由可联系的伙伴提醒一次", { skip: !dev }, async (t) => {
  const f = await fixture(t, { off: ["nova"] });
  await f.tick();
  await f.tick();
  assert.equal(f.forecastCalls(), 1, "一次查预报，后续复用新缓存");
  assert.deepEqual(f.all().map((row) => row.who), ["peer"]);
  assert.match(f.all()[0].text, /可能会下雨.*带把伞/);
  assert.doesNotMatch(f.all()[0].text, /90%|测试用后台回复/);
  assert.equal(f.all()[0].proactiveContext?.reason?.kind, "weather");
  assert.ok(f.app.emittedAppEvents.some(({ type, payload }) => type === "partner-message-arrived" && payload.messageId === f.all()[0].id));
  assert.equal(f.runtime().sentToday.count, 100);
  assert.ok(f.runtime().publicEvents.weather.reported.includes(key));
});

test("天气专线：伙伴用自己的口吻，预报数字只作为写作依据", { skip: !dev }, async (t) => {
  const draft = "今天下午可能要下雨哦，出门莫忘了摸把伞哈。";
  const f = await fixture(t, { draft });
  await f.tick();
  assert.equal(f.all()[0]?.text, draft);
  const weather = f.app.models.calls.filter(({ request }) => request.systemPrompt?.includes("天气提醒：私聊里的顺口一句"));
  assert.equal(weather.length, 1);
  assert.match(weather[0].request.messages[0].content, /90%/);
});

test("天气专线：安静时段查预报但不发，解静默仍有时效就能提醒", { skip: !dev }, async (t) => {
  const f = await fixture(t, { quiet: true });
  await f.tick();
  assert.equal(f.forecastCalls(), 1);
  assert.equal(f.all().length, 0);
  t.mock.timers.setTime(new Date(2026, 5, 10, 14, 1).getTime());
  await f.tick();
  assert.equal(f.all().length, 1);
});

test("天气专线：旧版已报过同一事件，新版不重报", { skip: !dev }, async (t) => {
  const f = await fixture(t, { prior: true });
  await f.tick();
  assert.equal(f.all().length, 0);
});

test("主动总闸关着不发天气；预报故障能从后台诊断定位", { skip: !dev }, async (t) => {
  const off = await fixture(t, { globalOff: true });
  await off.tick();
  assert.equal(off.all().length, 0);
  t.mock.timers.reset();
  const fault = await fixture(t, { failure: true });
  await fault.tick();
  assert.equal(fault.all().length, 0);
  const logs = fs.readFileSync(`${fault.app.dataDir}/v2/diagnostics.jsonl`, "utf8");
  assert.match(logs, /public-event\.weather\.forecast-failed.*test-forecast-outage/);
});
