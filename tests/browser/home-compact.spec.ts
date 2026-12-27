import MiniSearch from 'minisearch';
import { expect, test, type Page } from 'playwright/test';
import { FIXTURE_GENERATED_AT, FIXTURE_PAGE_SIZE, makeFixturePosts } from '../../lib/testing/feed-fixture';

const compactFeedPath = '/test-feed?compact=1';
const compactIssuesPath = `${compactFeedPath}&issues=1`;
const initialReactionExplanation = '여러 커뮤니티에서 같은 주제가 보였고, 아직 한 곳에서만 반응 증가가 확인됐어요.';

function compactCard(page: Page, position: number) {
  return page.getByTestId('feed').locator(`#post-fixture-normal-${String(position).padStart(3, '0')} > a`);
}

// Each test edits its own response before navigating to the feed.
async function mockSecondPage(page: Page) {
  const posts = makeFixturePosts('normal').slice(FIXTURE_PAGE_SIZE, 2 * FIXTURE_PAGE_SIZE);
  await page.route(/\/api\/test-feed\/normal\/page-2\.json\/?$/, route =>
    route.fulfill({ json: { generatedAt: FIXTURE_GENERATED_AT, page: 2, posts } }));
  return posts;
}

const readerBody = '모봄 읽기 화면에서 바로 확인할 수 있는 검증용 본문입니다.';
const readerPhoto = '/test-reader-photo.svg';

function readerFixture(position: number, withPhoto = false) {
  const post = makeFixturePosts('normal')[position - 1];
  return {
    ...post,
    site: 'fixture',
    siteName: '검증',
    content: readerBody,
    embeds: [],
    images: withPhoto ? [{ url: readerPhoto, alt: '읽기 화면의 사진', width: 480, height: 320 }] : [],
  };
}

test('compact home cards keep the source and time after a clamped title at narrow widths', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.route('**/test-feed-thumbnail.png', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#865baf"/></svg>',
  }));
  await page.goto(compactFeedPath);

  const first = compactCard(page, 1);
  const second = compactCard(page, 2);
  const firstRow = page.getByTestId('feed').locator('[data-virtual-feed] [data-index]').first();
  await expect(firstRow.locator('.post-anchor')).toHaveCount(1);
  await expect(first.getByText('첫째', { exact: true })).toBeInViewport();
  await expect(first).toHaveAccessibleName(/첫 커뮤니티/);
  await expect(first.locator('time')).toBeInViewport();
  await expect(first.locator('img')).toHaveCount(0);
  const thumbnail = second.locator('img');
  await expect(thumbnail).toBeVisible();
  await expect.poll(() => thumbnail.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(80);
  await expect(thumbnail).toHaveCSS('width', '80px');
  await expect(thumbnail).toHaveCSS('height', '60px');
  await expect(thumbnail).toHaveCSS('filter', 'none');

  const title = first.locator('.post-title');
  await expect(title).toHaveCSS('-webkit-line-clamp', '2');
  await expect.poll(() => title.evaluate((heading) => {
    const lineHeight = Number.parseFloat(getComputedStyle(heading).lineHeight);
    return heading.scrollHeight > heading.clientHeight && Math.abs(heading.clientHeight - lineHeight * 2) <= 1;
  })).toBe(true);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  for (const width of [820, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(firstRow.locator('.post-anchor')).toHaveCount(2);
    await expect(first.getByText('첫째', { exact: true })).toBeInViewport();
    await expect(first.locator('time')).toBeInViewport();
  }
  await expect(thumbnail).toHaveCSS('width', '88px');
  await expect(thumbnail).toHaveCSS('height', '64px');
});

test('unmeasured compact rows match the photo row at both thumbnail sizes', async ({ page }) => {
  await page.route('**/test-feed-thumbnail.png', route => route.fulfill({ path: 'public/placeholder.jpg' }));
  await page.setViewportSize({ width: 1440, height: 440 });
  await page.goto(compactFeedPath);
  const feed = page.getByTestId('feed').locator('[data-virtual-feed]');
  await expect(feed).toHaveAttribute('data-layout-ready', 'true');
  for (const width of [1440, 390, 1440]) {
    await page.setViewportSize({ width, height: 440 });
    await expect(compactCard(page, 2).locator('img')).toHaveCSS('height', width === 1440 ? '64px' : '60px');
    await expect.poll(() => feed.evaluate((root, count) => {
      const rows = root.querySelectorAll<HTMLElement>('[data-index]');
      const last = rows[rows.length - 1];
      const photo = root.querySelector('[data-compact-post-media]')?.closest('[data-index]');
      if (!last || !photo) return Infinity;
      const cols = rows[0].querySelectorAll('.post-anchor').length;
      const remaining = count / cols - Number(last.dataset.index) - 1;
      if (remaining < 1) return Infinity;
      const bounds = Array.from(rows, row => row.getBoundingClientRect());
      const tail = last.parentElement!.getBoundingClientRect().bottom - bounds[bounds.length - 1].bottom;
      const seams = bounds.slice(1).map((row, i) => Math.abs(row.top - bounds[i].bottom));
      return Math.max(...seams, Math.abs(tail - remaining * photo.getBoundingClientRect().height));
    }, FIXTURE_PAGE_SIZE)).toBeLessThanOrEqual(1);
  }
});

for (const outcome of ['success', 'failure', 'reduced motion'] as const) {
  test(`a delayed compact thumbnail keeps the next row in place on ${outcome}`, async ({ page }) => {
    const failed = outcome === 'failure';
    const reduced = outcome === 'reduced motion';
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
    const { promise: ready, resolve: release } = Promise.withResolvers<void>();
    let requests = 0;
    await page.route('**/test-feed-thumbnail.png', async route => {
      requests++;
      await ready;
      await route.fulfill(failed ? { status: 404 } : { path: 'public/placeholder.jpg' });
    });

    const slot = compactCard(page, 2).locator('[data-compact-post-media]');
    const image = slot.locator('img');
    const next = compactCard(page, 3);
    const positions = () => Promise.all([slot.boundingBox(), next.boundingBox()]);
    try {
      await page.goto(compactFeedPath, { waitUntil: 'domcontentloaded' });
      await expect(image).toHaveCSS('opacity', '0');
      await expect(slot).toHaveCSS('width', '80px');
      await expect(slot).toHaveCSS('height', '60px');
      await expect(next).toBeInViewport();
      const before = await positions();

      release();
      await expect(image).toHaveJSProperty('complete', true);
      expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth > 0)).toBe(!failed);
      await expect(image).toHaveCSS('opacity', failed ? '0' : '1');
      if (reduced) await expect(image).toHaveCSS('transition-duration', '0s');
      if (outcome === 'success') {
        await expect(image).toHaveCSS('transition-property', 'opacity');
        await expect(image).not.toHaveCSS('transition-duration', '0s');
      }
      await expect.poll(positions).toEqual(before);
      if (failed) {
        await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        await expect(slot).toHaveCount(0);
        await page.evaluate(() => scrollTo(0, 0));
        await expect(slot).toBeInViewport();
        await expect(image).not.toHaveAttribute('src');
        expect(requests).toBe(1);
      }
    } finally {
      release();
    }
  });
}

test('a recycled thumbnail does not replay the fade even if the browser cache takes time', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { promise: ready, resolve: release } = Promise.withResolvers<void>();
  let requests = 0;
  await page.route('**/test-feed-thumbnail.png', async route => {
    if (++requests > 1) await ready;
    await route.fulfill({
      contentType: 'image/svg+xml',
      headers: { 'cache-control': 'no-store' },
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="green"/></svg>',
    });
  });
  const image = compactCard(page, 2).locator('[data-compact-post-media] img');
  try {
    await page.goto(compactFeedPath);
    await expect(image).toHaveJSProperty('naturalWidth', 160);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(image).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(image).toBeInViewport();
    await expect(image).toHaveCSS('opacity', '1');
    release();
    await expect(image).toHaveJSProperty('naturalWidth', 160);
    await expect(image).not.toHaveAttribute('data-thumbnail');
    await expect(image).toHaveCSS('transition-duration', '0s');
  } finally {
    release();
  }
});

test('a large original begins appearing during motion and stays visible on return', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { promise: ready, resolve: release } = Promise.withResolvers<void>();
  await page.route('**/test-feed-thumbnail.png', async route => {
    await ready;
    await route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="8000"><rect width="1000" height="8000" fill="green"/></svg>',
    });
  });
  const image = compactCard(page, 2).locator('img');
  try {
    await page.goto(`${compactFeedPath}&top=360`, { waitUntil: 'domcontentloaded' });
    await expect(image).toHaveAttribute('data-thumbnail', 'waiting');
    await image.evaluate(img => {
      img.addEventListener('load', () => {
        let frames = 0;
        function move() {
          window.scrollBy(0, 42);
          if (frames === 2) img.setAttribute('data-during-scroll', img.getAttribute('data-thumbnail') ?? '');
          if (++frames < 6) requestAnimationFrame(move);
        }
        requestAnimationFrame(move);
      }, { once: true });
    });
    release();
    await expect(image).toHaveAttribute('data-during-scroll', 'loaded');
    await expect(image).toBeInViewport();
    await expect(image).toHaveCSS('opacity', '1');
    await expect(image).toHaveCSS('object-position', '50% 0%');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(image).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(image).toHaveJSProperty('naturalWidth', 1000);
    await expect(image).not.toHaveAttribute('data-thumbnail');
    await expect(image).toHaveCSS('opacity', '1');
  } finally {
    release();
  }
});

test('virtual previews paint once, survive reversal and fall back on CORS failure', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const photo = 'https://img-cdn.theqoo.net/fixture.jpg';
  const blocked = 'https://s3.damoang.net/data/editor/2612/fixture.jpeg';
  const posts = await mockSecondPage(page);
  posts[0].thumbnail = photo;
  posts[1].thumbnail = blocked;
  posts[2].thumbnail = photo;
  const requests: string[] = [];
  await page.route(photo, route => {
    requests.push(route.request().resourceType());
    expect(route.request().headers().referer).toBeUndefined();
    return route.fulfill({ path: 'public/placeholder.jpg', headers: { 'access-control-allow-origin': '*' } });
  });
  await page.route(blocked, route => route.request().resourceType() === 'fetch'
    ? route.abort('accessdenied')
    : route.fulfill({ path: 'public/placeholder.jpg' }));
  await page.goto(`${compactFeedPath}&paging=1&page=2`);
  const tile = compactCard(page, FIXTURE_PAGE_SIZE + 1).locator('canvas');
  const fallback = compactCard(page, FIXTURE_PAGE_SIZE + 2).locator('img');
  const secondTile = compactCard(page, FIXTURE_PAGE_SIZE + 3).locator('canvas');
  const painted = () => tile.evaluate((el: HTMLCanvasElement) => el.getContext('2d')!.getImageData(88, 64, 1, 1).data[3]);
  await expect.poll(painted).toBe(255);
  await expect(tile).toHaveCSS('opacity', '1');
  await expect(secondTile).toHaveCSS('opacity', '1');
  expect(await secondTile.evaluate((el: HTMLCanvasElement) => el.getContext('2d')!.getImageData(88, 64, 1, 1).data[3])).toBe(255);
  await expect(fallback).toHaveAttribute('src', blocked);
  await expect.poll(() => fallback.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  const y = await page.evaluate(() => scrollY);
  await page.evaluate(() => scrollTo(0, 0));
  await expect(tile).toHaveCount(0);
  await page.evaluate(top => scrollTo(0, top), y);
  await expect.poll(painted).toBe(255);
  await expect(tile).not.toHaveAttribute('data-thumbnail');
  expect(requests).toEqual(['fetch']);
});

test('large Damoang WebP shrinks before canvas drawing while PNG paths use the browser image', async ({ page }) => {
  const jpg = 'https://s3.damoang.net/data/editor/2612/fixture.jpg';
  const png = 'https://s3.damoang.net/data/editor/2612/fixture.png';
  const posts = await mockSecondPage(page);
  const thumbnailMeta = { width: 1968, height: 1890, bytes: 84462, mime: 'image/webp', animated: false };
  posts[0] = { ...posts[0], thumbnail: jpg, thumbnailMeta };
  posts[1] = { ...posts[1], thumbnail: png, thumbnailMeta };
  const webp = await page.evaluate(({ width, height }) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')!.fillRect(0, 0, width, height);
    return canvas.toDataURL('image/webp').split(',')[1];
  }, thumbnailMeta);
  const requests: string[] = [];
  await page.route(url => url.href === jpg || url.href === png, route => {
    const request = route.request();
    requests.push(request.resourceType());
    expect(request.headers().referer).toBeUndefined();
    expect(request.headers().accept).toContain('image/webp');
    expect(request.resourceType()).toBe(request.url() === jpg ? 'fetch' : 'image');
    return route.fulfill({ body: Buffer.from(webp, 'base64'), contentType: 'image/webp', headers: { 'access-control-allow-origin': '*' } });
  });
  await page.addInitScript(() => {
    const context = CanvasRenderingContext2D.prototype;
    context.drawImage = new Proxy(context.drawImage, {
      apply(draw, target: CanvasRenderingContext2D, args) {
        if (args[0] instanceof ImageBitmap) target.canvas.dataset.bitmapWidth = String(args[0].width);
        return Reflect.apply(draw, target, args);
      },
    });
  });
  await page.goto(`${compactFeedPath}&paging=1&page=2`);
  const tile = compactCard(page, FIXTURE_PAGE_SIZE + 1).locator('canvas');
  await expect(tile).toHaveAttribute('data-bitmap-width', '176');
  await expect(tile).toHaveCSS('opacity', '1');
  await expect(compactCard(page, FIXTURE_PAGE_SIZE + 2).locator('img')).toHaveJSProperty('naturalWidth', thumbnailMeta.width);
  expect(requests.sort()).toEqual(['fetch', 'image']);
});

test('heavy PNG and Dogdrip originals bypass canvas while a prepared WebP survives reversal', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const photo = 'https://www.dogdrip.net/dvs/d/26/12/20/0123456789abcdef0123456789abcdef.jpg';
  const blocked = 'https://btcdn.etoland.co.kr/static/media/freebbs/2026/1220/file.jpg';
  const png = 'https://file1.bobaedream.co.kr/humor/2026/12/20/11/abc_123.png';
  const webp = 'https://i.aagag.com/o/sample.webp';
  const posts = await mockSecondPage(page);
  posts[0].thumbnail = photo;
  posts[1].thumbnail = blocked;
  posts[2].thumbnail = png;
  posts[3].thumbnail = webp;
  const requests: string[] = [];
  for (const url of [photo, blocked, png, webp]) {
    await page.route(url, route => {
      requests.push(route.request().url());
      expect(route.request().headers().referer).toBeUndefined();
      expect(route.request().resourceType()).toBe('image');
      return route.fulfill(url === blocked ? { status: 403 } : { path: 'public/placeholder.jpg' });
    });
  }
  await page.goto(`${compactFeedPath}&paging=1&page=2`);
  const card = compactCard(page, FIXTURE_PAGE_SIZE + 1);
  const tile = card.locator('img');
  const failed = compactCard(page, FIXTURE_PAGE_SIZE + 2).locator('[data-thumbnail=failed]');
  const canvas = compactCard(page, FIXTURE_PAGE_SIZE + 4).locator('canvas');
  await expect(compactCard(page, FIXTURE_PAGE_SIZE + 3).locator('img')).toHaveAttribute('src', png);
  await expect(canvas).toHaveCSS('opacity', '1');
  await expect(card.locator('canvas')).toHaveCount(0);
  await expect(tile).toHaveAttribute('src', photo);
  await expect(tile).toHaveCSS('opacity', '1');
  await expect(failed).toHaveCount(1);
  expect(requests.slice().sort()).toEqual([photo, blocked, png, webp].sort());
  const y = await page.evaluate(() => scrollY);
  await page.evaluate(() => scrollTo(0, 0));
  await expect(tile).toHaveCount(0);
  await page.evaluate(top => scrollTo(0, top), y);
  await expect(tile).toBeInViewport();
  await expect(tile).not.toHaveAttribute('data-thumbnail');
  await expect(failed).toHaveCount(1);
  expect(requests.filter(url => url === blocked)).toHaveLength(1);
  await expect(canvas).toBeInViewport();
  await expect(canvas).not.toHaveAttribute('data-thumbnail');
  expect(requests.filter(url => url === webp)).toHaveLength(1);
});

test('the compact list only requests the small rendition and retries a missing one once', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const host = 'https://i1.ruliweb.com';
  const original = (id: string) => `${host}/img/26/01/02/${id}.webp`;
  const small = (id: string) => `${host}/thumb/26/01/02/${id}.webp`;
  const posts = await mockSecondPage(page);
  posts[0].thumbnail = original('abc1');
  posts[1].thumbnail = original('abc2');
  posts[2].thumbnail = original('abc3');
  const requests: string[] = [];
  await page.route(`${host}/**`, route => {
    const url = route.request().url();
    requests.push(url);
    expect(route.request().headers().referer).toBeUndefined();
    if (url === small('abc1')) return route.fulfill({ path: 'public/placeholder.jpg' });
    if (url === original('abc2')) return route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="6000"><rect width="600" height="200" fill="green"/></svg>',
    });
    return route.fulfill({ status: 404 });
  });
  await page.goto(`${compactFeedPath}&paging=1&page=2`);
  const photo = (id: number) => compactCard(page, FIXTURE_PAGE_SIZE + id).locator('img');
  await expect(photo(1)).toHaveAttribute('src', small('abc1'));
  await expect(photo(1)).toHaveJSProperty('complete', true);
  await expect(photo(2)).toHaveAttribute('src', original('abc2'));
  await expect(photo(2)).toHaveCSS('object-position', '50% 0%');
  await expect(photo(2)).toHaveCSS('opacity', '1');
  await expect(photo(3)).toHaveAttribute('data-thumbnail', 'failed');
  expect(requests.sort()).toEqual([small('abc1'), small('abc2'), small('abc3'), original('abc2'), original('abc3')].sort());

  const y = await page.evaluate(() => window.scrollY);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(photo(1)).toHaveCount(0);
  await page.evaluate(top => window.scrollTo(0, top), y);
  await expect(photo(2)).toHaveAttribute('src', original('abc2'));
  await expect(photo(2)).toHaveCSS('object-position', '50% 0%');
  await expect(photo(3)).not.toHaveAttribute('src');
  expect(requests.filter(url => url === small('abc2'))).toHaveLength(1);
  expect(requests.filter(url => url.endsWith('abc3.webp'))).toHaveLength(2);
});

test('compact paging overlaps a slow page without reordering or requesting either page twice', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 880 });
  const base = '/api/test-feed/normal';
  const ids = makeFixturePosts('normal').map(post => post.id);
  const requests: number[] = [];
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  await page.addInitScript(() => {
    Object.defineProperty(indexedDB, 'open', { value: () => { throw new Error('storage denied'); } });
  });
  await page.route(/\/api\/test-feed\/normal\/page-[23]\.json\/?$/, async route => {
    const number = route.request().url().includes('page-2') ? 2 : 3;
    requests.push(number);
    if (number === 2) await blocked;
    await route.continue();
  });
  const readIds = () => page.evaluate(key => window.__FEED_NAV__?.get(key)?.getIds(), base);
  try {
    await page.goto(`${compactFeedPath}&paging=1&top=3000`, { waitUntil: 'domcontentloaded' });
    await expect.poll(readIds).toEqual(ids.slice(0, FIXTURE_PAGE_SIZE));
    await expect.poll(() => requests).toEqual([2]);
    await expect(page.locator('[data-virtual-feed]')).toHaveAttribute('data-layout-ready', 'true');
    const third = page.waitForResponse(response => response.url().includes(base + '/page-3.json'));
    // The first wheel input is still in the sections above the virtual list.
    await page.mouse.wheel(0, 420);
    await (await third).finished();
    await expect(compactCard(page, 1)).not.toBeInViewport();
    expect(await readIds()).toEqual(ids.slice(0, FIXTURE_PAGE_SIZE));
    release();
    await expect.poll(readIds).toEqual(ids);
    expect(requests).toEqual([2, 3]);
  } finally {
    release();
  }
});

test.describe('deferred home thumbnails', () => {
  const article = 'https://www.dogdrip.net/740549193';
  const original = 'https://www.dogdrip.net/dvs/d/26/12/20/0123456789abcdef0123456789abcdef.jpg';
  const cover = 'https://www.dogdrip.net/files/thumbnails/193/549/740/100x100.crop.jpg?t=1797746054';
  const large = 'https://img-cdn.theqoo.net/screenshot.jpg';
  const animated = 'https://file1.bobaedream.co.kr/humor/2026/12/20/11/animation_123.webp';
  const gif = 'https://s3.damoang.net/data/editor/2612/animation.gif?t=123';
  const small = 'https://example.invalid/small.jpg';
  const slot = (page: Page, position: number) =>
    compactCard(page, FIXTURE_PAGE_SIZE + position).locator('[data-deferred-thumbnail]');

  test('a matched issue cover keeps the original link and does not download its duplicate on hover', async ({ page }) => {
    const posts = await mockSecondPage(page);
    const copy = 'https://img-cdn.theqoo.net/copy.jpg';
    const peer = { ...posts[0], id: 'other', communityId: 'theqoo', thumbnail: copy };
    posts[0] = { ...posts[0], url: article, thumbnail: original, issueCoverId: peer.id, alternatives: [peer],
      thumbnailMeta: { bytes: 1_957_721, height: 1985, width: 1024, mime: 'image/jpeg', animated: false } };
    const tall = 'https://cdn.instiz.net/file3/test/photo';
    posts[1] = { ...posts[1], thumbnail: tall,
      thumbnailMeta: { bytes: 757283, height: 4722, width: 1636, mime: 'image/jpeg', animated: false } };
    const requests: string[] = [];
    await page.route(url => [copy, original, tall].includes(url.href), route => {
      requests.push(route.request().url());
      expect(route.request().headers().referer).toBeUndefined();
      return route.fulfill({ path: 'public/placeholder.jpg' });
    });
    await page.goto(`${compactFeedPath}&home=1&paging=1&page=2`);
    const card = page.getByTestId('feed').locator('#post-' + posts[0].id);
    const image = card.locator('[data-compact-post-media] img');
    await expect(image).toHaveAttribute('src', copy);
    await expect(image).toHaveCSS('opacity', '1');
    await expect(card.locator('[data-compact-post-media] a')).toHaveAttribute('href', article);
    const tile = compactCard(page, FIXTURE_PAGE_SIZE + 2).locator('canvas');
    await expect(tile).toHaveCSS('opacity', '1');
    await expect(tile).toHaveJSProperty('width', 176);
    await image.hover();
    await page.waitForTimeout(800);
    expect(requests.sort()).toEqual([copy, tall].sort());
  });

  async function openFeed(page: Page, missingCover = false) {
    const posts = await mockSecondPage(page);
    posts[0] = {
      ...posts[0], url: article, communityId: 'dogdrip', community: 'dogdrip', thumbnail: original,
      thumbnailMeta: { bytes: 2_000_000, listUrl: cover, listBytes: 3_000, listAnimated: false },
    };
    // The first two direct URLs would normally enter the canvas preparation path.
    posts[1] = { ...posts[1], thumbnail: large, thumbnailMeta: { bytes: 1_000_000 } };
    posts[2] = { ...posts[2], thumbnail: animated, thumbnailMeta: { bytes: 20_000, animated: true } };
    posts[3].thumbnail = gif;
    posts[4] = { ...posts[4], thumbnail: small, thumbnailMeta: { bytes: 999_999 } };
    const requests: string[] = [];
    await page.route(url => [cover, original, large, animated, gif, small].includes(url.href), route => {
      const url = route.request().url();
      requests.push(url);
      expect(route.request().headers().referer).toBeUndefined();
      return route.fulfill(missingCover && url === cover ? { status: 404 } : { path: 'public/placeholder.jpg' });
    });
    await page.route(article, route => route.fulfill({ contentType: 'text/html', body: '<h1>Original article</h1>' }));
    await page.goto(`${compactFeedPath}&home=1&paging=1&page=2`);
    await expect(compactCard(page, FIXTURE_PAGE_SIZE + 5).locator('img')).toHaveAttribute('src', small);
    await expect.poll(() => requests.slice().sort()).toEqual([cover, small].sort());
    return requests;
  }

  test('a brief pass skips originals, a deliberate hover plays the preview and leaving restores the official cover', async ({ page, context }) => {
    const requests = await openFeed(page);
    const first = slot(page, 1);
    const poster = first.locator(`img[src="${cover}"]`);
    const full = first.locator(`img[src="${original}"]`);
    await expect(poster).toHaveCSS('opacity', '1');
    const height = await first.evaluate(el => el.getBoundingClientRect().height);
    await slot(page, 2).hover();
    await page.mouse.move(8, 8);
    await first.hover();
    await expect(full).toHaveJSProperty('complete', true);
    await expect(full).toHaveCSS('opacity', '1');
    await expect(first).toHaveCSS('height', `${height}px`);
    expect(requests.slice(2)).toEqual([original]);
    await page.mouse.move(8, 8);
    await expect(full).toHaveCount(0);
    await expect(poster).toHaveCSS('opacity', '1');
    await expect(first).toHaveCSS('height', `${height}px`);
    await first.click();
    await expect(page).toHaveURL(article);
    expect(context.pages()).toHaveLength(1);
  });

  test('missing covers stay deferred across virtual remounts and only the hovered original loads', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const requests = await openFeed(page, true);
    const first = slot(page, 1);
    await expect(first).toBeInViewport();
    await expect(first.locator('svg')).toHaveCount(0);
    await expect(first.locator('img')).toHaveCount(0);
    await expect(first.locator('..')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const y = await page.evaluate(() => scrollY);
    await page.evaluate(() => scrollTo(0, 0));
    await expect(first).toHaveCount(0);
    await page.evaluate(top => scrollTo(0, top), y);
    await expect(first).toBeInViewport();
    const originals: string[] = [];
    for (const [position, url] of [[3, animated], [4, gif], [2, large], [1, original]] as const) {
      const target = slot(page, position);
      // Intent starts with a real pointer move over a stationary row.
      await page.mouse.move(8, 8);
      await target.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await target.hover();
      const image = target.locator(`img[src="${url}"]`);
      await expect(image).toHaveJSProperty('complete', true);
      await expect(image).toHaveCSS('opacity', '1');
      originals.push(url);
      expect(requests.filter(src => src !== small && src !== cover)).toEqual(originals);
    }
  });

  for (const saveData of [false, true]) {
    test(`a settled card can recover a missing cover with a cropped still, saveData=${saveData}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      if (saveData) {
        await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } }));
      }
      const posts = await mockSecondPage(page);
      const meta = { bytes: 1_461_483, width: 800, height: 18_438, animated: false, mime: 'image/jpeg' };
      posts[0] = { ...posts[0], communityId: 'dogdrip', community: 'dogdrip', url: article, thumbnail: original,
        thumbnailMeta: { ...meta, listUrl: cover, listBytes: 3000, listAnimated: false } };
      posts[1] = { ...posts[1], thumbnail: large, thumbnailMeta: { ...meta, bytes: 4_024_986 } };
      await page.route(cover, route => route.fulfill({ status: 404 }));
      const requests: string[] = [];
      await page.route(url => [original, large].includes(url.href), route => {
        requests.push(route.request().url());
        expect(route.request().headers().referer).toBeUndefined();
        return route.fulfill({ path: 'public/placeholder.jpg' });
      });
      await page.goto(`${compactFeedPath}&home=1&paging=1&page=2`);
      const first = slot(page, 1);
      await expect(first).toBeInViewport();
      const tile = first.locator('canvas');
      await expect(tile).toHaveCount(1);
      const y = await page.evaluate(() => scrollY);
      const height = await first.evaluate(el => el.getBoundingClientRect().height);
      await page.evaluate(() => scrollTo(0, 0));
      await expect(first).toHaveCount(0);
      await page.waitForTimeout(760);
      expect(requests).toEqual([]);
      await page.evaluate(top => scrollTo(0, top), y);
      await expect(first).toBeInViewport();
      if (saveData) {
        await page.waitForTimeout(900);
        expect(requests).toEqual([]);
        await first.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await page.mouse.move(4, 4);
        await first.hover();
        await expect(first.locator('img')).toHaveCSS('opacity', '1');
      } else {
        await expect(tile).toHaveCSS('opacity', '1');
        await expect(tile).toHaveJSProperty('width', 176);
        await expect(first).toHaveCSS('height', `${height}px`);
        await first.hover();
        await page.waitForTimeout(350);
        await page.mouse.move(4, 4);
        await page.evaluate(() => scrollTo(0, 0));
        await expect(first).toHaveCount(0);
        await page.evaluate(top => scrollTo(0, top), y);
        await expect(tile).not.toHaveAttribute('data-thumbnail');
        await expect(tile).toHaveCSS('opacity', '1');
      }
      expect(requests).toEqual([original]);
    });
  }

  test('a complete first frame can paint without downloading the animation and an ignored range stays hidden', async ({ page }) => {
    const clip = 'https://s3.damoang.net/data/editor/2612/clip.gif';
    const ignored = clip.replace('clip.gif', 'ignored.gif');
    const posts = await mockSecondPage(page);
    const meta = { bytes: 7_800_976, width: 999, height: 919, animated: true, mime: 'image/gif' };
    posts[0] = { ...posts[0], thumbnail: clip, thumbnailMeta: meta };
    posts[1] = { ...posts[1], thumbnail: ignored, thumbnailMeta: meta };
    const requests: string[] = [];
    const prefix = Buffer.alloc(65536);
    Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64').copy(prefix);
    await page.route(url => [clip, ignored].includes(url.href), route => {
      const { range, referer } = route.request().headers();
      expect(referer).toBeUndefined();
      requests.push(range ?? 'full');
      const partial = !!range && route.request().url() === clip;
      return route.fulfill({ status: partial ? 206 : 200, contentType: 'image/gif',
        headers: { 'access-control-allow-origin': '*', ...(partial ? { 'content-range': 'bytes 0-65535/7800976' } : {}) },
        body: prefix });
    });
    await page.goto(`${compactFeedPath}&home=1&paging=1&page=2`);
    const first = slot(page, 1);
    await expect(first.locator('canvas')).toHaveCSS('opacity', '1');
    await expect(slot(page, 2).locator('canvas, img, svg')).toHaveCount(0);
    expect(requests).toEqual(['bytes=0-65535', 'bytes=0-65535']);
    await first.hover();
    await expect(first.locator('img')).toHaveCSS('opacity', '1');
    await page.mouse.move(4, 4);
    await expect(first.locator('img')).toHaveCount(0);
    await expect(first.locator('canvas')).toHaveCSS('opacity', '1');
    expect(requests).toEqual(['bytes=0-65535', 'bytes=0-65535', 'full']);
  });

  test.describe('touch', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test('one tap on a deferred thumbnail still follows the original article', async ({ page, context }) => {
      const requests = await openFeed(page);
      await expect(slot(page, 2)).toBeHidden();
      await expect(slot(page, 1)).toBeVisible();
      await slot(page, 1).tap();
      await expect(page).toHaveURL(article);
      expect(requests).not.toContain(original);
      expect(context.pages()).toHaveLength(1);
    });
  });
});

test('an initial reaction fits inside the compact issue card without shifting it down', async ({ page }) => {
  await page.setViewportSize({ width: 1112, height: 856 });
  await page.goto(compactIssuesPath);

  const section = page.getByRole('region', { name: '오늘의 이슈' });
  const cards = section.locator('[data-compact-post-card]');
  const measured = cards.nth(0);
  const initial = cards.nth(1);
  const label = initial.getByRole('button', { name: '초기 반응' });
  await expect(label).toBeVisible();
  await expect(initial.getByRole('link')).toHaveAccessibleDescription(initialReactionExplanation);
  await expect(measured.getByText('초기 반응', { exact: true })).toHaveCount(0);

  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toHaveCount(0);
  await label.hover();
  await expect(tooltip).toHaveText(initialReactionExplanation);
  await expect.poll(async () => {
    const [left, right] = await Promise.all([measured.boundingBox(), initial.boundingBox()]);
    return Boolean(left && right && right.x > left.x && right.y === left.y && right.height === left.height);
  }).toBe(true);
  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);

  await page.setViewportSize({ width: 320, height: 844 });
  await expect(initial.locator('img')).toBeVisible();
  const media = initial.locator('[data-compact-post-media]');
  await media.scrollIntoViewIfNeeded();
  const mediaHref = await media.evaluate(el => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return document.elementFromPoint(left + width / 2, top + height / 2)?.closest('a')?.getAttribute('href');
  });
  expect(mediaHref).toBe(await initial.getByRole('link').getAttribute('href'));
  await expect(label).toBeInViewport();
  await expect(initial.locator('strong')).toBeInViewport();
  await expect(initial.locator('time')).toBeInViewport();
  await expect(initial.getByText(/^댓글 /)).toBeInViewport();
  await expect.poll(() => initial.locator('p').evaluate(metadata => metadata.scrollWidth <= metadata.clientWidth)).toBe(true);
});

test('compact issue cards reveal every bundled member and switch representatives without changing issue order', async ({ page, context }) => {
  const detail = {
    ...makeFixturePosts('issues', 5)[4],
    title: '네 번째로 표시되는 관련 글',
    site: 'damoang',
    siteName: '둘째 커뮤니티',
    content: readerBody,
  };
  const requestedDetails: string[] = [];
  const articlePath = `/data/posts/v1/${detail.id}.json`;
  await page.route('**/community-icons/etoland.ico', route => route.fulfill({ status: 404 }));
  await page.route('**/data/posts/v1/*.json', route => {
    const path = new URL(route.request().url()).pathname;
    requestedDetails.push(path);
    return path === articlePath ? route.fulfill({ json: detail }) : route.fulfill({ status: 404 });
  });
  await page.goto(compactIssuesPath);

  const section = page.getByRole('region', { name: '오늘의 이슈' });
  const trigger = section.getByRole('button', { name: /^관련 글/ });
  const dialog = page.getByRole('dialog', { name: '관련 글' });
  const finalLink = dialog.getByRole('link', { name: new RegExp(detail.title) });
  await expect(section.getByRole('heading', { level: 3 })).toHaveText(['이슈 대표 글', '다음 순위 이슈', '제외한 커뮤니티에만 있는 이슈']);
  await expect(trigger).toHaveAccessibleName('관련 글 32개');
  const failedIcon = page.waitForResponse('**/community-icons/etoland.ico');
  await trigger.hover();
  await finalLink.hover();
  await expect(dialog.getByRole('link')).toHaveCount(32);
  const missingIconLink = dialog.getByRole('link', { name: /셋째 커뮤니티의 관련 글/ });
  await expect(missingIconLink).toBeVisible();
  await expect(finalLink.locator('img')).toHaveAttribute('src', '/community-icons/damoang.ico');
  expect((await failedIcon).status()).toBe(404);
  await expect(missingIconLink.getByText('셋', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('link', { name: /첫 커뮤니티의 관련 글/ }).getByText('첫', { exact: true })).toBeVisible();
  await expect(finalLink).toHaveAccessibleName(`둘째 커뮤니티 ${detail.title}`);
  const oldestLink = dialog.getByRole('link').last();
  await expect(oldestLink).toHaveAccessibleName(/첫 커뮤니티의 이전 관련 글 28$/);
  await oldestLink.scrollIntoViewIfNeeded();
  await expect(oldestLink).toBeInViewport();
  await expect(page).toHaveURL(/\/test-feed\/?\?compact=1&issues=1$/);
  expect(requestedDetails).toEqual([]);

  const picker = page.getByRole('button', { name: /^커뮤니티 선택,/ });
  await picker.hover();
  await expect(dialog).toBeHidden();
  await picker.click();
  await page.getByRole('button', { name: '첫 커뮤니티', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(picker).toBeFocused();
  await expect(section.getByRole('heading', { level: 3 })).toHaveText(['둘째 커뮤니티의 대체 대표 글', '다음 순위 이슈']);
  await expect(section.getByRole('link', { name: /둘째 커뮤니티의 대체 대표 글/ })).toHaveAttribute('href', '/read/?post=fixture-issues-003');
  await expect(trigger).toHaveAccessibleName('관련 글 2개');

  await page.setViewportSize({ width: 390, height: 844 });
  await trigger.press('Enter');
  await expect(dialog.getByRole('link')).toHaveCount(2);
  await expect(dialog.getByText('첫 커뮤니티', { exact: true })).toHaveCount(0);
  expect(requestedDetails).toEqual([]);
  await finalLink.click();
  await expect(page).toHaveURL(/\/read\/\?post=fixture-issues-005(?:&visit=[^#]+)?$/);
  await expect(page.getByRole('heading', { name: detail.title, level: 1 })).toBeVisible();
  expect(requestedDetails).toEqual([articlePath]);
  expect(context.pages()).toHaveLength(1);
});

test('the compact feed skips pointer crossings and posts that link directly to the original', async ({ page }) => {
  const requests: string[] = [];
  await page.route('**/data/posts/v1/*.json', route => {
    requests.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 404 });
  });
  const clockStart = new Date('2026-12-14T00:00:00Z');
  await page.clock.install({ time: clockStart });
  await page.goto(compactFeedPath);
  await expect(compactCard(page, 1)).toBeVisible();
  await expect(compactCard(page, 3)).toHaveAttribute('href', readerFixture(3).url);
  const first = await compactCard(page, 1).boundingBox();
  const original = await compactCard(page, 3).boundingBox();
  if (!first || !original) throw new Error('The fixture cards did not have visible positions');
  await page.clock.pauseAt(new Date(clockStart.getTime() + 60_000));

  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await page.clock.runFor(75);
  await page.mouse.move(original.x + original.width / 2, original.y + original.height / 2);
  await page.clock.runFor(200);

  // The entire crossing takes longer than the dwell interval, but the pointer never stops.
  for (const offset of [24, 48, 72, 96]) {
    await page.mouse.move(first.x + offset, first.y + first.height / 2);
    await page.clock.runFor(75);
  }
  await page.mouse.move(original.x + original.width / 2, original.y + original.height / 2);
  await page.clock.runFor(350);
  expect(requests).toEqual([]);
});

test('clicking a hovered card joins its pending detail request and caps speculation', async ({ page }) => {
  const detail = readerFixture(1);
  const { promise: responseReady, resolve: releaseResponse } = Promise.withResolvers<void>();
  let firstRequests = 0;
  let secondRequests = 0;
  await page.route('**/data/posts/v1/fixture-normal-001.json', async route => {
    firstRequests++;
    await responseReady;
    await route.fulfill({ json: detail });
  });
  await page.route('**/data/posts/v1/fixture-normal-002.json', route => {
    secondRequests++;
    return route.fulfill({ json: readerFixture(2) });
  });

  try {
    await page.goto(compactFeedPath);
    const first = compactCard(page, 1);
    await first.hover();
    await expect.poll(() => firstRequests).toBe(1);
    await compactCard(page, 2).hover();
    await page.waitForTimeout(350);
    expect(secondRequests).toBe(0);

    await first.click();
    await expect(page.getByRole('status').filter({ hasText: '글을 불러오는 중' })).toBeVisible();
    releaseResponse();
    await expect(page.getByRole('heading', { name: detail.title, level: 1 })).toBeVisible();
    expect(firstRequests).toBe(1);
    expect(secondRequests).toBe(0);
  } finally {
    releaseResponse();
  }
});

test('keyboard focus warms the detail and opening the post reuses the response', async ({ page }) => {
  const detail = readerFixture(2);
  const detailPath = '**/data/posts/v1/fixture-normal-002.json';
  let requests = 0;
  await page.route(detailPath, route => {
    requests++;
    return route.fulfill({ json: detail });
  });
  await page.goto(compactFeedPath);

  const card = compactCard(page, 2);
  const response = page.waitForResponse(detailPath);
  await compactCard(page, 1).focus();
  await page.keyboard.press('Tab');
  await expect(card).toBeFocused();
  await (await response).finished();
  await expect(page).toHaveURL(/\/test-feed\/?\?compact=1/);
  await expect(card).not.toHaveAttribute('data-read', '1');
  expect(requests).toBe(1);

  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: detail.title, level: 1 })).toBeVisible();
  expect(requests).toBe(1);
});

test('a failed speculative request falls back to the foreground reader request', async ({ page }) => {
  const detail = readerFixture(2);
  const { promise: responseReady, resolve: releaseResponse } = Promise.withResolvers<void>();
  let requests = 0;
  await page.route('**/data/posts/v1/fixture-normal-002.json', async route => {
    if (++requests === 1) {
      await responseReady;
      await route.fulfill({ status: 503 });
    } else {
      await route.fulfill({ json: detail });
    }
  });

  try {
    await page.goto(compactFeedPath);
    const card = compactCard(page, 2);
    await card.hover();
    await expect.poll(() => requests).toBe(1);
    await card.click();
    await expect(page.getByRole('status').filter({ hasText: '글을 불러오는 중' })).toBeVisible();
    releaseResponse();

    await expect(page.getByRole('heading', { name: detail.title, level: 1 })).toBeVisible();
    expect(requests).toBe(2);
  } finally {
    releaseResponse();
  }
});

test('compact feed prepares nearby rows with a smaller buffer on constrained connections', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const network = new URL(location.href).searchParams.get('network');
    Object.defineProperty(navigator, 'connection', {
      value: { saveData: network === 'save', effectiveType: network === 'slow' ? '2g' : '4g' },
    });
  });
  await page.route('**/test-feed-thumbnail.png', route => route.fulfill({ path: 'public/placeholder.jpg' }));
  const buffered = async (network: string) => {
    await page.goto(`${compactFeedPath}&network=${network}`, { waitUntil: 'networkidle' });
    const root = page.locator('[data-virtual-feed]');
    await expect(root).toHaveAttribute('data-layout-ready', 'true');
    await expect(compactCard(page, 1)).toBeInViewport();
    await expect(compactCard(page, FIXTURE_PAGE_SIZE)).toHaveCount(0);
    return root.locator('[data-index]').evaluateAll(rows => rows.filter(row => row.getBoundingClientRect().top >= innerHeight).length);
  };
  const normal = await buffered('normal');
  const saving = await buffered('save');
  expect(saving).toBeGreaterThan(0);
  expect(saving).toBeLessThan(normal);
  expect(await buffered('slow')).toBe(saving);
});

test('data saver skips speculation while a direct click still loads the post', async ({ page }) => {
  const detail = readerFixture(2);
  let requests = 0;
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'connection', { value: { saveData: true, effectiveType: '4g' } });
  });
  await page.route('**/data/posts/v1/fixture-normal-002.json', route => {
    requests++;
    return route.fulfill({ json: detail });
  });
  await page.goto(compactFeedPath);

  const card = compactCard(page, 2);
  await card.hover();
  await page.waitForTimeout(350);
  expect(requests).toBe(0);

  await card.click();
  await expect(page.getByRole('heading', { name: detail.title, level: 1 })).toBeVisible();
  expect(requests).toBe(1);
});

test.describe('reading on a touch screen', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('tapping the initial reaction explains it without opening the issue', async ({ page, context }) => {
    const detail = {
      ...makeFixturePosts('issues', 6)[5],
      title: '다음 순위 이슈',
      site: 'etoland',
      siteName: '셋째 커뮤니티',
      content: readerBody,
    };
    let requests = 0;
    await page.route(`**/data/posts/v1/${detail.id}.json`, route => {
      requests++;
      return route.fulfill({ json: detail });
    });
    await page.goto(compactIssuesPath);

    const section = page.getByRole('region', { name: '오늘의 이슈' });
    const card = section.locator('[data-compact-post-card]').filter({ hasText: detail.title });
    const label = card.getByRole('button', { name: '초기 반응' });
    await label.scrollIntoViewIfNeeded();
    const [cardBox, labelBox] = await Promise.all([card.boundingBox(), label.boundingBox()]);
    if (!cardBox || !labelBox) throw new Error('The issue card and its badge must be visible');
    const touchPoint = { x: labelBox.x + labelBox.width / 2, y: labelBox.y + labelBox.height + 8 };
    await expect.poll(() => label.evaluate((button, { x, y }) => document.elementFromPoint(x, y) === button, touchPoint)).toBe(true);

    await page.touchscreen.tap(touchPoint.x, touchPoint.y);
    const dialog = page.getByRole('dialog', { name: '초기 반응' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveText(initialReactionExplanation);
    await expect(page).toHaveURL(/\/test-feed\/?\?compact=1&issues=1$/);
    await expect.poll(() => Promise.all([card.boundingBox(), label.boundingBox()])).toEqual([cardBox, labelBox]);
    expect(requests).toBe(0);

    await card.getByRole('link', { name: detail.title }).tap();
    await expect(page).toHaveURL(/\/read\/\?post=fixture-issues-006(?:&visit=[^#]+)?$/);
    await expect(page.getByRole('heading', { name: detail.title, level: 1 })).toBeVisible();
    expect(requests).toBe(1);
    expect(context.pages()).toHaveLength(1);
  });

  for (const width of [390, 320]) {
    test(`tapping adjacent issue actions opens only the chosen popup at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${compactIssuesPath}&adjacentIssueActions=1`);

      const issue = page.getByRole('region', { name: '오늘의 이슈' })
        .locator('[data-compact-post-card]').filter({ hasText: '다음 순위 이슈' });
      const badge = issue.getByRole('button', { name: '초기 반응' });
      const related = issue.getByRole('button', { name: '관련 글 1개' });
      await badge.scrollIntoViewIfNeeded();
      const [badgeBox, relatedBox] = await Promise.all([badge.boundingBox(), related.boundingBox()]);
      if (!badgeBox || !relatedBox) throw new Error('Both issue actions must be visible');

      const badgeInset = await badge.evaluate(button => {
        const hitArea = getComputedStyle(button, '::after');
        return { top: Number.parseFloat(hitArea.top), left: Number.parseFloat(hitArea.left) };
      });
      const badgePoint = { x: badgeBox.x, y: badgeBox.y + 3 };
      const relatedPoint = { x: relatedBox.x + relatedBox.width - 1, y: relatedBox.y + relatedBox.height - 3 };
      if (width === 390) {
        expect(badgeBox.y).toBeLessThan(relatedBox.y + relatedBox.height);
        expect(relatedBox.y).toBeLessThan(badgeBox.y + badgeBox.height);
        expect(relatedBox.x + relatedBox.width).toBeLessThan(badgeBox.x + badgeInset.left);
        badgePoint.x = badgeBox.x - 3;
        badgePoint.y = badgeBox.y + badgeBox.height / 2;
        relatedPoint.y = relatedBox.y + relatedBox.height / 2;
      } else {
        expect(relatedBox.y + relatedBox.height).toBeLessThan(badgeBox.y + badgeInset.top);
        badgePoint.x = badgeBox.x + badgeBox.width / 2;
        relatedPoint.x = relatedBox.x + relatedBox.width / 2;
      }
      expect(await badge.evaluate((button, { x, y }) => document.elementFromPoint(x, y) === button, badgePoint)).toBe(true);
      expect(await related.evaluate((button, { x, y }) => document.elementFromPoint(x, y) === button, relatedPoint)).toBe(true);

      const badgeDialog = page.getByRole('dialog', { name: '초기 반응' });
      const relatedDialog = page.getByRole('dialog', { name: '관련 글' });
      await page.touchscreen.tap(badgePoint.x, badgePoint.y);
      await expect(badgeDialog).toHaveText(initialReactionExplanation);
      await expect(relatedDialog).toBeHidden();

      await page.touchscreen.tap(relatedPoint.x, relatedPoint.y);
      await expect(relatedDialog.getByRole('link', { name: /네 번째로 표시되는 관련 글/ })).toBeVisible();
      await expect(badgeDialog).toBeHidden();
      await expect(page).toHaveURL(/\/test-feed\/?\?compact=1&issues=1&adjacentIssueActions=1$/);
    });
  }

  test('a bundled related article opens its original in the same tab when the detail file is missing', async ({ page, context }) => {
    const member = makeFixturePosts('issues', 5)[4];
    let requests = 0;
    await page.route(`**/data/posts/v1/${member.id}.json`, route => {
      requests++;
      return route.fulfill({ status: 404 });
    });
    await page.route(member.url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>관련 글 원문</h1>' }));
    await page.goto(compactIssuesPath);

    await page.getByRole('button', { name: '관련 글 32개' }).tap();
    const link = page.getByRole('dialog', { name: '관련 글' }).getByRole('link', { name: /네 번째로 표시되는 관련 글/ });
    await expect(link).toBeVisible();
    expect(requests).toBe(0);
    await link.tap();
    await expect(page).toHaveURL(member.url);
    await expect(page.getByRole('heading', { name: '관련 글 원문' })).toBeVisible();
    expect(requests).toBe(1);
    expect(context.pages()).toHaveLength(1);
  });

  test('one thumbnail tap opens a wide photo and the original stays in the same tab', async ({ page, context }) => {
    const detail = readerFixture(2, true);
    let requests = 0;
    await page.route('**/data/posts/v1/fixture-normal-002.json', route => {
      requests++;
      return route.fulfill({ json: detail });
    });
    await page.route(/\/test-(?:feed-thumbnail\.png|reader-photo\.svg)$/, route => route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"><rect width="480" height="320" fill="#865baf"/></svg>',
    }));
    await page.route(detail.url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>원문 화면</h1>' }));
    await page.goto(compactFeedPath);

    expect(requests).toBe(0);
    await compactCard(page, 2).locator('img').tap();
    await expect(page).toHaveURL(/\/read\/\?post=fixture-normal-002(?:&visit=[^#]+)?$/);
    await expect(page.getByRole('heading', { name: detail.title, level: 1 })).toBeVisible();
    expect(requests).toBe(1);
    await expect(page.getByText(readerBody)).toBeVisible();
    const photo = page.locator(`img[src="${readerPhoto}"]`);
    await expect(photo).toBeVisible();
    await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(480);
    expect((await photo.boundingBox())!.width).toBeGreaterThanOrEqual(320);

    await page.getByRole('link', { name: '원문 보기' }).tap();
    await expect(page).toHaveURL(detail.url);
    await expect(page.getByRole('heading', { name: '원문 화면' })).toBeVisible();
    expect(context.pages()).toHaveLength(1);
    await page.goBack();
    await expect(page.getByRole('heading', { name: detail.title, level: 1 })).toBeVisible();
    await page.getByRole('button', { name: '목록으로 돌아가기' }).tap();
    await expect(page).toHaveURL(/\/test-feed\/?\?compact=1(?:&|$)/);
    await expect(compactCard(page, 2)).toBeVisible();
  });

  test('posts without a readable payload and missing detail files go straight to the same-tab original', async ({ page, context }) => {
    const withoutContent = readerFixture(3);
    const missingDetail = readerFixture(5);
    for (const { url } of [withoutContent, missingDetail]) {
      await page.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>같은 탭의 원문</h1>' }));
    }
    await page.route('**/data/posts/v1/fixture-normal-005.json', route => route.fulfill({ status: 404 }));
    await page.goto(compactFeedPath);

    await expect(compactCard(page, 3)).toHaveAttribute('href', withoutContent.url);
    await compactCard(page, 3).tap();
    await expect(page).toHaveURL(withoutContent.url);
    await page.goBack();
    await expect(compactCard(page, 5)).toBeVisible();

    await compactCard(page, 5).tap();
    await expect(page).toHaveURL(missingDetail.url);
    await expect(page.getByRole('heading', { name: '같은 탭의 원문' })).toBeVisible();
    expect(context.pages()).toHaveLength(1);
    await page.goBack();
    await expect(page).toHaveURL(/\/test-feed\/?\?compact=1(?:&|$)/);
    await expect(compactCard(page, 5)).toBeVisible();
  });
});

test('reader can retry a temporary detail failure using the keyboard', async ({ page }) => {
  const detail = readerFixture(1);
  let shouldFail = true;
  await page.route('**/data/posts/v1/fixture-normal-001.json', route => shouldFail
    ? route.fulfill({ status: 503 }) : route.fulfill({ json: detail }));
  await page.goto(compactFeedPath);
  await compactCard(page, 1).press('Enter');

  await expect(page.getByRole('link', { name: '원문 보기' })).toHaveAttribute('href', detail.url);
  await expect(page.getByRole('heading', { name: '글을 불러오지 못했어요.', level: 1 })).toBeVisible();
  shouldFail = false;
  await page.getByRole('button', { name: '다시 시도' }).press('Enter');
  await expect(page.getByRole('heading', { name: detail.title, level: 1 })).toBeVisible();
});

test('browser Back keeps the filtered feed and the reading anchor after opening a later page post', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const detail = readerFixture(43);
  await page.route('**/data/posts/v1/fixture-normal-043.json', route => route.fulfill({ json: detail }));
  await page.route(/\/api\/test-feed\/normal\/page-[23]\.json\/?$/, route => {
    const pageNumber = Number(/page-(\d+)/.exec(route.request().url())![1]);
    const offset = (pageNumber - 1) * FIXTURE_PAGE_SIZE;
    const posts = makeFixturePosts('normal').slice(offset, offset + FIXTURE_PAGE_SIZE).map((post, index) => {
      const communityId = ['fixture-first', 'fixture-second', 'fixture-third'][(offset + index) % 3];
      return { ...post, community: communityId, communityId };
    });
    return route.fulfill({ json: { generatedAt: FIXTURE_GENERATED_AT, page: pageNumber, posts } });
  });
  await page.goto(`${compactFeedPath}&paging=1`);
  const picker = page.getByRole('button', { name: /^커뮤니티 선택,/ });
  await picker.click();
  await page.getByRole('button', { name: '둘째 커뮤니티', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveAccessibleName('커뮤니티 선택, 2곳 표시');

  const later = compactCard(page, 43);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(later).toBeAttached();
  await later.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await expect(later).toBeInViewport();
  const anchorTop = await later.evaluate(el => el.getBoundingClientRect().top);
  await later.press('Enter');
  await expect(page).toHaveURL(/\/read\/\?post=fixture-normal-043(?:&visit=[^#]+)?$/);
  await expect(page.getByRole('heading', { name: detail.title, level: 1 })).toBeVisible();

  await page.goBack();
  await expect(picker).toHaveAccessibleName('커뮤니티 선택, 2곳 표시');
  await expect(compactCard(page, 44)).toHaveCount(0);
  await expect(later).toBeFocused();
  await expect.poll(() => later.evaluate((el, before) => Math.abs(el.getBoundingClientRect().top - before), anchorTop)).toBeLessThanOrEqual(2);
});

test('the compact feed holds the reading anchor when two columns become one', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 844 });
  await page.goto(compactFeedPath);
  const root = page.getByTestId('feed').locator('[data-virtual-feed]');
  const row = root.locator('[data-index]').first();
  await expect(root).toHaveAttribute('data-layout-ready', 'true');
  await expect(row.locator('.post-anchor')).toHaveCount(2);
  await page.mouse.move(480, 300);
  await page.mouse.wheel(0, 360);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(360);

  const anchor = await root.evaluate(async (element) => {
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const headerBottom = document.querySelector('header')!.getBoundingClientRect().bottom;
    const visibleCards = Array.from(element.querySelectorAll('.post-anchor[id]'), card => {
      const { top, bottom } = card.getBoundingClientRect();
      return { id: card.id, top, bottom };
    }).filter(card => card.bottom > headerBottom && card.top < innerHeight);
    return visibleCards.sort((first, second) =>
      Math.abs(first.top - headerBottom) - Math.abs(second.top - headerBottom))[0];
  });
  expect(anchor).toBeDefined();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(row.locator('.post-anchor')).toHaveCount(1);
  await expect.poll(() => page.getByRole('banner').evaluate(header =>
    window.scrollY > 0 && Math.abs(header.getBoundingClientRect().top) <= 1)).toBe(true);
  await expect.poll(() => root.locator(`#${anchor.id}`).evaluate((card, previousTop) =>
    Math.abs(card.getBoundingClientRect().top - previousTop), anchor.top)).toBeLessThanOrEqual(2);
});

test('the compact picker excludes only the pressed site and resets the feed to all sites', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(compactFeedPath);

  const picker = page.getByRole('button', { name: /^커뮤니티 선택,/ });
  const reset = page.getByRole('button', { name: '전체 보기', exact: true });
  const firstSite = page.getByRole('button', { name: '첫 커뮤니티', exact: true });
  const secondSite = page.getByRole('button', { name: '둘째 커뮤니티', exact: true });
  const thirdSite = page.getByRole('button', { name: '셋째 커뮤니티', exact: true });

  await expect(picker).toHaveAccessibleName('커뮤니티 선택, 전체 3곳');
  await expect(compactCard(page, 2)).toBeVisible();
  await picker.press('Enter');
  await expect(reset).toBeFocused();
  for (const site of [firstSite, secondSite, thirdSite]) {
    await expect(site).toHaveAttribute('aria-pressed', 'true');
  }
  await secondSite.press('Space');
  await expect(secondSite).toHaveAttribute('aria-pressed', 'false');
  await expect(firstSite).toHaveAttribute('aria-pressed', 'true');
  await expect(thirdSite).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(picker).toBeFocused();
  await expect(picker).toHaveAccessibleName('커뮤니티 선택, 2곳 표시');
  await expect(compactCard(page, 1)).toBeVisible();
  await expect(compactCard(page, 2)).toHaveCount(0);
  await expect(compactCard(page, 3)).toBeVisible();

  await page.setViewportSize({ width: 820, height: 844 });
  await page.reload();
  await expect(picker).toHaveAccessibleName('커뮤니티 선택, 2곳 표시');
  await expect(compactCard(page, 2)).toHaveCount(0);
  await picker.click();
  await expect(secondSite).toHaveAttribute('aria-pressed', 'false');
  await reset.click();
  await expect(reset).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(picker).toHaveAccessibleName('커뮤니티 선택, 전체 3곳');
  await expect(compactCard(page, 2)).toBeVisible();
});

test('the compact picker opens on mouse hover and stays open while crossing into it', async ({ page }) => {
  await page.setViewportSize({ width: 1112, height: 856 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await page.goto(compactFeedPath);

  const home = page.getByRole('link', { name: '모봄 홈' });
  const picker = page.getByRole('button', { name: /^커뮤니티 선택,/ });
  const dialog = page.getByRole('dialog', { name: '커뮤니티' });
  await home.focus();
  await picker.hover();
  await expect(dialog).toBeVisible();
  await expect(home).toBeFocused();

  const triggerBox = await picker.boundingBox();
  const dialogBox = await dialog.boundingBox();
  if (!triggerBox || !dialogBox) throw new Error('The picker and dialog need visible positions');
  await page.mouse.move(triggerBox.x + triggerBox.width / 2, (triggerBox.y + triggerBox.height + dialogBox.y) / 2);
  await page.clock.runFor(300);
  await dialog.getByRole('button', { name: '둘째 커뮤니티', exact: true }).hover();
  await expect(dialog).toBeVisible();

  await page.mouse.move(8, 300);
  await expect(dialog).toBeHidden();
  await expect(home).toBeFocused();

  await picker.hover();
  await expect(dialog).toBeVisible();
  await picker.press('Enter');
  await expect(dialog.getByRole('button', { name: '전체 보기', exact: true })).toBeFocused();
  await page.mouse.move(8, 300);
  await page.clock.runFor(300);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(picker).toBeFocused();
});

test('an empty filtered compact feed offers a reset inside the feed', async ({ page }) => {
  await page.goto(`${compactFeedPath}&emptySeed=1`);
  const picker = page.getByRole('button', { name: /^커뮤니티 선택,/ });
  await picker.click();
  await page.getByRole('button', { name: '둘째 커뮤니티', exact: true }).click();
  await page.keyboard.press('Escape');

  const feed = page.getByTestId('feed');
  await expect(feed.getByRole('status')).toHaveText('선택한 커뮤니티의 글이 없어요.');
  await feed.getByRole('button', { name: '전체 보기', exact: true }).click();
  await expect(feed.getByRole('status')).toHaveText('표시할 글이 없어요.');
  await expect(picker).toHaveAccessibleName('커뮤니티 선택, 전체 3곳');
});

test('opening, retrying and closing search keeps the input and the scrolled home in place', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route('**/test-feed-thumbnail.png', route => route.fulfill({ path: 'public/placeholder.jpg' }));
  const index = new MiniSearch({ fields: ['title', 'content', 'keywords'] });
  const { promise: indexReady, resolve: releaseIndex } = Promise.withResolvers<void>();
  let indexRequests = 0;
  await page.route('**/data/search-index.json', async route => {
    if (++indexRequests === 1) {
      await indexReady;
      await route.fulfill({ status: 503 });
    } else {
      await route.fulfill({ json: index.toJSON() });
    }
  });

  await page.goto(compactFeedPath);
  await expect.poll(() => compactCard(page, 2).locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await page.evaluate(() => window.scrollTo(0, 300));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  const tracking = await page.evaluateHandle(() => {
    const header = document.querySelector('header')!;
    const frames: { x: number; y: number; headerTop: number; scrollY: number }[] = [];
    let frame = 0;
    const measure = () => {
      const box = document.querySelector('[role="dialog"] input')?.getBoundingClientRect();
      if (box) frames.push({ x: box.x, y: box.y, headerTop: header.getBoundingClientRect().top, scrollY: window.scrollY });
      frame = requestAnimationFrame(measure);
    };
    measure();
    return { frames, stop: () => cancelAnimationFrame(frame), startScroll: window.scrollY };
  });

  try {
    const trigger = page.getByRole('button', { name: '게시물 검색', exact: true });
    const dialog = page.getByRole('dialog', { name: '게시물 검색' });
    await trigger.click();
    await expect(dialog.getByRole('status')).toHaveText('검색 준비 중');
    releaseIndex();
    await expect(dialog.getByRole('status')).toHaveText('검색을 불러오지 못했어요.');
    await dialog.getByRole('button', { name: '다시 시도' }).press('Enter');
    await expect(dialog.getByRole('status')).toBeEmpty();
    await expect(dialog.getByRole('combobox', { name: '게시물 검색어' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();

    const { frames, startScroll } = await tracking.evaluate(state => {
      state.stop();
      return { frames: state.frames, startScroll: state.startScroll };
    });
    expect(frames.length).toBeGreaterThan(2);
    const [{ x, y }] = frames;
    for (const frame of frames) {
      expect(Math.abs(frame.x - x)).toBeLessThanOrEqual(1);
      expect(Math.abs(frame.y - y)).toBeLessThanOrEqual(1);
      expect(Math.abs(frame.headerTop)).toBeLessThanOrEqual(1);
      expect(Math.abs(frame.scrollY - startScroll)).toBeLessThanOrEqual(1);
    }
  } finally {
    releaseIndex();
    await tracking.evaluate(state => state.stop());
    await tracking.dispose();
  }
});

test('search entered during index loading still finds results from hidden sites', async ({ page }) => {
  const index = new MiniSearch({
    fields: ['title', 'content', 'keywords'],
    storeFields: ['id', 'title', 'image'],
  });
  const image = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#c43e71"/></svg>')}`;
  index.addAll([
    { id: 'fixture-normal-002', title: '둘째 커뮤니티의 게시물', content: '합성 검색단서', image },
    { id: 'fixture-normal-001', title: '첫 커뮤니티의 게시물', content: '합성 검색단서', image },
  ]);
  const { promise: indexReady, resolve: releaseIndex } = Promise.withResolvers<void>();
  await page.route('**/data/search-index.json', async route => {
    await indexReady;
    await route.fulfill({ json: index.toJSON() });
  });

  try {
    await page.goto(compactFeedPath);
    const picker = page.getByRole('button', { name: /^커뮤니티 선택,/ });
    const searchButton = page.getByRole('button', { name: '게시물 검색', exact: true });
    await expect(compactCard(page, 2)).toBeVisible();
    await picker.click();
    await page.getByRole('button', { name: '둘째 커뮤니티', exact: true }).click();
    await expect(compactCard(page, 2)).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+k');

    const dialog = page.getByRole('dialog', { name: '게시물 검색', exact: true });
    const search = dialog.getByRole('combobox', { name: '게시물 검색어' });
    await expect(dialog.getByText('전체 커뮤니티에서 검색', { exact: true })).toBeVisible();
    await expect(search).toBeFocused();
    await search.fill('검색단서');
    await expect(dialog.getByRole('status')).toHaveText('검색 준비 중');
    releaseIndex();
    await expect(dialog.getByRole('option', { name: '둘째 커뮤니티의 게시물' })).toBeVisible();
    await expect(dialog.getByRole('option', { selected: false }).locator('img')).toHaveCSS('filter', 'none');
    await page.keyboard.press('Escape');
    await expect(picker).toBeFocused();

    await searchButton.click();
    await expect(search).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(searchButton).toBeFocused();
  } finally {
    releaseIndex();
  }
});
