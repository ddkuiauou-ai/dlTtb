'use client';

import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import PostGrid from "@/components/post-grid";
import type { Post, Range } from "@/lib/types";
import { FeedControls } from "@/components/feed-controls";
import { ViewMode } from "@/lib/feed-prefs";

interface CategoryFeedProps {
  initialPosts: Post[];
  category: string;
  categoryLabel: string;
  initialRange: string;
}

const CATEGORY_DEFAULT_VIEW_MODES: Record<string, ViewMode> = {
  video: 'grid',
  zzal: 'grid',
  humor: 'grid',
  news: 'list',
  info: 'list',
  qna: 'list',
  review: 'list',
  debate: 'list',
  politics: 'list',
  shopping: 'list',
  etc: 'list',
  all: 'list',
  back: 'grid',
  game: 'grid',
  sports: 'grid',
  it: 'grid',
};

export default function CategoryFeed({
  initialPosts,
  category,
  categoryLabel,
  initialRange,
}: CategoryFeedProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const urlRange = searchParams.get('range') as Range | null;
  const effectiveRange = urlRange || (initialRange as Range);
  const needsFetch = urlRange && urlRange !== initialRange;
  
  // If URL has a range param different from initialRange, start with that range
  // but mark posts as not yet loaded (empty array) to avoid showing wrong data
  const [range, setRange] = useState<Range>(effectiveRange);
  const [posts, setPosts] = useState(needsFetch ? [] : initialPosts);
  const [isLoading, setIsLoading] = useState(needsFetch);
  const [dataReady, setDataReady] = useState(!needsFetch);
  const [viewMode, setViewMode] = useState<ViewMode>(CATEGORY_DEFAULT_VIEW_MODES[category] ?? 'list');
  const [readFilter, setReadFilter] = useState<"all" | "read" | "unread">('all');

  useEffect(() => {
    if (urlRange && urlRange !== range) {
      setRange(urlRange);
    }
  }, [urlRange, range]);

  useEffect(() => {
    if (range === initialRange) {
      setPosts(initialPosts);
      setIsLoading(false);
      setDataReady(true);
      return;
    }

    const fetchData = async () => {
      setIsLoading(true);
      setDataReady(false);
      try {
        const res = await fetch(`/data/category/${category}/v1/${range}/page-1.json`);
        const data = await res.json();
        setPosts(data.posts || []);
        setDataReady(true);
      } catch (error) {
        console.error("Failed to fetch posts for range:", error);
        setPosts([]);
        setDataReady(false);
      } finally {
        setIsLoading(false);
      }
    };

    fetchData();
  }, [range, category, initialPosts, initialRange]);

  const handleRangeChange = (newRange: Range) => {
    setRange(newRange);
    const params = new URLSearchParams(searchParams.toString());
    params.set('range', newRange);
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  };

  // Only recreate PostGrid when category or range changes, not when filters change
  const gridKey = `cat:${category}|rg:${range}`;
  const jsonBase = `/data/category/${category}/v1/${range}`;
  const metricsKey = jsonBase;

  return (
    <>
      <div className="flex justify-between items-center mb-4">
        <h1 className="text-2xl font-bold">{categoryLabel}</h1>
        <FeedControls
          type="category"
          id={category}
          range={range}
          viewMode={viewMode}
          readFilter={readFilter}
          setRange={handleRangeChange}
          setViewMode={setViewMode}
          setReadFilter={setReadFilter}
          metricsKey={metricsKey}
        />
      </div>

      {isLoading ? (
        <div className="text-center text-muted-foreground py-8">불러오는 중...</div>
      ) : dataReady && posts.length > 0 ? (
        <PostGrid
          key={gridKey}
          title={categoryLabel}
          category={category}
          initialPosts={posts}
          layout="list"
          listColumns={viewMode === "grid" ? "3-2-1" : "auto-2"}
          cardLayoutOverride={viewMode === "grid" ? "grid" : "list"}
          threeColAt="xl"
          jsonBase={jsonBase}
          range={range}
          readFilter={readFilter}
        />
      ) : (
        <div className="text-center text-muted-foreground py-8">데이터가 없습니다.</div>
      )}
    </>
  );
}
