import { sql } from "drizzle-orm";
import { db, type HomeReader } from "../../lib/db";
import { readEdition } from "../../lib/discovery/server";
import { getHomeSections } from "../../lib/home-sections";
import { previewFeed } from "../../lib/preview-feed";
import { previewVersion } from "../../lib/home-preview";
import { getCommunityName } from "../../lib/community-sites";
import { getHomeReaderHttpUrl } from "../../lib/home-reader";
import { planListThumbnail } from "../../lib/list-thumbnail";
import { displayCategories } from "../../lib/media-categories";
import { kananaCategories } from "../../lib/kanana-categories";
import type { Post } from "../../lib/types";
import type { Article, Block, Snapshot, Source, Story } from "./model";

const readOptions = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
export type LocalSnapshot = { view: Snapshot; allowed: Set<string> };

export function mediaUrl(raw: unknown, now: number) {
  const url = getHomeReaderHttpUrl(raw);
  if (!url?.startsWith("https://")) return null;
  const parsed = new URL(url);
  const expires = parsed.searchParams.get("expires") ?? parsed.searchParams.get("Expires");
  if ((parsed.hostname.endsWith(".arcalive.net") && !expires)
    || (expires !== null && (!Number.isFinite(Number(expires)) || Number(expires) * 1000 <= now))) return null;
  return url;
}

// Map only the actual cards + their visible sources. No HTML, evidence,
// database cluster identifiers, credentials or raw model fields leave here.
async function sourceData(tx: HomeReader, ids: string[], key: string) {
  const { rows } = await tx.execute<Source & { categories: string[] }>(sql`
    SELECT p.id,p.site,s.name,p.title,p.url,(extract(epoch FROM p.timestamp)*1000)::float8 AS time,
      p.comment_count AS comments,p.like_count AS likes,
      coalesce(${kananaCategories(sql`p.id`)},e.fused_categories,'[]'::jsonb) AS categories
    FROM posts p LEFT JOIN sites s ON s.id=p.site AND s.board=p.board
    LEFT JOIN post_enrichment e ON e.post_id=p.id AND e.fused_at<=now()
    WHERE NOT p.is_deleted AND p.id=ANY(${sql.param(ids)}::text[])
      AND p.id IN (SELECT unnest(post_ids) FROM (${previewVersion(key)}) v)
  `);
  const sources = new Map<string, Source>();
  const categories = new Map<string, string[]>();
  for (const row of rows) {
    const { categories: labels, ...source } = row;
    sources.set(row.id, { ...source, url: getHomeReaderHttpUrl(row.url), name: getCommunityName(row.site, row.name) });
    categories.set(row.id, labels);
  }
  return { sources, categories };
}

// Use the exact saved edition that powers the development home. Do not
// rerank posts or mix the previous layout with a newer database window.
export async function loadComparison(): Promise<LocalSnapshot | null> {
  const edition = await readEdition(true);
  if (!edition?.key || !/^[a-f0-9]{64}$/.test(edition.key)) return null;
  const { key, end, sections } = edition;
  return db.transaction(async tx => {
    const { rows: [scope] } = await tx.execute<{ end: number }>(sql`
      SELECT (extract(epoch FROM window_end)*1000)::float8 AS "end"
      FROM (${previewVersion(key)}) v
    `);
    if (scope?.end !== end) return null;
    const old = await getHomeSections(tx, key);
    const fresh = await previewFeed(key, "fresh", "24h", 1, tx);
    const previous: [Block["key"], string, string, Post[]][] = [
      ["rising", "급상승", "최근 3시간", old.rising],
      ["spotlight", "지금 주목", "최근 24시간", old.spotlight],
      ["today", "오늘의 이슈", "최근 24시간", old.today],
      ["week", "이번 주", "최근 7일", old.week],
      ["fresh", "최신", "첫 페이지", fresh.posts],
    ];
    const current: typeof previous = [
      ["lead", "지금 볼 만한 글", "3·6·12시간", sections.feature],
      ["spread", "여러 곳에서 화제", "최근 12시간", sections.spread],
      ["fun", "쉬어 가기", "목록 중간 추천", sections.pause],
      ["returning", "다시 보이는 이슈", "목록 중간 추천", sections.again],
      ["fresh", "최신", "첫 페이지", edition.fresh],
    ];
    const cards = [...previous, ...current].flatMap(row => row[3]);
    const allowed = new Set(cards.flatMap(p => [p.id, ...p.issueMembers?.map(m => m.id) ?? []]));
    const { sources, categories } = await sourceData(tx, [...allowed], key);
    if (sources.size !== allowed.size) return null; // withdrawn or outside the edition
    const now = Date.now();
    function story(post: Post): Story {
      const source = sources.get(post.id)!;
      const cover = post.alternatives?.find(p => p.id === post.issueCoverId) ?? post;
      const photo = planListThumbnail(cover.thumbnail ?? null, cover.url, cover.communityId, cover.thumbnailMeta);
      return {
        ...source,
        categories: displayCategories(categories.get(post.id) ?? [], {
          hasVideo: !!post.hasVideo, hasYouTube: !!post.hasYouTube,
        }),
        image: mediaUrl(photo.src, now),
        sources: (post.issueMembers ?? []).filter(m => m.id !== post.id).map(m => sources.get(m.id)!),
        label: post.home?.initial ? "초기 반응" : "",
        reason: post.discovery?.label ?? "",
      };
    }
    const blocks = (list: typeof previous): Block[] =>
      list.map(([key, title, note, posts]) => ({ key, title, note, stories: posts.map(story) }));
    return { view: { end, previous: blocks(previous), current: blocks(current) }, allowed };
  }, readOptions);
}

// Only a card/source in a served comparison may be opened. Recheck deletion
// and never render collected HTML, scripts, iframes, or diagnostic fields.
export async function loadArticle(id: string, allowed: ReadonlySet<string>): Promise<Article | null> {
  if (!allowed.has(id) || !/^[a-f0-9]{16}$/.test(id)) return null;
  return db.transaction(async tx => {
    const { rows } = await tx.execute<{ body: string; media: Article["media"] }>(sql`
      SELECT coalesce(p.content,'') AS body,coalesce((
        SELECT jsonb_agg(jsonb_build_object('type',m.kind,'url',m.url)
          ORDER BY nullif(strpos(p.content_html,m.url),0) NULLS LAST,m.id)
        FROM (
          SELECT 'image' AS kind,i.url,i.id::text FROM post_images i WHERE i.post_id=p.id
          UNION ALL
          SELECT 'video',v.url,v.id::text FROM post_embeds v WHERE v.post_id=p.id AND v.type IN ('mp4','video')
        ) m
      ),'[]'::jsonb) AS media FROM posts p WHERE p.id=${id} AND NOT p.is_deleted
    `);
    const row = rows[0];
    if (!row) return null;
    return { text: row.body, media: row.media.flatMap(m => {
      const url = mediaUrl(m.url, Date.now());
      return url ? [{ type: m.type, url }] : [];
    }) };
  }, readOptions);
}
