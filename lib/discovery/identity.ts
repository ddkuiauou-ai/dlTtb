import { createHash } from "node:crypto";
import { lookupKeys, type Group } from "./cluster";
import { issuePattern } from "./edition";
import { canIndex } from "./rank";
import type { Post } from "./model";

type Entry = { id: string; uuid: string; keys: string[] };
export type Archive = { version: 1; entries: Record<string, Entry> };
export function emptyArchive(): Archive { return { version: 1, entries: {} }; }

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const origin = (p: Post) => hash(JSON.stringify([p.site, p.board, p.number]));
const keys = (p: Post) => {
  const keys: string[] = [], exact: string[] = [];
  for (const value of lookupKeys(p)) {
    const key = hash(value).slice(0,24);
    if (/^[fity]:/.test(value)) exact.push(key);
    keys.push(key);
  }
  return { keys, exact };
};

// UUIDv8 with a stable natural source key. The private index remembers the
// owner if an earlier copy appears later or an original is withdrawn.
function contentId(seed: string) {
  const h = hash("mobom/issue/v1/" + seed);
  return h.slice(0,8)+"-"+h.slice(8,12)+"-8"+h.slice(13,16)+"-"+
    ((parseInt(h[16],16)&3)|8).toString(16)+h.slice(17,20)+"-"+h.slice(20,32);
}

export function olderCandidates(posts: Post[], archive: Archive) {
  const wanted = new Map<string,number>();
  const strong = new Set<string>();
  const current = new Set(posts.map(p => p.id));
  const owners = new Set(posts.map(p=>archive.entries[origin(p)]?.uuid).filter(Boolean));
  for (const post of posts) if (canIndex(post)) {
    const values = keys(post);
    values.keys.forEach(k=>wanted.set(k,(wanted.get(k) ?? 0)+1));
    values.exact.forEach(k=>strong.add(k));
  }
  const candidates = new Set<string>();
  for (const row of Object.values(archive.entries)) {
    if (current.has(row.id)) continue;
    if (owners.has(row.uuid) || row.keys.some(k=>strong.has(k)) ||
      row.keys.filter(k=>(wanted.get(k) ?? Infinity)<=64).length>=3) candidates.add(row.id);
  }
  // These IDs must still pass scope, visibility, deletion and direct matching.
  return [...candidates];
}

export function identify(groups: Group[], previous: Archive, published: ReadonlySet<string> = new Set()) {
  if (previous.version !== 1) throw new Error("Unknown content index");
  const archive: Archive = { version:1, entries:{...previous.entries} };
  const ids = new Map<Group, string>();
  const claimed = new Set<string>();
  // A split must never reuse the same discussion on two pages. Prefer the
  // group retaining the greatest number of prior sources.
  const rows = groups.map(group=>{
    const prior = new Map<string,number>();
    for (const post of group.members) {
      const old = previous.entries[origin(post)];
      if (old && issuePattern.test(old.uuid)) prior.set(old.uuid, (prior.get(old.uuid) ?? 0) + 1);
    }
    const owners = [...prior].sort(([a,n],[b,m])=>Number(published.has(b))-Number(published.has(a)) || m-n || a.localeCompare(b));
    return { group, owners };
  }).sort((a,b)=>(b.owners[0]?.[1] ?? 0)-(a.owners[0]?.[1] ?? 0));
  for (const {group,owners} of rows) {
    const first = origin(group.members[0]);
    let uuid = owners.find(([key])=>!claimed.has(key))?.[0] ?? contentId(first);
    for (let n = 1; claimed.has(uuid); n++) uuid = contentId(first + "/" + n);
    claimed.add(uuid);
    ids.set(group, uuid);
    for (const p of group.members) {
      if (!canIndex(p)) continue;
      archive.entries[origin(p)] = { id:p.id, uuid, keys:keys(p).keys };
    }
  }
  return { archive, ids };
}
