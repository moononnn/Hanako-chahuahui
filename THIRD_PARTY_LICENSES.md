# 第三方素材与许可登记

> 处：v0.25.0 因为随包带了一份「个人/教育免费、禁止转换、未授权再分发」的字体被市场退回。从这一版起，任何不是我自己做的文件，进包之前都要在这张表里登记：来源、许可、能不能跟着软件一起发。
>
> 判断标准只有一条：**这份许可有没有明确允许再分发**。没有明确允许的，一律不带。

## 随包分发的第三方内容

| 位置 | 内容 | 来源 | 许可 | 可再分发 | 说明 |
|---|---|---|---|---|---|
| `lib/vendor/omggif.cjs` | GIF 编解码（omggif） | [deanm/omggif](https://github.com/deanm/omggif) | MIT | 是 | 原版权声明保留在文件头；本应用许可不替代其 MIT 许可 |
| `lib/vendor/video-qrcode/` | 二维码生成（qrcode-terminal / QRCode 系） | 上游 qrcode-terminal / QRCode.js | Apache-2.0 | 是 | 许可全文随包放在该目录的 `LICENSE.txt` |
| `ui/assets/sdk.js` | Hana App UI 协议运行时（由上游 `plugin-protocol` 编译产出） | [liliMozi/openhanako](https://github.com/liliMozi/openhanako) | Apache-2.0 | 是 | 上游许可：https://github.com/liliMozi/openhanako/blob/main/LICENSE |
| `ui/assets/hana-app-sdk-ui.js` | Hana 宿主消息桥（由上游 `src/host-message-source.ts` 编译产出） | 同上 | Apache-2.0 | 是 | 同上；文件头保留了编译来源路径注释 |

## 自己做的（不涉及第三方许可）

| 位置 | 内容 |
|---|---|
| `ui/assets/icon.png`、`nav-icon.png`、`nav-icon.svg`、`nav-icon-adaptive.svg`、`assets/icon.png` | 应用图标与导航图标，自己画 |
| `ui/assets/illustrated-bubbles/` | 插画气泡的切图与动效帧。来自我自己批准的原图，由 `scripts/build-illustrated-bubbles.py` 纯像素处理后剪出来，没有生成模型参与 |
| `ui/assets/*.css`、`ui/*.html`、`ui/assets/*.js`（上表之外） | 界面与交互代码 |
| `runtime/mobile-gateway.mjs`、`scripts/*.py` | 手机接入网关、插画切图脚本 |
| `attachments/`（仓库内，不进包） | 截图与宣传图 |

## 明确不带的东西

| 内容 | 原因 |
|---|---|
| 字体文件（`.woff2` / `.woff` / `.ttf` / `.otf`） | 上一版带过一份 Zpix 点阵字体：个人/教育免费、禁止修改与转换、没有随软件分发的授权。整款皮肤连同字体一起下架。**本应用不带字库**，界面优先用本机已装的霞鹜文楷，没有就退回系统字体 |
| `assets/ffmpeg` | 105MB，不进包；需要时由用户自己装 |
| 任何从网络找来的图标、纹理、音效 | 除非许可明确允许再分发，否则先换成自己能做的 |

## 维护约定

1. 新增第三方文件 → 在这张表里加一行，写清来源与许可；`tests/release-checklist.test.js` 会核对表里列出的文件是否都还在
2. 存疑的许可一律不带，先换方案
3. 图片、字体这类二进制尤其要看：文件里没法读授权，只能靠登记
