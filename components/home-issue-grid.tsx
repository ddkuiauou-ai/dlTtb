"use client";

import { useMemo } from "react";
import { useCommunitySelection } from "@/lib/communityFilter";
import { chooseIssueSources } from "@/lib/home-issues";
import type { Post } from "@/lib/types";
import { PostListProvider } from "@/context/post-list-context";
import InfinitePostList from "./infinite-post-list";

export default function HomeIssueGrid({ posts, storageKey }: { posts: Post[]; storageKey: string }) {
  const selection = useCommunitySelection();
  const selected = useMemo(() => chooseIssueSources(posts, selection), [posts, selection]);
  const ids = selected.map(post => post.id);
  return (
    <PostListProvider postIds={ids}>
      <InfinitePostList key={ids.join(",")} initialPosts={selected} layout="grid" compact
        storageKeyPrefix={storageKey} enablePaging={false} />
    </PostListProvider>
  );
}
