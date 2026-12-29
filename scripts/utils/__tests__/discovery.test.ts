import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { cluster, pairProof } from "../../../lib/discovery/cluster";
import { identify, olderCandidates, emptyArchive } from "../../../lib/discovery/identity";
import { issuePattern, validateEdition, type Edition } from "../../../lib/discovery/edition";
import { hour, rank } from "../../../lib/discovery/rank";
import { createIssue, resurfacingGap, selectEdition, sourceList } from "../../../lib/discovery/select";
import type { Post, Picture } from "../../../lib/discovery/model";
import { timelineCard } from "../../../lib/timeline-card";
import { makeFixturePosts } from "../../../lib/testing/feed-fixture";
import { buildSearchDocuments, resultHref, searchDocuments, searchHint } from "../../../lib/search-documents";
import { attachmentChoices, pairProbes } from "../../discovery/probes";
import { permitted, type Attachment, type FileInfo } from "../../discovery/media";
import { loadHistory, scopeSettings } from "../../discovery/snapshot";
import { videoTrackHash } from "../../discovery/video";

const end = Date.UTC(2026, 11, 29, 4, 40);
const year = 365 * 24 * hour;

function post(i: number, patch: Partial<Post> = {}): Post {
  return {
    id: "id-"+i, url: "https://example.invalid/"+i, site: "s"+i, name: "게시판 "+i, title: "글 "+i,
    number: String(i), board: "best", time: end-i*1000, decision: end, body: "", flags: [],
    labels: ["유머"], playful: true, legacy: null, videos: [], youtube: [], files: [], imageCount: 0, ocr: [],
    ...patch,
  };
}

test("a returning media track reuses its published ID even after a title change and three years", () => {
  const old = post(1,{ time:end-3*year, videos:["original"], files:["mux-a"], tracks:["video"] });
  const now = post(2,{ videos:["copy"],files:["mux-b"],tracks:["video"] });
  const past = cluster([old]);
  const original = identify(past,emptyArchive());
  const id = original.ids.get(past[0])!;
  assert.match(id,issuePattern);
  assert.deepEqual(olderCandidates([now],original.archive),[old.id]);
  const groups = cluster([now,old]);
  assert.equal(groups.length,1);
  assert.equal(pairProof(groups[0],old.id,now.id)?.kind,"track");
  assert.equal(identify(groups,original.archive).ids.get(groups[0]),id);
  const [pick] = rank(groups,new Map(),end,3);
  assert.equal(pick.sites,1);
  assert.equal(resurfacingGap(pick),3*year-2000);
  const sources = sourceList(pick,new Map());
  assert.deepEqual(sources.map(s=>s.id),[now.id,old.id]);
  assert.equal(createIssue(id,pick,sources,[])?.id,id);
  const splits = cluster([old,{...now,tracks:["different"]}]);
  const merged = identify(groups,original.archive);
  const after = identify(splits,merged.archive);
  assert.equal(new Set(after.ids.values()).size,2);
  assert.deepEqual(olderCandidates([{...now,flags:["promo"]}],original.archive),[]);
});

test("rotation pauses a whole verified group without retiring its published ID", () => {
  const copy = { videos:["v"], files:["identical"] };
  const posts = [post(1, copy), post(2, copy)];
  const original = selectEdition({ end, posts, visits:[] });
  const first = identify(original.groups, emptyArchive());
  assert.equal(original.used.length, 1);
  const next = selectEdition({ end, posts:[posts[0], {...posts[1], cooling:true}], visits:[] });
  assert.equal(next.used.length, 0);
  assert.equal(next.groups[0].members.length, 2);
  const ids = identify(next.groups, first.archive);
  assert.equal(ids.ids.get(next.groups[0]), first.ids.get(original.groups[0]));
});

test("all identical clips survive a recommendation restriction in private history only", () => {
  const shared = {videos:["a","b","c"],files:["1","2","3"]};
  const a=post(1,shared), b=post(2,{...shared,labels:["후방"],flags:["suggestive"]});
  const {groups,used,seen}=selectEdition({end,posts:[a,b],visits:[]});
  assert.equal(groups[0].members.length,2);
  assert.equal(used[0].sites,1);
  assert.deepEqual(sourceList(used[0],seen).map(s=>s.id),[a.id]);
  assert.equal(createIssue("draft",used[0],sourceList(used[0],seen),[]),undefined);
});

test("title, size and model labels can request a comparison but cannot combine different clips", () => {
  const posts = [post(1),post(2)].map(p=>({...p,title:"출근길을 건너는 강아지",videos:[p.id],files:[p.id]}));
  const groups = cluster(posts);
  const media = new Map(posts.map(p=>[p.id,[{
    id:p.id,site:p.site,url:p.url+".mp4",bytes:123456,key:p.id,video:true,
  }]]));
  assert.equal(groups.length,2);
  assert.equal(pairProbes({posts,end,visits:[]},groups,media).length,2);
  assert.equal(cluster([...posts,{...posts[0],id:"duplicate",board:"secondary"}]).length,2);
  const edition=selectEdition({posts:[...posts,{...posts[0],id:"z",board:"elsewhere"}],visits:[],end});
  assert.equal(edition.duplicates.get("z"),posts[0].id);
  assert.equal(edition.sections.spread.length,0);
});

function picture(i: number, resize = false): Picture {
  return {
    hash:String(i)+(resize?"b":"a"), bands:["band"+i],
    pixels:Array.from({length:432},(_,j)=>(i*53+j*(i+3))%250+(resize?2:0)),
  };
}

test("reordered, resized four-photo gallery matches a seven-photo copy, one common image does not", () => {
  const a=post(1,{imageCount:4, pictures:[1,2,3,4].map(i=>picture(i))});
  const b=post(2,{imageCount:7, pictures:[3,5,1,6,2,7,4].map(i=>picture(i,true))});
  const c=post(3,{imageCount:3, pictures:[3,8,9].map(i=>picture(i))});
  const matches=cluster([a,b,c]);
  assert.equal(matches.length,2);
  assert.deepEqual(pairProof(matches.find(g=>g.members.length===2)!,a.id,b.id),{kind:"pictures",matches:4});
  assert.equal(cluster([a,{...b,imageCount:10}]).length,2);
  assert.equal(cluster([a,{...b,videos:["other"]}]).length,2);
});

test("no artificial resurfacing during continuous circulation or when only the title recurs", () => {
  const stream = [0.5,24,48,72,96].map((h,i)=>post(i,{time:end-h*hour,youtube:["sameVideoID"]}));
  const [pick] = rank(cluster(stream),new Map(),end,24);
  assert.ok(resurfacingGap(pick)<72*hour);
  const {sections} = selectEdition({posts:stream,end,visits:[]});
  assert.equal(sections.again.length,0);
  assert.equal(sections.feature.length,1);
});

test("a single outstanding light post requires actual media and a strong reaction for publication", () => {
  const a=post(1);
  const [pick] = rank(cluster([a]),new Map([[a.id,{
    id:a.id,at:end,likes:null,comments:12,likeMedian:null,commentMedian:5,
  }]]),end,3);
  const sources=sourceList(pick,new Map());
  const file={name:"frame.png",video:false};
  assert.equal(createIssue("id",pick,sources,[]),undefined);
  assert.equal(createIssue("id",pick,sources,[file])?.media.length,1);
  assert.equal(createIssue("id",{...pick,peak:null},sources,[file]),undefined);
  const {used} = selectEdition({end,visits:[],posts:[post(2,{flags:["promo"]}),post(3,{time:end+1}),post(4,{url:null}),post(5,{decision:null})]});
  assert.equal(used.length,0);
});

test("a complete source wins over a partial gallery and maintains its order", () => {
  const a=post(1,{imageCount:20,youtube:["sameVideoID"]});
  const b=post(2,{imageCount:19,youtube:["sameVideoID"]});
  const [pick] = rank(cluster([a,b]),new Map(),end,3);
  const inventory=new Map<string,Attachment[]>([a,b].map(p=>[p.id,Array.from({length:p.imageCount},(_,i)=>({
    site:p.site,id:p.id,url:"img/"+i,key:String(i),video:false,
  }))]));
  const [choice] = attachmentChoices(pick,inventory,rows=>rows.slice(0,19).map((f):FileInfo=>({hash:f.key,ext:"jpg",bytes:4096})));
  assert.equal(choice.post.id,b.id);
  assert.equal(choice.available[18].hash,"18");
});

test("preview isolation, attachment origins and public timeline data", () => {
  const key="c".repeat(64);
  assert.equal(scopeSettings(true,{NODE_ENV:"development"}),"latest");
  assert.equal(scopeSettings(false,{NODE_ENV:"production",MOBOM_HOME_KEY:key}),key);
  assert.throws(()=>scopeSettings(true,{NODE_ENV:"production"}));
  assert.throws(()=>scopeSettings(false,{NODE_ENV:"production",MOBOM_HOME_PREVIEW_KEY:key}));
  assert.throws(()=>scopeSettings(true,{NODE_ENV:"development",MOBOM_HOME_KEY:key}));
  assert.ok(permitted("dogdrip","https://www.dogdrip.net/i.jpg",false));
  for (const url of ["http://www.dogdrip.net/i.jpg","https://www.dogdrip.net.example.org/i.jpg",
    "https://www.dogdrip.net/i.jpg?cookie=1","https://user@www.dogdrip.net/i.jpg","https://127.0.0.1/i.jpg"]) {
    assert.equal(permitted("dogdrip",url,false),false);
  }
  const card=timelineCard(makeFixturePosts("normal",1)[0]);
  assert.equal("content" in card,false);
  assert.equal(card.readerAvailable,false);
});

test("combined keyword and category searches respect public destinations", () => {
  const docs = buildSearchDocuments([
    {id:"a",title:"오늘의 사진",url:"https://example.invalid/1",categories:["유머"],keywords:["쇼킹"]},
    {id:"b",title:"다른 사진",url:"https://example.invalid/2",categories:["정보"],keywords:["쇼킹"]},
    {id:"c",title:"누락",url:"javascript:void(0)",categories:["유머"],keywords:["쇼킹"]},
    {id:"d",title:"충격적인 사진",url:"https://example.invalid/4",categories:["유머"]},
    {id:"e",title:"유머 같은 충격",url:"https://example.invalid/5",categories:["뉴스"]},
  ]);
  const hits=searchDocuments(docs,"유머 쇼킹");
  assert.deepEqual(hits.map(x=>x.id).sort(),["a","d"]);
  assert.deepEqual(searchDocuments(docs,"유머 쇼킹 오늘의").map(x=>x.id),["a"]);
  assert.match(searchHint("유머 쇼킹").hint,/유머.*충격/);
  const first = hits.find(x=>x.id==="a")!;
  assert.equal(resultHref(first,{}),"https://example.invalid/1");
  assert.equal(resultHref(first,{a:"own"}),"/issues/own/");
  assert.equal(resultHref({id:"b",url:"javascript:void(0)"},{}),null);
});

function words(...values:number[]) {
  const bytes=Buffer.alloc(values.length*4);
  values.forEach((v,i)=>bytes.writeUInt32BE(v,i*4));
  return bytes;
}

function box(kind:string,...parts:Buffer[]) {
  const body=Buffer.concat(parts);
  return Buffer.concat([words(body.length+8),Buffer.from(kind),body]);
}

function clip(extra:number, shift=0, corrupt=false) {
  const pre=box("free",Buffer.alloc(extra));
  const data=box("mdat",Buffer.alloc(12*400,shift));
  const table=box("stbl",box("stsz",words(0,400,12)),box("stsc",words(0,1,1,12,1)),
    box("stco",words(0,1,corrupt?0:pre.length+8)));
  const mdia=box("mdia",box("hdlr",words(0,0,0x76696465)),box("minf",table));
  return Buffer.concat([pre,data,box("moov",box("trak",mdia))]);
}

test("MP4 compares the ordered video samples, ignoring container differences and rejecting bad offsets",()=>{
  const first=videoTrackHash(clip(4));
  assert.ok(first);
  assert.equal(videoTrackHash(clip(94)),first);
  assert.notEqual(videoTrackHash(clip(4,1)),first);
  assert.equal(videoTrackHash(clip(4,0,true)),undefined);
  assert.equal(videoTrackHash(clip(4).subarray(0,-2)),undefined);
});

test("a clean checkout can start empty but a partial or mismatched restore cannot replace history", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "mobom-history-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.deepEqual(await loadHistory(root, true), { previous: null, archive: emptyArchive() });
  const group = cluster([post(1)])[0];
  const { ids, archive } = identify([group], emptyArchive());
  const uuid = ids.get(group)!;
  const edition: Edition = {
    version: 1, generation: "12345678-1234-4abc-a123-123456789abc",
    preview: true, key: "a".repeat(64), created: 20, end: 10,
    published: { [group.members[0].id]: uuid }, issues: [uuid], assets: [],
    sections: { feature: [], spread: [], pause: [], again: [] },
    fresh: [], omit: [], rotation: [],
  };
  const save = (file: string, value: unknown) => writeFile(path.join(root, file), JSON.stringify(value));
  await save("current.json", edition);
  await assert.rejects(loadHistory(root, true), /Incomplete/);
  await save("index-v1.json", emptyArchive());
  await assert.rejects(loadHistory(root, true), /does not match/);
  await save("index-v1.json", archive);
  assert.deepEqual(await loadHistory(root, true), { previous: edition, archive });
  await assert.rejects(loadHistory(root, false), /Invalid discovery edition/);
  for (const patch of [{ key: undefined }, { assets: ["../private"] }, { generation: "../elsewhere" },
    { end: 21 }, { issues: ["../issue"] }, { issues: [] }]) {
    assert.throws(() => validateEdition({ ...edition, ...patch }, true), /Invalid/);
  }
});
