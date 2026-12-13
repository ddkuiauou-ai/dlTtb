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

test('hover and keyboard focus reveal only the active card thumbnail', async ({ page }) => {
  await openPhotoFeed(page);

  const first = fixtureCard(page, firstPost.id);
  const second = fixtureCard(page, secondPost.id);
  const firstImage = first.locator('img');
  const secondImage = second.locator('img');
  await expect(firstImage).toHaveCSS('filter', 'grayscale(1)');
  await expect(secondImage).toHaveCSS('filter', 'grayscale(1)');

  await first.locator('.post-title').hover();
  await expect(firstImage).toHaveCSS('filter', 'grayscale(0)');
  await expect(secondImage).toHaveCSS('filter', 'grayscale(1)');

  await page.mouse.move(0, 100);
  await expect(firstImage).toHaveCSS('filter', 'grayscale(1)');

  await second.press('Shift+Tab');
  await expect(first).toBeFocused();
  await expect(firstImage).toHaveCSS('filter', 'grayscale(0)');
  await expect(secondImage).toHaveCSS('filter', 'grayscale(1)');

  await page.keyboard.press('Tab');
  await expect(second).toBeFocused();
  await expect(firstImage).toHaveCSS('filter', 'grayscale(1)');
  await expect(secondImage).toHaveCSS('filter', 'grayscale(0)');
});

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

test.describe('mobile with reduced motion', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });

  test('the grid thumbnail has no transition and the first tap opens the original', async ({ page, context }) => {
    await context.route(firstPost.url, route => route.fulfill({
      contentType: 'text/plain; charset=utf-8',
      body: '합성 원문',
    }));
    await openPhotoFeed(page);
    await page.getByRole('button', { name: '카드 모양 전환', exact: true }).click();

    const first = fixtureCard(page, firstPost.id);
    const image = first.locator('img');
    await expect(image).toHaveCSS('filter', 'grayscale(1)');
    await expect(image).toHaveCSS('transition-duration', '0s');

    const [source] = await Promise.all([page.waitForEvent('popup'), first.tap()]);
    await expect(source).toHaveURL(firstPost.url);
    await expect(source.getByText('합성 원문')).toBeVisible();
  });
});
