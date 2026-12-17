import MiniSearch from 'minisearch';
import { expect, test, type Page } from 'playwright/test';
import { FIXTURE_GENERATED_AT, FIXTURE_PAGE_SIZE, makeFixturePosts } from '../../lib/testing/feed-fixture';

const compactFeedPath = '/test-feed?compact=1';
const compactIssuesPath = `${compactFeedPath}&issues=1`;
const initialReactionExplanation = '여러 커뮤니티에서 같은 주제가 보였고, 아직 한 곳에서만 반응 증가가 확인됐어요.';

function compactCard(page: Page, position: number) {
  return page.getByTestId('feed').locator(`#post-fixture-normal-${String(position).padStart(3, '0')} > a`);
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
    await expect(page.getByRole('status')).toContainText('글을 불러오는 중');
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
    await expect(page.getByRole('status')).toContainText('글을 불러오는 중');
    releaseResponse();

    await expect(page.getByRole('heading', { name: detail.title, level: 1 })).toBeVisible();
    expect(requests).toBe(2);
  } finally {
    releaseResponse();
  }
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
