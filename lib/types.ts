export type HomeIssueMember = {
  id: string;
  title: string;
  communityId: string;
  communityLabel: string | null;
  url: string | null;
};

export const LIST_IMAGE_BYTE_LIMIT = 1_000_000;
export const LIST_IMAGE_PIXEL_LIMIT = 8_000_000;

// Original and publisher-provided list images can have different formats and sizes.
export type ThumbnailMeta = {
  width?: number;
  height?: number;
  bytes?: number;
  mime?: string;
  animated?: boolean;
  listUrl?: string;
  listWidth?: number;
  listHeight?: number;
  listBytes?: number;
  listMime?: string;
  listAnimated?: boolean;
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
  thumbnailMeta?: ThumbnailMeta;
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
  /** Eligible related post with a lighter copy of this issue's photo. */
  issueCoverId?: string;
  alternatives?: Post[];
  readerAvailable?: boolean;
  home?: {
    section: "rising" | "spotlight" | "today" | "week";
    slot: number; initial: boolean; firstGrowthAt?: number; windowEnd: number; computedAt: number; version: string; preview: boolean;
  };
};

export type Range = "3h" | "6h" | "24h" | "1w";

export const ALL_RANGES: Range[] = ["3h", "6h", "24h", "1w"];
