import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TrendingUp, Filter } from "lucide-react";
import { getTrendingKeywords, getHomeStats24h } from "@/lib/queries";
import type { PreviewKeywords } from "@/lib/home-sections";
import { CategoryList } from "./category-list.client";
import { TrendingKeywordList } from "./TrendingKeywordList.client";
import { ReadPostList } from "./ReadPostList.client";
import { SidebarStats } from "./sidebar-stats.client";
import { ServerTimeDisplay } from "./server-time.client";

export const dynamic = "force-static";
export const revalidate = false;

export async function Sidebar({ compact = false, previewKeywords }: {
  compact?: boolean;
  previewKeywords?: PreviewKeywords;
}) {
  const trendingKeywords = previewKeywords ?? await getTrendingKeywords("6h");
  if (compact) {
    return (
      <div className="space-y-3 p-3">
        {trendingKeywords.length > 0 && (
          <section aria-labelledby="sidebar-keywords-heading" className="space-y-1.5 border-b border-border pb-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <h2 id="sidebar-keywords-heading" className="text-sm font-semibold">인기 키워드</h2>
              <span className="text-xs text-muted-foreground">최근 6시간</span>
            </div>
            <TrendingKeywordList keywords={trendingKeywords} compact />
          </section>
        )}
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">카테고리</h2>
          <CategoryList compact />
        </section>
      </div>
    );
  }

  const stats = await getHomeStats24h(); // `previous` is now `current - recent_additions`

  const builtLabel = new Date().toLocaleString("ko-KR", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div className="space-y-6">
      {/* Trending Keywords */}
      <Card className="rounded-xl">
        <CardHeader className="px-5 pt-5 pb-3">
          <CardTitle className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base">
            <TrendingUp className="size-5 shrink-0" aria-hidden="true" />
            실시간 인기 키워드<span className="text-xs font-normal text-muted-foreground">최근 6시간 기준</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="px-5 pb-5">
          <TrendingKeywordList keywords={trendingKeywords} />
        </CardContent>
      </Card>

      {/* Category Filter */}
      <Card className="rounded-xl">
        <CardHeader className="px-5 pt-5 pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Filter className="size-5 shrink-0" aria-hidden="true" />
            카테고리
          </CardTitle>
        </CardHeader>
        <CardContent className="px-5 pb-5">
          <CategoryList />
        </CardContent>
      </Card>

      {/* Statistics */}
      <Card className="rounded-xl">
        <CardHeader className="px-5 pt-5 pb-3">
          <CardTitle className="text-base">오늘의 통계 · 서버 <ServerTimeDisplay /></CardTitle>
          <div className="text-xs text-muted-foreground">
            지난 24시간 내 · 빌드 {builtLabel}
          </div>
        </CardHeader>
        <CardContent className="px-5 pb-5">
          <SidebarStats stats={stats} />
        </CardContent>
      </Card>

      {/* Read Posts */}
      <ReadPostList />
    </div>
  );
}
