import { similarHeadlines, type Group } from "./cluster";
import type { Post, Visit } from "./model";

export const hour = 3_600_000;
export type Reaction = { ratio: number; kind: "댓글" | "추천"; post: Post };
export type Pick = {
  group: Group; lead: Post; recent: Post[]; eligible: Post[]; sites: number;
  peak: Reaction | null; spread: number; response: number; fresh: number; bonus: number; score: number;
};
export function exclusion(p: Post) {
  if (!p.flags || !p.decision) return "분류 미확인";
  if (p.labels.some(t => t === "후방" || t === "back")
    || p.flags.some(f => ["caution","suggestive","suggestive_source","promo"].includes(f))) return "추천 제한";
  return null;
}

// A classification can limit home recommendations without erasing a
// verified copy from the private source history.
export function canIndex(p: Post) {
  return Boolean(p.url && p.decision && p.flags && !p.flags.includes("promo"));
}

// Only the last observation available at the cutoff. A visit is never a
// new occurrence. Neither the post table's final counters nor the number of
// visits is a signal of momentum.
export function observations(visits: Visit[], end: number) {
  const latest = new Map<string, Visit>();
  for (const v of visits) {
    if (v.at <= end && v.at > (latest.get(v.id)?.at ?? -1)) latest.set(v.id, v);
  }
  return latest;
}

function topReaction(recent: Post[], seen: Map<string, Visit>) {
  let peak: Reaction | null = null;
  for (const post of recent) {
    const v = seen.get(post.id);
    if (!v || v.at < post.time) continue;
    for (const [value, base, kind] of [
      [v.comments, v.commentMedian, "댓글"], [v.likes, v.likeMedian, "추천"],
    ] as const) {
      if (value == null || !base) continue;
      const ratio = value / base;
      if (!peak || ratio > peak.ratio) peak = { ratio, kind, post };
    }
  }
  return peak;
}

const tenth = (x: number) => Math.round(x * 10) / 10;

export function rank(groups: Group[], seen: Map<string, Visit>, end: number, hours: number): Pick[] {
  const rows: Pick[] = [];
  const start = end - hours * hour;
  for (const group of groups) {
    // Rotation removes the recommendation, not the published page. A
    // different representative of the same verified copy must not bypass it.
    if (group.members.some(post => post.cooling)) continue;
    const eligible = group.members.filter(p => p.time <= end && !exclusion(p));
    const recent = eligible.filter(p => p.time > start).sort((a,b) => b.time - a.time || a.id.localeCompare(b.id));
    if (!recent.length) continue;
    const sites = new Set(recent.map(p => p.site)).size;
    const peak = topReaction(recent, seen);
    const lead = recent[0];
    const spread = sites * 10 + 2.5 * Math.min(sites, recent.length - sites);
    const response = tenth(2 * Math.log2(Math.min(8, Math.max(1, peak?.ratio ?? 1))));
    const fresh = tenth(4 * (lead.time - start) / (hours * hour));
    rows.push({ group, lead, eligible, recent, sites, peak, spread, response, fresh, bonus: 0,
      score: tenth(spread + response + fresh) });
  }
  return rows;
}

export function isLight(p: Pick) {
  return p.lead.playful || p.lead.labels.some(t => ["유머", "짤", "동영상", "감동"].includes(t));
}

export function hasInterest(p: Pick) {
  return isLight(p) && (p.sites >= 2 || (p.peak?.ratio ?? 0) >= 1.5);
}

export function isTopical(p: Pick) {
  return p.lead.labels.some(t => ["뉴스", "정치", "토론"].includes(t));
}

// Shortlist candidates for the feature row. Each group is counted only once,
// using its score in the first window in which it earned a place.
export function mixWindows(three: Pick[], six: Pick[], twelve: Pick[]): Pick[] {
  const placed: Pick[] = [];
  for (const [rows, limit] of [[three, 3], [six, 4], [twelve, 7]] as const) {
    const candidates = rows
      .filter(p => !placed.some(prev => prev.group === p.group))
      .map(p => hasInterest(p) ? { ...p, bonus: 2, score: tenth(p.score + 2) } : p)
      .sort((a, b) => b.score - a.score || b.sites - a.sites || b.response - a.response
        || b.lead.time - a.lead.time || a.lead.id.localeCompare(b.lead.id));
    let news = false;
    let count = 0;
    for (const p of candidates) {
      if (news && isTopical(p)) continue;
      if (placed.filter(prev => prev.lead.site === p.lead.site).length >= 3) continue;
      if (placed.some(prev => similarHeadlines(prev.recent, p.recent))) continue;
      news ||= isTopical(p);
      placed.push(p);
      if (++count === limit) break;
    }
  }
  return placed;
}
