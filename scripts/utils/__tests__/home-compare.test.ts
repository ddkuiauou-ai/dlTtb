import assert from "node:assert/strict";
import test from "node:test";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isRead, minute, withinHours, type Story } from "../../home-compare/model";
import { mediaUrl, type LocalSnapshot } from "../../home-compare/snapshot";
import { comparisonHandler } from "../../home-compare/http";

const end = Date.UTC(2026, 11, 27, 10);
test("filter a saved comparison by its cutoff and all visible sources", () => {
  const card: Story = {
    id: "a", site: "site", name: "게시판", title: "카드", time: end - 180 * minute,
    url: null, image: null, comments: 2, likes: 1, label: "", reason: "", categories: [], sources: [],
  };
  assert.ok(withinHours(card, end, 3));
  assert.ok(!withinHours({ ...card, time: card.time - 1 }, end, 3));
  assert.ok(!withinHours({ ...card, time: end + 1 }, end, 3));
  assert.ok(!isRead(card, new Set(["b"])));
  assert.ok(isRead({ ...card, sources: [{ ...card, id: "b" }] }, new Set(["b"])));
});

test("reader accepts only available HTTPS media without credentials", () => {
  for (const s of ["", "javascript:alert(1)", "//example.org", "https://user:pass@example.org",
    "http://example.org", "https://img.arcalive.net/a.png", "https://example.org/a?expires=1"]) {
    assert.equal(mediaUrl(s, end), null);
  }
  assert.equal(mediaUrl("https://example.org/a.png", end), "https://example.org/a.png");
});

test("local comparison refuses arbitrary hosts, scope, ID, mutations and obsolete snapshot tokens", async () => {
  const id = "abc123abc123abcd";
  const frame: LocalSnapshot = {
    allowed: new Set([id]), view: { end, previous: [], current: [] },
  };
  let reads = 0;
  let state: "ok" | "missing" | "failed" = "ok";
  const handler = comparisonHandler(async () => {
    if (state === "failed") throw new Error("PRIVATE");
    return state === "missing" ? null : frame;
  }, async () => { reads++; return { text: "body", media: [] }; }, { script: Buffer.alloc(0), css: Buffer.alloc(0) });
  async function request(url: string, options = {}) {
    let code = 0, body = "";
    const headers: Record<string, string> = {};
    await handler({ headers: { host: "127.0.0.1:5006" }, method: "GET", url, ...options } as IncomingMessage, {
      setHeader(key: string, value: string) { headers[key] = value; },
      writeHead(status: number) { code = status; },
      end(result: string) { body = result; },
    } as unknown as ServerResponse);
    assert.equal(headers["Cache-Control"], "private, no-store");
    return { code, body };
  }
  const path = "/snapshot";
  assert.equal((await request(path, { method: "POST" })).code, 405);
  for (const headers of [{ host: "other:5006" }, { host: "localhost:5006", origin: "https://other.invalid" },
    { host: "127.0.0.1:5006", "sec-fetch-site": "cross-site" }]) assert.equal((await request(path, { headers })).code, 403);
  assert.equal((await request(path + "?key=latest")).code, 404);
  assert.equal((await request("/snapshot?ago=180")).code, 404);
  state = "missing";
  assert.equal((await request(path)).code, 404);
  state = "failed";
  assert.deepEqual(await request(path), { code: 503, body: "" });
  state = "ok";
  const data = JSON.parse((await request(path)).body);
  assert.ok(!("allowed" in data));
  const article = "/article/" + data.token + "/";
  assert.equal((await request(article + "ffffffffffffffff")).code, 404);
  assert.equal((await request(article + id)).code, 200);
  for (let i = 0; i < 12; i++) await request(path);
  assert.equal((await request(article + id)).code, 404);
  assert.equal(reads, 1);
});
