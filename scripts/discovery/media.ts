import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { sql } from "drizzle-orm";
import type { HomeReader } from "../../lib/db";
import type { Picture, Post } from "../../lib/discovery/model";
import { videoTrackHash } from "./video";

// The image decoder is the version installed with Next. No image proxy,
// redirects, cookies, client-provided URLs or arbitrary domains.
const hosts: Record<string, readonly string[]> = {
  dogdrip: ["www.dogdrip.net", "oc.dogdrip.net", "rc.dogdrip.net"],
  ruliweb: ["i1.ruliweb.com", "i2.ruliweb.com", "i3.ruliweb.com"],
  inven: ["upload3.inven.co.kr"], etoland: ["btcdn.etoland.co.kr"],
  fmkorea: ["image.fmkorea.com", "mediak5jvqbd.fmkorea.com"],
  gasengi: ["www.gasengi.com"], ppomppu: ["cdn3.ppomppu.co.kr", "cdn4.ppomppu.co.kr", "cdn4s.ppomppu.co.kr"],
  theqoo: ["img-cdn.theqoo.net"], humoruniv: ["down.humoruniv.com"], damoang: ["s3.damoang.net"],
};
export type Attachment = { id: string; site: string; url: string; video: boolean; key: string; bytes?: number };
export type FileInfo = { hash: string; ext: "jpg" | "png" | "webp" | "gif" | "mp4"; bytes: number;
  width?: number; height?: number; picture?: Picture; track?: string };
export const mediaName = (f: FileInfo) => f.hash + "." + f.ext;
const digest = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const maxFile = 24 * 1024 * 1024;

export function permitted(site: string, value: string, video: boolean) {
  try {
    const u = new URL(value);
    return Object.hasOwn(hosts, site) && hosts[site].includes(u.host) &&
      u.protocol === "https:" && !u.username && !u.password && !u.hash &&
      !u.search && (video ? /[.]mp4$/i : /[.](?:jpe?g|png|webp|gif)$/i).test(u.pathname);
  } catch { return false; }
}

export async function attachments(reader: HomeReader, ids: string[]) {
  const result = new Map<string, Attachment[]>();
  const { rows } = await reader.execute<Omit<Attachment,"key">>(sql`
    WITH wanted AS (SELECT unnest(${sql.param(ids)}::text[]) AS id), media AS (
      SELECT p.id,p.site,i.url,false AS video,i.id::text AS ordinal,i.file_size::float8 AS bytes
      FROM wanted JOIN posts p USING(id) JOIN post_images i ON i.post_id=p.id
      WHERE NOT p.is_deleted AND coalesce(i.width,250)>=180 AND coalesce(i.height,250)>=140
        AND coalesce(i.file_size,10000) BETWEEN 4096 AND ${maxFile}
      UNION ALL
      SELECT p.id,p.site,e.url,true,e.id::text,e.file_size::float8
      FROM wanted JOIN posts p USING(id) JOIN post_embeds e ON e.post_id=p.id
      WHERE NOT p.is_deleted AND e.type IN ('video','mp4') AND coalesce(e.file_size,10000)<=${maxFile}
    ) SELECT * FROM media ORDER BY id,video DESC,length(ordinal),ordinal
  `);
  for (const row of rows) {
    if (!permitted(row.site, row.url, row.video)) continue;
    const items = result.get(row.id) ?? [];
    const key = digest(row.url);
    if (!items.some(m => m.key === key)) items.push({ ...row, key });
    result.set(row.id, items);
  }
  return result;
}

export async function fingerprint(data: Buffer, video: boolean): Promise<FileInfo | undefined> {
  if (data.length < 4096 || data.length > maxFile) return;
  const hash = digest(data), bytes = data.length;
  if (video) {
    if (data.toString("ascii", 4, 8) !== "ftyp") return;
    return { hash, ext: "mp4", bytes, track: videoTrackHash(data) };
  }
  const sharp = createRequire(require.resolve("next/package.json"))("sharp");
  const raw = sharp(data, { limitInputPixels: 24_000_000 });
  const { format, width, height, pages } = await raw.metadata();
  if (!width || !height || width < 180 || height < 140) return;
  const ext = format === "jpeg" ? "jpg" : format;
  if (ext !== "jpg" && ext !== "png" && ext !== "webp" && ext !== "gif") return;
  const picture: Picture = { hash };
  // Never infer equivalence of two animations from their first frames.
  if ((pages ?? 1) === 1 && ext !== "gif") {
    const buffer = await raw.rotate().resize(12,12,{ fit:"fill" }).toColourspace("srgb").removeAlpha().raw().toBuffer();
    picture.pixels = Array.from(buffer);
    const gray = Array.from({length:144}, (_,i)=>(buffer[3*i]+2*buffer[3*i+1]+buffer[3*i+2])/4);
    const bits = gray.map((g,i)=>g > gray[(i + 1) % gray.length] ? "1":"0").join("");
    picture.bands = Array.from({length:8},(_,i)=>parseInt(bits.slice(i*18, i*18+18), 2).toString(36));
  }
  return { hash, ext, width, height, bytes, picture };
}

async function download(a: Attachment, remaining: () => number, debit: (count: number)=>void) {
  if (!permitted(a.site, a.url, a.video) || remaining() < 4096) return;
  const response = await fetch(a.url, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(12000) });
  const type = response.headers.get("content-type") ?? "";
  const size = Number(response.headers.get("content-length"));
  if (response.status !== 200 || !response.body || size > Math.min(remaining(), maxFile)
    || !(a.video ? /^video\/mp4\b/i : /^image\/(?:png|jpe?g|webp|gif)\b/i).test(type)) {
    await response.body?.cancel();
    return;
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    debit(chunk.byteLength);
    bytes += chunk.byteLength;
    if (bytes > maxFile || remaining() < 0) return;
    chunks.push(chunk);
  }
  if (size && size !== bytes) return;
  return Buffer.concat(chunks);
}

export async function optionalJson<T>(file: string, empty: T): Promise<T> {
  try { return JSON.parse(await readFile(file, "utf8")); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return empty; throw e; }
}
export async function storeJson(file: string, data: unknown) {
  await mkdir(path.dirname(file), { recursive:true });
  const tmp = file + "." + randomUUID() + ".tmp";
  await writeFile(tmp, JSON.stringify(data));
  await rename(tmp, file);
}

export async function openMedia(root: string, budget: number) {
  const dir = path.join(root,"files");
  await mkdir(dir, { recursive:true });
  const index = path.join(root,"media-v1.json");
  const cache = await optionalJson<Record<string, FileInfo>>(index, {});
  const attempted = new Set<string>();
  let left = 128 * 1024 * 1024, stored = 0;
  async function measure(inputs: Attachment[]) {
    const queue: Attachment[] = [];
    for (const a of inputs) {
      if (attempted.size >= budget) break;
      if (cache[a.key] || attempted.has(a.key)) continue;
      attempted.add(a.key);
      queue.push(a);
    }
    async function worker() {
      while (queue.length && left > 0) {
        const item = queue.shift()!;
        let bytes, file;
        try {
          bytes = await download(item, () => left, n => { left -= n; });
          if (bytes) file = await fingerprint(bytes, item.video);
        } catch { continue; } // unavailable publisher, malformed or unsupported file
        if (!bytes || !file) continue;
        await writeFile(path.join(dir,mediaName(file)), bytes);
        cache[item.key] = file;
        stored++;
      }
    }
    await Promise.all([worker(),worker(),worker()]);
    if (queue.length || stored) await storeJson(index, cache);
  }
  const files = (items: Attachment[]) => items.flatMap(a => cache[a.key] ? [cache[a.key]] : []);
  function apply(posts: Post[], items: Map<string, Attachment[]>) {
    for (const p of posts) {
      const list = files(items.get(p.id) ?? []);
      p.files = [...new Set(list.filter(f=>f.ext==="mp4").map(f=>f.hash))];
      p.tracks = list.flatMap(f=>f.track ? [f.track] : []);
      p.pictures = [...new Map(list.flatMap(f=>f.picture ? [[f.hash, f.picture] as const] : [])).values()];
    }
  }
  return { measure, files, apply, dir, stats: () => ({ attempted:attempted.size, stored }) };
}
