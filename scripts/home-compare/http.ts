import { randomUUID } from "node:crypto";
import type { RequestListener } from "node:http";
import type { loadArticle, loadComparison } from "./snapshot";

export const port = 5006;
const html = `<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>홈 비교 · 모봄</title>
<link rel="stylesheet" href="/style.css">
<script defer src="/app.js"></script>
</head><body><div id="root"><p class="starting">모봄 홈 비교를 준비하고 있어요.</p></div></body></html>`;

// No routes are registered with the public Next.js app. No arbitrary URLs,
// file names, home keys or raw post IDs can be passed to the database.
export function comparisonHandler(
  compare: typeof loadComparison,
  article: typeof loadArticle,
  assets: { script: Buffer; css: Buffer },
): RequestListener {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const allowed = new Map<string, Set<string>>();
  let active: ReturnType<typeof compare> | undefined;
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'self'; img-src https: 'self'; media-src https:; style-src 'self' 'unsafe-inline'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'");
    const reply = (status: number, value: string | Buffer = "", mime = "application/json") => {
      res.writeHead(status, { "Content-Type": mime + "; charset=utf-8" });
      res.end(value);
    };
    const host = req.headers.host;
    if (!host || !hosts.has(host) || req.headers["sec-fetch-site"] === "cross-site"
      || (req.headers.origin && req.headers.origin !== "http://" + host)) return reply(403);
    if (req.method !== "GET") return reply(405);
    const path = req.url ?? "";
    if (path === "/") return reply(200, html, "text/html");
    if (path === "/app.js") return reply(200, assets.script, "text/javascript");
    if (path === "/style.css") return reply(200, assets.css, "text/css");
    if (path === "/favicon.ico") return reply(204);
    try {
      if (path === "/snapshot") {
        active ??= compare().finally(() => { active = undefined; });
        const result = await active;
        if (!result) return reply(404);
        const token = randomUUID();
        allowed.set(token, result.allowed);
        if (allowed.size > 12) allowed.delete(allowed.keys().next().value!);
        return reply(200, JSON.stringify({ token, ...result.view }));
      }
      const match = /^\/article\/([a-f0-9-]{36})\/([a-f0-9]{16})$/.exec(path);
      if (match) {
        const ids = allowed.get(match[1]);
        if (!ids?.has(match[2])) return reply(404);
        const result = await article(match[2], ids);
        if (result) return reply(200, JSON.stringify(result));
      }
      return reply(404);
    } catch {
      // A DB error may contain the entire statement and its private arguments.
      return reply(503);
    }
  };
}
