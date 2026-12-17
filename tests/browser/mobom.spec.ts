import { expect, test, type Page } from 'playwright/test';
import { FIXTURE_GENERATED_AT, FIXTURE_PAGE_SIZE, makeFixturePosts } from '../../lib/testing/feed-fixture';

const fixturePosts = makeFixturePosts('normal').slice(FIXTURE_PAGE_SIZE, 2 * FIXTURE_PAGE_SIZE);
const [firstPost, secondPost] = fixturePosts;
const thumbnail = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="220"><rect width="320" height="220" fill="#c43e71"/></svg>')}`;

function fixtureCard(page: Page, id: string) {
  return page.getByTestId('feed').locator(`.post-anchor[id="post-${id}"] > a`);
}

async function openPhotoFeed(page: Page) {
  await page.route('**/api/test-feed/normal/page-2.json', route => route.fulfill({
    json: {
      generatedAt: FIXTURE_GENERATED_AT,
      page: 2,
      posts: fixturePosts.map((post, index) => index < 2 ? { ...post, thumbnail } : post),
    },
  }));
  await page.goto('/test-feed?top=0&page=2');
  await expect(fixtureCard(page, firstPost.id)).toBeVisible();
}

test('card thumbnails keep their original color as hover and keyboard focus move', async ({ page }) => {
  await openPhotoFeed(page);

  const first = fixtureCard(page, firstPost.id);
  const second = fixtureCard(page, secondPost.id);
  const firstImage = first.locator('img');
  const secondImage = second.locator('img');
  await expect(firstImage).toHaveCSS('filter', 'none');
  await expect(secondImage).toHaveCSS('filter', 'none');

  await first.locator('.post-title').hover();
  await expect(firstImage).toHaveCSS('filter', 'none');
  await expect(secondImage).toHaveCSS('filter', 'none');

  await page.mouse.move(0, 100);
  await expect(firstImage).toHaveCSS('filter', 'none');

  await second.press('Shift+Tab');
  await expect(first).toBeFocused();
  await expect(first).toHaveCSS('outline-width', '2px');
  await expect(firstImage).toHaveCSS('filter', 'none');

  await page.keyboard.press('Tab');
  await expect(second).toBeFocused();
  await expect(second).toHaveCSS('outline-width', '2px');
  await expect(secondImage).toHaveCSS('filter', 'none');
});

for (const width of [390, 1440]) {
  test(`the category view control restores the list at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 909 });
    await page.route('**/data/category/test-fixture/v1/24h/manifest.json', route => route.fulfill({
      json: { generatedAt: FIXTURE_GENERATED_AT, lastPage: 1, hasMore: false },
    }));
    await page.goto('/test-feed?categoryView=1');

    const toggle = page.getByRole('button', { name: /^(그리드|리스트) 보기$/ });
    const firstRow = page.locator('[data-virtual-feed] [data-index]').first();
    const first = firstRow.locator('#post-fixture-category-001');
    const media = first.locator('img');
    const mediaHeight = () => media.evaluate(img => img.getBoundingClientRect().height);
    const listColumns = width === 390 ? 1 : 2;

    await expect(toggle).toHaveAccessibleName('그리드 보기');
    await expect(firstRow.locator('.post-anchor')).toHaveCount(listColumns);
    await expect(media).toBeVisible();
    const listHeight = await mediaHeight();

    await toggle.click();
    await expect(toggle).toHaveAccessibleName('리스트 보기');
    await expect(toggle).toBeFocused();
    await expect(firstRow.locator('.post-anchor')).toHaveCount(width === 390 ? 1 : 3);
    await expect.poll(mediaHeight).toBeGreaterThan(listHeight * 2);

    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAccessibleName('그리드 보기');
    await expect(toggle).toBeFocused();
    await expect(firstRow.locator('.post-anchor')).toHaveCount(listColumns);
    await expect.poll(mediaHeight).toBe(listHeight);
  });
}

test('refresh restores multiple selected communities in the picker and the feed', async ({ page }) => {
  await page.goto('/test-feed?communities=1&top=180');
  const first = fixtureCard(page, 'fixture-normal-001');
  const second = fixtureCard(page, 'fixture-normal-002');
  const third = fixtureCard(page, 'fixture-normal-003');
  await expect(second).toBeVisible();

  const picker = page.getByRole('button', { name: '커뮤니티 선택', exact: true });
  const firstCommunity = page.getByRole('button', { name: '첫 커뮤니티', exact: true });
  const secondCommunity = page.getByRole('button', { name: '둘째 커뮤니티', exact: true });
  const thirdCommunity = page.getByRole('button', { name: '셋째 커뮤니티', exact: true });
  await page.getByRole('link', { name: '모봄 홈', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(picker).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(firstCommunity).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(secondCommunity).toBeFocused();
  await page.keyboard.press('Space');
  await expect(secondCommunity).toHaveAttribute('aria-pressed', 'false');
  await expect(secondCommunity).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(picker).toBeFocused();
  await expect(second).toHaveCount(0);

  await page.reload();
  await expect(first).toBeVisible();
  await expect(third).toBeVisible();
  await expect(second).toHaveCount(0);

  await picker.press('Enter');
  await expect(firstCommunity).toHaveAttribute('aria-pressed', 'true');
  await expect(secondCommunity).toHaveAttribute('aria-pressed', 'false');
  await expect(thirdCommunity).toHaveAttribute('aria-pressed', 'true');
});

test('cards show configured short community names and preserve their full accessible names', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const communities = [
    { communityId: 'fmkorea', communityLabel: '에펨코리아' },
    { communityId: 'clien', communityLabel: '클리앙' },
    { communityId: 'slrclub', communityLabel: 'SLR클럽' },
  ];
  await page.route('**/api/test-feed/normal/page-2.json', route => route.fulfill({
    json: {
      generatedAt: FIXTURE_GENERATED_AT,
      page: 2,
      posts: fixturePosts.map((post, index) => ({ ...post, ...communities[index] })),
    },
  }));
  await page.goto('/test-feed?shortNames=1&top=0');
  const seed = fixtureCard(page, 'fixture-normal-001');
  await expect(seed.getByText('검', { exact: true })).toBeVisible();
  await expect(seed).toHaveAccessibleName(/검증/);

  await page.goto('/test-feed?shortNames=1&top=0&page=2&fixed=0');

  const short = fixtureCard(page, firstPost.id);
  const same = fixtureCard(page, secondPost.id);
  const fallback = fixtureCard(page, fixturePosts[2].id);
  await expect(short.getByText('펨코', { exact: true })).toBeVisible();
  await expect(short).toHaveAccessibleName(/에펨코리아/);
  await expect(short).not.toHaveAccessibleName(/(?:^|\s)펨코(?:\s|$)/);
  await expect(same.getByText('클리앙', { exact: true })).toBeVisible();
  await expect(fallback.getByText('SLR클럽', { exact: true })).toBeVisible();

  const firstRow = page.getByTestId('feed').locator('[data-virtual-feed] [data-index]').first();
  await expect(firstRow.locator('.post-anchor')).toHaveCount(1);
  const fitsCard = () => short.evaluate(card => card.scrollWidth <= card.clientWidth + 1);
  await expect.poll(fitsCard).toBe(true);

  await page.setViewportSize({ width: 820, height: 844 });
  await expect(firstRow.locator('.post-anchor')).toHaveCount(2);
  await expect(short.getByText('펨코', { exact: true })).toBeVisible();
  await expect.poll(fitsCard).toBe(true);

  await page.getByRole('button', { name: '카드 모양 전환', exact: true }).click();
  await expect(short.getByText('펨코', { exact: true })).toBeInViewport();
  await expect(short).toHaveAccessibleName(/에펨코리아/);
});

test.describe('mobile with reduced motion', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });

  test('the grid thumbnail is in color on mobile and the first tap opens the original', async ({ page, context }) => {
    await context.route(firstPost.url, route => route.fulfill({
      contentType: 'text/plain; charset=utf-8',
      body: '합성 원문',
    }));
    await openPhotoFeed(page);
    await page.getByRole('button', { name: '카드 모양 전환', exact: true }).click();

    const first = fixtureCard(page, firstPost.id);
    const image = first.locator('img');
    await expect(image).toHaveCSS('filter', 'none');
    await expect(image).toHaveCSS('transition-duration', '0s');

    const [source] = await Promise.all([page.waitForEvent('popup'), first.tap()]);
    await expect(source).toHaveURL(firstPost.url);
    await expect(source.getByText('합성 원문')).toBeVisible();
  });
});
