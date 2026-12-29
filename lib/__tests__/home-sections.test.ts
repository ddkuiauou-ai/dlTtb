import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { db } from "../db";
import { chooseIssueSources } from "../home-issues";
import { getHomeSections } from "../home-sections";

const key = "a".repeat(64);
const postTime = "2026-12-14T14:40:00Z";
function fixture(t: TestContext, build = false) {
  const cards = {
    rising: [
      { post_id: "one", site: "s", cluster_id: null, score: 2, first_growth_at: "2026-12-14T23:40:00+09:00" },
      { post_id: "two", site: "t", cluster_id: null, score: 100, provisional: true },
    ],
    spotlight: [{ post_id: "blocked", site: "b", cluster_id: null, score: 3 }],
    today: [{ post_id: "missing", site: "f", cluster_id: "issue", score: 5 }],
    week: [],
  };
  const row = {
    home_key: key, post_ids: build ? [] : ["one", "two", "blocked", "missing"],
    scope: build ? "global" : "selected_posts", cards,
    window_end: "2026-12-15 00:00:00+09", computed_at: "2026-12-15 00:02:00+09",
  };
  t.mock.property(process, "env", {
    ...process.env, NODE_ENV: build ? "production" : "development",
    NEXT_PHASE: build ? PHASE_PRODUCTION_BUILD : undefined,
    MOBOM_HOME_KEY: build ? key : undefined, MOBOM_HOME_PREVIEW_KEY: build ? undefined : "latest",
  });
  t.mock.method(console, "log", () => {});
  const writes: unknown[][] = [];
  const issueLookups: unknown[][] = [];
  const issueMembers = [
    { clusterId: "issue", id: "outside", title: "Outside trial", communityId: "foreign", communityLabel: null, url: "https://example.com/outside" },
    { clusterId: "issue", id: "peer", title: "Related trial post", communityId: "peer-site", communityLabel: null, url: "https://example.com/peer" },
  ];
  t.mock.method(db.$client, "query", async ({ text }: { text: string }, params: unknown[]) => {
    if (text.includes("FROM is_list_home")) {
      assert.ok(params.includes(build ? "global" : "selected_posts"));
      assert.equal(text.includes("keywords_6h"), !build);
      if (build || process.env.MOBOM_HOME_PREVIEW_KEY === key) assert.ok(params.includes(key));
      return { rows: [row] };
    }
    if (text.includes('from "posts"')) return { rows: [
      ["one", "", "", "s"], ["two", "", "", "t"], ["blocked", "", "", "b"],
      ["peer", "https://example.com/peer", "Related trial post", "peer-site", 0, 0, 0, postTime, "", "", "Readable text"],
    ].filter(([id]) => params.includes(id)) };
    if (text.includes("FROM selected_home_issues")) {
      assert.match(text, /p\.id IN \(SELECT unnest\(\$\d+::text\[\]\)\)/);
      issueLookups.push(params);
      return { rows: issueMembers };
    }
    if (text.includes("FROM post_rotation")) return { rows: [{ id: "blocked", window_label: "24h", kind: "p" }] };
    if (text.includes("INSERT INTO post_rotation")) {
      writes.push(params.slice(0, 3));
      return { rows: [] };
    }
    assert.fail("unexpected SQL");
  });
  return { row, writes, issueLookups };
}

test("trial keeps producer order and initial label, drops suppressed or deleted posts, never writes", async t => {
  const { writes } = fixture(t);
  const feed = await getHomeSections();
  assert.deepEqual(feed.rising.map(p => [p.id, p.home?.initial]), [["one", false], ["two", true]]);
  assert.equal(feed.rising[0].home?.firstGrowthAt, Date.parse("2026-12-14T14:40:00Z"));
  assert.equal(feed.rising[0].home?.windowEnd, Date.parse("2026-12-14T15:00:00Z"));
  assert.deepEqual([...feed.spotlight, ...feed.today, ...feed.week, ...writes], []);
});

test("latest and pinned trial keywords stay with their home, including empty windows, without writes", async t => {
  const { row, writes } = fixture(t);
  const keywords = [{ keyword: "배구", count: 3 }, { keyword: "달리기", count: 2 }];
  Object.assign(row, { keywords_6h: keywords });
  assert.deepEqual((await getHomeSections()).previewKeywords, keywords);
  process.env.MOBOM_HOME_PREVIEW_KEY = key;
  for (const value of [keywords, null, []]) {
    Object.assign(row, { keywords_6h: value });
    assert.deepEqual((await getHomeSections()).previewKeywords, value ?? []);
  }
  assert.deepEqual(writes, []);
});

test("keep the approved preview scope, skip a deleted representative, and reject an outside source", async t => {
  const { row, issueLookups } = fixture(t);
  const alternate = row.cards.rising.pop()!;
  const issue = row.cards.today[0];
  Object.assign(issue, { source_posts: [issue.post_id, alternate.post_id] });
  row.post_ids.push("peer");
  const feed = await getHomeSections();
  assert.deepEqual(feed.today.map(p => p.id), ["two"]);
  assert.equal(feed.today[0].home?.slot, 1);
  assert.deepEqual(feed.today[0].issueMembers?.map(p => p.id), ["peer", "two"]);
  const replacement = chooseIssueSources(feed.today, ["peer-site"])[0];
  assert.equal(replacement.id, "peer");
  assert.equal(replacement.home?.slot, 1);
  assert.equal(replacement.content, undefined);
  assert.equal(replacement.readerAvailable, true);
  assert.deepEqual(issueLookups, [["issue", "24h", row.post_ids]]);
  Object.assign(issue, { source_posts: [issue.post_id, "outside"] });
  await assert.rejects(getHomeSections(), /issue source/);
});

test("compatibility home batches both issue groups and keeps every eligible related post", async t => {
  t.mock.property(process, "env", {
    ...process.env, NODE_ENV: "development", NEXT_PHASE: undefined,
    MOBOM_HOME_KEY: undefined, MOBOM_HOME_PREVIEW_KEY: undefined,
  });
  t.mock.method(console, "log", () => {});
  const today = "00000000-0000-0000-0000-000000000001";
  const week = "00000000-0000-0000-0000-000000000002";
  const issues = [
    { id: "today", site: "s", cluster_id: today, cluster_size: 32, score: 20 },
    { id: "week", site: "s", cluster_id: week, cluster_size: 2, score: 10 },
  ];
  const members = [
    ...Array.from({ length: 31 }, (_, i) => ({
      clusterId: today, id: `related-${i}`, title: `Related article ${i}`, communityId: "other-site",
      communityLabel: "관련 커뮤니티", url: i === 30 ? "javascript:alert(1)" : `https://example.com/${i}`,
    })),
    { clusterId: week, id: "weekly-alternative", title: "Weekly related article", communityId: "other-site", communityLabel: null, url: "https://example.com/weekly" },
  ];
  const hydrateCalls: unknown[][] = [];
  const memberCalls: unknown[][] = [];
  t.mock.method(db.$client, "query", async ({ text }: { text: string }, params: unknown[]) => {
    if (text.includes("FROM mv_post_trends_agg")) return { rows: [] };
    if (text.includes("FROM cluster_rotation")) return { rows: [] };
    if (text.includes("FROM cluster_trends")) return { rows: params.includes("24h") ? [issues[0]] : issues };
    if (text.includes("FROM selected_home_issues")) {
      memberCalls.push(params);
      assert.match(text, /JOIN cluster_posts cp ON cp\.cluster_id = issue\.cluster_id/);
      assert.match(text, /p\.is_deleted = FALSE/);
      assert.match(text, /pr\.window_label = issue\.window_label AND pr\.suppressed_until >= NOW\(\)/);
      assert.doesNotMatch(text, /LIMIT|p\.content|post_images|post_embeds/);
      return { rows: members };
    }
    if (text.includes('from "posts"')) {
      // The SELECT list also binds media URL patterns. Only the WHERE
      // parameters describe which posts and deletion flag were requested.
      const where = text.slice(text.indexOf('from "posts"'));
      const lookup = [...where.matchAll(/\$(\d+)/g)].map(([, index]) => params[Number(index) - 1]);
      hydrateCalls.push(lookup);
      return { rows: lookup.filter(id => typeof id === "string").map(id => [id, "https://example.com/post", "Selected post", id === "today" || id === "week" ? "s" : "other-site", 0, 0, 0, postTime, "", "", "Readable text"]) };
    }
    assert.fail(`Unexpected SQL: ${text}`);
  });

  const feed = await getHomeSections();
  assert.deepEqual(memberCalls, [[today, "24h", week, "1w"]]);
  assert.deepEqual(hydrateCalls, [["today", false], ["week", false], ["related-0", "weekly-alternative", false]]);
  assert.equal(feed.today[0].issueMembers?.length, 32);
  assert.equal(feed.today[0].issueMembers?.find(p => p.id === "related-30")?.url, null);
  assert.deepEqual(feed.week.map(post => [post.id, post.issueMembers?.length]), [["week", 2]]);
  assert.equal(chooseIssueSources(feed.today, ["other-site"])[0].id, "related-0");
});

test("only eligible pinned global cards count toward build rotation", async t => {
  const { writes } = fixture(t, true);
  assert.equal((await getHomeSections()).previewKeywords, undefined);
  assert.deepEqual(writes, [["one", "3h", 2], ["two", "3h", 100]]);
});

test("never promote a trial result during a build", async t => {
  const { row, writes } = fixture(t, true);
  row.scope = "selected_posts";
  await assert.rejects(getHomeSections(), /out-of-scope/);
  process.env.MOBOM_HOME_PREVIEW_KEY = "latest";
  await assert.rejects(getHomeSections(), /development/);
  assert.deepEqual(writes, []);
});

test("trial fails closed on future growth, missing eligibility and cross-section duplicates", async t => {
  const { row } = fixture(t);
  const card = row.cards.rising[0];
  card.first_growth_at = "2026-12-16T00:00:00Z";
  await assert.rejects(getHomeSections(), /reaction time/);
  delete card.first_growth_at;
  row.post_ids = ["two", "blocked", "missing"];
  await assert.rejects(getHomeSections(), /candidate/);
  row.post_ids.push("one");
  row.cards.spotlight[0].post_id = "one";
  await assert.rejects(getHomeSections(), /duplicate/);
});
