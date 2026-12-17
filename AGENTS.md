# 项目工作规则 · 茶话会

本项目是 Hana App（`chahuahui`）。开工先读本项目 `PUBLISHING.md`；本文件只做入口，不复制发布流程正文。

## 气泡样式开发（新窗口也适用）

- 新做或修改气泡皮肤前，先读 `TESTING.md` 的「气泡皮肤防拉伸验收」和根目录 `DESIGN-bubble-skins.md`（尺寸/留白/最小宽度/样张/动效规则）。插画边框只让平直边和底色伸展，月牙、角色、气泡尾巴等装饰必须留在固定角或独立图层。不能只看设置里的短句样张，长文字和高图片都要验。
- 茶话会本地运行改动验过后，默认用 Hana 应用管理入口重载**茶话会**，不用再等人提醒。若宿主要求权限复核或重载失败，说明情况；不重启整个 Hana，不自动发布。纯文档改动不需要重载。

## 本机生图测试档位（新窗口也适用，2026-11-26 定）

- 本机生图档位多出一档 `test`（全体 100 / 单伙伴 100），只为本机测试。**它不得进分享版**，也不要把它抄进 `ui/`、`lib/chat-image.js` 或任何会打包的文件。
- 测试档必须三样一起给：额度（global/partner）、发图概率（chance）、提示词意愿（willingness）。只给额度，档位看着是开的，日志里却全是 `tier-off`，一张图都出不来（2026-11-26 踩过）。缺一样 `registerDevImageTier` 会直接拒绝注册。
- 数值只在本机私有文件 `lib/dev-image-tier.js`：`.gitignore` 排除，不进仓库也不进 zip。`index.js` 里注册它的调用套在 `__CHAHUAHUI_DEV_ONLY__` 哨兵内，打包整块剔除得到公开构建。
- 前端不写死这一档：档位清单由 `/settings` 与 `/image/:agentId` 接口按实际注册结果回传，公开构建只有 off/less/normal/more。
- 发布前按 `PUBLISHING.md`「红线与坑」里那条核对：包内无 `dev-image-tier.js`、代码里无 `registerDevImageTier` / `DEV_IMAGE_TIER` 残留、`ui/` 里无测试档数值。任何一条不合就停。
- 测试档启用后，额度消耗按用途记在 `image-quota.json` 的 `purpose` 字段（chat / proactive / street / illustration / sticker / draft / review-repaint），诊断里看 `chat.image.used` 事件。

## 发布入口（Code 模式同样适用）

- 明确要求本项目“发布／推送／上传新版本”时，默认完成正式验证、GitHub Release、附件回下载核验及本项目约定的 Hana 市场登记与最新提交校验，不能只做 `git push` 就报完成。
- 执行前读取已安装 `plugin-dev-guide` 的 `references/22-one-shot-app-release.md` 与发布小工坊 `WORKFLOW.md`，结合本项目 `PUBLISHING.md` 的差异执行。仅一项小改动是否只 push+tag，按统一规则确认，不自行缩水。
- 明确说“只推代码／只打标签／不上市场／只做准备／先别上传”时，以当次限定为准；讨论未来发布不构成执行授权。本文件本身不授权任何一次上传。
- 市场更新复用已有待审核 PR，核当前 head 的最新校验；通过不等于合并或上架。保持 README、简介、版本和数据的既有保护边界，不因补规则而改动。
