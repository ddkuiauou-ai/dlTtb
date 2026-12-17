import assert from "node:assert/strict";
import test from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { db } from "../db";
import { displayCategories, postMedia } from "../media-categories";
import { getPostsByCategory, getPostsByYouTube, getPostsWithVideo } from "../queries";

test("media menus use the same predicates as badges, independent of model output", async t => {
  const reads: string[] = [];
  t.mock.method(db.$client, "query", async ({ text }: { text: string }) => {
    reads.push(text);
    return { rows: [] };
  });
  const opts = { page: 1, pageSize: 20 };
  await getPostsWithVideo(opts);
  await getPostsByCategory("video", opts);
  await getPostsByYouTube(opts);
  await getPostsByCategory("youtube", opts);
  assert.equal(reads.length, 4);
  assert.equal(reads[0], reads[1]);
  assert.equal(reads[2], reads[3]);
  for (const query of reads) {
    assert.match(query, /post_embeds/);
    assert.doesNotMatch(query, /is_post_decisions|fused_categories|video_id/);
  }
  assert.match(reads[0], /lower\(e.type\) <> 'youtube'/);
  assert.match(reads[0], /mime_type ILIKE 'video\/%'/);
  assert.match(reads[2], /lower\(e.type\) = 'youtube'/);
});

test("recognize links and player markup without treating mentions, thumbnails or tweets as videos", () => {
  const pg = new PgDialect();
  const { hasYouTube, hasVideo } = postMedia("p");
  // Exercise the same portable patterns bound to PostgreSQL's ~* operator.
  const patterns = [hasVideo, hasYouTube].map(query =>
    pg.sqlToQuery(query).params.slice(-2).map(value => new RegExp(String(value), "i")),
  );
  const media = (html: string, text = "") =>
    patterns.map(([body, markup]) => body.test(text) || markup.test(html));
  assert.deepEqual(media('<a href="https://youtube.com/shorts/123">보기</a>'), [false, true]);
  assert.deepEqual(media('<iframe src="//www.youtube-nocookie.com/embed/123"></iframe>'), [false, true]);
  assert.deepEqual(media("", "채널 https://www.youtube.com/@channel"), [false, true]);
  assert.deepEqual(media('<img alt="Screenshot_Youtube.jpg">', "유튜브와 동영상"), [false, false]);
  assert.deepEqual(media("", "https://youtube.com.invalid/abc https://youtube.com/redirect?q=abc"), [false, false]);
  assert.deepEqual(media('<a href="https://x.com/i/status/123">X</a> https://test.example/animation.gif'), [false, false]);
  assert.deepEqual(media('<video><source src="https://cdn.example/play?signed"></video>'), [true, false]);
  assert.deepEqual(media("", "https://cdn.example/a.WEBM?key=abc"), [true, false]);
  assert.deepEqual(media("", "https://cdn.example/photo.jpg?next=clip.mp4"), [false, false]);
  assert.deepEqual(media('<iframe src="https://www.instagram.com/reel/123/embed/"></iframe>'), [true, false]);
  assert.deepEqual(media(`<div onclick="javascript:comment_mp4_expand('id', 'https://cdn.example/a.mp4#t=0.05')"></div>`), [true, false]);
  assert.deepEqual(media('<video src="https://test.example/a.mp4">', "https://youtu.be/abc"), [true, true]);
});

test("media labels replace stale guesses, preserve topics and allow either or both media", () => {
  const labels = ["유머", "video", "동영상", "유튜브"];
  assert.deepEqual(displayCategories(labels, { hasVideo: false, hasYouTube: false }), ["유머"]);
  assert.deepEqual(displayCategories(labels, { hasVideo: false, hasYouTube: true }), ["유머", "유튜브"]);
  assert.deepEqual(displayCategories(labels, { hasVideo: true, hasYouTube: true }), ["유머", "동영상", "유튜브"]);
});
