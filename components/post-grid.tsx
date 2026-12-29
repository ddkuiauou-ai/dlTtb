import InfinitePostList from "@/components/infinite-post-list";
import HomeIssueGrid from "@/components/home-issue-grid";
import { Flame, Info, Layers3 } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import ClientRandomClamp from "@/components/client-random-clamp";
import { PostListProvider } from "@/context/post-list-context";
import type { Range, Post } from "@/lib/types";

interface PostGridProps {
  title: string;
  compact?: { title: string; period: string; singleColumnRows?: number; accent?:"feature"|"spread" };
  range?: Range; // 시간 필터
  layout?: "list" | "grid";
  mode?: "ranked" | "fresh";          // 선정 기준
  /**
   * 서버 상위 컴포넌트에서 미리 선별/중복제거한 포스트가 있다면 주입.
   * 주입되면 내부에서 쿼리를 호출하지 않고 해당 데이터로 그대로 그립니다.
   * (섹션 간 중복 제거 및 차별화 목적)
   */
  initialPosts?: Post[];
  initialSampledPosts?: Post[];
  clampSeed?: number;
  jsonBase?: string;
  enablePaging?: boolean;
  community?: string;
  category?: string;
  sampleMax?: number;
  rows?: number;
  randomizeOnEachMount?: boolean;
  refreshToken?: string | number;
  // Virtualized list customizations for category pages
  listColumns?: 'auto-2' | '3-2-1';
  cardLayoutOverride?: 'grid' | 'list';
  threeColAt?: 'lg' | 'xl';
  readFilter?: string;
  excludedPostIds?: string[];
}

export default function PostGrid({
  title,
  compact,
  range = "24h",
  layout = "grid",
  mode = "ranked",
  initialPosts,
  initialSampledPosts,
  clampSeed,
  jsonBase,
  enablePaging = true,
  community,
  category,
  sampleMax,
  rows,
  randomizeOnEachMount,
  refreshToken,
  listColumns,
  cardLayoutOverride,
  threeColAt,
  readFilter,
  excludedPostIds,
}: PostGridProps) {
  // For the "최신" section, enforce fresh mode; for both "최신" and "지금 주목" display range in the title.
  const isLatestTimeline = title.includes("최신");
  const isSpotlight = title.includes("지금 주목");
  const effectiveMode: "ranked" | "fresh" = isLatestTimeline ? "fresh" : mode;
  const selectedRange: Range = range;
  const effectiveRange: Range = selectedRange;
  const RANGE_LABEL: Record<Range, string> = { "3h": "3시간", "6h": "6시간", "24h": "24시간", "1w": "1주일" } as const;
  const rangeLabel = RANGE_LABEL[effectiveRange];
  const displayTitle = isLatestTimeline
    ? `최신 (${rangeLabel})`
    : isSpotlight
      ? `지금 주목 (${rangeLabel} 랭킹)`
      : title;
  const posts = initialPosts ?? [];

  const mapped = posts; // Data from hydratePosts is already in the correct shape for PostCard

  const defaultSection = effectiveMode === "fresh" ? "fresh" : "ranked";
  // If a category is provided, page JSONs live under /data/category/<category>/v1
  const base = enablePaging
    ? (jsonBase ?? (category ? `/data/category/${category}/v1` : `/data/home/v1/${effectiveRange}/${defaultSection}`))
    : undefined;
  // Make restoration keys distinct per section/mode/range to avoid bleed across range changes
  const storageKey = `${title} [${defaultSection}|${effectiveRange}]`;
  const [, heading, rangeNote] = /^(.*) \(([^()]+)\)$/.exec(displayTitle) ?? ['', displayTitle];
  const compactHeading = compact ? (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      {compact.accent==="feature" && <Flame aria-hidden size={19} className="text-orange-600" />}
      {compact.accent==="spread" && <Layers3 aria-hidden size={19} className="text-teal-700 dark:text-teal-300" />}
      <h2 className="text-[17px] leading-snug font-bold tracking-tight text-foreground">{compact.title}</h2>
      <span className="text-xs font-medium text-muted-foreground">{compact.period}</span>
    </div>
  ) : null;
  const feed = (
    <>
      {compactHeading ?? <div className="space-y-1.5">
        {heading && (
          <h2 className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xl font-semibold text-foreground">
            {heading}
            {rangeNote && <span className="text-sm font-normal text-muted-foreground">{rangeNote}</span>}
          </h2>
        )}
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span>
            {title.includes("급상승") && "최근 3시간 내 반응 급증 글을 균형 있게 보여줘요."}
            {title.includes("지금 주목") && `${rangeLabel} 범위에서 주목받는 글을 랭킹으로 보여줘요.`}
            {title.includes("오늘의 이슈") && "최근 24시간 이슈를 묶음(클러스터)으로 대표 글만 보여줘요."}
            {title.includes("이번주") && "최근 1주 이슈를 묶음(클러스터)으로 대표 글만 보여줘요."}
            {title.includes("최신") && `선택한 시간 범위(${rangeLabel}) 내에서 활동도 기반 점수로 정렬된 최신 글이에요. 아래로 더 내리면 계속 이어집니다.`}
          </span>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <button aria-label="설명" className="inline-flex items-center text-muted-foreground hover:text-foreground">
                  <Info className="h-3.5 w-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">
                <p>
                  {title.includes("급상승") && "3시간 기준, 사이트 편중을 줄이고 최근성 가중치로 선별합니다."}
                  {title.includes("지금 주목") && `${rangeLabel} 범위에 따라 랭킹이 동적으로 바뀝니다.`}
                  {title.includes("오늘의 이슈") && "유사 이슈는 하나로 묶어 대표 글만 노출합니다."}
                  {title.includes("이번주") && "1주 기준 이슈 묶음의 대표 글을 보여줍니다."}
                  {title.includes("최신") && `최근 ${rangeLabel} 동안 작성된 글을 새 글부터 보여줍니다.`}
                </p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      </div>}
      {/* 샘플링 조건: 페이징 비활성 + sampleMax 지정됨 */}
      {(!enablePaging && !!sampleMax) ? (
        <ClientRandomClamp
          key={refreshToken != null ? `${title}-${refreshToken}` : undefined}
          items={mapped}
          sampleMax={sampleMax}
          layout={layout}
          community={community}
          jsonBase={base}
          storageKeyPrefix={storageKey}
          rows={rows}
          randomizeOnEachMount={!!randomizeOnEachMount}
          initialSampled={initialSampledPosts}
          initialSeed={clampSeed}
          compact={Boolean(compact)}
          singleColumnRows={compact?.singleColumnRows}
        />
      ) : compact && !enablePaging && mapped.some(post => post.alternatives?.length) ? (
        <HomeIssueGrid posts={mapped} storageKey={storageKey} />
      ) : (
        <PostListProvider postIds={mapped.map(p => p.id)}>
          <InfinitePostList
            initialPosts={mapped}
            community={community}
            layout={layout}
            jsonBase={base}
            enablePaging={enablePaging}
            storageKeyPrefix={storageKey}
            listColumns={listColumns}
            cardLayoutOverride={cardLayoutOverride}
            threeColAt={threeColAt}
            readFilter={readFilter}
            excludedPostIds={excludedPostIds}
            compact={Boolean(compact)}
          />
        </PostListProvider>
      )}
    </>
  );

  return compact ? (
    <section aria-label={compact.title} className="@container/feed min-w-0 flex-1 space-y-1.5 has-[[data-empty-compact-section]]:hidden">
      {feed}
    </section>
  ) : <div className="space-y-4">{feed}</div>;
}
