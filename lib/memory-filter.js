/**
 * 聊天用的记忆过滤（2026-12-02）
 *
 * 来处：把 Hana 这边的钉选记忆整份塞进聊天提示词，伙伴背着一整套「发布流程、
 * 仓库规矩、插件开发纪律」在跟人聊早安，语气最先被压平（实机：一条回复里
 * 语气词比基线少 83%）。
 *
 * 判据只有一句：这条记忆是在跟谁说话。
 *   · 涉及工具、文件、路径、命令、仓库、发布、插件、接口这些的，是说给
 *     「干活的助手」听的，闲聊用不上，不进聊天。
 *   · 说这个人本身、怎么称呼、在意什么、两人的相处方式的，进——它们长出来的是性格。
 *   · 拿不准就留。宁可多带一条噪声，也不能把人在意的事漏掉。
 *
 * 只用通用词，不认任何人的名字、项目名或私人词；换别人装也照这个跑。
 * 英文写成的条目不做判断，一律保留（词表只覆盖中文）。
 * 只读：原文一个字不动，过滤发生在读出来往提示词里放的那一刻。
 */

/** 工作操作信号：命中任意一条就偏向「不进聊天」。 */
const WORK_SIGNALS = [
  /仓库|代码|源码|提交|发布|部署|备份|插件|接口|服务器|密钥|账号|邮箱|版本号|依赖|构建|脚本|分支|合并|迁移|路由|配置|权限|额度|提示词|清单|规范|纪律|守则|流程|红线|门禁|manifest|skill|recipe|release|\bPR\b|\bCI\b/i,
  /\.(?:md|js|mjs|ts|json|zip|py|sh|yml|yaml)\b|`[^`]+`|\b[a-z]+_[a-z_]+\b|\b(?:pwsh|powershell|node|npm|git|gh|curl)\b/i,
  /[A-Za-z]:\\|https?:\/\//,
  /测试|调试|排障|审查|验收|回滚|打包|安装|重载|截图|命令行|终端|App 管理器|宿主/,
];

/** 她本人：情绪、称呼、身体、生活、相处方式。命中就不挡。 */
const PERSON_SIGNALS = /称呼她|叫我|别叫我|不要称|称呼习惯|自我否定|卑微|撒娇|互损|见外|催睡觉|晚安|宠物|猫|狗|爱吃|爱喝|家人|大白话|接龙|代指伙伴|用 ta |身体|生闷气|开心|难过|生日/;

/** 一条记忆是不是中文人话；英文条目一律保留。 */
function hasCjk(text) {
  return /[\u3400-\u9fff]/u.test(text);
}

/**
 * 一条记忆归哪边。
 * @returns {{keep: boolean, reason: string}}
 */
export function classifyMemoryEntry(text) {
  const value = String(text ?? "").trim();
  if (!value) return { keep: false, reason: "empty" };
  if (PERSON_SIGNALS.test(value)) return { keep: true, reason: "person" };
  const workHits = WORK_SIGNALS.filter((re) => re.test(value)).length;
  if (workHits >= 1) return { keep: false, reason: "work" };
  if (!hasCjk(value)) return { keep: true, reason: "non-cjk" };
  return { keep: true, reason: "unclear" };
}

/**
 * 把一份以「- 」开头的记忆切成条目（续行并到上一条）。
 * 没有条目结构时返回空数组，调用方原样保留。
 */
export function splitMemoryEntries(text) {
  const raw = String(text ?? "");
  if (!raw.trim()) return [];
  const entries = [];
  for (const line of raw.split(/\r?\n/)) {
    if (/^\s*[-*]\s+/.test(line)) entries.push(line.replace(/^\s*[-*]\s+/, "").trim());
    else if (line.trim() && entries.length) entries[entries.length - 1] += ` ${line.trim()}`;
  }
  return entries;
}

/**
 * 聊天用的那一份：把工作操作挡掉，其余照原顺序留下。
 *
 * 没有条目结构（一整段散文）时原样返回——那多半是用户自己写的一小段话，
 * 不该被规则切。
 *
 * @returns {{text: string, kept: number, dropped: number, droppedHeads: string[]}}
 */
export function filterChatMemory(text) {
  const raw = String(text ?? "");
  const entries = splitMemoryEntries(raw);
  if (!entries.length) return { text: raw, kept: 0, dropped: 0, droppedHeads: [] };
  const kept = [];
  const droppedHeads = [];
  for (const entry of entries) {
    const { keep } = classifyMemoryEntry(entry);
    if (keep) kept.push(entry);
    else droppedHeads.push(entry.slice(0, 24));
  }
  return {
    text: kept.map((entry) => `- ${entry}`).join("\n"),
    kept: kept.length,
    dropped: droppedHeads.length,
    droppedHeads,
  };
}