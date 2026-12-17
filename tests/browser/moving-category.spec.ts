import { expect, test } from "playwright/test";

for (const width of [390, 1024, 1440]) {
  test(`감동 menu and category fit at ${width}px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      return url.origin === new URL(baseURL!).origin
        ? route.continue() : route.abort();
    });
    await page.goto("/");
    const menu = page.getByRole("button", { name: "메뉴 열기" });
    if (width < 1088) await menu.click();
    const moving = page.getByRole("button", { name: "감동", exact: true });
    await expect(moving).toBeVisible();
    expect(await moving.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await moving.click();
    await expect(page).toHaveURL(/\/moving\/(?:\?.*)?$/);
    await expect(page.getByRole("heading", { name: "감동", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (width < 1088) await menu.click();
    await expect(moving).toHaveAttribute("aria-current", "page");
  });
}
