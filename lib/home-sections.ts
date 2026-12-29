import { sql } from "drizzle-orm";
import { db, type HomeReader } from "./db";
import { readability } from "./home-issues";
import { findIssueCovers } from "./issue-cover";
import { getHomeReaderHref, getHomeReaderHttpUrl } from "./home-reader";
import { getClusterTopPosts, getHomeIssueMembers, getMainPagePosts, hydratePosts, recordHomeRotation } from "./queries";
import type { HomeIssueMember, Post } from "./types";

const sections = ["rising", "spotlight", "today", "week"] as const;
type Section = typeof sections[number];
export type PreviewKeywords = Array<{ keyword: string; count: number }>;
type Feed = Record<Section, Post[]> & { previewKeywords?: PreviewKeywords; previewKey?: string };
const ranges = { rising: "3h", spotlight: "24h", today: "24h", week: "1w" } as const;
const slots = { rising: 3, spotlight: 6, today: 36, week: 36 };
type Card = { post_id: string; site: string; score: number; cluster_id: string | null; provisional?: true; first_growth_at?: string; source_posts?: string[] };
type Version = {
  home_key: string; scope: "global" | "selected_posts"; post_ids: string[];
  keywords_6h?: PreviewKeywords | null;
  window_end: string | Date; computed_at: string | Date; cards: Record<Section, Card[]>;
};

// Never infer the public version from the last trial. A preview is server-only.
export async function getHomeSections(reader: HomeReader = db, preview = process.env.MOBOM_HOME_PREVIEW_KEY): Promise<Feed> {
  const key = process.env.MOBOM_HOME_KEY;
  const pinned = process.env.MOBOM_HOME_PREVIEW_KEY;
  if (pinned && pinned !== "latest" && pinned !== preview) throw new Error("Cannot override a pinned trial");
  if (preview && (key || process.env.NODE_ENV !== "development" || process.env.NEXT_PHASE === "phase-production-build")) {
    throw new Error("Trial home requires a development preview only");
  }
  if (preview || key) return loadVersion((preview || key)!, Boolean(preview), reader);

  // Compatibility path. Select exactly the slots offered by the home, in rank order.
  const feed: Feed = { rising: [], spotlight: [], today: [], week: [] };
  const excludeIds: string[] = [], excludeClusterIds: string[] = [];
  for (const section of sections) {
    const options = { range: ranges[section], pageSize: slots[section], excludeIds, excludeClusterIds };
    const selected = section === "rising" || section === "spotlight"
      ? await getMainPagePosts({ ...options, mode: "ranked", perSiteCap: section === "rising" ? 1 : 2 }, reader)
      : await getClusterTopPosts({ ...options, perSiteCap: 3 }, reader);
    feed[section] = selected;
    for (const post of selected) {
      excludeIds.push(post.id);
      if (post.clusterId) excludeClusterIds.push(post.clusterId);
    }
  }
  return addIssueMembers(feed, reader);
}

async function loadVersion(key: string, preview: boolean, reader: HomeReader): Promise<Feed> {
  const latestTrial = preview && key === "latest";
  if (!latestTrial && !/^[a-f0-9]{64}$/.test(key)) throw new Error("Invalid home key");
  const result = await reader.execute(sql`
    SELECT home_key, scope, post_ids, window_end, computed_at, cards${preview ? sql`, keywords_6h` : sql``}
    FROM is_list_home WHERE scope = ${preview ? "selected_posts" : "global"}
      AND window_end <= NOW() AND computed_at <= NOW()
      ${latestTrial ? sql`` : sql`AND home_key = ${key}`}
      ${preview ? sql`` : sql`AND window_end > NOW() - INTERVAL '3 hours'`}
    ORDER BY window_end DESC, computed_at DESC, home_key LIMIT 1
  `);
  const row = result.rows[0] as Version | undefined;
  if (!row || row.scope !== (preview ? "selected_posts" : "global") || (!latestTrial && key !== row.home_key)) {
    throw new Error("Missing, stale or out-of-scope home version");
  }

  // Drizzle's raw pg driver returns timestamps as text, not necessarily Date.
  const windowEnd = new Date(row.window_end).getTime();
  const computedAt = new Date(row.computed_at).getTime();
  if (!Number.isFinite(windowEnd) || !Number.isFinite(computedAt) || computedAt < windowEnd) {
    throw new Error("Invalid home timestamps");
  }
  const eligible = new Set(row.post_ids);
  const ids = new Set<string>();
  const groups = new Set<string>();
  for (const section of sections) {
    const cards = row.cards[section];
    if (!Array.isArray(cards) || cards.length > slots[section]) throw new Error("Invalid home slots");
    let initial = false;
    for (const card of cards) {
      if (typeof card.post_id !== "string" || !card.post_id || !Number.isFinite(card.score)
        || card.score <= 0 || !card.site || (preview && !eligible.has(card.post_id))
        || ids.has(card.post_id) || (card.cluster_id !== null && (!card.cluster_id || groups.has(card.cluster_id)))
        || ((section === "today" || section === "week") && !card.cluster_id)
        || (card.provisional !== undefined && card.provisional !== true)
        || (card.provisional && section === "week") || (initial && !card.provisional)) {
        throw new Error("Invalid or duplicate home candidate");
      }
      initial = Boolean(card.provisional);
      const sources = card.source_posts;
      if (sources !== undefined && ((section !== "today" && section !== "week")
        || !Array.isArray(sources) || sources[0] !== card.post_id)) {
        throw new Error("Invalid issue sources");
      }
      for (const id of sources ?? [card.post_id]) {
        if (typeof id !== "string" || !id || ids.has(id) || (preview && !eligible.has(id))) {
          throw new Error("Invalid or duplicate issue source");
        }
        ids.add(id);
      }
      if (card.cluster_id) groups.add(card.cluster_id);
    }
  }

  // Check current deletions and both cooldowns without re-ranking the frozen version.
  const live = await hydratePosts([...ids], reader);
  const byId = new Map(live.map(post => [post.id, post]));
  const blocked = new Set<string>();
  if (ids.size) {
    const blockedRows = await reader.execute(sql`
      SELECT window_label, post_id AS id, 'p' AS kind FROM post_rotation
      WHERE suppressed_until >= NOW() AND post_id IN (${sql.join([...ids].map(id => sql`${id}`), sql`,`)})
      ${groups.size ? sql`UNION ALL
        SELECT window_label, cluster_id::text, 'c' FROM cluster_rotation
        WHERE suppressed_until >= NOW() AND cluster_id IN (${sql.join([...groups].map(id => sql`${id}`), sql`,`)})` : sql``}
    `);
    for (const entry of blockedRows.rows) blocked.add(`${entry.window_label}:${entry.kind}:${entry.id}`);
  }
  const feed: Feed = { rising: [], spotlight: [], today: [], week: [] };
  for (const section of sections) {
    const range = ranges[section];
    const picks = [];
    for (const [index, card] of row.cards[section].entries()) {
      if (card.cluster_id && blocked.has(`${range}:c:${card.cluster_id}`)) continue;
      const growth = card.first_growth_at ? Date.parse(card.first_growth_at) : undefined;
      if (growth !== undefined && (card.provisional || !Number.isFinite(growth) || growth > windowEnd)) {
        throw new Error("Invalid reaction time");
      }
      const home = { section, slot: index + 1, initial: !!card.provisional, firstGrowthAt: growth,
                     windowEnd, computedAt, version: row.home_key, preview };
      const sources: Post[] = [];
      for (const id of card.source_posts ?? [card.post_id]) {
        const post = byId.get(id);
        if (!post || blocked.has(`${range}:p:${id}`) || (id === card.post_id && post.communityId !== card.site)) continue;
        sources.push({ ...post, home, clusterId: card.cluster_id,
          clusterSize: post.clusterId === card.cluster_id ? post.clusterSize : null });
      }
      if (!sources.length) continue;
      const [post, ...alternatives] = sources.sort((a, b) => readability(b) - readability(a));
      feed[section].push(alternatives.length ? { ...post, alternatives } : post);
      picks.push({ id: post.id, clusterId: card.cluster_id ?? undefined, score: card.score });
    }
    if (!preview) await recordHomeRotation(range, picks);
  }
  if (preview) {
    // An empty trial window must never fall back to the global keyword ranking.
    const keywords = Array.isArray(row.keywords_6h) ? row.keywords_6h : [];
    feed.previewKey = row.home_key;
    feed.previewKeywords = keywords
      .filter(item => typeof item?.keyword === "string" && item.keyword.trim() && Number.isSafeInteger(item.count) && item.count > 0)
      .slice(0, 10)
      .map(({ keyword, count }) => ({ keyword, count }));
  }
  return addIssueMembers(feed, reader, preview ? eligible : undefined);
}

async function addIssueMembers(feed: Feed, reader: HomeReader, previewIds?: ReadonlySet<string>): Promise<Feed> {
  const issues = (["today", "week"] as const).flatMap(section => feed[section].flatMap(post => (
    post.clusterId ? [{ post, clusterId: post.clusterId, range: ranges[section] }] : []
  )));
  if (issues.length === 0) return feed;

  const membersByIssue = await getHomeIssueMembers(issues, previewIds, reader);
  const used = new Set(sections.flatMap(section => feed[section].flatMap(post => [
    post.id, ...(post.alternatives ?? []).map(source => source.id),
  ])));
  const extraSources = new Map<string, string[]>();
  for (const { post, clusterId } of issues) {
    const sites = new Set([post.communityId, ...(post.alternatives ?? []).map(source => source.communityId)]);
    const ids: string[] = [];
    for (const member of membersByIssue.get(clusterId) ?? []) {
      if (sites.has(member.communityId) || used.has(member.id)) continue;
      sites.add(member.communityId);
      used.add(member.id);
      ids.push(member.id);
    }
    extraSources.set(post.id, ids);
  }
  const hydrated = await hydratePosts([...extraSources.values()].flat(), reader);
  const byId = new Map(hydrated.map(post => [post.id, post]));

  function attach(post: Post): Post {
    if (!post.clusterId) return post;
    const extra = (extraSources.get(post.id) ?? []).flatMap(id => {
      const source = byId.get(id);
      return source ? [source] : [];
    });
    const sources = [...(post.alternatives ?? []), ...extra.sort((a, b) => readability(b) - readability(a))];
    const members = new Map<string, HomeIssueMember>((membersByIssue.get(post.clusterId) ?? []).map(member => [member.id, member]));
    // Snapshot candidates can describe the issue even if the live group has since changed.
    for (const source of [post, ...sources]) {
      if (members.has(source.id)) continue;
      members.set(source.id, {
        id: source.id,
        title: source.title,
        communityId: source.communityId,
        communityLabel: source.communityLabel,
        url: getHomeReaderHttpUrl(source.url),
      });
    }
    const alternatives = sources.map(source => ({
      ...source,
      url: getHomeReaderHttpUrl(source.url) ?? "",
      content: undefined,
      readerAvailable: !!getHomeReaderHref(source),
      clusterId: post.clusterId,
      clusterSize: post.clusterSize,
      home: post.home,
    }));
    return { ...post, issueMembers: [...members.values()], ...(alternatives.length ? { alternatives } : {}) };
  }

  const today = feed.today.map(attach);
  const week = feed.week.map(attach);
  const cards = [...today, ...week];
  const covers = await findIssueCovers(cards, reader);
  for (const card of cards) {
    const cover = covers.get(card.id);
    if (cover) card.issueCoverId = cover;
  }
  return { ...feed, today, week };
}
