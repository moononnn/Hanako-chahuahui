/**
 * 只认一件事：这段字节是不是「碎片化 MP4」。
 *
 * 为什么要单独判：B 站 DASH 音轨下来的是 fMP4——一个 816 字节的空壳 moov，
 * 后面跟着几十个 moof/mdat 包。流媒体播放器吃得下，MiMo 的解析器直接 400
 * （原话：only mp3/flac/m4a/wav/ogg are supported）。同一个文件用 ffmpeg
 * 重封装一遍（不变码）就通了。
 *
 * 所以先看结构再决定要不要花那一次重封装，而不是盲送一次、被拒了再重来：
 * 盲送虽然不计费，但白等十几秒，还多一条失败日志。
 */

/** 顶层 box 名。只读到找到 moof 或读满 is true 的深度就停，不做完整解析。 */
function topLevelBoxes(buffer, limit = 64) {
  const out = [];
  let offset = 0;
  while (offset + 8 <= buffer.length && out.length < limit) {
    let size = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    if (size === 1) {
      if (offset + 16 > buffer.length) break;
      size = Number(buffer.readBigUInt64BE(offset + 8));
    }
    out.push({ type, size, offset });
    if (size === 0) break; // 0 表示「一直到文件尾」，没法再往下走。
    if (size < 8 || offset + size > buffer.length) break;
    offset += size;
  }
  return out;
}

/**
 * @returns {{ fragmented: boolean, hasMoov: boolean, hasFtyp: boolean }}
 */
export function inspectMp4(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? []);
  if (bytes.length < 16) return { fragmented: false, hasMoov: false, hasFtyp: false };
  const boxes = topLevelBoxes(bytes);
  const types = boxes.map((box) => box.type);
  return {
    fragmented: types.includes("moof"),
    hasMoov: types.includes("moov"),
    hasFtyp: types[0] === "ftyp",
  };
}

/**
 * 要不要先重封装一次。
 *
 * 判据取保守的那一边：只要看见 moof 就当碎片化；连 moov 都没有也当不可用
 * （没索引的 mp4，模型那边更读不了）。其余情况按原样送。
 */
export function needsRemux(buffer) {
  const info = inspectMp4(buffer);
  return info.fragmented || !info.hasMoov;
}

/** 按字节头判一个更具体的原因，好在日志和界面上说人话。 */
export function describeContainer(buffer) {
  const info = inspectMp4(buffer);
  if (info.fragmented) return "fragmented-mp4";
  if (!info.hasMoov) return "mp4-without-moov";
  if (!info.hasFtyp) return "unknown-container";
  return "standard-mp4";
}