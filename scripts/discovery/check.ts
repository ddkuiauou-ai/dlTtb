import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { validateEdition, type Edition, type Issue } from "../../lib/discovery/edition";
import type { Archive } from "../../lib/discovery/identity";
import { getHomeReaderHttpUrl } from "../../lib/home-reader";
import { mediaName, type FileInfo } from "./media";
import { validateHomeFeedGeneration } from "../utils/home-feed-generation";

// Offline integrity check. Do not import the application DB or use the network.
async function main() {
  const preview = process.argv.includes("--preview");
  const root = path.resolve(".mobom", preview ? "local" : "global");
  const load = async <T>(file: string): Promise<T> => JSON.parse(await readFile(path.join(root,file),"utf8"));
  const state = await load<Edition>("current.json");
  validateEdition(state, preview);
  const edition = (file:string)=>path.join(state.generation,file);
  const ledger = await load<Archive>("index-v1.json");
  assert.equal(ledger.version,1);
  const index = new Map(Object.values(ledger.entries).map(row=>[row.id,row.uuid]));
  const audit = await load<{end:number;cooling?:string[];groups:{uuid:string;members:{id:string;restriction:string|null}[]}[]}>(
    edition("evidence.json"));
  assert.equal(audit.end,state.end);
  const restricted = new Set<string>();
  for (const group of audit.groups) for (const member of group.members) {
    assert.equal(index.get(member.id),group.uuid);
    if (member.restriction) restricted.add(member.id);
  }

  const leads = Object.values(state.sections).flat();
  const cooling = new Set(audit.cooling);
  const reserved = new Set(state.omit);
  assert.equal(new Set(leads.map(p=>p.id)).size,leads.length);
  for (const post of leads) {
    assert.ok(!cooling.has(post.id) && !post.issueMembers?.some(m=>cooling.has(m.id)));
    assert.ok(!post.content && !restricted.has(post.id));
    assert.ok(!post.issueId || state.issues.includes(post.issueId));
    for (const member of post.issueMembers ?? []) {
      assert.ok(reserved.has(member.id) && !restricted.has(member.id));
      assert.ok(getHomeReaderHttpUrl(member.url));
    }
  }

  const files = new Set<string>();
  const published = new Map<string, string>();
  for (const id of state.issues) {
    const story = await load<Issue>(edition(id+".json"));
    assert.equal(story.id,id);
    assert.ok(story.sources.length);
    for (const source of story.sources) {
      assert.equal(index.get(source.id),id);
      assert.equal(state.published?.[source.id],id);
      assert.ok(!published.has(source.id));
      published.set(source.id, id);
      assert.ok(source.time<=state.end && !restricted.has(source.id) && getHomeReaderHttpUrl(source.url));
    }
    for (const media of story.media) files.add(media.name);
  }
  assert.deepEqual(Object.fromEntries(published), state.published);
  assert.deepEqual(files,new Set(state.assets));
  const records=await load<Record<string,FileInfo>>("media-v1.json").catch(e=>{
    if (e.code==="ENOENT" && !files.size) return {};
    throw e;
  });
  const cache = new Set(Object.values(records as Record<string,FileInfo>).map(mediaName));
  for (const filename of files) assert.ok(cache.has(filename));
  for (const filename of cache) {
    assert.match(filename,/^[a-f0-9]{64}[.](?:jpg|png|webp|gif|mp4)$/);
    const content = await readFile(path.join(root,"files",filename));
    assert.equal(createHash("sha256").update(content).digest("hex"),filename.split(".")[0]);
  }

  const seen = new Set<string>();
  for (const post of state.fresh) {
    assert.ok(!post.content && !seen.has(post.id) && !reserved.has(post.id));
    seen.add(post.id);
  }
  if (preview) {
    const dir = path.join(root,edition("fresh"));
    const manifest = validateHomeFeedGeneration(dir);
    for (let page=2;page<=manifest.lastPage;page++) {
      const data = await load<{posts:Edition["fresh"]}>(edition("fresh/page-"+page+".json"));
      for (const post of data.posts) {
        assert.ok(!post.content && !seen.has(post.id) && !reserved.has(post.id));
        seen.add(post.id);
      }
    }
    const search = await load<{documentCount:number}>(edition("search-index.json"));
    assert.ok(search.documentCount>=0);
  }
  console.log(preview?"개발본":"공개 빌드",new Date(state.end).toISOString(),
    "추천",leads.length,"복수 글 묶음",audit.groups.length,"이슈",state.issues.length,
    "발행 첨부",files.size,"캐시 파일",cache.size,preview?"최신 글":"최신 첫 화면",seen.size);
}
main().catch(error=>{
  console.error("편성 파일 확인 실패", error?.code ?? error?.name, error?.stack?.match(/check[.]ts:\d+/)?.[0] ?? "");
  process.exitCode = 1;
});
