import type { Post } from "../types";

export type Source = {
  id: string; site: string; name: string; url: string; title: string;
  time: number; comments?: number | null; likes?: number | null;
};
export type Media = { name: string; width?: number; height?: number; video: boolean };
export type Issue = {
  id: string; title: string; summary: string; sources: Source[]; media: Media[];
  category?: string; updated: number; first: number; mediaSource?: string;
  partialMedia?: boolean; body?: string;
};
export type Section = "feature" | "spread" | "pause" | "again";
export type Edition = {
  version: 1; generation: string; end: number; created: number; testSlots?: boolean;
  preview: boolean; key?: string; keywords?: {keyword:string; count:number}[];
  sections: Record<Section, Post[]>; fresh: Post[]; omit: string[];
  issues: string[]; assets: string[]; published?: Record<string,string>;
  rotation: {id:string; score:number; clusterId?:string; range:"3h"|"24h"}[];
};

export const issuePattern = /^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

// Validate file names and scope before either the build or a route uses
// a restored working directory. A development key never becomes public.
export function validateEdition(data: Edition, preview: boolean) {
  if (data?.version !== 1 || data.preview !== preview ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(data.generation) ||
      !Number.isFinite(data.end) || !Number.isFinite(data.created) ||
      data.end > data.created || data.created > Date.now() + 60_000 ||
      ((preview || data.key != null) && !/^[a-f0-9]{64}$/.test(data.key ?? "")) ||
      (!preview && data.testSlots) ||
      !Array.isArray(data.issues) || !data.issues.every(id => issuePattern.test(id)) ||
      !Array.isArray(data.assets) || !data.assets.every(file => /^[a-f0-9]{64}\.(jpg|png|webp|gif|mp4)$/.test(file))) {
    throw new Error("Invalid discovery edition");
  }
  const ids = new Set(data.issues);
  if (ids.size !== data.issues.length || Object.values(data.published ?? {}).some(id => !ids.has(id))) {
    throw new Error("Invalid issue mapping");
  }
}

export function issueHref(id:string) {
  return "/issues/" + id + "/";
}

export function publishedIssues(edition: Edition | null) {
  if (edition?.published) return edition.published;
  const issues: Record<string,string> = {};
  for (const post of Object.values(edition?.sections ?? {}).flat()) {
    if (post.issueId) for (const member of post.issueMembers ?? []) issues[member.id] = post.issueId;
  }
  return issues;
}

export function timeLabel(time:number) {
  const iso = new Date(time + 9 * 3600000).toISOString();
  return iso.slice(5,10).replace("-",".") + " " + iso.slice(11,16);
}
