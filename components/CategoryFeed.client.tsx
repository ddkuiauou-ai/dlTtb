'use client';

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { FeedControls } from "@/components/feed-controls";
import InfinitePostList from "@/components/infinite-post-list";
import { PostListProvider } from "@/context/post-list-context";
import type { ReadFilter, ViewMode } from "@/lib/feed-prefs";
import { getManifest } from "@/lib/idb-cache";
import { keywordJsonBase } from "@/lib/keyword-path";
import { ALL_RANGES, type Post, type Range } from "@/lib/types";

type CategoryFeedProps = {
  initialPosts: Post[];
  initialRange: Range;
} & (
  | { category: string; categoryLabel: string; preview?: boolean; keyword?: never }
  | { keyword: string; category?: never; categoryLabel?: never; preview?: never }
);

type PageResult = { base: string; posts: Post[] | null };

async function loadFirstPage(base: string, signal: AbortSignal): Promise<Post[]> {
  const response = await fetch(`${base}/page-1.json`, { signal });
  if (response.status === 404) {
    const manifest = await getManifest(base, { allowCached: false });
    if (manifest?.pages === 0) return [];
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const data: { posts?: unknown } | null = await response.json();
  if (!Array.isArray(data?.posts) || data.posts.some(post => !post || typeof post.id !== 'string' || !post.id)) {
    throw new Error('Invalid feed page');
  }
  return data.posts;
}

export default function CategoryFeed(props: CategoryFeedProps) {
  // Statically render the default feed. Only the URL-dependent controls need
  // to wait for hydration when a reader has a saved view or range.
  return <Suspense fallback={<CategoryContent {...props} />}>
    <CategoryFromUrl {...props} />
  </Suspense>;
}

function CategoryFromUrl(props: CategoryFeedProps) {
  return <CategoryContent {...props} searchParams={useSearchParams()} />;
}

function CategoryContent({ initialPosts, category, categoryLabel, keyword, initialRange, preview, searchParams }:
  CategoryFeedProps & { searchParams?: Pick<URLSearchParams, "get"> }) {
  const requestedRange = searchParams?.get('range');
  const title = keyword ?? categoryLabel;
  // The keyword build publishes only the weekly list.
  const range = keyword !== undefined ? initialRange : ALL_RANGES.find(value => value === requestedRange) ?? initialRange;
  const viewMode: ViewMode = searchParams?.get('view') === 'grid' ? 'grid' : 'list';
  const requestedReadFilter = searchParams?.get('read');
  const readFilter: ReadFilter = requestedReadFilter === 'read' || requestedReadFilter === 'unread' ? requestedReadFilter : 'all';
  const jsonBase = keyword !== undefined ? keywordJsonBase(keyword, range)
    : preview ? `/api/preview-feed/${category}/${range}` : `/data/category/${category}/v1/${range}`;

  const [result, setResult] = useState<PageResult | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (range === initialRange) return;
    const controller = new AbortController();
    const { signal } = controller;
    void loadFirstPage(jsonBase, signal).then(posts => {
      if (!signal.aborted) setResult({ base: jsonBase, posts });
    }, () => {
      if (!signal.aborted) setResult({ base: jsonBase, posts: null });
    });
    return () => controller.abort();
  }, [attempt, initialRange, jsonBase, range]);

  const handleRangeChange = (newRange: Range) => {
    if (newRange === range) return;
    const url = new URL(window.location.href);
    url.searchParams.set('range', newRange);
    url.searchParams.delete('page');
    window.history.pushState(null, '', url.pathname + url.search + url.hash);
  };

  const updateViewParam = (name: 'view' | 'read', value: string | null) => {
    const url = new URL(window.location.href);
    if (value === null) url.searchParams.delete(name);
    else url.searchParams.set(name, value);
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  };

  const currentResult = result?.base === jsonBase ? result : null;
  const posts = range === initialRange ? initialPosts : currentResult?.posts;
  const isLoading = range !== initialRange && currentResult === null;

  return (
    <section aria-labelledby="category-title" className="@container/feed min-w-0 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h1 id="category-title" className="text-[17px] leading-snug font-bold tracking-tight text-foreground">{title}</h1>
        <FeedControls
          range={range}
          rangeOrder={keyword !== undefined ? [initialRange] : undefined}
          viewMode={viewMode}
          readFilter={readFilter}
          setRange={handleRangeChange}
          setViewMode={mode => updateViewParam('view', mode === 'list' ? null : mode)}
          setReadFilter={filter => updateViewParam('read', filter === 'all' ? null : filter)}
          metricsKey={jsonBase}
        />
      </div>

      {isLoading ? (
        <p role="status" className="py-2 text-sm text-muted-foreground">불러오는 중...</p>
      ) : !posts ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm text-muted-foreground">
          <p role="status">글을 불러오지 못했어요.</p>
          <button type="button" className="underline underline-offset-4" onClick={() => {
            setResult(null);
            setAttempt(value => value + 1);
          }}>다시 시도</button>
        </div>
      ) : posts.length === 0 ? (
        <p role="status" className="py-2 text-sm text-muted-foreground">이 시간 범위에 글이 없어요.</p>
      ) : (
        <PostListProvider postIds={posts.map(post => post.id)}>
          <InfinitePostList
            key={jsonBase}
            initialPosts={posts}
            compact={viewMode === 'list'}
            usePostReader
            listColumns={viewMode === 'grid' ? '3-2-1' : 'auto-2'}
            cardLayoutOverride={viewMode}
            threeColAt="xl"
            jsonBase={jsonBase}
            storageKeyPrefix={keyword !== undefined ? jsonBase : `${categoryLabel} [ranked|${range}]`}
            readFilter={readFilter}
          />
        </PostListProvider>
      )}
    </section>
  );
}
