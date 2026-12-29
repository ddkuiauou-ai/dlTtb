"use client";

import { createContext, useContext, useMemo, type PropsWithChildren } from "react";
import { Coffee, History } from "lucide-react";
import { chooseIssueSources } from "@/lib/home-issues";
import { useCommunitySelection } from "@/lib/communityFilter";
import type { Post } from "@/lib/types";
import { PostCard } from "./post-card";

export type Suggestion = { kind: "pause" | "again"; post: Post };

function arrange(pause: Post[], again: Post[], slots = false) {
  // Counts are shared boundaries for one, two and three columns. An insert
  // belongs to the preceding measured row and never consumes a JSON position.
  const after = new Map<number, Suggestion>();
  const positions = new Map<string, number>();
  function put(count: number, kind: Suggestion["kind"], post?: Post) {
    if (!post || positions.has(post.id)) return;
    after.set(count, { kind, post });
    positions.set(post.id, count - 1);
  }
  put(12, "pause", pause[0]);
  put(36, "again", again[0]);
  put(54, "pause", pause[1]);
  put(90, "again", again[1]);
  put(108, "pause", pause[2]);
  const hasSlot = (count: number) => slots && count % 48 === 24;
  return { after, positions, hasSlot, key: [slots, ...positions.keys()].join(",") };
}

const Inserts = createContext(arrange([], []));

export function DiscoveryInserts({ pause, again, slots, children }: PropsWithChildren<{
  pause: Post[]; again: Post[]; slots?: boolean;
}>) {
  const selection = useCommunitySelection();
  const inserts = useMemo(() => arrange(
    chooseIssueSources(pause, selection), chooseIssueSources(again, selection), slots,
  ), [pause, again, selection, slots]);
  return <Inserts value={inserts}>{children}</Inserts>;
}

export function useDiscoveryInserts() {
  return useContext(Inserts);
}

// Disabled by default. A fixed box can be filled without moving the reading
// anchor. It has no post ID, click handler, view tracking or network request.
export const slotHeight = 100;
export function AdSlot({ after }: { after: number }) {
  return (
    <aside data-ad-after={after} aria-label="광고" style={{ height: slotHeight }}
      className="grid place-items-center overflow-hidden border-t bg-muted text-xs text-muted-foreground">
      광고
    </aside>
  );
}

export function FeedSuggestion({ item, page, storageKeyPrefix, isRead, usePostReader }: {
  item: Suggestion; page: number; storageKeyPrefix: string; isRead: boolean; usePostReader: boolean;
}) {
  const { post, kind } = item;
  const repeat = kind === "again";
  const Icon = repeat ? History : Coffee;
  return (
    <section data-discovery-insert={kind} className="border-t bg-card">
      <h3 className={`flex h-8 items-center gap-1.5 px-3 text-[13px] font-semibold ${repeat
        ? "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"
        : "bg-amber-500/10 text-amber-800 dark:text-amber-300"}`}>
        <Icon aria-hidden size={15}/>{repeat ? "다시 보이는 이슈" : "쉬어 가기"}
      </h3>
      <div id={`post-${post.id}`} className="post-anchor relative isolate min-w-0 bg-card"
        style={{ scrollMarginTop: "var(--sticky-top, 0px)" }}>
        <PostCard post={post} layout="list" compact page={page} storageKeyPrefix={storageKeyPrefix}
          isRead={isRead} usePostReader={usePostReader} preparePreview />
      </div>
    </section>
  );
}
