import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { GET } from "../../app/api/preview-feed/[section]/[range]/[file]/route";
import { db } from "../db";
import { getMainPagePosts } from "../queries";

function trial(t: TestContext) {
  t.mock.method(console, "log", () => {});
  t.mock.property(process, "env", {
    ...process.env, NODE_ENV: "development", NEXT_PHASE: undefined,
    MOBOM_HOME_KEY: undefined, MOBOM_HOME_PREVIEW_KEY: "latest",
  });
}

function get(section = "fresh", range = "24h", file = "manifest.json", host = "127.0.0.1:5005") {
  return GET(new Request("http://localhost/", { headers: { host } }),
    { params: Promise.resolve({ section, range, file }) });
}

test("the development feed rejects external hosts, invalid requests and non-trial builds before querying", async t => {
  trial(t);
  t.mock.method(db.$client, "query", () => assert.fail("no DB access"));
  for (const args of [
    ["fresh", "24h", "page-1.json", "other.host"], ["fresh", "1w"],
    ["unknown"], ["video", "1h"], ["video", "3h", "page-0.json"],
  ]) assert.equal((await get(...args)).status, 404);
  process.env.NEXT_PHASE = "phase-production-build";
  assert.equal((await get()).status, 404);
});

test("fresh pages keep newest timestamps first and omit top picks and repeated issues", async t => {
  trial(t);
  const candidates = ["top", "alternative", "sibling", "first", "second", ...Array.from({ length: 36 }, (_, i) => String(i))];
  t.mock.method(db.$client, "query", async ({ text }: { text: string }) => {
    if (text.includes("AS ids")) {
      assert.match(text, /ORDER BY p.timestamp DESC, p.id ASC/);
      assert.match(text, /p.id = ANY\(v.post_ids\)/);
      assert.match(text, /scope = 'selected_posts'/);
      return { rows: [{ ids: candidates, home_key: "test", cards: { today: [
        { post_id: "top", source_posts: ["alternative"], cluster_id: "shown" },
      ] } }] };
    }
    assert.match(text, /from "cluster_posts"/);
    return { rows: [["sibling", "shown"], ["first", "other"], ["second", "other"]] };
  });
  const response = await get();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control")!, /no-store/);
  const manifest = await response.json();
  assert.equal(manifest.pages, 2);
  assert.equal(manifest.pageSize, 36);
  assert.equal((await get("fresh", "24h", "page-3.json")).status, 404);
  candidates.pop();
  const next = await (await get()).json();
  assert.equal(next.pages, 1);
  assert.notEqual(next.generatedAt, manifest.generatedAt);
});

test("the standard latest seed uses timestamp and ID without a popularity boost", async t => {
  trial(t);
  t.mock.method(db.$client, "query", async ({ text }: { text: string }) => {
    assert.match(text, /ORDER BY p.timestamp DESC, p.id ASC/);
    assert.doesNotMatch(text, /hot_score|view_count|like_count|comment_count/);
    return { rows: [] };
  });
  await getMainPagePosts({ mode: "fresh" });
});
