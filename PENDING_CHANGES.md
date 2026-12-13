# PENDING_CHANGES · 茶话会

> 下一条改动从 `- YYYY-MM-DD | 类型 | 一句话` 继续记。

> 2026-12-13 发布 v0.26.0 时清空。已发布那批账本存档在 `L:\哈娜的工作台\茶话会发布\PENDING_CHANGES-archive-2026-12-13-v0.26.0.md`，内容已并入 CHANGELOG 的 v0.26.0 小节。

- 2026-12-13 | 变更 | 自定义转写真的能接云端了：`manifest.network.allowedHosts` 新声明 `api.openai.com`、`api.groq.com`、`api.siliconflow.cn` 三家（都是 OpenAI 兼容转写最常见的入口），本机地址照旧直接可用。之前只放行本机，别人装上想填自己的云端 Key 会被宿主拦下；现在这三家填进去就能跑，别家仍然会被拦并明确报出卡在哪。设置页卡片、README 的「你说的话要先转成字」与域名清单同步。

