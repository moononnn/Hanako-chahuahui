import test from "node:test";
import assert from "node:assert/strict";

import {
  boundMaterialRows,
  cleanSummary,
  dailySpec,
  dailyRevisionSpec,
  isUsableSummary,
  profileSpec,
  isProfileIdentitySafe,
  runSummary,
  segmentSpec,
  DAILY_SYSTEM,
  PROFILE_SYSTEM,
  SEGMENT_SYSTEM,
  INPUT_BUDGETS,
  SUMMARY_LIMITS,
} from "../lib/summarize.js";

const msg = (role, text) => ({ role, text, at: "2026-09-12T01:00:00.000Z" });

test("洗掉「摘要：」这类前缀", () => {
  assert.equal(cleanSummary("摘要：聊了插件的事"), "聊了插件的事");
  assert.equal(cleanSummary("总结:她有点累"), "她有点累");
  assert.equal(cleanSummary("更新后的完整档案：她叫我小花"), "她叫我小花");
});

test("洗掉引号和 markdown 装饰", () => {
  assert.equal(cleanSummary("「她说想做个聊天应用」"), "她说想做个聊天应用");
  assert.equal(cleanSummary("- 第一件事\n- 第二件事"), "第一件事 第二件事");
  assert.equal(cleanSummary("**重点**：她累了"), "重点：她累了");
  assert.equal(cleanSummary("## 标题\n正文"), "标题 正文");
});

test("摘要和日账折成一行，档案允许分段", () => {
  assert.equal(cleanSummary("第一句。\n第二句。", "segment"), "第一句。 第二句。");
  assert.equal(cleanSummary("第一段\n\n第二段", "profile"), "第一段\n\n第二段");
});

test("清洗不再硬截：超上限交给上层判失败", () => {
  const long = "字".repeat(400);
  const out = cleanSummary(long, "segment");
  assert.equal(out.length, 400, "洗完的正文原样保留，不截一刀");
  assert.ok(!out.endsWith("…"));
});

test("提示词要短而且完整", () => {
  assert.match(SEGMENT_SYSTEM, /二百字/);
  assert.match(DAILY_SYSTEM, /三百字/);
  for (const prompt of [SEGMENT_SYSTEM, DAILY_SYSTEM, PROFILE_SYSTEM]) {
    assert.match(prompt, /写完整/, "别留半句话，也别为省字漏掉关键的事");
  }
});

test("关系档案只写描述性认识，长期相处规则留给独立的规则账", () => {
  assert.match(PROFILE_SYSTEM, /描述性/);
  assert.match(PROFILE_SYSTEM, /以后都|每次都/);
  assert.match(PROFILE_SYSTEM, /独立的规则账/);
  assert.match(PROFILE_SYSTEM, /别在这里新造/);
});

test("超上限的摘要算失败：不截、不落库", async () => {
  const result = await runSummary(async () => "字".repeat(400), segmentSpec([msg("user", "累")]));
  assert.equal(result.ok, false);
  assert.equal(result.reason, "too-long");
  assert.equal(result.limit, SUMMARY_LIMITS.segment);
  assert.equal(result.length, 400);
});

test("档案超上限也算失败，旧稿留在原地", async () => {
  const result = await runSummary(async () => "字".repeat(1200), profileSpec("旧档案", [msg("user", "在吗")], "阿舟"));
  assert.equal(result.ok, false);
  assert.equal(result.reason, "too-long");
  assert.equal(result.limit, SUMMARY_LIMITS.profile);
});

test("缺模型算安静暂停，不当成模型炸了", async () => {
  const result = await runSummary(async () => {
    const error = new Error("记忆整理没有可用的伙伴聊天模型");
    error.code = "MEMORY_NO_MODEL";
    throw error;
  }, segmentSpec([msg("user", "在吗")]));
  assert.equal(result.ok, false);
  assert.equal(result.reason, "no-model");
});

test("太短或空的当没写出来", () => {
  assert.equal(cleanSummary(""), "");
  assert.equal(cleanSummary("   "), "");
  assert.equal(isUsableSummary(""), false);
  assert.equal(isUsableSummary("好"), false);
  assert.equal(isUsableSummary("聊了插件的事"), true);
  // 档案门槛更高
  assert.equal(isUsableSummary("挺好", "profile"), false);
  assert.equal(isUsableSummary("她叫我小花，喜欢薄荷绿。", "profile"), true);
});

test("段落摘要取材里带上双方的话", () => {
  const spec = segmentSpec([msg("user", "在吗"), msg("assistant", "在呢")], "阿舟");
  assert.equal(spec.kind, "segment");
  assert.match(spec.userText, /阿舟：在吗/);
  assert.match(spec.userText, /我：在呢/);
});

test("日账 prompt 里带上日期标签", () => {
  const spec = dailySpec([msg("user", "今天好累")], "2026-09-12", "阿舟");
  assert.match(spec.userText, /9月12日/);
  assert.match(spec.userText, /今天好累/);
});

test("档案 prompt 空档案时说清是第一版", () => {
  const spec = profileSpec("", [msg("user", "我喜欢螺蛳粉")], "阿舟", "", "小七");
  assert.match(spec.userText, /第一版/);
  assert.match(spec.userText, /当前伙伴：小七/);
  assert.match(spec.userText, /阿舟：我喜欢螺蛳粉/);
  const spec2 = profileSpec("她叫我小花", [msg("user", "加一句话")], "阿舟", "", "小七");
  assert.match(spec2.userText, /现在的档案：\n她叫我小花/);
});

test("profile 摘要明确区分用户自称和伙伴身份", () => {
  const spec = profileSpec("", [msg("user", "我叫小花"), msg("assistant", "你好")], "阿舟", "", "小七");
  assert.match(spec.systemPrompt, /用户说「我叫……」时，那是用户在说自己/);
  assert.match(spec.userText, /阿舟：我叫小花/);
  assert.match(spec.userText, /小七：你好/);
});

test("profile 身份校验只拦错误的伙伴自称", () => {
  assert.equal(isProfileIdentitySafe("我叫小七，喜欢安静。", "小七"), true);
  assert.equal(isProfileIdentitySafe("我叫小花，喜欢安静。", "小七"), false);
  assert.equal(isProfileIdentitySafe("我是小花，喜欢安静。", "小七"), false);
  assert.equal(isProfileIdentitySafe("她叫我小花。", "小七"), true);
  assert.equal(isProfileIdentitySafe("她说：我叫小花。", "小七"), true);
});

test("档案 prompt 会把主对话框那边记着的「关于她的事」也带进来", () => {
  const spec = profileSpec("", [], "阿舟", "阿舟是独立开发者，喜欢像素艺术。");
  assert.match(spec.userText, /主对话框那边一直记着的/);
  assert.match(spec.userText, /喜欢像素艺术/);
  assert.match(spec.userText, /还没怎么聊过/, "这边没聊过也要能起一版底稿");
  const without = profileSpec("", [msg("user", "在吗")], "阿舟");
  assert.doesNotMatch(without.userText, /主对话框那边一直记着的/, "那边没料就不摆这一块");
  assert.match(without.userText, /最近在茶话会里聊过的/);
});

test("runSummary 拿到好结果就返回洗过的文本", async () => {
  const ask = async () => "摘要：聊了插件的事，她有点累。";
  const result = await runSummary(ask, segmentSpec([msg("user", "累")]));
  assert.equal(result.ok, true);
  assert.equal(result.text, "聊了插件的事，她有点累。");
});

test("runSummary 遇到空回不算成功，也不写空账", async () => {
  const result = await runSummary(async () => "   ", segmentSpec([msg("user", "x")]));
  assert.equal(result.ok, false);
  assert.equal(result.reason, "too-short");
});

test("runSummary 模型报错不抛出，只回报失败", async () => {
  const result = await runSummary(async () => {
    throw new Error("模型炸了");
  }, segmentSpec([msg("user", "x")]));
  assert.equal(result.ok, false);
  assert.equal(result.reason, "threw");
  assert.equal(result.error, "模型炸了");
});

test("没有 spec 直接返回失败，不发请求", async () => {
  let called = false;
  const result = await runSummary(async () => {
    called = true;
    return "x";
  }, null);
  assert.equal(result.ok, false);
  assert.equal(called, false);
});

// ── 摘要输入的总字符预算（2026-12-02）─────────────────────────

test("段落输入有总预算：极长的一条掐头去尾，两头都留着", () => {
  const spec = segmentSpec([
    msg("user", "开头那句"),
    msg("assistant", "长".repeat(6000)),
    msg("user", "结尾那句"),
  ], "阿舟");
  assert.ok(spec.userText.length <= INPUT_BUDGETS.segment, `输入 ${spec.userText.length} 不该超预算`);
  assert.match(spec.userText, /开头那句/);
  assert.match(spec.userText, /结尾那句/);
  assert.match(spec.userText, /中段省略/);
  assert.ok(spec.stats.elided >= 1);
  assert.equal(spec.stats.messages, 3, "一条都不丢：省的是长度，不是消息");
});

test("完整消息优先：短的不会被削", () => {
  const short = "短消息";
  const spec = segmentSpec([
    msg("user", short),
    msg("assistant", "长".repeat(6000)),
  ], "阿舟");
  assert.match(spec.userText, new RegExp(short));
  assert.ok(spec.userText.includes(`阿舟：${short}`), "短消息原样保留");
});

test("日账输入再长也覆盖整段时间", () => {
  const many = Array.from({ length: 200 }, (_, index) => msg("user", `第${index}条，这句话不算短但也不长`.repeat(6)));
  const spec = dailySpec(many, "2026-09-12", "阿舟");
  assert.ok(spec.userText.length <= INPUT_BUDGETS.daily, `输入 ${spec.userText.length} 不该超预算`);
  assert.match(spec.userText, /第0条/);
  assert.match(spec.userText, /第199条/);
});

test("画像的前缀、旧画像和资料卡都算在总上限里", () => {
  const spec = profileSpec("旧".repeat(3000), [msg("user", "在吗")], "阿舟", "事实".repeat(3000), "小七");
  assert.ok(spec.userText.length <= INPUT_BUDGETS.profile, `输入 ${spec.userText.length} 不该超预算`);
  assert.match(spec.userText, /现在的档案：/);
  assert.match(spec.userText, /主对话框那边一直记着的/);
  assert.match(spec.userText, /最近在茶话会里聊过的/);
});

test("画像里没有事实和近期聊天时也说清情况", () => {
  const spec = profileSpec("", [], "阿舟");
  assert.match(spec.userText, /第一版/);
  assert.match(spec.userText, /还没怎么聊过/);
  assert.ok(spec.userText.length <= INPUT_BUDGETS.profile);
});

test("极端堆积也不越界：段落只装一段前缀", () => {
  const many = Array.from({ length: 2000 }, (_, index) => msg("user", `第${index}条消息，这句话不算短但也不长`.repeat(4)));
  const spec = segmentSpec(many, "阿舟");
  assert.ok(spec.userText.length <= INPUT_BUDGETS.segment, `输入 ${spec.userText.length} 不该超预算`);
  assert.ok(spec.messages.length < many.length, "装不下的那些留在队里等下一趟");
  assert.ok(spec.messages.length > 0);
  // 装进去的是最老的一段前缀，后面的还没轮到
  assert.equal(spec.messages[0].text, many[0].text);
  assert.equal(spec.messages.at(-1).text, many[spec.messages.length - 1].text);
});

test("极端堆积也不越界：日账均匀取样，首尾必选并留记号", () => {
  const many = Array.from({ length: 2000 }, (_, index) => msg("user", `第${index}条消息，这句话不算短但也不长`.repeat(4)));
  const spec = dailySpec(many, "2026-09-12", "阿舟");
  assert.ok(spec.userText.length <= INPUT_BUDGETS.daily, `输入 ${spec.userText.length} 不该超预算`);
  assert.equal(spec.stats.sampled, true);
  assert.match(spec.userText, /第0条/);
  assert.match(spec.userText, /第1999条/);
  assert.match(spec.userText, /中间有些话没放进来/);
  assert.ok(spec.messages.length < many.length);
  assert.ok(spec.messages.length >= 2);
});

test("取样首尾必选，短的整句留着", () => {
  const many = Array.from({ length: 500 }, (_, index) => msg("user", index === 0 || index === 499 ? "短句" : "长".repeat(200)));
  const spec = dailySpec(many, "2026-09-12", "阿舟");
  assert.ok(spec.userText.length <= INPUT_BUDGETS.daily);
  assert.match(spec.userText, /阿舟：短句/);
});

test("长期提取那份请求用裁后副本，逐字证据仍认原件", () => {
  const rows = [{ id: "m1", role: "user", text: "原话".repeat(200000) }];
  const bounded = boundMaterialRows(rows);
  assert.ok(bounded[0].text.length <= 1200, "一条超长的话不能把请求撑爆");
  assert.equal(bounded[0].id, "m1");
  assert.ok(rows[0].text.startsWith(bounded[0].text.slice(0, 40)), "头还在");
  assert.equal(rows[0].text.includes(bounded[0].text), false, "裁后副本不是原件的子串，省略记号当不了证据");
  const short = [{ id: "m2", role: "user", text: "短短一句" }];
  assert.equal(boundMaterialRows(short)[0], short[0], "短消息原样进请求");
});

test("被长度截断的输出不算稿子", async () => {
  const result = await runSummary(async () => {
    const error = new Error("记忆生成被长度截断");
    error.code = "MEMORY_TRUNCATED";
    throw error;
  }, segmentSpec([msg("user", "在吗")]));
  assert.equal(result.ok, false);
  assert.equal(result.reason, "truncated");
});

test("删过消息的那天：修订稿拿旧账当底稿，只交代被删的那几条", () => {
  const messages = [{ role: "user", text: "后面还在聊别的", at: "2026-10-19T04:00:00.000Z" }];
  const spec = dailyRevisionSpec({
    day: "2026-10-19",
    priorText: "十九号那天的日记。去码头整点薯条。后面还在聊。",
    removedTexts: ["去码头整点薯条"],
    messages,
    userName: "她",
  });
  assert.match(spec.systemPrompt, /只做一件事/u);
  assert.match(spec.systemPrompt, /其余句子一字不改/u);
  assert.match(spec.userText, /原来那篇日账/u);
  assert.match(spec.userText, /去码头整点薯条/u);
  assert.match(spec.userText, /不要据此重写/u);
  assert.equal(spec.kind, "daily");
});
