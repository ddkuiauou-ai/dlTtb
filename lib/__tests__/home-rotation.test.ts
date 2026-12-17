import assert from "node:assert/strict";
import test from "node:test";
import { PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants";
import { db } from "../db";
import { getClusterTopPosts, getMainPagePosts } from "../queries";

for (const [name, nodeEnv, phase, shouldRecord] of [
  ["next dev", "development", undefined, false],
  ["next start", "production", PHASE_PRODUCTION_SERVER, false],
  ["standalone script", "production", undefined, false],
  ["next build", "production", PHASE_PRODUCTION_BUILD, true],
] as const) {
  test(`${name} applies home cooldowns and ${shouldRecord ? "records" : "skips"} rotation`, async (t) => {
    t.mock.property(process, "env", { ...process.env, NODE_ENV: nodeEnv, NEXT_PHASE: phase });
    t.mock.method(console, "log", () => {});
    const writes: unknown[][] = [];

    // Keep the real selection logic and intercept SQL at the pg driver boundary.
    t.mock.method(db.$client, "query", async ({ text }: { text: string }, params: unknown[]) => {
      const insert = text.match(/INSERT INTO (post_rotation|cluster_rotation)/);
      if (insert) {
        writes.push([insert[1], ...params.slice(0, 3)]);
        return { rows: [] };
      }
      if (text.includes("FROM mv_post_trends_agg")) {
        assert.match(text, /FROM post_rotation[\s\S]+suppressed_until >= NOW\(\)[\s\S]+NOT IN \(SELECT post_id FROM cooldown\)/);
        return { rows: [{ id: "blocked", site: "a", score: 10 }, { id: "ranked", site: "a", score: 5 }] };
      }
      if (text.includes('from "cluster_posts"')) {
        return { rows: [["blocked", "hidden", true, 1], ["ranked", "visible", true, 1]] };
      }
      if (text.includes("FROM cluster_rotation")) {
        return { rows: [{ cluster_id: "hidden" }] };
      }
      if (text.includes("FROM cluster_trends")) {
        assert.match(text, /LEFT JOIN cluster_rotation[\s\S]+cr\.suppressed_until < NOW\(\)/);
        return { rows: [{ id: "issue", cluster_id: "topic", site: "b", score: 4 }] };
      }
      if (text.includes('from "posts"')) {
        return { rows: params.map(id => [id]) };
      }
      assert.fail(`Unexpected SQL: ${text}`);
    });

    const ranked = await getMainPagePosts({ mode: "ranked", range: "3h", pageSize: 2 });
    const issues = await getClusterTopPosts({ range: "1w" });
    assert.deepEqual(ranked.map(post => post.id), ["ranked"]);
    assert.deepEqual(issues.map(post => post.id), ["issue"]);
    assert.deepEqual(writes, shouldRecord ? [
      ["cluster_rotation", "visible", "3h", 5],
      ["post_rotation", "ranked", "3h", 5],
      ["cluster_rotation", "topic", "1w", 4],
      ["post_rotation", "issue", "1w", 4],
    ] : []);
  });
}
