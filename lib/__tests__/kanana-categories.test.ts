import assert from "node:assert/strict";
import test from "node:test";
import { db } from "../db";
import { getPostDetail, getPostsByCategory, getRelatedPosts } from "../queries";

test("category, article and related posts only use compatible Kanana receipts", async t => {
  const reads: Array<{ text: string; params: unknown[] }> = [];
  t.mock.method(db.$client, "query", async ({ text }: { text: string }, params: unknown[]) => {
    reads.push({ text, params });
    return { rows: [] };
  });
  await getPostsByCategory("moving", { page: 1, pageSize: 20 });
  await getPostsByCategory("info", { page: 1, pageSize: 20 });
  await getPostDetail("sample");
  await getRelatedPosts("sample");
  assert.equal(reads.length, 4);
  assert.ok(reads[0].params.includes("감동"));
  assert.ok(reads[1].params.includes("정보"));
  for (const { text, params } of reads) {
    const specs = params.filter(value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value));
    assert.deepEqual(specs.slice(0, 4), [
      "a05382906d9220f8c0479cf5d56ad546838307ac0cf0967203b6592339f558b2",
      "c496e32085a7d96854a500c3b879fff727f6a68cd759f4fcab297c5d21a16e01",
      "a15f39dfd3580f56374cf3f21a98af6b03906c818836e8ca8510ee658ccd532d",
      "f8a4307cfa464d26e04e25500aae427ce0f8b4abb18d03c3b565bcc4e4d5358b",
    ]);
    assert.match(text, /d\.method = 'kanana'/);
    assert.match(text, /i\.input_hash = d\.input_hash/);
    assert.match(text, /d\.visual_request = pub\.analysis_published_request/);
    assert.match(text, /d\.native_category = COALESCE/);
    assert.match(text, /'moving' = ANY\(d\.flags\) THEN '감동'/);
    assert.match(text, /d\.intent = 'info' AND NOT visual\.humor_only\s+OR \(d\.intent IN \('review','chat'\) AND 'useful' = ANY/);
    assert.match(text, /visual\.humor_only OR d\.intent = 'fun'/);
    assert.match(text, /d\.visual_request IS NOT NULL\s+AND \(pub\.fused_categories = '\["유머"\]'::jsonb OR pub\.fused_categories = '\["humor"\]'::jsonb\)/);
    assert.match(text, /NOT \(d\.flags && ARRAY\['useful','promo'\]\)/);
    assert.match(text, /d\.evidence->'scores'->'humor' >= '0\.5'::jsonb/);
    assert.match(text, /d\.intent = 'unknown'[\s\S]+WHERE lower\(category\) NOT IN \('정보', 'info'\)/);
    assert.doesNotMatch(text, /'unknown'[\s\S]+THEN NULL/);
    assert.doesNotMatch(text, /'chat' THEN '(감동|정보)'/);
    assert.match(text, /fused_categories/);
  }
  assert.match(reads[1].text, /decision\.labels IS NULL AND/);
  assert.equal(reads[3].text.match(/FROM is_post_decisions/g)?.length, 2);
});
