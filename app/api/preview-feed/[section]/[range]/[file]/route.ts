import { developmentPreviewKey } from "@/lib/home-preview";
import { CATEGORIES, previewFeed } from "@/lib/preview-feed";
import { ALL_RANGES } from "@/lib/types";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
type Params = { section: string; range: string; file: string };

export async function GET(request: Request, context: { params: Promise<Params> }) {
  const key = developmentPreviewKey();
  const host = request.headers.get("host") ?? "";
  const { section, range, file } = await context.params;
  const period = ALL_RANGES.find(r => r === range);
  const match = /^page-([1-9][0-9]{0,4})[.]json$/.exec(file);
  if (!key || !/^(?:localhost|127[.]0[.]0[.]1|\[::1\])(?::\d+)?$/i.test(host)
    || !period || !(section === "fresh" ? period === "24h" : CATEGORIES.includes(section))
    || (!match && file !== "manifest.json")) {
    return new Response(null, { status: 404, headers });
  }
  const page = match ? Number(match[1]) : null;
  const { posts, ...manifest } = await previewFeed(key, section, period, page);
  if (page && page > manifest.pages && page !== 1) return new Response(null, { status: 404, headers });
  return Response.json(page ? { ...manifest, page, posts } : manifest, { headers });
}
