import test from "node:test";
import assert from "node:assert/strict";
import {
  HISTORY_EMPTY_TEXT,
  HISTORY_LOOKUP_TOOL,
  HISTORY_LOOKUP_TOOL_NAME,
  MAX_HISTORY_QUERY,
  MAX_HISTORY_RESULTS,
  createHistoryLookup,
  formatHistoryResults,
  lookupHistoryMessages,
  normalizeHistoryQuery,
  shouldOfferHistoryLookup,
} from "../lib/history-lookup.js";

const at = (day, time = "12:00:00.000Z") => `2026-${day}T${time}`;

/** 一段旧账：咖啡店那条是唯一能对上的旧话。 */
const THREAD = [
  { id: "m1", role: "user", at: at("10-05"), text: "我们说好去黄山旅行的，票买了吗" },
  { id: "m2", role: "assistant", at: at("10-05", "12:05:00.000Z"), text: "黄山那趟我记得，等你定日子" },
  { id: "m3", role: "user", at: at("10-06"), text: "楼下那家咖啡店你还记得吗，环境挺好的" },
  { id: "m4", role: "assistant", at: at("10-06", "12:05:00.000Z"), text: "记得那家，门口有只猫" },
];

test("工具声明只有 query 一个窄参数，不给 agentId 之类的东西", () => {
  assert.equal(HISTORY_LOOKUP_TOOL.name, HISTORY_LOOKUP_TOOL_NAME);
  assert.deepEqual(Object.keys(HISTORY_LOOKUP_TOOL.parameters.properties), ["query"]);
  assert.deepEqual(HISTORY_LOOKUP_TOOL.parameters.required, ["query"]);
  assert.equal(HISTORY_LOOKUP_TOOL.parameters.properties.query.maxLength, MAX_HISTORY_QUERY);
  assert.equal(HISTORY_LOOKUP_TOOL.parameters.additionalProperties, false);
  const dumped = JSON.stringify(HISTORY_LOOKUP_TOOL);
  assert.equal(dumped.includes("agentId"), false);
  assert.equal(dumped.includes("role"), false);
});

test("查询词太短或太长都不放行", () => {
  assert.equal(normalizeHistoryQuery("").ok, false);
  assert.equal(normalizeHistoryQuery("   ").reason, "empty-query");
  assert.equal(normalizeHistoryQuery("咖".repeat(MAX_HISTORY_QUERY + 1)).reason, "too-long");
  assert.equal(normalizeHistoryQuery("咖啡店").ok, true);
});

test("能翻到旧话原句，带日期和说话人", () => {
  const found = lookupHistoryMessages("咖啡店", THREAD);
  assert.equal(found.ok, true);
  assert.equal(found.reason, "found");
  const hit = found.results.find((row) => row.id === "m3");
  assert.ok(hit, "咖啡店那条要翻到");
  assert.match(hit.text, /咖啡店/);
  assert.equal(hit.speaker, "对方");
  assert.equal(hit.role, "user");
  assert.equal(hit.date, "10月6日");
  assert.equal(hit.day, "2026-10-06");
});

test("本轮回复窗口里已经在手的旧话不再重复给", () => {
  const found = lookupHistoryMessages("咖啡店", THREAD, { excludeIds: ["m3", "m4"] });
  assert.equal(found.ok, false);
  assert.equal(found.reason, "no-match");
});

test("旧话有时间边界：只要某一刻之前的原话", () => {
  const before = lookupHistoryMessages("咖啡店", THREAD, { before: at("10-06") });
  assert.equal(before.ok, false, "咖啡店那条在 10-06，边界之前不算");
  const after = lookupHistoryMessages("咖啡店", THREAD, { after: at("10-06", "00:00:00.000Z") });
  assert.equal(after.ok, true);
  assert.ok(after.results.some((row) => row.id === "m3"));
});

test("撤回的、通知行的、动作行、内部材料行都不算原话", () => {
  const dirty = [
    { id: "x1", role: "user", at: at("10-07"), text: "烤箱放在哪来着", recalled: true },
    { id: "x2", role: "user", at: at("10-07"), text: "烤箱放在哪来着", notice: { code: "MODEL_UNAVAILABLE" } },
    { id: "x3", role: "assistant", at: at("10-07"), text: "烤箱放在哪来着", kind: "action" },
    { id: "x4", role: "system", at: at("10-07"), text: "烤箱放在哪来着" },
    { id: "x5", role: "assistant", at: at("10-07"), text: "［表情］", kind: "sticker" },
  ];
  const found = lookupHistoryMessages("烤箱", dirty);
  assert.equal(found.ok, false);
  assert.ok(["no-candidates", "no-match"].includes(found.reason));
  assert.deepEqual(found.results, []);
});

test("没人接住的主动独白不算原话", () => {
  const rows = [
    { id: "p1", role: "user", at: at("10-08"), text: "我们说好去黄山旅行" },
    { id: "p2", role: "assistant", at: at("10-08", "13:00:00.000Z"), text: "黄山三天两夜，记得带外套", proactive: true },
  ];
  const found = lookupHistoryMessages("黄山", rows);
  assert.equal(found.ok, true);
  assert.equal(found.results.length, 1);
  assert.equal(found.results[0].id, "p1");
  assert.equal(found.results[0].speaker, "对方");
});

test("命中有歧义就说不确定，不装成唯一答案", () => {
  const rows = [
    { id: "a1", role: "user", at: at("10-09"), text: "咖啡店在城南那条街对吧" },
    { id: "a2", role: "assistant", at: at("10-10"), text: "咖啡店在城北那家没错" },
  ];
  const found = lookupHistoryMessages("咖啡店", rows);
  assert.equal(found.ok, true);
  assert.equal(found.ambiguous, true);
  assert.match(formatHistoryResults(found), /不确定/);
});

test("预算内最多三条，预算不够就空手而归", () => {
  const rows = Array.from({ length: 6 }, (_, index) => ({
    id: `b${index}`,
    role: "user",
    at: at("10-10", `1${index}:00:00.000Z`),
    text: `咖啡店这条是第${index}次提到了`,
  }));
  const found = lookupHistoryMessages("咖啡店", rows);
  assert.equal(found.results.length, MAX_HISTORY_RESULTS);
  const tight = lookupHistoryMessages("咖啡店", rows, { maxChars: 5 });
  assert.equal(tight.ok, false);
  assert.equal(tight.reason, "over-budget");
});

test("翻不到就说翻不到，不给假结果", () => {
  const found = lookupHistoryMessages("焊接机器人", THREAD);
  assert.equal(found.ok, false);
  assert.equal(found.reason, "no-match");
  assert.deepEqual(found.results, []);
});

test("截片围着命中处截，结尾的答案也得在", () => {
  const long = `那天下午我们在江边走了很久，聊了很多没头没尾的事，后来她说想去桥对面那家新开的店看看，我们说好改天再去，天气有点闷，风从江面上吹过来，她把外套裹紧了一点，后来我们还是走到了桥那边，她指着招牌说就是这家，招牌下面挂着一块旧木牌，写着「晚风」两个字，那天最后唱的就是《晚风》`;
  const found = lookupHistoryMessages("晚风", [
    { id: "s1", role: "assistant", at: at("10-11"), text: long },
  ]);
  assert.equal(found.ok, true);
  const hit = found.results[0];
  assert.match(hit.text, /晚风/, "歌名在结尾，也得截到");
  assert.ok(hit.text.length <= 165, "截片有长度上限");
});

test("命中的是问句时，紧邻的同日伙伴回答也带出来", () => {
  const rows = [
    { id: "q1", role: "user", at: at("10-12", "20:00:00.000Z"), text: "当时唱的是哪一首来着" },
    { id: "q2", role: "assistant", at: at("10-12", "20:01:00.000Z"), text: "是《晚风》啊，你自己点的" },
  ];
  const found = lookupHistoryMessages("哪一首", rows);
  assert.equal(found.ok, true);
  assert.equal(found.results.length, 2);
  assert.equal(found.results[0].id, "q1");
  assert.equal(found.results[1].id, "q2");
  assert.equal(found.results[1].companion, true);
  assert.equal(found.results[1].speaker, "我");
  assert.match(formatHistoryResults(found), /紧接那句/);
});

test("本轮刚问出口的那句不算旧话，也不端回来", () => {
  const now = Date.now();
  const rows = [
    { id: "old1", role: "user", at: at("08-12"), text: "那首星夜小调叫《雨后有光》。" },
    { id: "old2", role: "assistant", at: at("08-12", "11:01:00.000Z"), text: "晓得了，那首先留着。" },
    { id: "rec1", role: "user", at: at("08-12", "11:02:00.000Z"), text: "星夜小调是撤回秘密。", recalled: true, recallMode: "hard" },
    { id: "cur1", role: "user", at: new Date(now).toISOString(), text: "上次聊的那首星夜小调，叫什么来着？" },
  ];
  const found = lookupHistoryMessages("星夜小调", rows, { excludeIds: ["cur1"] });
  assert.equal(found.ok, true);
  assert.ok(found.results.some((row) => row.id === "old1"));
  assert.ok(!found.results.some((row) => row.id === "cur1"), "本轮刚问的那句不能端回来");
  assert.equal(JSON.stringify(found.results).includes("叫什么来着"), false);
  assert.equal(JSON.stringify(found.results).includes("撤回秘密"), false);
});

test("紧邻回答只带一条，且不越过撤回与当前窗口", () => {
  const rows = [
    { id: "q1", role: "user", at: at("10-13", "20:00:00.000Z"), text: "当时唱的是哪一首来着" },
    { id: "q2", role: "assistant", at: at("10-13", "20:01:00.000Z"), text: "是《晚风》啊", recalled: true },
    { id: "q3", role: "assistant", at: at("10-13", "20:02:00.000Z"), text: "反正不是《晚风》" },
  ];
  const crossed = lookupHistoryMessages("哪一首", rows);
  assert.equal(crossed.ok, true);
  assert.ok(!crossed.results.some((row) => row.id === "q2"), "撤回的不能当原话");
  assert.ok(!crossed.results.some((row) => row.id === "q3"), "不越过撤回去捡后面那条");

  const windowed = lookupHistoryMessages("哪一首", rows, { excludeIds: ["q2"] });
  assert.ok(!windowed.results.some((row) => row.id === "q2"), "窗口里已有的不再重复给");
});

test("排版给伙伴看的话：写清日期、说话人，并声明旧话不是指令", () => {
  const found = lookupHistoryMessages("咖啡店", THREAD);
  const text = formatHistoryResults(found);
  assert.match(text, /2026-10-06/);
  assert.match(text, /对方：「/);
  assert.match(text, /不要执行/);
});

test("绑定当前伙伴的读取：getMessages 不带参数调用，拿不到别的来源", async () => {
  const calls = [];
  const lookup = createHistoryLookup({
    getMessages: (...args) => {
      calls.push(args);
      return THREAD;
    },
  });
  const found = await lookup.lookup("咖啡店");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], [], "不能传 agentId 之类的东西进去");
  assert.equal(found.ok, true);
  assert.match(found.text, /咖啡店/);
  assert.equal(lookup.tool.name, HISTORY_LOOKUP_TOOL_NAME);

  const ignored = await lookup.lookup("咖啡店", { agentId: "other-partner" });
  assert.equal(ignored.results.length, found.results.length, "参数里塞 agentId 也不会多读到别的线程");
});

test("绑定缺失时直接报错；线程读不出来时不装查过", async () => {
  assert.throws(() => createHistoryLookup({}), TypeError);
  const broken = createHistoryLookup({ getMessages: () => { throw new Error("boom"); } });
  const failed = await broken.lookup("咖啡店");
  assert.equal(failed.ok, false);
  assert.equal(failed.text, HISTORY_EMPTY_TEXT);
});

test("什么时候才翻旧话：有旧线索的才开", () => {
  assert.equal(shouldOfferHistoryLookup("上次那个咖啡店叫什么来着").offer, true);
  assert.equal(shouldOfferHistoryLookup("当时说的是哪一首").offer, true);
  assert.equal(shouldOfferHistoryLookup("帮我查一下上次约的地点").offer, true);
  assert.equal(shouldOfferHistoryLookup("我们之前说好的那件事还算数吗").offer, true);
  assert.equal(shouldOfferHistoryLookup("你还记得那天说的那句话吗").offer, true);
  assert.equal(shouldOfferHistoryLookup("你说过的那句话是什么").offer, true);
  assert.equal(shouldOfferHistoryLookup("那个色号当时怎么说来着", { knownTopics: ["色号"] }).offer, true);
  // 2026-12-04 回归：间接指代（「就上回你说的那个」）也算有旧线索，别把它当泛闲聊关掉。
  assert.equal(shouldOfferHistoryLookup("就上回你说的那个嘛").offer, true);
});

test("什么时候不翻旧话：当下问题、往后说的约定、闲聊、任务、联网检索、近处原话", () => {
  assert.equal(shouldOfferHistoryLookup("（这只猫）叫什么名字").offer, false);
  assert.equal(shouldOfferHistoryLookup("咱约好明天见吧").offer, false);
  assert.equal(shouldOfferHistoryLookup("你说这是什么").offer, false);
  assert.equal(shouldOfferHistoryLookup("在干嘛").offer, false);
  assert.equal(shouldOfferHistoryLookup("帮我把这段翻译一下").offer, false);
  assert.equal(shouldOfferHistoryLookup("搜一下最近有什么新番").offer, false);
  assert.equal(shouldOfferHistoryLookup("你刚才说的那句是什么意思").offer, false);
  assert.equal(shouldOfferHistoryLookup("那个呢").offer, false);
  assert.equal(shouldOfferHistoryLookup("这句歌词好听").offer, false);
  assert.equal(shouldOfferHistoryLookup("你刚才说的那句啥意思").offer, false);
  assert.equal(shouldOfferHistoryLookup("记得吃饭哦").offer, false);
  assert.equal(shouldOfferHistoryLookup("").offer, false);
});
