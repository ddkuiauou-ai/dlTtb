import { sql, type SQL } from "drizzle-orm";
import { db, type HomeReader } from "./db";
import { getHomeReaderHttpUrl } from "./home-reader";
import { planListThumbnail } from "./list-thumbnail";
import { LIST_IMAGE_BYTE_LIMIT, LIST_IMAGE_PIXEL_LIMIT, type Post } from "./types";

// Only compare sources already selected for the same issue. Prefer the
// publisher's own thumbnail whenever it exists.
export async function findIssueCovers(cards: Post[], reader: HomeReader = db) {
  const candidates: SQL[] = [];
  for (const post of cards) {
    const photo = post.thumbnailMeta;
    if (!post.clusterId || !post.alternatives?.length || !post.thumbnail ||
        !photo?.bytes || photo.bytes < LIST_IMAGE_BYTE_LIMIT || photo.animated !== false ||
        !photo.width || !photo.height || post.title.trim().length < 8 ||
        planListThumbnail(post.thumbnail, post.url, post.communityId, photo).src) continue;

    for (const peer of post.alternatives) {
      const copy = peer.thumbnailMeta;
      if (peer.clusterId !== post.clusterId || peer.title !== post.title ||
          !getHomeReaderHttpUrl(peer.thumbnail)?.startsWith("https://") || peer.thumbnail === post.thumbnail ||
          !copy?.bytes || copy.bytes >= LIST_IMAGE_BYTE_LIMIT || copy.bytes * 2 > photo.bytes ||
          copy.animated !== false || !/^image\/(jpeg|webp|png|avif)$/.test(copy.mime ?? "") ||
          !copy.width || !copy.height || copy.width * copy.height >= LIST_IMAGE_PIXEL_LIMIT ||
          Math.abs((copy.width * photo.height) / (photo.width * copy.height) - 1) > 0.001) continue;
      candidates.push(sql`(${post.id}, ${post.thumbnail}, ${peer.id}, ${peer.thumbnail}, ${copy.bytes}::bigint)`);
    }
  }
  const covers = new Map<string, string>();
  if (!candidates.length) return covers;

  // Matching titles and dimensions alone can describe different pictures.
  // Compare distinct lines for the exact attachments in SQL. Only IDs leave
  // the database, and both posts must contain exactly one picture.
  try {
    const result = await reader.execute<{ id: string; cover: string }>(sql`
      WITH pairs(id, photo, cover, copy, bytes) AS (VALUES ${sql.join(candidates, sql`, `)})
      SELECT DISTINCT ON (p.id) p.id, p.cover
      FROM pairs p
      JOIN post_image_enrichment a ON a.post_id = p.id AND a.image_url = p.photo
      JOIN post_image_enrichment b ON b.post_id = p.cover AND b.image_url = p.copy
      WHERE (SELECT count(*) FROM post_images WHERE post_id = p.id) = 1
        AND (SELECT count(*) FROM post_images WHERE post_id = p.cover) = 1
        AND EXISTS (
          SELECT 1 FROM (
            SELECT jsonb_array_elements_text(a.ocr_lines) AS line
            INTERSECT
            SELECT jsonb_array_elements_text(b.ocr_lines)
          ) shared
          WHERE length(btrim(line)) >= 12
          HAVING count(*) >= 2 AND sum(length(btrim(line))) >= 40
            AND count(*) * 3 >= 2 * greatest(jsonb_array_length(a.ocr_lines), jsonb_array_length(b.ocr_lines))
        )
      ORDER BY p.id, p.bytes, p.cover
    `);
    for (const row of result.rows) covers.set(row.id, row.cover);
  } catch {
    // Optional analysis can be unavailable. Keep the original media policy.
  }
  return covers;
}
