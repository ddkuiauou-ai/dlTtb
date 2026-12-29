import { test, expect, type Page, type Locator } from "playwright/test";

// Opt in only with a local read-only edition. External documents are served
// by the test; the real home, JSON and issue files run through Next.
test.skip(process.env.DISCOVERY_SMOKE!=="1","Run after bun run discovery:preview");

async function prepare(page:Page) {
  const details:string[] = [];
  page.on("request",request=>{ if (request.url().includes("/data/posts/")) details.push(request.url()); });
  await page.route("**/*",route=>{
    const url = new URL(route.request().url());
    if (url.hostname==="127.0.0.1" || url.hostname==="localhost") return route.continue();
    if (route.request().isNavigationRequest()) return route.fulfill({contentType:"text/html",body:"<h1>External document</h1>"});
    return route.abort();
  });
  return details;
}

async function restore(page:Page,card:Locator,issue:boolean) {
  const link = card.locator("a.post-thumbnail-link").first();
  await card.evaluate(el=>el.scrollIntoView({block:"center"}));
  await expect(link).toBeInViewport();
  const y = await card.evaluate(el=>el.getBoundingClientRect().top);
  const id = await card.getAttribute("id");
  await link.press("Enter");
  if (issue) {
    await expect(page.locator("article[data-issue-id]")).toBeVisible();
    const before = await page.evaluate(() => history.length);
    await page.getByRole("link", { name: /^출처 \d+/ }).click();
    await expect(page.locator("#sources")).toBeFocused();
    await expect(page.locator("#sources")).toBeInViewport();
    expect(await page.evaluate(() => history.length)).toBe(before);
    await page.locator("#sources").getByRole("button", { name: "댓글순" }).click();
    await page.getByRole("button",{name:"목록",exact:true}).click();
  } else {
    await expect(page.getByText("External document")).toBeVisible();
    await page.goBack();
  }
  const same = page.locator("#"+id);
  await expect(same).toHaveClass(/restore-glow/);
  await expect(same.locator("a.post-thumbnail-link").first()).toBeFocused();
  await expect(page.locator(".restore-glow")).toHaveCount(1);
  const drift = () => same.evaluate((el,y)=>Math.abs(el.getBoundingClientRect().top-y),y);
  await expect.poll(drift).toBeLessThanOrEqual(2);
  await expect(same).not.toHaveClass(/restore-glow/);
  expect(await drift()).toBeLessThanOrEqual(2);
}

test("검색할 때만 색인을 내려받고 같은 글은 발행된 이슈로 이동", async ({ page }) => {
  const details = await prepare(page);
  let indexes = 0;
  page.on("request", r => { if (r.url().includes("search-index.json")) indexes++; });
  await page.goto("/");
  const link = page.getByRole("region", { name: "지금 볼 만한 글" })
    .locator('a.post-thumbnail-link[href^="/issues/"]').first();
  await expect(link).toBeVisible();
  const href = await link.getAttribute("href");
  const title = await link.locator(".post-title").innerText();
  expect(indexes).toBe(0);
  await page.keyboard.press("Control+k");
  const input = page.getByPlaceholder("제목이나 키워드를 입력하세요");
  await input.fill("유머 쇼킹");
  await expect(page.getByText("유머 분류 · ‘충격’도 함께 검색")).toBeVisible();
  await expect(page.getByRole("option").first()).toBeVisible();
  await input.fill(title);
  const option = page.getByRole("option").filter({ hasText: title }).first();
  await expect(option).toBeVisible();
  await option.click();
  await expect(page.locator("article[data-issue-id]")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(href);
  await expect(page.getByRole("link", { name: /^원문/ })).toHaveCount(0);
  expect(indexes).toBe(1);
  expect(details).toEqual([]);
});

test("마지막 JSON에 글이 한 줄만 남아도 정상적으로 목록 끝까지 이동", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const details = await prepare(page);
  const { lastPage } = await (await page.request.get("/api/discovery/manifest.json")).json();
  const { posts } = await (await page.request.get("/api/discovery/page-" + lastPage + ".json")).json();
  const requests: number[] = [];
  page.on("request", r => {
    const n = /discovery\/page-(\d+)\.json/.exec(r.url());
    if (n) requests.push(Number(n[1]));
  });
  await page.goto("/?page=" + lastPage);
  const feed = page.locator("[data-virtual-feed]");
  const last = feed.locator("#post-" + posts.at(-1).id);
  await expect(feed.locator("#post-" + posts[0].id)).toBeInViewport({ timeout: 30000 });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(last).toBeInViewport();
  await expect(last).toHaveCount(1);
  expect(Math.max(...requests)).toBe(lastPage);
  expect(requests.filter(n => n === lastPage)).toHaveLength(1);
  expect(details).toEqual([]);
});

for (const width of [390,1440]) {
  test("실제 서비스 상단과 출처, 글 복귀 "+width,async({page})=>{
    await page.setViewportSize({width,height:880});
    const details=await prepare(page);
    await page.goto("/");
    const top = page.getByRole("region",{name:"지금 볼 만한 글"});
    const card = top.locator(".post-anchor").filter({has:page.locator('a.post-thumbnail-link[href^="/issues/"]')}).first();
    await expect(card).toBeVisible();
    await card.getByRole("button",{name:/출처/}).click();
    const pop = page.getByRole("dialog",{name:"출처 목록"});
    await expect(pop).toBeVisible();
    const links = pop.getByRole("link");
    expect(await links.count()).toBeGreaterThan(1);
    await pop.getByRole("button",{name:"댓글순"}).click();
    expect((await links.evaluateAll(items=>items.map(item=>item.getAttribute("href")))).every(url=>/^https?:/.test(url ?? ""))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(pop).toHaveCount(0);
    await restore(page,card,true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.getByRole("navigation",{name:"카테고리 바로가기"}).getByRole("link",{name:"유머"}).click();
    await expect(page.getByRole("heading",{name:"유머",exact:true})).toBeVisible();
    await expect(page.locator('[data-virtual-feed] a[href^="/read/"]')).toHaveCount(0);
    expect(details).toEqual([]);
  });
  test("실제 추천 행의 위치, 포커스, 이전·다음 페이지 "+width,async({page})=>{
    await page.setViewportSize({width,height:880});
    const details = await prepare(page);
    const requested = new Set<number>();
    page.on("request", r=>{
      const match = /discovery\/page-(\d+)\.json/.exec(r.url());
      if (match) requested.add(Number(match[1]));
    });
    await page.goto("/");
    const feed = page.locator('[data-virtual-feed][data-layout-ready="true"]');
    await expect(feed).toBeVisible();
    await feed.evaluate(el=>el.scrollIntoView({block:"start"}));
    for (const [kind, n] of [["pause",12],["again",36],["pause",54]] as const) {
      const row = feed.locator('[data-index="'+(n/(width===390 ? 1:2)-1)+'"]');
      const card = row.locator('[data-discovery-insert="'+kind+'"] .post-anchor');
      await expect.poll(async()=>{
        if (await card.count()) return true;
        await page.mouse.wheel(0,590);
        return false;
      },{ intervals:[80,120,180] }).toBe(true);
      const internal = (await card.locator("a.post-thumbnail-link").first().getAttribute("href"))?.startsWith("/issues/");
      await restore(page,card,!!internal);
      await expect(feed.locator(".restore-glow")).toHaveCount(0);
      // A boundary needs the next page for return space. Only the normal
      // two-page batch and one-page lookahead may follow that viewport.
      expect(Math.max(0,...requested)).toBeLessThanOrEqual(1+Math.floor(n/36)+3);
    }
    expect(details).toEqual([]);
  });
  test("실제 최신 JSON 2페이지 복귀와 추가 스크롤 "+width,async({page})=>{
    await page.setViewportSize({width,height:880});
    const details=await prepare(page);
    await page.goto("/?page=2");
    const feed = page.locator("[data-virtual-feed]");
    const next = await page.request.get("/api/discovery/page-2.json");
    expect(next.ok()).toBe(true);
    const {posts} = await next.json();
    const card = feed.locator("#post-"+posts[1].id);
    await expect(card).toBeInViewport();
    await expect(feed.getByText("원문", { exact:true })).toHaveCount(0);
    await restore(page,card,false);
    // Traverse each viewport. A phone renders 36 single rows per page,
    // while a wide viewport renders just 18.
    for (let n=0; n<10 && Number(new URL(page.url()).searchParams.get("page"))<3; n++) {
      await page.mouse.wheel(0,720);
      await page.waitForFunction(()=>document.querySelector('[data-virtual-feed] [data-index]'));
      await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    }
    await expect.poll(()=>page.evaluate(()=>Number(new URL(location.href).searchParams.get("page")))).toBeGreaterThanOrEqual(3);
    const ids = await page.locator(".post-anchor").evaluateAll(items=>items.map(el=>el.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(details).toEqual([]);
  });
}
