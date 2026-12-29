import type { Picture, Post } from "./model";

export type Proof =
  | { kind: "file" | "youtube" | "track" | "pictures"; matches: number }
  | { kind: "ocr" | "text"; shared: number; shorter: number; longer: number };
export type Group = { members: Post[]; proof: Map<string, Proof> };
type Document = {
  post: Post; title: string; parts: string[]; media: string[]; count: number;
  grams?: Set<string>;
};

function clean(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/https?:\/\/\S+/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "").replace(/(.)\1{4,}/gu, "$1");
}

function documentOf(post: Post): Document {
  const title = clean(post.title.replace(/\.(jpg|jpeg|mp4|png|gif|webp)\b/gi, ""));
  // Player controls and recurring lists of campaign links have more text
  // in common than many real articles. Never use that markup as evidence.
  const boilerplate = /video player|use up\/down arrow keys|seek to live|picture-in-picture/i.test(post.body)
    || (post.body.match(/https?:\/\//gi)?.length ?? 0) >= 3;
  const body = boilerplate ? "" : clean(post.body);
  // A daily offer often reuses the same banner and has a new destination.
  const recurring = /(적립|페이|퀴즈|핫딜|포인트)/.test(post.title)
    && (/\d+\s*(원|월|일|[./]\d+)/.test(post.title) || boilerplate);
  const parts = recurring ? [] : post.ocr.map(clean).filter(t => t.length >= 16);
  if (!recurring && body.length >= 40 && body !== title) parts.push(body);
  const media = [...new Set([...post.files.map(x => "f:" + x), ...post.youtube.map(x => "y:" + x)])];
  if (recurring) return { post: { ...post, pictures: [] }, title, parts, media, count: post.videos.length + post.youtube.length };
  return { post, title, parts, media, count: post.videos.length + post.youtube.length };
}

// Consistent, sparse anchors survive a change of offset. Only candidate
// pairs need the much larger full sets of overlapping five-character runs.
function anchors(doc: Document) {
  const result = new Set<string>(doc.media);
  for (const track of doc.post.tracks ?? []) result.add("t:" + track);
  for (const photo of doc.post.pictures ?? []) {
    result.add("i:" + photo.hash);
    photo.bands?.forEach((band, i) => result.add("b:" + i + ":" + band));
  }
  for (const s of doc.parts) {
    for (let i = 0; i + 5 <= s.length; ++i) {
      if ((s.charCodeAt(i) + s.charCodeAt(i + 2) * 3 + s.charCodeAt(i + 4)) % 9 === 0) {
        result.add(s.slice(i, i + 5));
      }
    }
  }
  return result;
}

function grams(doc: Document) {
  if (doc.grams) return doc.grams;
  const set = new Set<string>();
  for (const s of doc.parts) {
    for (let i = 0; i + 5 <= s.length; ++i) set.add(s.slice(i, i + 5));
  }
  return doc.grams = set;
}

function similarTitles(a: string, b: string, threshold = .5) {
  if (Math.min(a.length, b.length) < 7) return false;
  const pairs = (s: string) => new Set(Array.from(s.slice(1), (_, i) => s.slice(i, i + 2)));
  const left = pairs(a), right = pairs(b);
  let n = 0;
  for (const word of left) if (right.has(word)) n++;
  return 2 * n / (left.size + right.size) >= threshold;
}

// Editorial de-duplication only. These articles never share a content ID,
// counts, comments or proofs on the basis of their titles.
export function similarHeadlines(a: Post[], b: Post[]) {
  const headline = (p: Post) => clean(p.title.replace(/^.{1,7}?\]\s*/, "").replace(/\.[a-z]{2,6}\s*$/i, ""));
  return a.some(left => b.some(right => similarTitles(headline(left), headline(right), .65)));
}

// Keys only shortlist older articles. Direct evidence is always checked again.
export function lookupKeys(post: Post) {
  const doc = documentOf(post);
  const keys = [...anchors(doc)];
  return [...keys.filter(k => k.includes(":")),
    ...keys.filter(k => !k.includes(":")).sort().slice(0, 16)];
}

function samePicture(a: Picture, b: Picture) {
  if (a.hash === b.hash) return true;
  if (!a.pixels || !b.pixels || a.pixels.length !== b.pixels.length) return false;
  let error = 0, sx = 0, sy = 0, xy = 0, xx = 0, yy = 0;
  const n = a.pixels.length;
  for (let i = 0; i < n; i++) {
    const x = a.pixels[i], y = b.pixels[i];
    sx += x; sy += y; xy += x * y; xx += x * x; yy += y * y;
    error += Math.abs(x - y);
  }
  const variance = Math.sqrt((n * xx - sx * sx) * (n * yy - sy * sy));
  return variance > n * n * 100 && error / n <= 7 && (n * xy - sx * sy) / variance >= .992;
}

function pictureMatches(a: Document, b: Document) {
  if (a.count || b.count) return 0;
  const left = a.post.pictures ?? [], right = [...(b.post.pictures ?? [])];
  const small = Math.min(a.post.imageCount, b.post.imageCount);
  const large = Math.max(a.post.imageCount, b.post.imageCount);
  if (!small || !left.length || !right.length) return 0;
  let matches = 0;
  for (const picture of left) {
    const i = right.findIndex(other => samePicture(picture, other));
    if (i < 0) continue;
    right.splice(i, 1);
    matches++;
  }
  if (large === 1 && matches === 1) {
    // Shared avatars or a common news illustration are insufficient for two essays.
    if (a.post.body.length > 220 || b.post.body.length > 220) return 0;
    return left[0].hash === b.post.pictures?.[0].hash || similarTitles(a.title, b.title) ? 1 : 0;
  }
  return matches >= 2 && matches >= small * .8 && matches >= large * .55 ? matches : 0;
}

function compare(a: Document, b: Document): Proof | undefined {
  const same = a.media.filter(m => b.media.includes(m));
  // One shared outro must not join two different collections of clips.
  if (same.length && same.length * 3 >= 2 * Math.max(a.count, b.count)) {
    return { kind: same.some(s => s.startsWith("f:")) ? "file" : "youtube", matches: same.length };
  }
  const tracks = new Set(a.post.tracks?.filter(id => b.post.tracks?.includes(id)));
  if (tracks.size && tracks.size * 3 >= 2 * Math.max(a.count, b.count)) {
    return { kind: "track", matches: tracks.size };
  }
  const photos = pictureMatches(a, b);
  if (photos) return { kind: "pictures", matches: photos };
  if (a.count && b.count && a.media.length === a.count && b.media.length === b.count) return;
  const left = grams(a), right = grams(b);
  const small = Math.min(left.size, right.size), large = Math.max(left.size, right.size);
  if (small < 50) return;
  let shared = 0;
  const symbols = new Set<string>();
  for (const word of left) if (right.has(word)) {
    shared++;
    symbols.add(word[0]);
  }
  if (symbols.size < 18 || shared < 45) return;
  const shorter = shared / small, longer = shared / large;
  // Allow a renamed copy, an annotated crop, or noisier OCR with corroboration.
  const corroborated = similarTitles(a.title, b.title);
  if (!(shared >= 75 && shorter >= .68 && longer >= .48
    || shared >= 135 && shorter >= .84 && longer >= .35
    || corroborated && shorter >= .56 && longer >= .38)) return;
  return { kind: a.post.ocr.length && b.post.ocr.length ? "ocr" : "text", shared,
    shorter: Math.round(shorter * 100), longer: Math.round(longer * 100) };
}

// Natural IDs identify a post, not an issue. Identical URLs can surface from
// two boards. Keep semantically significant query parameters (e.g. id and no).
export function uniquePosts(input: Post[], duplicates?: Map<string, string>) {
  // Learn aliases first. The bridging row (same board ID as one copy and
  // same URL as another) may appear after both of them in publication order.
  const aliases = new Map<string, string>();
  const key = (p: Post) => JSON.stringify([p.site, p.board, p.number]);
  function root(value: string) {
    while (aliases.has(value)) value = aliases.get(value)!;
    return value;
  }
  for (const p of input) {
    const url = p.url?.split("#")[0];
    if (!url) continue;
    const a = root(key(p)), b = root(url);
    if (a !== b) aliases.set(b, a);
  }
  const seen = new Map<string,string>();
  return [...input].sort((a,b) => a.time - b.time || a.id.localeCompare(b.id)).filter(p => {
    const origin = root(key(p));
    const first = seen.get(origin);
    if (first) {
      duplicates?.set(p.id,first);
      return false;
    }
    seen.set(origin,p.id);
    return true;
  });
}

// Index in publication order. An extra day of data cannot change a previous
// pair's match. A group admits a new post only if it matches EVERY member.
export function cluster(posts: Post[], duplicates?: Map<string,string>): Group[] {
  const index = new Map<string, Document[]>();
  const owners = new Map<string, Group>();
  const groups: Group[] = [];
  for (const post of uniquePosts(posts,duplicates)) {
    const doc = documentOf(post);
    const candidates = new Map<Document, number>();
    for (const key of anchors(doc)) {
      const bucket = index.get(key) ?? [];
      const media = key.includes(":");
      if ((!media || key.startsWith("b:")) && bucket.length >= 64) continue; // frequent menus, watermarks, signatures
      for (const other of bucket) candidates.set(other, (candidates.get(other) ?? 0) + (media ? 3 : 1));
      bucket.push(doc);
      index.set(key, bucket);
    }
    const matched = new Map<Group, Map<string, Proof>>();
    for (const [other, hits] of candidates) {
      if (hits < 3) continue;
      const proof = compare(doc, other);
      if (!proof) continue;
      const owner = owners.get(other.post.id)!;
      const pairs = matched.get(owner) ?? new Map<string, Proof>();
      pairs.set(other.post.id, proof);
      matched.set(owner, pairs);
    }
    let group: Group | undefined;
    for (const [existing, pairs] of matched) {
      if (pairs.size !== existing.members.length) continue;
      group = existing;
      for (const [id, proof] of pairs) group.proof.set(id + ":" + post.id, proof);
      break;
    }
    if (!group) {
      group = { members: [], proof: new Map() };
      groups.push(group);
    }
    group.members.push(post);
    owners.set(post.id, group);
  }
  return groups;
}

export function pairProof(group: Group, a: string, b: string) {
  return group.proof.get(a + ":" + b) ?? group.proof.get(b + ":" + a);
}
