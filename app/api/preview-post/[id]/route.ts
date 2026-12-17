import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { developmentPreviewKey, previewVersion } from "@/lib/home-preview";
import { getPostDetail } from "@/lib/queries";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const key = developmentPreviewKey();
  const host = request.headers.get("host") ?? "";
  const { id } = await context.params;
  if (!key || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) || !/^[a-f0-9]{16}$/.test(id)) {
    return new Response(null, { status: 404, headers });
  }

  // Same serializer as build-post-json, one read-only snapshot for the
  // selected window, deletion check, article, media and visible comments.
  const result = await db.transaction(async tx => {
    const version = await tx.execute(sql`
      SELECT v.home_key, v.post_ids FROM (${previewVersion(key)}) v
      JOIN posts p ON p.id = ${id} AND NOT p.is_deleted AND p.id = ANY(v.post_ids)
    `);
    const row = version.rows[0];
    if (!row || !Array.isArray(row.post_ids) || !row.post_ids.includes(id)) return null;
    const post = await getPostDetail(id, tx);
    if (!post) return null;
    const eligible = new Set(row.post_ids);
    return { ...post, clusterMembers: post.clusterMembers.filter(member => eligible.has(member.id)) };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
  return result ? Response.json(result, { headers }) : new Response(null, { status: 404, headers });
}
