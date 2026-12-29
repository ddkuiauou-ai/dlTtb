import { Suspense } from 'react';
import type { Metadata } from 'next';
import { FeedShell } from "@/components/feed-shell";
import PostGrid from "@/components/post-grid";
import { HomePostLinks } from "@/context/home-post-links";
import { getMainPagePosts, getSites } from "@/lib/queries";
import { previewFeed } from "@/lib/preview-feed";
import { getHomeSections } from "@/lib/home-sections";
import DiscoveryHome from "@/components/discovery-home";
import { currentEdition } from "@/lib/discovery/server";
import type { Range } from "@/lib/types";

export const metadata: Metadata = {
  alternates: { canonical: '/' },
};

export default async function Home() {
  const edition = await currentEdition();
  if (edition) return <DiscoveryHome edition={edition}/>;
  const selectedRange: Range = "24h";

  const perSiteCap = 3;
  const { rising, spotlight, today: todayClusters, week: weekClusters, previewKeywords, previewKey } = await getHomeSections();
  const selected = [...rising, ...spotlight, ...todayClusters, ...weekClusters];
  const used = selected.flatMap(post => [post.id, ...(post.alternatives ?? []).map(p => p.id)]);
  const [fresh, sites] = await Promise.all([
    previewKey ? previewFeed(previewKey, "fresh", selectedRange, 1).then(page => page.posts) : getMainPagePosts({
      range: selectedRange, perSiteCap, pageSize: perSiteCap * 12, mode: "fresh",
      excludeIds: used, excludeClusterIds: selected.flatMap(post => post.clusterId ? [post.clusterId] : []),
    }),
    getSites(),
  ]);

  return <FeedShell initialSites={sites} refreshOnPull previewKeywords={previewKeywords}>
    <HomePostLinks>
      <div data-compact-home-feed className="grid min-w-0 gap-5">
        {/* 섹션별 목적에 맞는 고정/연동 + 교차 중복 제거 */}
        <Suspense fallback={null}>
          <PostGrid
            title="급상승 (최근 3시간 급상승)"
            compact={{ title: '급상승', period: '최근 3시간 반응 기준', singleColumnRows: 2 }}
            range="3h"
            layout="grid"
            mode="ranked"
            initialPosts={rising}
            initialSampledPosts={rising}
            clampSeed={0}
            jsonBase="/data/home/v1/3h/ranked"
            enablePaging={false}
            sampleMax={3}
          />
        </Suspense>

        <Suspense fallback={null}>
          <PostGrid
            title="지금 주목 (선택한 범위 랭킹)"
            compact={{ title: '지금 주목', period: '최근 24시간', singleColumnRows: 1 }}
            range={selectedRange}
            layout="grid"
            mode="ranked"
            initialPosts={spotlight}
            initialSampledPosts={spotlight}
            clampSeed={0}
            jsonBase={`/data/home/v1/${selectedRange}/ranked`}
            enablePaging={false}
            sampleMax={6}
            rows={2}
          />
        </Suspense>

        <div className="grid min-w-0 gap-5 @min-[1040px]/home:flex @min-[1040px]/home:gap-3 [&:has(>section:first-child_[data-empty-compact-section]):has(>section:last-child_[data-empty-compact-section])]:hidden">
          <Suspense fallback={null}>
            <PostGrid
              title="오늘의 이슈 (24시간 이슈 묶음)"
              compact={{ title: '오늘의 이슈', period: '최근 24시간' }}
              range="24h"
              layout="grid"
              mode="ranked"
              initialPosts={todayClusters}
              jsonBase="/data/home/v1/24h/top"
              enablePaging={false}
            />
          </Suspense>

          <Suspense fallback={null}>
            <PostGrid
              title="이번주 (1주 이슈 묶음)"
              compact={{ title: '이번 주', period: '최근 7일' }}
              range="1w"
              layout="grid"
              mode="ranked"
              initialPosts={weekClusters}
              jsonBase="/data/home/v1/1w/top"
              enablePaging={false}
            />
          </Suspense>
        </div>

        <Suspense fallback={null}>
          <PostGrid
            title="최신"
            compact={{ title: '최신', period: '24시간 · 작성순' }}
            range={selectedRange}
            layout="list"
            mode="fresh"
            initialPosts={fresh}
            excludedPostIds={used}
            jsonBase={previewKey ? `/api/preview-feed/fresh/${selectedRange}` : `/data/home/v1/${selectedRange}/fresh`}
            enablePaging={true}
          />
        </Suspense>

      </div>
    </HomePostLinks>
  </FeedShell>;
}
