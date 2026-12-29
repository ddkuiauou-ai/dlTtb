import { createHash } from "node:crypto";

// ISO BMFF. A new audio track, metadata or different chunk interleaving can
// change the whole-file hash without changing a single encoded video sample.
// Unsupported, fragmented and malformed files fall back to exact bytes.
type Box = { start: number; end: number };
export function videoTrackHash(data: Buffer) {
  function boxes(parent: Box, name: string) {
    const found: Box[] = [];
    for (let at = parent.start, count = 0; at + 8 <= parent.end; count++) {
      if (count > 8192) throw new RangeError();
      const size = data.readUInt32BE(at);
      const end = size === 0 ? parent.end : at + (size === 1 ? Number(data.readBigUInt64BE(at + 8)) : size);
      const start = at + (size === 1 ? 16 : 8);
      if (end < start || end > parent.end) throw new RangeError();
      if (data.toString("ascii", at + 4, at + 8) === name) found.push({ start, end });
      at = end;
    }
    return found;
  }
  const child = (parent: Box, name: string) => {
    const [box] = boxes(parent, name);
    if (!box) throw new RangeError();
    return box;
  };
  const word = (box: Box, offset: number) => {
    if (box.start + offset + 4 > box.end) throw new RangeError();
    return data.readUInt32BE(box.start + offset);
  };
  try {
    const root = { start: 0, end: data.length };
    const moov = child(root, "moov");
    if (boxes(moov, "mvex").length) return;
    const media = boxes(root, "mdat");
    const videos = boxes(moov, "trak").map(t => child(t, "mdia"))
      .filter(m => word(child(m, "hdlr"), 8) === 0x76696465);
    if (videos.length !== 1) return;
    const table = child(child(videos[0], "minf"), "stbl");
    const sizes = child(table, "stsz"), rules = child(table, "stsc");
    const offsets = boxes(table, "stco")[0], chunks = offsets ?? child(table, "co64");
    const fixed = word(sizes, 4), count = word(sizes, 8);
    const ruleCount = word(rules, 4), chunkCount = word(chunks, 4);
    if (count < 12 || count > 180000 || !ruleCount || chunkCount > count ||
      ruleCount > chunkCount || word(rules, 8) !== 1) return;
    const hash = createHash("sha256");
    const length = Buffer.alloc(4);
    let sample = 0, rule = 0, total = 0;
    for (let i = 0; i < chunkCount; i++) {
      if (rule + 1 < ruleCount && word(rules, 8 + (rule + 1) * 12) === i + 1) rule++;
      const n = word(rules, 12 + rule * 12);
      if (!n || n > count - sample) return;
      const index = 8 + i * (offsets ? 4 : 8);
      let pos = offsets ? word(chunks, index) : word(chunks, index) * 4294967296 + word(chunks, index + 4);
      const region = media.find(m => pos >= m.start && pos < m.end);
      if (!region) return;
      for (let j = 0; j < n; j++, sample++) {
        const bytes = fixed || word(sizes, 12 + sample * 4);
        if (!bytes || pos + bytes > region.end || (total += bytes) > data.length) return;
        length.writeUInt32BE(bytes);
        hash.update(length).update(data.subarray(pos, pos + bytes));
        pos += bytes;
      }
    }
    if (sample === count && total >= 4096 && rule + 1 === ruleCount) return hash.digest("hex");
  } catch { return; }
}
