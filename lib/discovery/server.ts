import { readFile } from "node:fs/promises";
import path from "node:path";
import { headers } from "next/headers";
import { developmentPreviewKey } from "../home-preview";
import { issuePattern, validateEdition, type Edition, type Issue } from "./edition";

export function developmentHost(host: string) {
  return /^(?:localhost|127[.]0[.]0[.]1|\[::1\])(?::\d+)?$/i.test(host);
}

export function editionRoot(local:boolean) {
  return path.join(/* turbopackIgnore: true */ process.cwd(),".mobom",local?"local":"global");
}

export async function readEdition(local:boolean):Promise<Edition|null> {
  if (local && (process.env.NODE_ENV!=="development" || process.env.NEXT_PHASE==="phase-production-build" ||
    process.env.MOBOM_HOME_KEY)) return null;
  let data:Edition;
  try {
    data = JSON.parse(await readFile(path.join(editionRoot(local),"current.json"),"utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code==="ENOENT") return null;
    throw e;
  }
  const requested = local ? developmentPreviewKey() : process.env.MOBOM_HOME_KEY;
  validateEdition(data, local);
  if (local && process.env.MOBOM_HOME_PREVIEW_KEY && !requested) return null;
  if ((requested && requested!=="latest" && data.key!==requested) ||
    (!local && !requested && data.key)) return null;
  if (!local && process.env.NEXT_PHASE==="phase-production-build" && data.end<Date.now()-3*3600000) {
    throw new Error("Rebuild stale discovery data before generating the home");
  }
  return data;
}

// A local edition is an explicit opt-in via discovery:preview. The production
// site is statically generated and never reads the developer's local tree.
export async function currentEdition() {
  if (process.env.NODE_ENV==="development" && !process.env.MOBOM_HOME_KEY) {
    if (!developmentHost((await headers()).get("host") ?? "")) return null;
    return readEdition(true);
  }
  return readEdition(false);
}

export async function readIssue(edition: Edition, id: string):Promise<Issue|null> {
  if (!issuePattern.test(id) || !edition.issues.includes(id)) return null;
  const data:Issue = JSON.parse(await readFile(path.join(editionRoot(edition.preview),edition.generation,id+".json"),"utf8"));
  if (data.id!==id || !data.media.every(m=>edition.assets.includes(m.name))) throw new Error("Incomplete issue");
  return data;
}
