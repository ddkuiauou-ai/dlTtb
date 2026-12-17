import { sql, type SQL } from "drizzle-orm";

// Keep priority aligned with is_temporal.field_decisions.READ_SPECS.
// A failed or pending upgrade must not hide an otherwise current decision.
const specs = [
  "a05382906d9220f8c0479cf5d56ad546838307ac0cf0967203b6592339f558b2",
  "c496e32085a7d96854a500c3b879fff727f6a68cd759f4fcab297c5d21a16e01",
  "a15f39dfd3580f56374cf3f21a98af6b03906c818836e8ca8510ee658ccd532d",
  "f8a4307cfa464d26e04e25500aae427ce0f8b4abb18d03c3b565bcc4e4d5358b",
];

// NULL keeps the old categories for unclassified posts. Only expose labels,
// never decision scores, raw model output or the text used for inference.
export function kananaCategories(postId: SQL) {
  const versions = sql`ARRAY[${sql.join(specs.map(value => sql`${value}`), sql`, `)}]::text[]`;
  return sql<string[] | null>`(
    SELECT CASE
      WHEN d.intent = 'unknown' AND d.topic NOT IN ('politics','tech','game','sports')
        AND NOT (d.flags && ARRAY['moving','humor','sale']) THEN COALESCE((
          SELECT jsonb_agg(category ORDER BY pos)
          FROM jsonb_array_elements_text(pub.fused_categories) WITH ORDINALITY AS prior(category, pos)
          WHERE lower(category) NOT IN ('정보', 'info')
        ), '["기타"]'::jsonb)
      ELSE COALESCE(NULLIF(to_jsonb(array_remove(ARRAY[
        CASE d.topic WHEN 'tech' THEN 'IT' WHEN 'politics' THEN '정치'
          WHEN 'sports' THEN '스포츠' WHEN 'game' THEN '게임' END,
        CASE d.intent WHEN 'news' THEN '뉴스' WHEN 'ask' THEN '질문'
          WHEN 'review' THEN '후기' WHEN 'opinion' THEN '토론' END,
        CASE WHEN d.intent = 'info' AND NOT visual.humor_only
          OR (d.intent IN ('review','chat') AND 'useful' = ANY(d.flags)) THEN '정보' END,
        CASE WHEN d.intent = 'deal' OR 'sale' = ANY(d.flags) THEN '쇼핑' END,
        CASE WHEN visual.humor_only OR d.intent = 'fun' OR 'humor' = ANY(d.flags) THEN '유머' END,
        CASE WHEN 'moving' = ANY(d.flags) THEN '감동' END,
        CASE WHEN pub.fused_categories ?| ARRAY['후방','back'] THEN '후방' END,
        CASE WHEN pub.fused_categories ?| ARRAY['짤','zzal'] THEN '짤' END
      ]::text[], NULL)), '[]'::jsonb), '["기타"]'::jsonb)
    END
    FROM is_post_decisions d
    JOIN is_analysis_inputs i ON i.post_id = d.post_id AND i.input_hash = d.input_hash
    JOIN posts src ON src.id = d.post_id AND d.native_category = COALESCE(src.category, '')
    LEFT JOIN post_enrichment pub ON pub.post_id = d.post_id
    CROSS JOIN LATERAL (
      SELECT COALESCE(d.intent = 'info' AND d.visual_request IS NOT NULL
        AND (pub.fused_categories = '["유머"]'::jsonb OR pub.fused_categories = '["humor"]'::jsonb)
        AND NOT (d.flags && ARRAY['useful','promo'])
        AND jsonb_typeof(d.evidence->'scores'->'humor') = 'number'
        AND d.evidence->'scores'->'humor' >= '0.5'::jsonb, FALSE) AS humor_only
    ) visual
    WHERE d.post_id = ${postId} AND d.method = 'kanana' AND NOT src.is_deleted
      AND d.spec_hash = ANY(${versions})
      AND (d.visual_request IS NULL OR (
        d.visual_request = pub.analysis_published_request
        AND d.input_hash = pub.analysis_input_hash AND pub.fused_at <= now()
      ))
    ORDER BY array_position(${versions}, d.spec_hash), d.computed_at DESC, d.receipt_key
    LIMIT 1
  )`;
}
