import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { GET } from "../../app/api/preview-post/[id]/route";
import { db } from "../db";
import { getAllPosts, getMainPagePosts } from "../queries";

const id = "0123456789abcdef";
const localRequest = new Request("http://localhost/", { headers: { host: "127.0.0.1" } });
const pinned = "a".repeat(64);

function request(post = id, host = "127.0.0.1:5005") {
  return GET(new Request(localRequest, { headers: { host } }), { params: Promise.resolve({ id: post }) });
}

function fixture(t: TestContext) {
  t.mock.property(process, "env", {
    ...process.env, NODE_ENV: "development", NEXT_PHASE: undefined,
    MOBOM_HOME_KEY: undefined, MOBOM_HOME_PREVIEW_KEY: "latest",
  });

}

test("only a local development trial may resolve a post from the DB", async t => {
  fixture(t);
  t.mock.method(db, "transaction", () => assert.fail("must not query"));
  for (const [post, host] of [[id, "example.org"], ["../bad", "localhost"], ["manifest", "localhost"]]) {
    assert.equal((await request(post, host)).status, 404);
  }
  const env = { ...process.env };
  for (const override of [
    { NODE_ENV: "production" as const }, { NEXT_PHASE: "phase-production-build" },
    { MOBOM_HOME_KEY: pinned }, { MOBOM_HOME_PREVIEW_KEY: "" }, { MOBOM_HOME_PREVIEW_KEY: "invalid" },
  ]) {
    Object.assign(process.env, { ...env, ...override });
    assert.equal((await request()).status, 404);
  }
});

test("trial posts and peers come from one read-only version, never from stale files", async t => {
  fixture(t);
  t.mock.method(db, "transaction", async (fn: (tx: typeof db) => Promise<unknown>, options: unknown) => {
    assert.deepEqual(options, { isolationLevel: "repeatable read", accessMode: "read only" });
    return fn(db);
  });
  let eligible = true;
  t.mock.method(db.$client, "query", async ({ text }: { text: string }, params: unknown[]) => {
    assert.match(text, /^\s*select/i);
    if (text.includes("FROM is_list_home")) {
      assert.match(text, /scope = 'selected_posts'[\s\S]+window_end <= NOW\(\) AND computed_at <= NOW\(\)/);
      assert.match(text, /ORDER BY window_end DESC, computed_at DESC, home_key LIMIT 1[\s\S]+NOT p.is_deleted AND p.id = ANY\(v.post_ids\)/);
      assert.ok(params.includes(id));
      assert.equal(params.includes(pinned), process.env.MOBOM_HOME_PREVIEW_KEY === pinned);
      return { rows: eligible ? [{ post_ids: [id, "peer"] }] : [] };
    }
    assert.ok(eligible);
    if (text.includes('from "posts"')) return { rows: [[id, "123", "site", "board", "", "Article"]] };
    if (text.includes('from "cluster_posts"')) {
      return { rows: text.includes('join "posts"') ? [["peer"], ["outside"]] : [["cluster"]] };
    }
    return { rows: [] };
  });
  for (const key of ["latest", pinned]) {
    process.env.MOBOM_HOME_PREVIEW_KEY = key;
    const response = await request();
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control")!, /no-store/);
    const detail = await response.json();
    assert.equal(detail.id, id);
    assert.deepEqual(detail.clusterMembers.map((item: { id: string }) => item.id), ["peer"]);
  }
  eligible = false;
  assert.equal((await request()).status, 404);
});

test("fresh and menu queries exclude posts awaiting the trial window only in preview", async t => {
  fixture(t);
  t.mock.method(db.$client, "query", async ({ text }: { text: string }) => {
    const active = !!process.env.MOBOM_HOME_PREVIEW_KEY;
    assert.equal(text.includes("SELECT unnest(v.post_ids)"), active);
    return { rows: [] };
  });
  for (const key of ["latest", ""]) {
    process.env.MOBOM_HOME_PREVIEW_KEY = key;
    await getMainPagePosts({ mode: "fresh" });
    await getAllPosts({ page: 1, pageSize: 30 });
  }
});
