import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getHomeReaderHref, getHomeReaderHttpUrl, getHomeReaderImageUrl } from '../home-reader';
import { makeFixturePosts } from '../testing/feed-fixture';

const [post] = makeFixturePosts('normal', 1);

test('Home sends readable feed posts to the static reader and source-only posts to their original', () => {
  const href = `/read/?post=${post.id}`;
  const empty = { ...post, content: '\u200b  ', thumbnail: '/placeholder.svg?v=1' };

  assert.equal(getHomeReaderHref(post), href);
  assert.equal(getHomeReaderHref(empty), null);
  assert.equal(getHomeReaderHref({ ...empty, thumbnail: '/photos/article.jpg' }), href);
  assert.equal(getHomeReaderHref({ ...empty, thumbnail: '/photos/player.jpg', hoverPlayerKind: 'youtube' }), null);
  assert.equal(getHomeReaderHref({ ...empty, hoverPlayerKind: 'mp4', hoverPlayerUrl: 'https://example.test/clip.mp4' }), href);
  assert.equal(getHomeReaderHref({ ...post, id: '../manifest' }), null);
  assert.equal(getHomeReaderHref({ ...empty, readerAvailable: true }), href);
  assert.equal(getHomeReaderHref({ ...empty, readerAvailable: true, id: '../manifest' }), null);
  assert.equal(getHomeReaderHref({ ...post, readerAvailable: false }), null);
});

test('reader links reject executable, protocol-relative and credential-bearing URLs', () => {
  for (const value of ['javascript:alert(1)', '//example.test/article', 'https://name@example.test/article']) {
    assert.equal(getHomeReaderHttpUrl(value), null);
    assert.equal(getHomeReaderImageUrl(value), null);
  }
  assert.equal(getHomeReaderImageUrl('/\\example.test/image.jpg'), null);
  assert.equal(getHomeReaderHttpUrl('https://example.test/article'), 'https://example.test/article');
  assert.equal(getHomeReaderImageUrl('/photos/article.jpg'), '/photos/article.jpg');
});
