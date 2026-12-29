import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { db, type HomeReader } from "./db";
import { previewVersion } from "./home-preview";
import { categoryWhere, hydratePosts, uniqueLatestIds } from "./queries";
import type { Range } from "./types";

export const CATEGORIES = ['news', 'humor', 'moving', 'info', 'qna', 'review', 'debate', 'back', 'zzal', 'politics', 'shopping', 'etc', 'video', 'youtube', 'it', 'sports', 'game', 'all'];
const hours = { "3h": 3, "6h": 6, "24h": 24, "1w": 168 };
type Card = { post_id: string; source_posts?: string[]; cluster_id?: string | null };

// SSR and subsequent local pages must use the same ordered IDs. The window end
// freezes age eligibility while scrolling. No public files or exposure writes.
export async function previewFeed(key: string, section: string, range: Range, page: number | null, reader: HomeReader = db) {
  const fresh = section === "fresh";
  const pageSize = fresh ? 36 : 30;
  const result = await reader.execute(sql`
    SELECT v.home_key, v.cards, ARRAY(
      SELECT p.id FROM posts p
      ${categoryWhere(fresh ? "all" : section)}
      AND NOT p.is_deleted AND p.id = ANY(v.post_ids)
      AND p.timestamp BETWEEN v.window_end - ${hours[range]} * INTERVAL '1 hour' AND v.window_end
      ORDER BY p.timestamp DESC, p.id ASC
    ) AS ids
    FROM (${previewVersion(key)}) v
  `);
  const row = result.rows[0] as { home_key: string; cards: Record<string, Card[]>; ids: string[] } | undefined;
  if (!row) throw new Error("Missing preview window");
  const top = fresh ? Object.values(row.cards).flat() : [];
  const ids = fresh ? await uniqueLatestIds(row.ids,
    top.flatMap(c => [c.post_id, ...(c.source_posts ?? [])]),
    top.flatMap(c => c.cluster_id ? [c.cluster_id] : []), reader) : row.ids;
  // A browser can have an older, URL-only page for this very same window and ID list.
  const generatedAt = createHash("sha256").update(JSON.stringify(["thumbnail-meta-v2", row.home_key, ids])).digest("hex");
  const pages = Math.ceil(ids.length / pageSize);
  const posts = page === null ? [] : await hydratePosts(ids.slice((page - 1) * pageSize, page * pageSize), reader);
  return { generatedAt, pageSize, pages, lastPage: Math.max(1, pages), hasMore: pages > 1, posts };
}
