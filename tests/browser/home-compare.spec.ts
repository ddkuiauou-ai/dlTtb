import { readFile } from "node:fs/promises";
import type { Edition } from "../../lib/discovery/edition";
import { expect, test, type Page } from "playwright/test";
import { minute, type Block, type Snapshot, type Story } from "../../scripts/home-compare/model";
import { READ_POSTS_KEY } from "../../lib/read-marker";

// Explicit opt-in. Do not send comparison requests to the public Next app.
test.skip(process.env.FEED_TEST_BASE_URL !== "http://127.0.0.1:5006", "Start bun run compare for this suite.");
test.use({ trace: "off", screenshot: "off" });

const end = Date.UTC(2026, 11, 27, 11);
function card(n: number, extra: Partial<Story> = {}): Story {
  return {
    id: String(n).padStart(16, "0"), title: "비교 글 " + n, site: String(n), name: "게시판 " + n,
    url: "https://example.invalid/" + n, time: end - 120 * minute, comments: 10 + n, likes: 4,
    label: "", reason: "확인한 선정 사유", categories: [], image: null, sources: [], ...extra,
  };
}
const section = (key: Block["key"], title: string, ...stories: Story[]): Block => ({ key, title, note: "", stories });
const sample: Snapshot = {
  end,
  previous: [section("today", "오늘의 이슈", card(9), card(10, { categories: ["유머", "동영상"] }))],
  current: [
    section("lead", "지금 볼 만한 글", card(1), card(2), card(3, { categories: ["짤", "동영상"] })),
    section("spread", "여러 곳에서 화제", card(5, { sources: [card(6, { time: end - 190 * minute })] })),
    section("fresh", "최신", card(11, { time: end - 350 * minute })),
  ],
};

async function stub(page: Page) {
  await page.route("**/snapshot", route => route.fulfill({ json: { token: "fixture", ...sample } }));
  await page.route("**/article/fixture/*", route => {
    const n = Number(route.request().url().split("/").at(-1));
    return route.fulfill({ json: { text: "본문 " + n + " <b>안전한 텍스트</b>", media: [] } });
  });
  await page.goto("/");
}

test("actual local snapshot uses both columns, opens a real article, and keeps private evidence off the wire", async ({ page }) => {
  await page.route("https://**/*", route => route.abort());
  const pending = page.waitForResponse(r => r.url().endsWith("/snapshot"));
  await page.goto("/");
  const response = await pending;
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toBe("private, no-store");
  const data: Snapshot = await response.json();
  const left = page.getByRole("region", { name: "이전 홈", exact: true });
  const right = page.getByRole("region", { name: "현재 홈", exact: true });
  await expect(left).toBeVisible();
  await expect(right).toBeVisible();
  expect((await left.boundingBox())!.x).toBeLessThan((await right.boundingBox())!.x);
  const saved: Edition = JSON.parse(await readFile(".mobom/local/current.json", "utf8"));
  expect(data.end).toBe(saved.end);
  const { feature, spread, pause, again } = saved.sections;
  expect(data.current.map(b => b.stories.map(s => s.id))).toEqual(
    [feature, spread, pause, again, saved.fresh].map(row => row.map(p => p.id)));
  for (const col of [data.previous, data.current]) {
    const ids = col.flatMap(b => b.stories.map(s => s.id));
    expect(new Set(ids).size).toBe(ids.length);
  }
  expect(/"(?:ocr|flags|keywords|clusterId|input_hash|home_key|reasoning|evidence|score|content_html|rotation|generation)"\s*:/
    .test(JSON.stringify(data))).toBe(false);
  expect(JSON.stringify(data)).not.toContain(saved.key);
  await expect(page.getByText("원문", { exact: true })).toHaveCount(0);
  const opened = page.waitForResponse(r => r.url().includes("/article/"));
  await right.getByRole("listitem").first().getByRole("button").click();
  expect((await opened).status()).toBe(200);
  await expect(page.getByRole("dialog").getByRole("heading")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("combine filters in both columns using a single cutoff and handle a missing edition", async ({ page }) => {
  await stub(page);
  const left = page.getByRole("region", { name: "이전 홈", exact: true });
  const right = page.getByRole("region", { name: "현재 홈", exact: true });
  await page.getByRole("button", { name: "유머·짤" }).click();
  await page.getByRole("button", { name: "동영상", exact: true }).click();
  await expect(left.getByRole("listitem")).toHaveCount(1);
  await expect(right.getByRole("listitem")).toHaveCount(1);
  await expect(right.getByRole("button", { name: "비교 글 3" })).toBeVisible();
  await page.getByRole("button", { name: "전체", exact: true }).click();
  await page.getByLabel("글 작성 시간").selectOption("3");
  await expect(right.getByRole("button", { name: "비교 글 11" })).toHaveCount(0);
  await page.getByLabel("글 작성 시간").selectOption("0");
  await page.getByLabel("선정 이유").check();
  await expect(right.getByText("확인한 선정 사유").first()).toBeVisible();
  await page.route("**/snapshot", route => route.fulfill({ status: 404 }), { times: 1 });
  await page.getByRole("button", { name: "새로고침" }).click();
  await expect(page.getByRole("alert")).toContainText("비교할 개발판이 없어요");
  await expect(right).toHaveCount(0);
  await page.getByRole("button", { name: "다시 시도" }).click();
  await expect(right).toBeVisible();
});

test("read a source, restore focus and sort by time or comment count", async ({ page }) => {
  await stub(page);
  const pick = (n: number) => page.getByRole("button", { name: "비교 글 " + n, exact: true });
  const dialog = page.getByRole("dialog");
  await pick(2).click();
  await expect(dialog.getByText(/본문 2/)).toContainText("<b>안전한 텍스트</b>");
  await page.keyboard.press("Escape");
  await expect(pick(2)).toBeFocused();
  await pick(5).click();
  await dialog.getByRole("button", { name: "댓글순" }).click();
  const sources = dialog.getByRole("button", { name: /게시판/ });
  await expect(sources.first()).toContainText("게시판 6");
  await sources.first().click();
  await expect(dialog.getByText(/본문 6/)).toBeVisible();
  await dialog.getByRole("button", { name: "시간순" }).click();
  await expect(sources.first()).toContainText("게시판 5");
  await dialog.getByRole("button", { name: "닫기" }).click();
  await expect(pick(5)).toBeFocused();
});

test("late or unavailable articles never replace a later selection or mark it read", async ({ page }) => {
  await stub(page);
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/article/fixture/*1", async route => {
    await delayed;
    await route.fulfill({ json: { text: "너무 늦은 본문", media: [] } });
  });
  await page.route("**/article/fixture/*3", route => route.fulfill({ status: 404 }));
  await page.getByRole("button", { name: "비교 글 1", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "다음 글" }).click();
  await expect(dialog.getByText(/본문 2/)).toBeVisible();
  release();
  await dialog.getByRole("button", { name: "다음 글" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "원문 열기" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  const ids = await page.evaluate(key => Object.keys(JSON.parse(localStorage.getItem(key) ?? "{}")), READ_POSTS_KEY);
  expect(ids).toEqual([card(2).id]);
});

test("narrow screens switch sides and preserve access to both sources without overflowing", async ({ page }) => {
  await stub(page);
  for (const width of [390, 320, 768]) {
    await page.setViewportSize({ width, height: 780 });
    await page.getByRole("button", { name: "이전 홈", exact: true }).click();
    await expect(page.getByRole("heading", { name: "오늘의 이슈" })).toBeVisible();
    await page.getByRole("button", { name: "현재 홈", exact: true }).click();
    await expect(page.getByRole("heading", { name: "여러 곳에서 화제" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.getByRole("button", { name: "비교 글 5" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: /게시판/ })).toHaveCount(2);
    await expect(dialog.getByRole("article")).toHaveCount(1);
    expect(await dialog.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
    await page.keyboard.press("Escape");
  }
});
