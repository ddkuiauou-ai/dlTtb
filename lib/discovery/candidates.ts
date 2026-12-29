import { sql } from "drizzle-orm";
import type { HomeReader } from "../db";
import { getHomeReaderHttpUrl } from "../home-reader";
import { getCommunityName } from "../community-sites";
import type { Corpus, Post, Visit } from "./model";

type RawPost = Omit<Post, "name" | "files">;

export async function readCandidates(
  tx: HomeReader, clock: { end: number; post_ids: string[] },
  from: number,
): Promise<Corpus> {
  const scope = sql`SELECT unnest(${sql.param(clock.post_ids)}::text[]) AS id,
    ${new Date(clock.end).toISOString()}::timestamptz AS until`;
  const { rows } = await tx.execute<RawPost & { photoKey: string | null }>(sql`
    WITH scope AS MATERIALIZED (${scope}), candidates AS MATERIALIZED (
      SELECT p.id,p.site,p.board,p.post_id,p.title,p.url,p.timestamp,p.category,p.image_count,
        left(coalesce(p.content,''),3500) AS body,
        (SELECT min(cp.cluster_id::text) FROM cluster_posts cp WHERE cp.post_id=p.id) AS legacy,
        (EXISTS (SELECT 1 FROM post_rotation r WHERE r.post_id=p.id AND r.suppressed_until>=now()
          AND r.window_label IN ('3h','6h','24h','1w'))
        OR EXISTS (SELECT 1 FROM cluster_posts cp JOIN cluster_rotation r USING(cluster_id)
          WHERE cp.post_id=p.id AND r.suppressed_until>=now() AND r.window_label IN ('3h','6h','24h','1w'))) AS cooling
      FROM scope h JOIN posts p USING (id) LEFT JOIN is_post_state st ON st.post_id=p.id
      WHERE NOT p.is_deleted AND p.timestamp<=h.until AND coalesce(st.first_seen_at,p.crawled_at)<=now()
        AND NOT (p.site='slrclub' AND p.board='hot_article'
          AND starts_with(coalesce(p.content_html,''),'<div id="reportbox"')
          AND strpos(coalesce(p.content,''),'로그인을 하셔야 열람이 가능합니다')>0)
    ), images AS (
      SELECT ie.post_id,e.analysis_published_request,
        CASE WHEN count(*)=1 THEN min(CASE
          WHEN p.image_count=1 AND pi.width>=250 AND pi.height>=250 AND pi.file_size>=16000 AND length(ie.caption)>=20
          THEN concat_ws(':',pi.width,pi.height,pi.file_size,ie.caption) END) END AS photo_key,
        array_agg(left(array_to_string(ARRAY(SELECT jsonb_array_elements_text(ie.ocr_lines)),' '),4000)
          ORDER BY pi.id) AS lines
      FROM candidates p JOIN is_analysis_inputs i ON i.post_id=p.id
      JOIN post_enrichment e ON e.post_id=p.id AND e.analysis_input_hash=i.input_hash
      JOIN post_images pi ON pi.post_id=p.id
      JOIN post_image_enrichment ie ON ie.post_id=p.id AND ie.url_hash=pi.url_hash
      JOIN is_analysis_outputs o ON o.request_id=e.analysis_published_request AND o.stage_key='vlm:'||pi.url_hash
      WHERE e.analysis_published_rank=2 AND ie.enriched_at=e.fused_at AND o.completed_at<=e.fused_at
        AND o.parsed_ref IS NOT NULL AND jsonb_typeof(ie.ocr_lines)='array'
      GROUP BY ie.post_id,e.analysis_published_request
    ), media AS (
      SELECT post_id,array_agg(DISTINCT url_hash) FILTER(WHERE type IN ('video','mp4')) AS videos,
        array_agg(DISTINCT video_id) FILTER(WHERE type='youtube' AND video_id ~ '^[A-Za-z0-9_-]{11}$') AS youtube
      FROM post_embeds WHERE post_id IN (SELECT id FROM candidates) GROUP BY post_id
    )
    SELECT p.id,p.site,p.board,p.post_id AS number,p.title,p.body,p.url,p.legacy,p.cooling,
      coalesce(p.image_count,0) AS "imageCount",(extract(epoch FROM p.timestamp)*1000)::float8 AS time,
      (extract(epoch FROM d.computed_at)*1000)::float8 AS decision,d.flags,
      coalesce(d.intent='fun' OR 'humor'=ANY(d.flags),false) AS playful,
      CASE WHEN d.flags IS NOT NULL THEN e.fused_categories ELSE '[]'::jsonb END AS labels,
      coalesce(e.fused_keywords,'[]'::jsonb) AS keywords,
      images.photo_key AS "photoKey",coalesce(images.lines,'{}') AS ocr,
      coalesce(m.videos,'{}') AS videos,coalesce(m.youtube,'{}') AS youtube
    FROM candidates p
    LEFT JOIN is_analysis_inputs i ON i.post_id=p.id
    LEFT JOIN post_enrichment e ON e.post_id=p.id AND e.analysis_input_hash=i.input_hash AND e.fused_at<=now()
    LEFT JOIN is_analysis_requests pub ON pub.request_id=e.analysis_published_request
      AND pub.post_id=p.id AND pub.input_hash=i.input_hash AND pub.generation=e.analysis_generation
    LEFT JOIN images ON images.post_id=p.id AND images.analysis_published_request=pub.request_id
    LEFT JOIN media m ON m.post_id=p.id
    LEFT JOIN LATERAL (
      SELECT d.flags,d.intent,d.computed_at FROM is_post_decisions d
      WHERE d.post_id=p.id AND d.method='kanana' AND d.input_hash=i.input_hash
        AND d.native_category=coalesce(p.category,'') AND d.visual_request=pub.request_id
        AND pub.config->>'final_classifier'='kanana-v1' AND d.computed_at<=now()
        AND d.evidence ? 'category' AND e.fused_categories ? (d.evidence->>'category')
      ORDER BY d.computed_at DESC,d.receipt_key LIMIT 1
    ) d ON true ORDER BY p.timestamp,p.id
  `);
  const { rows: visits } = await tx.execute<Visit>(sql`
    WITH observations AS MATERIALIZED (
      SELECT v.run_id,v.site,v.board,v.observed_at,r.post_id,r.comment_count AS comments,r.like_count AS likes
      FROM is_list_visits v JOIN is_list_reactions r USING(run_id)
      WHERE v.observed_at >= ${new Date(from).toISOString()}::timestamptz
        AND v.observed_at<=${new Date(clock.end).toISOString()}::timestamptz
    ), typical AS (
      SELECT run_id,
        CASE WHEN count(comments)>=5 THEN greatest(2,percentile_cont(.5) WITHIN GROUP(ORDER BY comments)) END AS "commentMedian",
        CASE WHEN count(likes)>=5 THEN greatest(4,percentile_cont(.5) WITHIN GROUP(ORDER BY likes)) END AS "likeMedian"
      FROM observations GROUP BY run_id
    )
    SELECT p.id,(extract(epoch FROM o.observed_at)*1000)::float8 AS at,
      o.comments::float8 AS comments,o.likes::float8 AS likes,t."commentMedian",t."likeMedian"
    FROM observations o JOIN typical t USING(run_id) JOIN posts p USING(site,board,post_id)
    JOIN (${scope}) h ON h.id=p.id WHERE o.observed_at>=p.timestamp AND NOT p.is_deleted
    ORDER BY o.observed_at,o.run_id
  `);
  // Caption matches can shortlist files to measure, never prove identity.
  const photos = new Map<string, string[]>();
  const posts = rows.map(({ photoKey, ...p }) => {
    if (photoKey) {
      const ids = photos.get(photoKey) ?? [];
      ids.push(p.id);
      photos.set(photoKey, ids);
    }
    return { ...p, name: getCommunityName(p.site), url: getHomeReaderHttpUrl(p.url),
      files: [] };
  });
  const photoCandidates = [...photos.values()].filter(ids => ids.length > 1);
  return { end: clock.end, posts, visits, photoCandidates };
}
