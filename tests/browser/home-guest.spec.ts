import { expect, test, type Locator, type Page } from 'playwright/test';
import { FIXTURE_PAGE_SIZE, makeFixturePosts } from '../../lib/testing/feed-fixture';

const home = '/test-feed?compact=1&home=1&paging=1';

async function expectReturnRing(card: Locator, reducedMotion = false) {
  await expect.poll(() => card.evaluate(el => {
    const ring = getComputedStyle(el, '::after');
    const halo = getComputedStyle(el, '::before');
    return {
      rainbow: ring.backgroundImage.includes('conic-gradient'),
      visible: Number(ring.opacity) > 0,
      animated: el.getAnimations({ subtree: true }).some(a => a.id === 'feed-return' && a.playState === 'running'),
      halo: halo.backgroundImage.includes('radial-gradient'),
      radius: ring.borderRadius,
      pointerEvents: ring.pointerEvents,
    };
  })).toEqual({ rainbow: true, visible: true, animated: true, halo: !reducedMotion, radius: '0px', pointerEvents: 'none' });
}

for (const width of [390, 1440]) {
  test(`복귀와 광고 자리, 추천과 이어지는 최신 글의 순서 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const details = await mockOriginals(page);
    const posts = makeFixturePosts('normal');
    const feed = page.getByTestId('feed').locator('[data-virtual-feed]');
    await page.goto(`${home}&inserts=1&page=2`);
    const start = feed.locator('#post-' + posts[40].id);
    await expect(start).toBeInViewport();
    await expect.poll(() => start.evaluate(el => el.getBoundingClientRect().top)).toBeLessThan(110);
    const goTo = async (card: Locator) => {
      await expect.poll(async () => {
        if (await card.count()) return true;
        await page.mouse.wheel(0, 440);
        return false;
      }, { intervals: [80, 120, 180] }).toBe(true);
      await card.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await expect(card).toBeInViewport();
    };
    const visit = async (card: Locator) => {
      const link = card.locator('a.post-thumbnail-link').first();
      await link.focus();
      await expect(link).toBeInViewport();
      // Measure at activation. Keyboard focus may itself scroll an overscanned card.
      await link.evaluate(el => el.addEventListener('click', () => {
        sessionStorage.setItem('fixtureActivationTop', String(el.closest('.post-anchor')!.getBoundingClientRect().top));
      }, { once: true, capture: true }));
      await link.press('Enter');
      await expect(page.getByRole('heading', { name: 'Original article' })).toBeVisible();
      await page.goBack();
      await expect(link).toBeFocused();
      await expectReturnRing(card);
      await expect(feed.locator('.restore-glow')).toHaveCount(1);
      const top = await page.evaluate(() => Number(sessionStorage.getItem('fixtureActivationTop')));
      expect(top).toBeGreaterThan(0);
      expect(top).toBeLessThan(844);
      await expect.poll(() => card.evaluate(el => el.getBoundingClientRect().top)).toBeCloseTo(top, 0);
    };
    const suggestion = feed.locator('#post-fixture-pause-002');
    await goTo(suggestion);
    await visit(suggestion);
    const next = feed.locator('#post-' + posts[72].id);
    if (width === 390) {
      // Move again while the return animation is running.
      const before = await page.evaluate(() => scrollY);
      await page.mouse.wheel(0, 360);
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before + 300);
    }
    await goTo(next);
    const slot = feed.locator('[data-ad-after="72"]');
    await expect(slot).toBeInViewport();
    await expect(slot.locator('a,button,.post-anchor')).toHaveCount(0);
    const gap = () => next.evaluate((el, id) => el.getBoundingClientRect().top -
      document.getElementById('post-' + id)!.getBoundingClientRect().bottom, posts[71].id);
    await expect.poll(gap).toBeCloseTo(101, 0);
    await expect(feed.locator('.restore-glow')).toHaveCount(0);
    await expect(slot).toBeInViewport();
    await visit(next);
    await expect.poll(gap).toBeCloseTo(101, 0);
    await expect(page).toHaveURL(/page=2/);
    const ids = await feed.locator('.post-anchor').evaluateAll(els => els.map(el => el.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(details).toEqual([]);
  });
}

test('교체된 추천이 사라져도 최신 글 전체를 다시 요청하지 않는다', async ({ page }) => {
  // At 1440x983 the regular two-column feed already needs pages 2 and 3
  // for its viewport buffer, even without a return. Keep 28 rows in reserve.
  await page.setViewportSize({ width: 390, height: 625 });
  await mockOriginals(page);
  await page.goto(home + '&inserts=1');
  const suggestion = page.locator('#post-fixture-pause-001');
  await expect(suggestion).toBeVisible();
  await suggestion.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const y = await page.evaluate(() => scrollY);
  await suggestion.locator('a.post-thumbnail-link').first().press('Enter');
  await expect(page.getByRole('heading', { name: 'Original article' })).toBeVisible();
  const requests: string[] = [];
  // Page 2 is warmed on every fresh mount and may already be in IndexedDB.
  // Traversing the feed for a non-existent ID would necessarily request page 3.
  page.on('request', r => { if (r.url().includes('/api/test-feed/normal/page-3.json')) requests.push(r.url()); });
  // Same list in a new document after a rebuild that retired the suggestion.
  await page.goto(home, { waitUntil: 'networkidle' });
  await expect(page.locator('[data-virtual-feed]')).toBeVisible();
  await expect(suggestion).toHaveCount(0);
  await expect(page.locator('.restore-glow')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(y, 0);
  expect(requests).toEqual([]);
});

async function mockOriginals(page: Page) {
  const details: string[] = [];
  await page.route('**/data/posts/v1/**', route => {
    details.push(route.request().url());
    return route.fulfill({ status: 404 });
  });
  await page.route('https://example.invalid/fixture/**', route =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Original article</h1>' }));
  return details;
}

test('guest Back from an original restores a later home card and focus in a new document', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const details = await mockOriginals(page);
  const posts = makeFixturePosts('normal');
  const target = posts[FIXTURE_PAGE_SIZE + 2];
  const feed = page.getByTestId('feed');
  const card = feed.locator(`#post-${target.id}`);
  const link = card.getByRole('link');
  await page.goto(home);
  await expect(feed.locator('[data-virtual-feed]')).toHaveAttribute('data-layout-ready', 'true');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(link).toHaveAttribute('href', target.url);
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await card.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await expect(link).toBeInViewport();
  const before = await card.evaluate(el => ({ top: el.getBoundingClientRect().top, timeOrigin: performance.timeOrigin }));
  await link.press('Enter');
  await expect(page).toHaveURL(target.url);
  expect(context.pages()).toHaveLength(1);

  await page.goBack();
  await expect(link).toBeFocused();
  await expectReturnRing(card);
  expect(await card.evaluate(el => getComputedStyle(el, '::after').inset)).toBe('3px');
  // Hue or opacity alone can change while the light stands still. Sample its
  // actual position halfway along each side, then restore the live timeline.
  const sweep = await card.evaluate(el => {
    const animations = el.getAnimations({ subtree: true }).filter(a =>
      a.id === 'feed-return' && a.playState === 'running');
    const times = animations.map(a => a.currentTime);
    const positions = [0.18, 0.4, 0.62, 0.84].map(fraction => {
      animations.forEach(a => { a.currentTime = Number(a.effect!.getTiming().duration) * fraction; });
      const ring = getComputedStyle(el, '::after');
      const halo = getComputedStyle(el, '::before');
      const point = ring.backgroundPosition.split(',')[0];
      if (!ring.backgroundImage.startsWith('radial-gradient') || !ring.backgroundSize.startsWith('200% 200%') ||
        point !== halo.backgroundPosition.split(',')[0] || Number(ring.opacity) < 0.9) return null;
      return [...point.split(' ').map(p => Math.round(parseFloat(p))), Math.round(parseFloat(ring.getPropertyValue('--feed-return-angle')))];
    });
    animations.forEach((a, i) => { a.currentTime = times[i]; });
    return positions;
  });
  expect(sweep).toEqual([[50, 100, 74], [0, 50, 164], [50, 0, 254], [100, 50, 344]]);
  await expect(link).toHaveAttribute('data-read', '1');
  expect(await page.evaluate(() => performance.timeOrigin)).not.toBe(before.timeOrigin);
  await expect.poll(() => card.evaluate((el, top) => Math.abs(el.getBoundingClientRect().top - top), before.top)).toBeLessThanOrEqual(2);
  expect(await page.evaluate(() => sessionStorage.getItem('returnFromPost-fixture-normal-false-2/latest'))).toBeNull();
  await expect(card).not.toHaveClass(/\brestore-glow\b/);

  const last = feed.locator(`#post-${posts.at(-1)!.id}`);
  await expect.poll(async () => {
    await page.mouse.wheel(0, 10000);
    return last.isVisible();
  }).toBe(true);
  await expect(last).toBeInViewport();
  expect(details).toEqual([]);
});

test('mouse Back from a guest original restores a two-column card near a page boundary', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 880 });
  const details = await mockOriginals(page);
  const posts = makeFixturePosts('normal');
  // Seven more posts on this page occupy only three more rows.
  const target = posts[2 * FIXTURE_PAGE_SIZE - 8];
  const feed = page.getByTestId('feed');
  const card = feed.locator(`.post-anchor[id="post-${target.id}"]`);
  await page.goto(`${home}&top=1400`);
  await expect(feed.locator('[data-virtual-feed]')).toHaveAttribute('data-layout-ready', 'true');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.__FEED_NAV__?.get('/api/test-feed/normal')?.getIds().length)).toBe(posts.length);
  await feed.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top + el.clientHeight / 2));
  await card.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await expect(card).toBeInViewport();
  const top = await card.evaluate(el => el.getBoundingClientRect().top);
  await card.getByRole('link').click();
  await expect(page).toHaveURL(target.url);
  expect(context.pages()).toHaveLength(1);

  const cdp = await context.newCDPSession(page);
  const back = { button: 'back', x: 100, y: 100, clickCount: 1 } as const;
  await cdp.send('Input.dispatchMouseEvent', { ...back, type: 'mousePressed', buttons: 8 });
  await cdp.send('Input.dispatchMouseEvent', { ...back, type: 'mouseReleased', buttons: 0 });
  await expect(page).toHaveURL(/\/test-feed\/?\?/);
  await expectReturnRing(card);
  await expect(feed.locator('.restore-glow')).toHaveCount(1);
  await expect.poll(() => card.evaluate((el, before) => Math.abs(el.getBoundingClientRect().top - before), top)).toBeLessThanOrEqual(2);
  expect(details).toEqual([]);
});

for (const width of [390, 1440]) {
  test(`guest Back with reserved space between measured rows at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const details = await mockOriginals(page);
    const posts = makeFixturePosts('normal');
    const target = posts[FIXTURE_PAGE_SIZE];
    const previous = posts[FIXTURE_PAGE_SIZE - 1];
    const feed = page.getByTestId('feed');
    const card = feed.locator(`#post-${target.id}`);
    const link = card.getByRole('link');

    // Model fixed recommendation and ad space inside measured wrappers, never
    // as posts. Apply the same geometry on a fresh document after Back.
    await page.addInitScript(css => {
      if (location.pathname.replace(/\/$/, '') !== '/test-feed') return;
      document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = css;
        document.head.append(style);
      }, { once: true });
    }, posts.flatMap(({ id }, index) => {
      if ((index + 1) % (FIXTURE_PAGE_SIZE / 2) !== 0 || index === posts.length - 1) return [];
      const pageEnd = (index + 1) % FIXTURE_PAGE_SIZE === 0;
      return `[data-virtual-feed] [data-index]:has(#post-${id})::after {
        content: ""; display: block; height: ${pageEnd ? 248 : 132}px;
      }`;
    }).join('\n'));

    await page.goto(`${home}&top=629&page=2`);
    await expect(card).toBeInViewport();
    await card.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const gap = () => card.evaluate((el, id) => el.getBoundingClientRect().top -
      el.closest('[data-virtual-feed]')!.querySelector(`#post-${id}`)!.getBoundingClientRect().bottom, previous.id);
    await expect.poll(gap).toBeCloseTo(249, 0); // Includes the 1px separator.
    const before = await card.evaluate(el => el.getBoundingClientRect().top);
    await link.press('Enter');
    await expect(page).toHaveURL(target.url);
    await page.goBack();
    await expect(link).toBeFocused();
    await expectReturnRing(card);
    await expect(feed.locator('.restore-glow')).toHaveCount(1);
    await expect.poll(gap).toBeCloseTo(249, 0);
    const drift = () => card.evaluate((el, y) => Math.abs(el.getBoundingClientRect().top - y), before);
    await expect.poll(drift).toBeLessThanOrEqual(2);
    await expect(card).not.toHaveClass(/\brestore-glow\b/);
    expect(await drift()).toBeLessThanOrEqual(2);

    const last = feed.locator(`#post-${posts.at(-1)!.id}`);
    await expect.poll(async () => {
      await page.mouse.wheel(0, 10000);
      return last.isVisible();
    }).toBe(true);
    await expect(last).toBeInViewport();
    await expect(page).toHaveURL(/[?&]page=3(?:&|$)/);
    expect(await page.evaluate(() => window.__FEED_NAV__?.get('/api/test-feed/normal')?.getIds())).toEqual(posts.map(p => p.id));
    expect(details).toEqual([]);
  });
}

test('a late resize above the highlighted card preserves its return position', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 880 });
  await mockOriginals(page);
  await page.goto(`${home}&page=2`);
  const card = page.locator('[data-virtual-feed] #post-fixture-normal-045');
  await expect(card).toBeInViewport();
  await card.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const top = await card.evaluate(el => el.getBoundingClientRect().top);
  await card.getByRole('link').click();
  await expect(page).toHaveURL('https://example.invalid/fixture/45');
  await page.goBack({ waitUntil: 'commit' });
  await expect(card).toHaveClass(/\brestore-glow\b/);
  await card.evaluate(async el => {
    const previous = el.closest('[data-index]')!.previousElementSibling as HTMLElement;
    const frame = () => new Promise(requestAnimationFrame);
    await frame();
    await frame();
    previous.style.minHeight = `${previous.offsetHeight + 60}px`;
    // Let the virtualizer measure and reposition the row before comparing.
    for (let i = 0; i < 4; i++) await frame();
  });
  await expect.poll(() => card.evaluate((el, y) => Math.abs(el.getBoundingClientRect().top - y), top)).toBeLessThanOrEqual(2);
});

test('appending a page preserves the reading position after compact rows grow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const base = '/api/test-feed/normal';
  const posts = makeFixturePosts('normal');
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**${base}/page-3.json`, async route => {
    await delayed;
    await route.continue();
  });
  try {
    // Jump over unmeasured rows, then simulate taller photo cards in view.
    await page.goto(`${home}&top=1400&page=2`);
    const first = page.locator(`[data-virtual-feed] #post-${posts[FIXTURE_PAGE_SIZE].id}`);
    await expect(first).toBeInViewport();
    await page.addStyleTag({ content: '[data-virtual-feed] .post-anchor { min-height: 90px }' });
    const card = page.locator(`[data-virtual-feed] #post-${posts[FIXTURE_PAGE_SIZE + 3].id}`);
    await expect(card).toBeInViewport();
    await expect(card).toHaveCSS('height', '90px');
    const top = await card.evaluate(el => el.getBoundingClientRect().top);
    await page.evaluate(key => window.__FEED_NAV__?.get(key)?.requestLoadMore(), base);
    release();
    await expect.poll(() => page.evaluate(key => window.__FEED_NAV__?.get(key)?.getIds().length, base)).toBe(posts.length);
    await expect.poll(() => card.evaluate((el, before) => Math.abs(el.getBoundingClientRect().top - before), top)).toBeLessThanOrEqual(2);
  } finally {
    release();
  }
});

test('guest home issues and related articles open their own originals in the same tab', async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const details = await mockOriginals(page);
  const issues = makeFixturePosts('issues', 5);
  const section = page.getByRole('region', { name: '오늘의 이슈' });
  const primary = section.getByRole('link', { name: /이슈 대표 글/ });
  await page.goto(`${home}&issues=1`);
  await expect(primary).toHaveAttribute('href', issues[0].url);
  await section.getByRole('button', { name: '관련 글 32개' }).click();
  const related = page.getByRole('dialog', { name: '관련 글' }).getByRole('link', { name: /네 번째로 표시되는 관련 글/ });
  await expect(related).toHaveAttribute('href', issues[4].url);
  await related.click();
  await expect(page).toHaveURL(issues[4].url);
  await page.goBack();
  await expect(primary).toBeInViewport();
  const card = section.locator(`#post-${issues[0].id}`);
  await expectReturnRing(card, true);
  const start = await card.evaluate(el => getComputedStyle(el, '::after').backgroundPosition);
  await expect.poll(() => card.evaluate((el, position) =>
    el.classList.contains('restore-glow') && getComputedStyle(el, '::after').backgroundPosition !== position, start)).toBe(true);
  await expect(card).not.toHaveClass(/\brestore-glow\b/);
  expect(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('readPosts:v2') ?? '{}')))).toEqual([issues[4].id]);

  await primary.click();
  await expect(page).toHaveURL(issues[0].url);
  expect(context.pages()).toHaveLength(1);
  expect(details).toEqual([]);
});

test('Back from the internal reader marks the card that opened it', async ({ page }) => {
  const post = makeFixturePosts('normal', 1)[0];
  await page.route(`**/data/posts/v1/${post.id}.json`, route => route.fulfill({
    json: { ...post, site: 'fixture', siteName: '검증', embeds: [], images: [] },
  }));
  await page.goto('/test-feed?compact=1');
  const card = page.getByTestId('feed').locator(`#post-${post.id}`);
  await card.getByRole('link').press('Enter');
  await expect(page.getByRole('heading', { name: post.title, level: 1 })).toBeVisible();
  await page.goBack();
  await expectReturnRing(card);
});

test('persisted pageshow marks only the active feed copy and respects cancelled returns', async ({ page }) => {
  await mockOriginals(page);
  await page.goto(home);
  const feed = page.getByTestId('feed');
  await expect(feed.locator('[data-virtual-feed]')).toHaveAttribute('data-layout-ready', 'true');
  const card = feed.locator('#post-fixture-normal-001');
  await card.evaluate(el => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.hidden = true;
    document.querySelector('[data-testid="upper-sections"]')!.prepend(copy);
  });

  // Let the real link handler record the card, then simulate a cached document
  // resuming without depending on whether the test browser enables BFCache.
  const resume = (interrupt = false) => card.evaluate((el, interrupt) => {
    window.addEventListener('click', event => event.preventDefault(), { once: true });
    el.querySelector('a')!.click();
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    if (interrupt) window.dispatchEvent(new WheelEvent('wheel'));
  }, interrupt);
  await resume();
  await expectReturnRing(card);
  await expect(page.locator('.restore-glow')).toHaveCount(1);
  await resume(true);
  await expect(page.locator('.restore-glow')).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('returnFromPost-fixture-normal-false-2/latest'))).toBeNull();
  // Even sites with a global CSS animation reset should have a moving light.
  for (const override of ['animation: none', 'animation-duration: 0.01ms']) {
    const style = await page.addStyleTag({ content: '.restore-glow::after { ' + override + ' !important }' });
    await resume();
    await expect(card).toHaveClass(/\brestore-glow\b/);
    expect(await card.evaluate(async el => {
      const start = getComputedStyle(el, '::after').backgroundPosition;
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const ring = getComputedStyle(el, '::after');
      return ring.backgroundImage.includes('conic-gradient') && ring.opacity === '1' && ring.backgroundPosition !== start;
    })).toBe(true);
    await expect(card).not.toHaveClass(/\brestore-glow\b/);
    await style.evaluate(el => { el.parentNode?.removeChild(el); });
  }
  await card.evaluate(el => Object.defineProperty(el, 'animate', { value: undefined, configurable: true }));
  await resume();
  await expect(card).toHaveClass(/\brestore-glow\b/);
  await expect.poll(() => card.evaluate(el => {
    const ring = getComputedStyle(el, '::after');
    return ring.backgroundImage.includes('conic-gradient') && ring.opacity === '1';
  })).toBe(true);
  await expect(card).not.toHaveClass(/\brestore-glow\b/);
  await card.evaluate(el => Reflect.deleteProperty(el, 'animate'));
  await page.emulateMedia({ forcedColors: 'active' });
  await resume();
  await expect.poll(() => card.evaluate(el => {
    const ring = getComputedStyle(el, '::after');
    return [ring.outlineStyle, ring.animationName, ring.backgroundImage];
  })).toEqual(['solid', 'none', 'none']);
});
