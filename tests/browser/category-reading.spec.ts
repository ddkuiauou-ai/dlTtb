import { expect, test, type Page } from 'playwright/test';
import { READ_POSTS_KEY } from '../../lib/read-marker';
import { FIXTURE_GENERATED_AT, FIXTURE_PAGE_SIZE, makeFixturePosts } from '../../lib/testing/feed-fixture';

const categoryPath = '/test-feed?categoryView=reader';
const categoryUrl = /\/test-feed\/?\?categoryView=reader(?:&|$)/;
const categoryBase = '**/data/category/test-fixture/v1/24h';
const posts = makeFixturePosts('category', FIXTURE_PAGE_SIZE * 2);
const body = '카테고리 읽기 화면에서 확인하는 합성 글입니다.';

function card(page: Page, position: number) {
  return page.locator(`.post-anchor[id="post-${posts[position - 1].id}"]`).getByRole('link');
}

async function stubCategory(page: Page, lastPage: 1 | 2) {
  await page.route(`${categoryBase}/manifest.json`, route => route.fulfill({
    json: { generatedAt: FIXTURE_GENERATED_AT, lastPage, hasMore: lastPage > 1 },
  }));
  if (lastPage === 2) {
    await page.route(`${categoryBase}/page-2.json`, route => route.fulfill({
      json: { generatedAt: FIXTURE_GENERATED_AT, page: 2, posts: posts.slice(FIXTURE_PAGE_SIZE) },
    }));
  }
}

async function stubArticle(page: Page, position: number) {
  const post = posts[position - 1];
  await page.context().route(`**/data/posts/v1/${post.id}.json`, route => route.fulfill({
    json: { ...post, site: 'fixture', siteName: '검증', content: body, embeds: [], images: [] },
  }));
  return post;
}

for (const view of ['list', 'grid'] as const) {
  test(`category ${view} cards open the reader or the marked source in the same tab`, async ({ page, context }) => {
    const article = await stubArticle(page, 1);
    const original = posts[2];
    const articleUrl = new RegExp(`/read/\\?post=${article.id}(?:&visit=[^#]+)?$`);
    await stubCategory(page, 1);
    await context.route(original.url, route => route.fulfill({ contentType: 'text/plain; charset=utf-8', body: '합성 원문' }));
    await page.goto(categoryPath);

    if (view === 'grid') await page.getByRole('button', { name: '그리드 보기' }).click();
    const viewButton = page.getByRole('button', { name: view === 'grid' ? '리스트 보기' : '그리드 보기' });
    const readableCard = card(page, 1);
    const externalCard = card(page, 3);
    await expect(readableCard).toHaveAttribute('href', articleUrl);
    await expect(externalCard).toHaveAttribute('href', original.url);
    await expect(externalCard.getByText('원문', { exact: true })).toHaveCount(0);

    const [popup] = await Promise.all([
      context.waitForEvent('page', { timeout: 10_000 }),
      readableCard.click({ modifiers: ['ControlOrMeta'] }),
    ]);
    await expect(popup).toHaveURL(articleUrl);
    await expect(page).toHaveURL(categoryUrl);
    await popup.close();

    await readableCard.click();
    await expect(page).toHaveURL(articleUrl);
    await expect(page.getByRole('heading', { name: article.title, level: 1 })).toBeVisible();
    await expect(page.getByText(body)).toBeVisible();
    expect(context.pages()).toHaveLength(1);
    if (view === 'grid') {
      await page.reload();
      await page.getByRole('button', { name: '목록으로 돌아가기' }).click();
    } else {
      await page.goBack();
    }
    await expect(viewButton).toBeVisible();

    await externalCard.click();
    await expect(page).toHaveURL(original.url);
    await expect(page.getByText('합성 원문')).toBeVisible();
    expect(context.pages()).toHaveLength(1);
    await page.goBack();
    await expect(page).toHaveURL(categoryUrl);
    await expect(viewButton).toBeVisible();
    await expect(externalCard).toBeInViewport();

    const [sourceTab] = await Promise.all([
      context.waitForEvent('page', { timeout: 5_000 }),
      externalCard.click({ button: 'middle' }),
    ]);
    await expect(sourceTab).toHaveURL(original.url);
    await expect(page).toHaveURL(categoryUrl);
    await sourceTab.close();
  });
}

test('category Back restores the active read filter and focused virtual card on a later page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const article = await stubArticle(page, 45);
  await stubCategory(page, 2);
  await page.addInitScript(({ storageKey, readPosts }) => {
    window.localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(readPosts.map(({ id, title, url }) => [id, { ts: Date.now(), title, url }]))));
  }, { storageKey: READ_POSTS_KEY, readPosts: posts.filter((_, index) => index % 2 === 0) });
  await page.goto(categoryPath);

  const later = card(page, 45);
  const filtered = page.getByText('현재 보기: 읽은 글만', { exact: true });
  const rangeButton = page.getByRole('button', { name: /^시간 범위:/ });
  await expect(card(page, 2)).toBeVisible();
  await rangeButton.click();
  await page.getByRole('button', { name: '읽은 글만 보기' }).click();
  await page.keyboard.press('Escape');
  await expect(rangeButton).toBeFocused();
  await expect(filtered).toHaveCount(1);
  await expect(card(page, 2)).toHaveCount(0);
  await expect(page.getByText('전체 80개, 안 읽은 글 40개, 읽은 글 40개', { exact: true })).toBeAttached();
  await page.mouse.move(200, 400);
  await page.mouse.wheel(0, 1100);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(800);
  await expect(later).toBeAttached();
  await later.evaluate(element => element.scrollIntoView({ block: 'center' }));
  await expect(later).toBeInViewport();
  const anchorTop = await later.evaluate(element => element.getBoundingClientRect().top);

  await later.press('Enter');
  await expect(page.getByRole('heading', { name: article.title, level: 1 })).toBeVisible();
  await page.goBack();

  await expect(filtered).toHaveCount(1);
  await expect(card(page, 44)).toHaveCount(0);
  await expect(later).toBeFocused();
  await expect.poll(() => later.evaluate((element, previous) =>
    Math.abs(element.getBoundingClientRect().top - previous), anchorTop)).toBeLessThanOrEqual(2);
});

test('category Back keeps the scroll position when the unread filter hides the opened card', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const article = await stubArticle(page, 19);
  await stubCategory(page, 1);
  await page.goto(categoryPath);

  await page.getByRole('button', { name: '안 읽은 글만: 꺼짐' }).click();
  const unreadFilter = page.getByRole('button', { name: '안 읽은 글만: 켜짐' });
  await expect(unreadFilter).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(200, 400);
  await page.mouse.wheel(0, 800);

  const opened = card(page, 19);
  await expect(opened).toBeInViewport();
  const scrollY = await page.evaluate(() => window.scrollY);
  expect(scrollY).toBeGreaterThan(0);
  await opened.press('Enter');
  await expect(page.getByRole('heading', { name: article.title, level: 1 })).toBeVisible();
  await page.goBack();

  await expect(unreadFilter).toHaveAttribute('aria-pressed', 'true');
  await expect(opened).toHaveCount(0);
  await expect(card(page, 20)).toBeInViewport();
  await expect.poll(() => page.evaluate(previous => Math.abs(window.scrollY - previous), scrollY)).toBeLessThanOrEqual(2);
});
