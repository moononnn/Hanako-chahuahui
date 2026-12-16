import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { normalizeComposerDraft, isEmptyComposerDraft } from "../lib/composer-draft.js";
import { MOBILE_OPS } from "../runtime/mobile-gateway.mjs";
import { bootChahuahui } from "./helpers/app-harness.js";

const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhAAAAABJRU5ErkJggg==";

test("输入框草稿归一化：文字不丢原样，图片统一成裸 base64，空壳归 null", () => {
  const saved = normalizeComposerDraft({
    text: "  写到一半\n第二行  ",
    image: { name: "小图.png", mimeType: "image/png", data: `data:image/png;base64,${PNG_BASE64}` },
    sticker: { id: "st_1", name: "一杯茶" },
    quote: { messageId: "m_1", text: "引用这句", stickerId: "st_2" },
    clientMessageId: "img_123",
  }, { strict: true });
  assert.equal(saved.text, "  写到一半\n第二行  ", "原样保留她打出来的换行和缩进");
  assert.deepEqual(saved.image, { name: "小图.png", mimeType: "image/png", data: PNG_BASE64 });
  assert.deepEqual(saved.sticker, { id: "st_1", name: "一杯茶" });
  assert.deepEqual(saved.quote, { messageId: "m_1", text: "引用这句", stickerId: "st_2" });
  assert.equal(saved.clientMessageId, "img_123");
  assert.equal(isEmptyComposerDraft({}), true);
  assert.equal(normalizeComposerDraft({ text: "   " }), null, "只有空白不算草稿");
  assert.equal(normalizeComposerDraft({ text: "还在", failed: true }).failed, true);

  assert.throws(() => normalizeComposerDraft({ image: { data: "not base64!!", mimeType: "image/png" } }, { strict: true }), /图片/);
  assert.equal(normalizeComposerDraft({ image: { data: "not base64!!", mimeType: "image/png" } }), null, "非严格读盘遇坏图当没有");
});

test("草稿接口：重启后还在，清空即删，坏草稿不覆盖上一份", async (t) => {
  const app = await bootChahuahui();
  t.after(() => fs.rmSync(app.dataDir, { recursive: true, force: true }));
  const agentId = "nova";
  const url = `/thread/${agentId}/draft`;

  const initial = await app.request("GET", url);
  assert.equal(initial.status, 200);
  assert.equal(initial.body.draft, null);

  const saved = await app.request("POST", url, {
    json: {
      draft: {
        text: "输入到一半",
        image: { name: "截图.png", mimeType: "image/png", data: `data:image/png;base64,${PNG_BASE64}` },
        sticker: { id: "st_1", name: "表情包" },
        quote: { messageId: "m_1", text: "你刚那句" },
      },
    },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.draft.text, "输入到一半");
  assert.equal(saved.body.draft.image.data, PNG_BASE64, "接口回的是归一化后的裸 base64");

  const file = path.join(app.dataDir, "v2", "partners", agentId, "composer-draft.json");
  assert.ok(fs.existsSync(file), "按伙伴落在茶话会数据目录，不进 localStorage");
  const readBack = await app.request("GET", url);
  assert.equal(readBack.body.draft.image.name, "截图.png");
  assert.equal(readBack.body.draft.sticker.id, "st_1");

  const bad = await app.request("POST", url, { json: { draft: { image: { mimeType: "image/png", data: "坏图🤡" } } } });
  assert.equal(bad.status, 400);
  assert.equal((await app.request("GET", url)).body.draft.text, "输入到一半", "坏请求不能把上一份盖掉");

  const cleared = await app.request("POST", url, { json: { draft: null } });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.draft, null);
  assert.equal(fs.existsSync(file), false, "清空就删文件");
});

test("桌面、手机和网关都把输入草稿接进现有流程", () => {
  const panel = fs.readFileSync(new URL("../ui/panel.html", import.meta.url), "utf8");
  const mobile = fs.readFileSync(new URL("../ui/assets/mobile-client.js", import.meta.url), "utf8");
  assert.match(panel, /function composerDraftSnapshot\(\)/);
  assert.match(panel, /function applyComposerDraft\(saved\)/);
  assert.match(panel, /thread\/\$\{encodeURIComponent\(agentId\)\}\/draft/);
  assert.match(panel, /flushComposerDraftKeepalive\(\)/);
  assert.match(panel, /scheduleComposerDraftSave\(inputOwner\)/);
  assert.match(mobile, /function draftSnapshotForServer\(\)/);
  assert.match(mobile, /function applyDraftRecord\(record/);
  assert.match(mobile, /api\(`draft\.get\?agentId=/);
  assert.match(mobile, /api\("draft\.save"/);
  assert.equal(MOBILE_OPS["draft.get"], "read");
  assert.equal(MOBILE_OPS["draft.save"], "write");
});
