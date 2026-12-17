export type HomeIssueMember = {
  id: string;
  title: string;
  communityId: string;
  communityLabel: string | null;
  url: string | null;
};

export type Post = {
  id: string;
  url: string;
  title: string;
  community: string;
  communityId: string;
  communityLabel: string;
  boardLabel: string | null;
  comments: number;
  upvotes: number;
  viewCount: number;
  timestamp: string;
  timeAgo: string;
  thumbnail?: string | null;
  content?: string | null;
  embed?: { type: "youtube" | "x" | "mp4"; url: string };
  hasYouTube?: boolean;
  hasVideo?: boolean;
  hasX?: boolean;
  hoverPlayerKind?: 'youtube' | 'x' | 'mp4' | null;
  hoverPlayerUrl?: string | null;
  clusterId?: string | null;
  clusterSize?: number | null;
  issueMembers?: HomeIssueMember[];
  alternatives?: Post[];
  readerAvailable?: boolean;
  home?: {
    section: "rising" | "spotlight" | "today" | "week";
    slot: number; initial: boolean; firstGrowthAt?: number; windowEnd: number; computedAt: number; version: string; preview: boolean;
  };
};

export type Range = "3h" | "6h" | "24h" | "1w";

export const ALL_RANGES: Range[] = ["3h", "6h", "24h", "1w"];
