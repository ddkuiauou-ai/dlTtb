import assert from "node:assert/strict";
import test from "node:test";
import { chooseIssueSources, readability } from "../home-issues";
import { db } from "../db";
import { findIssueCovers } from "../issue-cover";
import { makeFixturePosts } from "../testing/feed-fixture";

test("switch source within an issue, maintaining issue order and not promoting a player cover", () => {
  const [p, q, r, s] = makeFixturePosts("normal", 4);
  const alternative = { ...q, communityId: "b", thumbnail: "/a.jpg", content: "맥락" };
  const related = { ...r, communityId: "b" };
  const main = { ...p, content: "", thumbnail: "/p.jpg", hasYouTube: true,
    communityId: "a", clusterSize: 3, alternatives: [alternative, related] };
  const otherIssue = { ...s, communityId: "b" };
  assert.equal(readability(main), 0);
  assert.equal(readability(alternative), 2);
  assert.deepEqual(chooseIssueSources([main, otherIssue], ["b"]), [
    { ...alternative, clusterSize: 3, alternatives: [related] }, otherIssue,
  ]);
  assert.deepEqual(chooseIssueSources([main, otherIssue], ["a", "b"]), [main, otherIssue]);
  assert.deepEqual(chooseIssueSources([main], ["c"]), []);
});

function issuePair() {
  const [post, peer] = makeFixturePosts("normal", 2);
  const title = "같은 사진을 다루는 게시물";
  const copy = {
    ...peer, title, clusterId: "same", communityId: "b", thumbnail: "https://example.test/copy.webp",
    thumbnailMeta: { width: 1080, height: 2094, bytes: 318680, mime: "image/webp", animated: false },
  };
  const main = {
    ...post, title, clusterId: "same", communityId: "a", thumbnail: "https://example.test/original.jpg",
    thumbnailMeta: { width: 1024, height: 1985, bytes: 1957721, mime: "image/jpeg", animated: false },
    alternatives: [copy],
  };
  return { main, copy };
}

test("only a matched photo may supply an issue preview and a hidden community cannot supply it", async t => {
  const { main, copy } = issuePair();
  t.mock.method(console, "log", () => {});
  t.mock.method(db.$client, "query", async ({ text }: { text: string }, params: unknown[]) => {
    assert.match(text, /SELECT DISTINCT ON \(p.id\) p.id, p.cover/);
    assert.match(text, /INTERSECT/);
    assert.doesNotMatch(text, /example\.test/);
    assert.deepEqual(params, [main.id, main.thumbnail, copy.id, copy.thumbnail, copy.thumbnailMeta.bytes]);
    return { rows: [{ id: main.id, cover: copy.id }] };
  });
  const covers = await findIssueCovers([main]);
  assert.equal(covers.get(main.id), copy.id);
  const card = { ...main, issueCoverId: covers.get(main.id) };
  assert.equal(chooseIssueSources([card], ["a"])[0].issueCoverId, undefined);
  assert.equal(chooseIssueSources([card], ["b"])[0].id, copy.id);
  assert.deepEqual(chooseIssueSources([card], ["a", "b"]), [card]);
  assert.equal(card.thumbnail, main.thumbnail);
});

test("skip mismatched or unsafe alternatives before SQL and preserve the original if analysis is missing", async t => {
  const { main, copy } = issuePair();
  t.mock.method(console, "log", () => {});
  const lookup = t.mock.method(db.$client, "query", async () => { throw new Error("analysis unavailable"); });
  const alternatives = [
    { ...copy, title: "다른 글" }, { ...copy, clusterId: "different" },
    { ...copy, thumbnail: "javascript:alert(1)" },
    ...[{ width: 1070 }, { bytes: 1_000_000 }, { animated: true }, { animated: undefined }].map(change => ({
      ...copy, thumbnailMeta: { ...copy.thumbnailMeta, ...change },
    })),
  ];
  assert.equal((await findIssueCovers([{ ...main, alternatives }])).size, 0);
  assert.equal(lookup.mock.callCount(), 0);
  assert.equal((await findIssueCovers([main])).size, 0);
  assert.equal(lookup.mock.callCount(), 1);
});
