/**
 * 系统剪贴板图片（2026-12-16）。
 *
 * 应用 iframe 里浏览器图片剪贴板写不进去，桌面端改让本机服务器把图放进系统剪贴板。
 * 这里用真路由 + 真附件读盘，只把最终 PowerShell 调用换成注入的假件（不碰真剪贴板）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { bootChahuahui } from "./helpers/app-harness.js";

const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");

function seedAttachment(ctx, id, bytes = PNG_1X1, mimeType = "image/png") {
  const dir = path.join(ctx.dataDir, "v2", "attachments");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.bin`), bytes);
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, agentId: "nova", name: "测试图.png", mimeType }));
}

test("系统剪贴板：把附件原图交给本机写入，临时文件用完清掉", async (t) => {
  let copied = null;
  const app = await bootChahuahui({
    seed: (store, ctx) => {
      seedAttachment(ctx, "img_clipboard_test");
    },
  });
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  app.ctx.writeClipboardImage = async (payload) => {
    copied = {
      contentType: payload.contentType,
      bytes: fs.readFileSync(payload.filePath),
      filePath: payload.filePath,
    };
  };

  const res = await app.request("POST", "/clipboard/image", {
    json: { agentId: "nova", attachmentId: "img_clipboard_test" },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.ok, true);
  assert.ok(copied, "必须真的调本机剪贴板写入");
  assert.equal(copied.contentType, "image/png");
  assert.deepEqual(copied.bytes, PNG_1X1, "写进剪贴板的是原图字节，不是占位字");
  assert.equal(fs.existsSync(copied.filePath), false, "临时文件复制完就该清掉");
});

test("系统剪贴板：参数不对、图片不在都拒绝，不调本机写入", async (t) => {
  const app = await bootChahuahui();
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  let called = 0;
  app.ctx.writeClipboardImage = async () => { called += 1; };

  const noAgent = await app.request("POST", "/clipboard/image", { json: { attachmentId: "img_x" } });
  assert.equal(noAgent.status, 400);
  const noTarget = await app.request("POST", "/clipboard/image", { json: { agentId: "nova" } });
  assert.equal(noTarget.status, 400);
  const badId = await app.request("POST", "/clipboard/image", { json: { agentId: "nova", stickerId: "../x" } });
  assert.equal(badId.status, 400);
  const missing = await app.request("POST", "/clipboard/image", { json: { agentId: "nova", stickerId: "stk_nope" } });
  assert.ok([404, 500].includes(missing.status), "没有这张图就不能假装复制");
  assert.equal(missing.body.ok, false);
  assert.equal(called, 0, "没图时一次也不许碰剪贴板");
});

test("系统剪贴板：Windows 写入用隐藏窗口的 pwsh 7，不留黑框", () => {
  const source = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");
  assert.match(source, /execFile\("pwsh", \["-NoProfile", "-NonInteractive", "-STA", "-Command", script\]/);
  assert.match(source, /windowsHide: true/);
  assert.match(source, /SetDataObject\(\$img, \$true\)/);
  assert.match(source, /HANA_CLIPBOARD_IMAGE: filePath/);
});
