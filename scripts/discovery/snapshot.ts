import path from "node:path";
import { sql } from "drizzle-orm";
import type { HomeReader } from "../../lib/db";
import { readCandidates } from "../../lib/discovery/candidates";
import { validateEdition, type Edition } from "../../lib/discovery/edition";
import { emptyArchive, olderCandidates, type Archive } from "../../lib/discovery/identity";
import { hour } from "../../lib/discovery/rank";
import { attachments, optionalJson, type openMedia } from "./media";

type Clock = { scope:"selected_posts" | "global"; end:number; post_ids:string[]; key?:string; keywords?:{keyword:string; count:number}[] };
// Only known, non-sensitive messages from our input checks go to the console.
// A driver error may include the query, connection details and input list.
export class DiscoveryInputError extends Error {}

export async function loadHistory(root: string, preview: boolean) {
  const previous = await optionalJson<Edition | null>(path.join(root, "current.json"), null);
  const index = await optionalJson<Archive | null>(path.join(root, "index-v1.json"), null);
  if (!previous && !index) return { previous: null, archive: emptyArchive() };
  if (!previous || !index || index.version !== 1 || !index.entries) {
    throw new DiscoveryInputError("Incomplete discovery history. Restore current.json and index-v1.json from the same build.");
  }
  validateEdition(previous, preview);
  const known = new Map(Object.values(index.entries).map(row => [row.id, row.uuid]));
  if (Object.entries(previous.published ?? {}).some(([id, uuid]) => known.get(id) !== uuid)) {
    throw new DiscoveryInputError("The issue index does not match the saved edition.");
  }
  return { previous, archive: index };
}

export function scopeSettings(preview:boolean, env:NodeJS.ProcessEnv) {
  const local = env.MOBOM_HOME_PREVIEW_KEY;
  const global = env.MOBOM_HOME_KEY;
  if ((preview && (global || env.NODE_ENV==="production" || env.NEXT_PHASE==="phase-production-build")) ||
    (!preview && local)) throw new DiscoveryInputError("Preview and public builds must be separate");
  const key = preview ? local || "latest" : global;
  if (key && !(preview && key==="latest") && !/^[a-f0-9]{64}$/.test(key)) throw new DiscoveryInputError("Invalid edition key");
  return key;
}
export async function readWindow(tx: HomeReader, key: string | undefined, preview: boolean) {
  // A global home version has an EMPTY post_ids array by contract. Its
  // window_end is the cutoff for the public corpus, never a preview fallback.
  const cutoff = key ? sql`
    SELECT home_key, window_end FROM is_list_home
    WHERE home_key=${key} AND scope='global' AND cardinality(post_ids)=0
      AND window_end>NOW()-INTERVAL '3 hours' AND computed_at BETWEEN window_end AND NOW()
  ` : sql`SELECT NULL::text AS home_key, NOW() AS window_end`;
  const { rows: [clock] } = await tx.execute<Clock>(preview ? sql`
    SELECT scope, home_key AS key, post_ids, (extract(epoch FROM window_end)*1000)::float8 AS "end",
      keywords_6h AS keywords
    FROM is_list_home WHERE scope='selected_posts' AND cardinality(post_ids)>0
      AND computed_at BETWEEN window_end AND NOW()
      ${key==="latest" ? sql`` : sql`AND home_key=${key}`}
    ORDER BY window_end DESC,computed_at DESC,home_key LIMIT 1
  ` : sql`
    SELECT 'global' AS scope, h.home_key AS key, (extract(epoch FROM h.window_end)*1000)::float8 AS "end",
      ARRAY(
        SELECT p.id FROM posts p
        WHERE NOT p.is_deleted AND p.timestamp BETWEEN h.window_end-INTERVAL '7 days' AND h.window_end
        ORDER BY p.timestamp DESC,p.id
      ) AS post_ids
    FROM (${cutoff}) h
  `);
  if (!clock || !Number.isFinite(clock.end) || !Array.isArray(clock.post_ids)) {
    throw new DiscoveryInputError(preview
      ? "No valid discovery window for selected_posts. Check the development database and preview key."
      : "No valid discovery window for the public key. Check scope and the three-hour cutoff.");
  }
  return { ...clock, key: clock.key ?? undefined };
}

export async function snapshot(tx: HomeReader, key:string | undefined, preview:boolean,
  media: Awaited<ReturnType<typeof openMedia>>) {
  await tx.execute(sql`SET LOCAL statement_timeout='60s'`);
  const clock = await readWindow(tx, key, preview);
  const corpus = await readCandidates(tx,clock,clock.end - 24*hour);
  const items = await attachments(tx,corpus.posts.map(p=>p.id));
  media.apply(corpus.posts,items);
  // Exposure limits are recommendation constraints. Keep chronological
  // browsing independent, matching the live-seed-dedupe contract.
  const {rows:fresh} = await tx.execute<{id:string}>(sql`
    SELECT p.id FROM posts p WHERE NOT p.is_deleted AND p.id=ANY(${sql.param(clock.post_ids)}::text[])
      AND p.timestamp BETWEEN ${new Date(clock.end-24*hour).toISOString()}::timestamptz
      AND ${new Date(clock.end).toISOString()}::timestamptz ORDER BY p.timestamp DESC,p.id ASC
  `);
  return {clock,corpus,items,fresh:fresh.map(r=>r.id)};
}

// Look back after measuring today's media. Matching an old fingerprint on
// the very first run must not depend on the file having been cached before.
export async function extendHistory(tx: HomeReader, current: Awaited<ReturnType<typeof snapshot>>,
  archive: Archive, priorSources: string[], media: Awaited<ReturnType<typeof openMedia>>) {
  const {clock, corpus, items} = current;
  if (clock.scope !== "global") return; // A preview cannot read outside selected_posts.
  const window = new Set(clock.post_ids);
  const old = [...new Set([...olderCandidates(corpus.posts,archive), ...priorSources])]
    .filter(id=>!window.has(id));
  if (!old.length) return;
  await tx.execute(sql`SET LOCAL statement_timeout='60s'`);
  const prior = await readCandidates(tx,{end:clock.end,post_ids:old},clock.end);
  const historical = await attachments(tx,prior.posts.map(p=>p.id));
  media.apply(prior.posts,historical);
  for (const [k,v] of historical) items.set(k,v);
  corpus.posts.push(...prior.posts);
}

// Recheck after external measurements, just before publishing. Never commit
// an edition containing suppressed or withdrawn recommendations.
export async function assertEligible(tx:HomeReader, ids:string[]) {
  if (!ids.length) return;
  const {rows:[result]} = await tx.execute<{n:number}>(sql`
    SELECT count(*)::int AS n FROM posts p WHERE NOT p.is_deleted AND p.id=ANY(${sql.param(ids)}::text[])
      AND NOT EXISTS(SELECT 1 FROM post_rotation r WHERE r.post_id=p.id AND r.suppressed_until>=now()
        AND r.window_label IN ('3h','6h','24h','1w'))
      AND NOT EXISTS(SELECT 1 FROM cluster_posts cp JOIN cluster_rotation r USING(cluster_id)
        WHERE cp.post_id=p.id AND r.suppressed_until>=now() AND r.window_label IN ('3h','6h','24h','1w'))
  `);
  if (result.n!==new Set(ids).size) throw new Error("Eligible stories changed while preparing the edition");
}
