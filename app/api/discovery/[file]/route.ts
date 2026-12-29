import { readFile } from "node:fs/promises";
import path from "node:path";
import { developmentHost, editionRoot, readEdition } from "@/lib/discovery/server";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff" };
const types: Record<string,string> = { jpg:"image/jpeg",png:"image/png",webp:"image/webp",gif:"image/gif",mp4:"video/mp4" };

// Only these two inventories are reachable. No archive, arbitrary path,
// third-party proxy or public fallback for a missing generation.
export async function GET(request:Request,{params}:{params:Promise<{file:string}>}) {
  const absent = () => new Response(null,{status:404,headers});
  if (process.env.NODE_ENV!=="development" || !developmentHost(request.headers.get("host") ?? "")) return absent();
  const edition = await readEdition(true);
  if (!edition) return absent();
  const {file} = await params;
  const page = /^(manifest|page-(?:[2-9]|[1-9][0-9]{1,4}))\.json$/.test(file);
  const search = file === "search-index.json";
  const media = /^([a-f0-9]{64})[.](jpg|png|webp|gif|mp4)$/.exec(file);
  if (!page && !search && !(media && edition.assets.includes(file))) return absent();
  const folder = page ? path.join(edition.generation,"fresh") : search ? edition.generation : "files";
  try {
    const data = await readFile(path.join(editionRoot(true),folder,file));
    return new Response(new Uint8Array(data),{headers:{...headers,"Content-Type":media ? types[media[2]]:"application/json"}});
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code==="ENOENT") return absent();
    throw e;
  }
}
