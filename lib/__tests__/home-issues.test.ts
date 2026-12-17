import assert from "node:assert/strict";
import test from "node:test";
import { chooseIssueSources, readability } from "../home-issues";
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
