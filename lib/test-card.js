/**
 * 测试结果卡（2026-11-28，第二版）。
 *
 * 她要的是「她做完测试，把结果当炫耀一样甩过来」。第一版排成四条横条，
 * 她看完说「看不太懂」，又贴了原站那张图——八轴雷达 + 左侧立绘 + 大字属性。
 *
 * 立绘不能拿（那是作者的作品），但雷达的形状是我们能算出来的：
 * 八个极各自多少分、连起来的轮廓长什么样，跟原站是同一套数据。
 * 所以这一版改成雷达，版式贴近她认得的那个。
 *
 * 纯字符串拼装，不引依赖；内容取自网页，一律先转义。
 */

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" };

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/gu, (ch) => ESCAPES[ch]);
}

/**
 * 八轴雷达。
 *
 * 轴的顺序照原站：元气、温柔、成熟、主动在前（各维度偏正那侧），
 * 再倒回来走被动、幼态、毒舌、沉静。这样连出来的轮廓和原站同一个方向。
 */
function radarSvg(axes, accent) {
  const size = 360;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 104;
  const count = axes.length;
  const angleOf = (index) => (-Math.PI / 2) + (index * 2 * Math.PI) / count;
  const pointAt = (index, r) => ({
    x: cx + Math.cos(angleOf(index)) * r,
    y: cy + Math.sin(angleOf(index)) * r,
  });
  const max = Math.max(1, ...axes.map((row) => Math.max(0, Number(row.value) || 0)));

  const rings = [0.34, 0.67, 1].map((scale) => {
    const points = axes.map((_, index) => {
      const { x, y } = pointAt(index, radius * scale);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");
    return `<polygon points="${points}" fill="none" stroke="#e9dfd5" stroke-width="1"/>`;
  }).join("");

  const spokes = axes.map((_, index) => {
    const { x, y } = pointAt(index, radius);
    return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#eee4da" stroke-width="1"/>`;
  }).join("");

  const shape = axes.map((row, index) => {
    const { x, y } = pointAt(index, Math.max(7, radius * ((Number(row.value) || 0) / max)));
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");

  const dots = axes.map((row, index) => {
    const { x, y } = pointAt(index, Math.max(7, radius * ((Number(row.value) || 0) / max)));
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.6" fill="${accent}"/>`;
  }).join("");

  // 标签只写名称，不写数字：原站那套数字的算法跟我们不完全一样，
  // 并排放会引出一场「为什么你的是 4」的误会，图上要的是形状。
  const labels = axes.map((row, index) => {
    const { x, y } = pointAt(index, radius + 30);
    const anchor = Math.abs(x - cx) < 8 ? "middle" : (x > cx ? "start" : "end");
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="13" fill="#8a7b70" text-anchor="${anchor}" dominant-baseline="middle">${esc(row.label)}</text>`;
  }).join("");

  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">`
    + `${rings}${spokes}`
    + `<polygon points="${shape}" fill="${accent}" fill-opacity="0.16" stroke="${accent}" stroke-width="2" stroke-linejoin="round"/>`
    + `${dots}${labels}</svg>`;
}

/** 从四维度的 pos/neg 拼出八轴：顺序跟原站一致。 */
export function radarAxes(traits) {
  const rows = Array.isArray(traits) ? traits : [];
  const order = rows.slice().reverse();
  return [
    ...rows.map((row) => ({ label: String(row.lean ?? ""), value: Number(row.pos) || 0, key: `${row.key ?? row.dim}:pos` })),
    ...order.map((row) => ({ label: String(row.opposite ?? ""), value: Number(row.neg) || 0, key: `${row.key ?? row.dim}:neg` })),
  ].filter((row) => row.label);
}

/**
 * @param {{name: string, intro: string, traits: Array<{key?: string, dim: string, lean: string, opposite?: string, pos: number, neg: number}>, color?: string}} result
 * @param {{source?: string, questionCount?: number, at?: Date}} meta
 */
export function buildResultCardHtml(result, { source = "", questionCount = 0, at = new Date() } = {}) {
  const accent = /^#[0-9a-f]{3,8}$/iu.test(String(result?.color ?? "")) ? result.color : "#d4798f";
  const name = String(result?.name ?? "结果");
  const intro = String(result?.intro ?? "");
  const traits = Array.isArray(result?.traits) ? result.traits : [];
  const when = `${at.getFullYear()}年${at.getMonth() + 1}月${at.getDate()}日`;
  const axes = radarAxes(traits);

  const pills = traits.map((row) => {
    const total = Math.max(1, (Number(row.pos) || 0) + (Number(row.neg) || 0));
    const ratio = Math.min(1, Math.max(0, (Number(row.pos) || 0) / total));
    return `<div class="pill"><i style="background:${accent};opacity:${(0.35 + ratio * 0.65).toFixed(2)}"></i>`
      + `<b>${esc(row.lean)}</b><span>/ ${esc(row.opposite)}</span></div>`;
  }).join("");

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0; width: 720px; padding: 46px 52px 40px;
    background: radial-gradient(120% 90% at 85% 8%, #fff4f6 0%, #fdf6f1 46%, #faf3ec 100%);
    color: #3b3029;
    font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans SC", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .source { font-size: 13px; color: #ab9d92; letter-spacing: .06em; }
  .top { display: flex; align-items: center; gap: 8px; margin-top: 4px; }
  .chart { flex: 0 0 auto; }
  .title { flex: 1 1 auto; }
  .kicker { font-size: 13px; letter-spacing: .18em; color: #c8a2ae; text-transform: uppercase; }
  h1 { margin: 8px 0 0; font-size: 58px; line-height: 1.1; letter-spacing: .02em; color: #2f2721; }
  .intro { margin: 26px 0 0; font-size: 16px; line-height: 1.95; color: #4c3f36; text-align: justify; }
  .pills { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 26px; }
  .pill { display: inline-flex; align-items: center; gap: 7px; padding: 7px 13px; border-radius: 999px; background: #fff; border: 1px solid #f0e5da; }
  .pill i { width: 8px; height: 8px; border-radius: 50%; display: block; }
  .pill b { font-size: 14px; font-weight: 700; }
  .pill span { font-size: 12px; color: #b3a49a; }  .foot { margin-top: 30px; display: flex; justify-content: space-between; font-size: 12px; color: #b6a99f; letter-spacing: .05em; }
</style></head>
<body>
  <div class="source">${source ? `我刚测完 · 来自 ${esc(source)}` : "我刚测完的一份"}</div>
  <div class="top">
    <div class="chart">${axes.length ? radarSvg(axes, accent) : ""}</div>
    <div class="title">
      <div class="kicker">YOUR TYPE</div>
      <h1>${esc(name)}</h1>
    </div>
  </div>
  <p class="intro">${esc(intro)}</p>
  <div class="pills">${pills}</div>
  <div class="foot"><span>${questionCount ? `${questionCount} 题` : ""}</span><span>${when}</span></div>
</body></html>`;
}