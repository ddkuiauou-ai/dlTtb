import "dotenv/config";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { db } from "../lib/db";
import { hydratePosts } from "../lib/queries";
import { timelineCard } from "../lib/timeline-card";
import { buildSearchDocuments } from "../lib/search-documents";
import { identify } from "../lib/discovery/identity";
import { category, createIssue, indexGroups, selectEdition, signal, sourceList } from "../lib/discovery/select";
import { exclusion, hour, type Pick } from "../lib/discovery/rank";
import { pairProof } from "../lib/discovery/cluster";
import { validateEdition, type Edition, type Issue, type Section } from "../lib/discovery/edition";
import type { Post } from "../lib/types";
import { mediaName, openMedia, storeJson } from "./discovery/media";
import { assertEligible, DiscoveryInputError, extendHistory, loadHistory, scopeSettings, snapshot } from "./discovery/snapshot";
import { articleText, attachmentChoices, pairProbes } from "./discovery/probes";
import { createHomeFeedManifest, validateHomeFeedGeneration } from "./utils/home-feed-generation";

const options = { accessMode:"read only", isolationLevel:"repeatable read" } as const;
const preview = process.argv.includes("--preview");
const root = path.resolve(".mobom",preview ? "local" : "global");
const current = path.join(root,"current.json");
const pageSize = 36;

async function main() {
  const key = scopeSettings(preview,process.env);
  if (process.argv.slice(2).some(arg => !["--media", "--preview", "--slots"].includes(arg)) ||
      (!preview && process.argv.includes("--slots"))) {
    throw new DiscoveryInputError("Use --preview for a local edition. --slots requires --preview.");
  }
  const { previous, archive } = await loadHistory(root, preview);
  const measure = process.argv.includes("--media");
  const media = await openMedia(root, measure ? 96 : 0);
  const window = await db.transaction(tx=>snapshot(tx,key,preview,media),options);
  const {clock,corpus,items,fresh} = window;
  const {end} = clock;
  // Only prepare media in a build job. No browser request ever triggers a
  // publisher download. Candidate selection never consults the benchmark.
  if (measure) {
    const draft = selectEdition(corpus);
    const choices = draft.used.map(p=>attachmentChoices(p,items,media.files));
    const preferred = choices.map(list=>list[0]?.list ?? []);
    await media.measure(preferred.flatMap(files=>files.slice(0,1)));
    await media.measure(preferred.flatMap(files=>files.slice(1,32)));
    await media.measure(pairProbes(corpus,draft.groups,items));
    const incomplete = draft.used.map(p=>attachmentChoices(p,items,media.files))
      .filter(list=>list.length && !list[0].complete);
    await media.measure(incomplete.flatMap(list=>list.slice(0,2).flatMap(s=>s.list.slice(0,32))));
    media.apply(corpus.posts,items);
  }
  if (!preview) await db.transaction(tx=>extendHistory(tx,window,archive,
    Object.keys(previous?.published ?? {}),media),options);
  const selected = selectEdition(corpus);
  const {groups,sections,used,seen,duplicates} = selected;
  const identity = identify(groups,archive,new Set(previous?.issues));
  const generation = randomUUID();
  const directory = path.join(root,generation);
  const created = Date.now();
  const stories = new Map<string,Issue>();
  const rotation:Edition["rotation"] = [];
  const hidden = new Set(duplicates.keys());
  const chosen = new Set(used.map(p=>p.group));
  const bySource = indexGroups(groups);
  const representatives = new Set<string>();
  for (const p of used) for (const source of p.eligible) {
    hidden.add(source.id);
    representatives.add(source.id);
  }
  const latest = fresh.filter(id=>{
    const group = bySource.get(id);
    if (hidden.has(id) || (group && chosen.has(group))) {
      hidden.add(id); return false;
    }
    if (group) chosen.add(group);
    return true;
  });
  const all = new Map<string, Post>();
  const text = new Map<string,string>();
  const oldStories = new Map<string,Issue>();
  for (const id of previous?.issues ?? []) {
    const old = JSON.parse(await readFile(path.join(root,previous!.generation,id+".json"),"utf8")) as Issue;
    oldStories.set(id,old);
  }
  const selectedIds = [...representatives];
  const ordered = [...new Set([...selectedIds,...(preview ? latest : latest.slice(0,pageSize))])];
  await db.transaction(async tx=>{
    await assertEligible(tx,selectedIds);
    for (let i=0;i<ordered.length;i+=200) {
      for (const p of await hydratePosts(ordered.slice(i,i+200),tx)) {
        all.set(p.id,timelineCard(p));
        if (representatives.has(p.id) && p.content) text.set(p.id,p.content);
      }
    }
    if (ordered.some(id=>!all.has(id))) throw new Error("Missing or deleted source during discovery build");
  },options);
  function decorate(p:Pick, section:Section, slot:number):Post {
    const id = identity.ids.get(p.group)!;
    const sources = sourceList(p,seen);
    const copy = attachmentChoices(p,items,media.files).find(a=>a.available.length);
    const files = [...new Map(copy?.available.map(f=>[f.hash,f])).values()];
    const story = createIssue(id,p,sources,files.map(f=>({
      name:mediaName(f), video:f.ext==="mp4", width:f.width,height:f.height,
    })),copy?.post.id);
    if (story) {
      if (copy && !copy.complete) story.partialMedia = true;
      story.body = articleText(text.get(copy?.post.id ?? p.lead.id));
      stories.set(id,story);
    }
    const lead = all.get(p.lead.id)!;
    const range = section==="feature" && p.lead.time>end-3*hour ? "3h" : "24h";
    rotation.push({id:lead.id,clusterId:p.lead.legacy ?? undefined,score:p.score,range});
    const common = {
      issueId:story?.id,clusterSize:sources.length,clusterId:sources.length>1 ? id:null,
      home:{section,slot,initial:false,windowEnd:end,computedAt:created,version:generation,preview},
      discovery:{category:category(p.lead),sites:p.sites,label:signal(p,section)},
    };
    const alternatives:Post[] = [];
    const sites = new Set([p.lead.site]);
    for (const source of sources) {
      if (sites.has(source.site)) continue;
      alternatives.push({...all.get(source.id)!,...common});
      sites.add(source.site);
    }
    return {...lead,...common, alternatives, issueMembers:sources.map(s=>({
      id:s.id,communityId:s.site,communityLabel:s.name,url:s.url,title:s.title,timestamp:s.time,comments:s.comments,
    }))};
  }
  const cards = (section:Section) => sections[section].map((p,i)=>decorate(p,section,i+1));
  const picked = { feature:cards("feature"),spread:cards("spread"),pause:cards("pause"),again:cards("again") };
  // Keep an established permalink when it drops out of the chart. A removed,
  // changed or out-of-scope source must never be revived from an older file.
  const eligible = new Map(groups.flatMap(g=>g.members.filter(p=>!exclusion(p))
    .map(p=>[p.id,{ p,uuid:identity.ids.get(g) }] as const)));
  for (const [id,story] of oldStories) {
    if (stories.has(id)) continue;
    if (story.sources.every(s=>{
      const current = eligible.get(s.id);
      return current?.uuid===id && current.p.title===s.title && current.p.url===s.url;
    })) stories.set(id,story);
  }
  const selectedIssues = new Map([...stories.values()].flatMap(issue=>issue.sources.map(s=>[s.id,issue.id] as const)));
  const timeline = latest.flatMap(id=>{
    const card = all.get(id);
    return card ? [{...card,issueId:selectedIssues.get(id)}] : [];
  });
  const assets = [...new Set([...stories.values()].flatMap(story=>story.media.map(file=>file.name)))];
  for (const name of assets) {
    if (!/^[0-9a-f]{64}[.](jpg|webp|gif|png|mp4)$/.test(name) || !(await stat(path.join(media.dir,name))).isFile())
      throw new Error("Missing issue asset");
  }
  const edition:Edition = {
    version:1,generation,end,created,preview,key:clock.key,sections:picked,rotation,
    testSlots:preview && process.argv.includes("--slots"),
    published:Object.fromEntries(selectedIssues),
    keywords:preview ? (clock.keywords ?? []).filter(k=>k.keyword && k.count>0).slice(0,10)
      .map(k=>({keyword:k.keyword,count:k.count})) : undefined,
    fresh:timeline.slice(0,pageSize),omit:[...hidden],issues:[...stories.keys()],assets,
  };
  validateEdition(edition, preview);
  await mkdir(directory,{recursive:true});
  // A private, reproducible audit of direct matches and selection signals.
  // Neither the development route nor the public asset list serves this file.
  await storeJson(path.join(directory,"evidence.json"), {
    end, cooling:groups.filter(g=>g.members.some(p=>p.cooling)).flatMap(g=>g.members.map(p=>p.id)),
    groups: groups.filter(g=>g.members.length>1).map(group=>({
      uuid:identity.ids.get(group), members:group.members.map(p=>({
        id:p.id, site:p.site, time:p.time, restriction:exclusion(p),
        proof:pairProof(group,group.members[0].id,p.id),
      })),
    })),
    picks:used.map(p=>({uuid:identity.ids.get(p.group), id:p.lead.id, score:p.score,
      sites:p.sites, recent:p.recent.length, spread:p.spread, response:p.response,
      freshness:p.fresh, bonus:p.bonus})),
  });
  for (const [id,story] of stories) await storeJson(path.join(directory,id+".json"),story);
  if (preview) {
    const search = buildSearchDocuments(corpus.posts.map(p => ({
      id:p.id, url:p.url, title:p.title, keywords:p.keywords, categories:p.labels,
    })));
    await storeJson(path.join(directory, "search-index.json"), search);
    const dir = path.join(directory,"fresh");
    const generatedAt = new Date(created).toISOString();
    const lastPage = Math.max(1,Math.ceil(timeline.length / pageSize));
    const base = { generatedAt,pageSize,range:"24h",section:"fresh" };
    for (let page=2;page<=lastPage;page++) {
      await storeJson(path.join(dir,"page-"+page+".json"),{...base,page,posts:timeline.slice((page-1)*pageSize,page*pageSize)});
    }
    await storeJson(path.join(dir,"manifest.json"),createHomeFeedManifest({...base,lastPage,maxPages:Math.max(50,lastPage)}));
    validateHomeFeedGeneration(dir);
  } else {
    const target = path.resolve("public/data/issue-media");
    const staging = target + "." + generation;
    const backup = staging + ".previous";
    await mkdir(staging,{recursive:true});
    for (const name of assets) await copyFile(path.join(media.dir,name),path.join(staging,name));
    const had = await stat(target).then(()=>true, e=>{ if (e.code==="ENOENT") return false; throw e; });
    if (had) await rename(target,backup);
    try { await rename(staging,target); }
    catch (e) { if (had) await rename(backup,target); throw e; }
    if (had) await rm(backup,{recursive:true,force:true});
  }
  await storeJson(path.join(root,"index-v1.json"),identity.archive);
  await storeJson(current,edition);
  console.log("홈 편성",preview?"개발용":"공개용",new Date(end).toISOString(),
    "게시글",corpus.posts.length,"복수 원문",groups.filter(g=>g.members.length>=2).length,
    "상단·중간",Object.values(picked).map(list=>list.length),"최신",latest.length,
    "자체 페이지",stories.size,"첨부",assets.length,media.stats());
}
main().catch(error=>{
  console.error("정적 홈 준비 실패", error instanceof DiscoveryInputError ? error.message : error?.cause?.code ?? error?.code ?? error?.name);
  process.exitCode = 1;
}).finally(()=>db.$client.end());
