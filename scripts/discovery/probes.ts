import { similarHeadlines, type Group } from "../../lib/discovery/cluster";
import type { Corpus, Post } from "../../lib/discovery/model";
import { hour, type Pick } from "../../lib/discovery/rank";
import type { Attachment, FileInfo } from "./media";

type Inventory = Map<string, Attachment[]>;

// Budget probes independently of ranking. A matching size, caption or headline
// is only a reason to read the files. None is content identity.
export function pairProbes(corpus: Corpus, groups: Group[], items: Inventory) {
  const owners = new Map<string,Group>();
  for (const g of groups) for (const p of g.members) owners.set(p.id,g);
  const byHint = new Map<string,Post[]>();
  const caption = new Map((corpus.photoCandidates ?? []).flatMap((ids,i)=>ids.map(id=>[id,i] as const)));
  const pairs: { left:Post; right:Post; score:number }[] = [];
  for (const post of corpus.posts) {
    const files = items.get(post.id);
    if (!owners.has(post.id) || !files?.length) continue;
    const title = post.title.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"").slice(0,100);
    const hints = new Set<string>();
    if (caption.has(post.id)) hints.add("c:"+caption.get(post.id));
    for (const f of files) if (f.bytes && f.bytes>=16000) hints.add("s:"+f.bytes);
    for (let i=0;i+4<=title.length;i++) hints.add(title.slice(i,i+4));
    const hits = new Map<Post,number>();
    for (const key of hints) {
      const bucket = byHint.get(key) ?? [];
      if (bucket.length>=24) continue;
      for (const other of bucket) {
        if (other.site===post.site || owners.get(post.id)===owners.get(other.id)) continue;
        if (Math.max(other.time,post.time)<=corpus.end-24*hour) continue;
        hits.set(other,(hits.get(other) ?? 0)+(key.includes(":") ? 15 : 1));
      }
      bucket.push(post);
      byHint.set(key,bucket);
    }
    for (const [other,n] of hits) {
      if (n<15 && (n<2 || !similarHeadlines([post],[other]))) continue;
      const video = files.some(f=>f.video) && items.get(other.id)?.some(f=>f.video);
      pairs.push({left:post,right:other,score:Math.min(n,30)+(video?12:0)});
    }
  }
  const queue: Attachment[] = [];
  const used = new Set<string>();
  for (const {left,right} of pairs.sort((a,b)=>b.score-a.score || b.left.time-a.left.time)) {
    if (used.has(left.id) || used.has(right.id)) continue;
    const batch = [left,right].flatMap(s=>items.get(s.id) ?? []);
    if (batch.length>16 || queue.length+batch.length>32) continue;
    queue.push(...batch);
    used.add(left.id); used.add(right.id);
    if (queue.length===32) break;
  }
  return queue;
}

// Prefer a single, complete gallery. Never splice together images from
// different sites, or infer the order from parallel download completion.
export function attachmentChoices(pick: Pick, items:Inventory, files:(items:Attachment[])=>FileInfo[]) {
  return [...pick.eligible].reverse().flatMap(post=>{
    const list = items.get(post.id);
    if (!list?.length) return [];
    const available = files(list);
    const expected = Math.max(list.length,post.imageCount+post.videos.length);
    return [{post, list, available, expected, complete: available.length>=expected}];
  }).sort((a,b)=>Number(b.complete)-Number(a.complete) ||
    b.available.length-a.available.length || b.list.length/b.expected-a.list.length/a.expected ||
    b.list.length-a.list.length);
}

export function articleText(body: string | undefined | null) {
  const text = body?.replace(/\r\n/g,"\n").replace(/\n{3,}/g,"\n\n").trim();
  if (!text || text.length<30 || /video player|use up\/down arrow keys|seek to live|picture-in-picture|<\/?\w+[^>]*>|https?:\/\//i.test(text)) return;
  return text;
}
