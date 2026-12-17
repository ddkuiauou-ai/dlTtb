import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { loadReaderArticle } from "../../app/(feed)/read/article";
import { getHomeReaderData, prefetchHomeReader, startHomeReaderNavigation } from "../home-reader-data";

function mockTransport(t: TestContext) {
  const connection = { saveData: false };
  const browser = { window: {}, document: { visibilityState: "visible" }, navigator: { onLine: true, connection } };
  for (const [property, value] of Object.entries(browser)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, property);
    Object.defineProperty(globalThis, property, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, property, original);
      else Reflect.deleteProperty(globalThis, property);
    });
  }
  const requests: { url: string; options: RequestInit; reply: (status?: number, extra?: Record<string, unknown>) => void }[] = [];
  t.mock.method(globalThis, "fetch", (url: string, options: RequestInit) => new Promise<Response>((resolve, reject) => {
    const id = decodeURIComponent(url.split("/").at(-1)!.slice(0, -5));
    requests.push({
      url,
      options,
      reply: (status = 200, extra) => resolve(Response.json({ id, title: id, content: "본문", comments: ["미사용"], ...extra }, { status })),
    });
    options.signal?.addEventListener("abort", () => reject(options.signal?.reason), { once: true });
  }));
  return { requests, connection };
}

const tick = () => new Promise<void>(resolve => setImmediate(resolve));

test("reader displays the card photo when an older detail has no body images", async (t) => {
  const { requests } = mockTransport(t);
  const originalUrl = "https://example.test/photo";
  const thumbnail = "/photos/article.jpg";
  const reading = loadReaderArticle("thumbnail-only", { originalUrl, thumbnail }, new AbortController().signal, false);
  requests[0].reply(200, { content: null });

  const result = await reading;
  assert.equal(result.status, "ready");
  assert.deepEqual(result.article.images, [{ url: thumbnail, alt: "" }]);
});

test("reader adopts a single speculative request and reuses only a recent projection", async (t) => {
  const { requests } = mockTransport(t);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const id = "hover-reader";

  prefetchHomeReader(id);
  prefetchHomeReader(id);
  prefetchHomeReader("other-hover-reader");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].options.mode, "same-origin");

  const leaving = new AbortController();
  const first = getHomeReaderData(id, leaving.signal, false);
  const second = getHomeReaderData(id, new AbortController().signal, false);
  leaving.abort();
  assert.deepEqual(await first, { status: "error" });
  assert.equal(requests[0].options.signal?.aborted, false);

  requests[0].reply();
  const saved = await second;
  assert.equal(saved.status, "ready");
  assert.ok(!("comments" in saved.data));
  assert.deepEqual(saved.data.clusterMembers, []);
  assert.deepEqual(await getHomeReaderData(id, new AbortController().signal, false), saved);
  assert.equal(requests.length, 1);

  now += 46_000;
  const expired = getHomeReaderData(id, new AbortController().signal, false);
  assert.equal(requests.length, 2);
  requests[1].reply();
  assert.deepEqual(await expired, saved);
});

test("reader projects unique related posts with usable IDs and safe original links", async (t) => {
  const { requests } = mockTransport(t);
  const reading = getHomeReaderData("reader-cluster", new AbortController().signal, false);
  requests[0].reply(200, { clusterMembers: [
    { id: "reader-cluster", site: "first", title: "현재 글" },
    { id: "../invalid", site: "first", title: "잘못된 ID" },
    { id: "no-title", site: "first", title: " " },
    { id: "no-site", site: 42, title: "잘못된 출처" },
    { id: "related", site: " first ", siteName: " 첫 번째 ", title: " 관련 글 ", url: "https://example.com/post" },
    { id: "related", site: "first", title: "중복 글" },
    { id: "unsafe", site: "second", title: "링크 없는 글", url: "javascript:alert(1)" },
    { id: "older", site: "third", title: "이전 응답" },
  ] });

  const result = await reading;
  assert.equal(result.status, "ready");
  assert.deepEqual(result.data.clusterMembers, [
    { id: "related", site: "first", siteName: "첫 번째", title: "관련 글", originalUrl: "https://example.com/post" },
    { id: "unsafe", site: "second", siteName: null, title: "링크 없는 글", originalUrl: null },
    { id: "older", site: "third", siteName: null, title: "이전 응답", originalUrl: null },
  ]);
});

test("a speculative miss gives active readers one shared foreground retry", async (t) => {
  const { requests, connection } = mockTransport(t);
  const id = "hover-reader-miss";
  prefetchHomeReader(id);
  const first = getHomeReaderData(id, new AbortController().signal, false);
  const second = getHomeReaderData(id, new AbortController().signal, false);
  requests[0].reply(404);
  await tick();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].options.mode, undefined);
  assert.equal(requests[1].options.cache, "reload");
  requests[1].reply(410);
  assert.deepEqual(await first, { status: "missing" });
  assert.deepEqual(await second, { status: "missing" });

  connection.saveData = true;
  prefetchHomeReader(id);
  assert.equal(requests.length, 2);
  const retry = getHomeReaderData(id, new AbortController().signal, true);
  assert.equal(requests.length, 3);
  assert.equal(requests[2].options.cache, "reload");
  requests[2].reply();
  assert.equal((await retry).status, "ready");
});

test("a touch click overlaps navigation and hands off an early success or 404 only once", async t => {
  const { requests, connection } = mockTransport(t);
  connection.saveData = true;
  for (const [i, code] of [200, 404].entries()) {
    const id = "reader-navigation-" + i;
    startHomeReaderNavigation(id);
    assert.equal(requests.length, i + 1);
    requests[i].reply(code);
    await tick();
    const a = getHomeReaderData(id, new AbortController().signal, false);
    const b = getHomeReaderData(id, new AbortController().signal, false);
    assert.equal(requests.length, i + 1);
    assert.equal((await a).status, i === 0 ? "ready" : "missing");
    assert.deepEqual(await b, await a);
  }
});

test("abandoned clicks release foreground work while a mounted reader keeps the request", async t => {
  const { requests } = mockTransport(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  startHomeReaderNavigation("navigation-abandoned");
  startHomeReaderNavigation("navigation-joined");
  const joined = getHomeReaderData("navigation-joined", new AbortController().signal, false);
  t.mock.timers.tick(5000);
  assert.equal(requests[0].options.signal?.aborted, true);
  assert.equal(requests[1].options.signal?.aborted, false);
  requests[1].reply();
  assert.equal((await joined).status, "ready");
});

test("foreground readers can rejoin in the same turn and cancel when the last one leaves", async (t) => {
  const { requests } = mockTransport(t);
  const id = "foreground-reader";
  const firstReader = new AbortController();
  const first = getHomeReaderData(id, firstReader.signal, false);
  firstReader.abort();

  const remount = new AbortController();
  const second = getHomeReaderData(id, remount.signal, false);
  assert.deepEqual(await first, { status: "error" });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].options.signal?.aborted, false);

  remount.abort();
  assert.deepEqual(await second, { status: "error" });
  await tick();
  assert.equal(requests[0].options.signal?.aborted, true);
});

test("the speculative deadline cancels idle work while allowing a clicked reader to finish", async (t) => {
  const { requests } = mockTransport(t);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });

  prefetchHomeReader("idle-speculation");
  t.mock.timers.tick(5_000);
  assert.equal(requests[0].options.signal?.aborted, true);

  const id = "adopted-speculation";
  prefetchHomeReader(id);
  const reading = getHomeReaderData(id, new AbortController().signal, false);
  t.mock.timers.tick(5_000);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].options.signal?.aborted, false);
  requests[1].reply();
  assert.equal((await reading).status, "ready");
});
