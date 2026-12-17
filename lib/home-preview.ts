import { sql } from "drizzle-orm";

export function developmentPreviewKey() {
  const key = process.env.MOBOM_HOME_PREVIEW_KEY;
  if (process.env.NODE_ENV !== "development" || process.env.NEXT_PHASE === "phase-production-build"
      || process.env.MOBOM_HOME_KEY || !key) return null;
  return key === "latest" || /^[a-f0-9]{64}$/.test(key) ? key : null;
}

// Select the version before checking membership. A post removed in the
// latest window must never make us search back through older versions.
export function previewVersion(key: string) {
  return sql`
    SELECT home_key, post_ids, window_end, computed_at, cards FROM is_list_home
    WHERE scope = 'selected_posts' AND window_end <= NOW() AND computed_at <= NOW()
      ${key === "latest" ? sql`` : sql`AND home_key = ${key}`}
    ORDER BY window_end DESC, computed_at DESC, home_key LIMIT 1
  `;
}

// First-page fresh/category queries also read posts during ingestion,
// before the next trial window includes them. Keep those IDs off the page.
export function previewListFilter() {
  const key = developmentPreviewKey();
  return key ? sql`AND p.id IN (SELECT unnest(v.post_ids) FROM (${previewVersion(key)}) v)` : sql``;
}
