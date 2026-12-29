import { notFound } from 'next/navigation';
import CategoryFeed from '@/components/CategoryFeed.client';
import { HeaderClient } from '@/components/header-client';
import PostGrid from '@/components/post-grid';
import { DiscoveryInserts } from '@/components/discovery-inserts';
import { CommunityDisplayNamesProvider } from '@/context/community-display-names';
import { HomePostLinks } from '@/context/home-post-links';
import { FIXTURE_PAGE_SIZE, makeFixturePosts } from '@/lib/testing/feed-fixture';
import type { Post } from '@/lib/types';
import FeedFixture from './feed-fixture';

export const dynamic = 'force-dynamic';

const fixtureCommunities = [
  { id: 'fixture-first', label: '첫 커뮤니티' },
  { id: 'fixture-second', label: '둘째 커뮤니티' },
  { id: 'fixture-third', label: '셋째 커뮤니티' },
];
const issueFixtureCommunities = [
  fixtureCommunities[0],
  { ...fixtureCommunities[1], id: 'damoang' },
  { ...fixtureCommunities[2], id: 'etoland' },
];

const fixtureShortNames = { fixture: '검', fmkorea: '펨코', clien: '클리앙', 'fixture-first': '첫째' };

function makeIssueFixturePosts(adjacentActions: boolean): Post[] {
  const posts = makeFixturePosts('issues', 35);
  const sources = [
    ['이슈 대표 글', 0],
    ['첫 커뮤니티의 관련 글', 0],
    ['둘째 커뮤니티의 대체 대표 글', 1],
    ['셋째 커뮤니티의 관련 글', 2],
    ['네 번째로 표시되는 관련 글', 1],
    ['다음 순위 이슈', 2],
    ['제외한 커뮤니티에만 있는 이슈', 0],
  ] as const;
  const [primary, hiddenMember, alternate, otherAlternate, finalMember, nextIssue, hiddenIssue] = sources.map(([title, siteIndex], index) => {
    const { id, label } = issueFixtureCommunities[siteIndex];
    return { ...posts[index], title, community: id, communityId: id, communityLabel: label };
  });

  const olderMembers = posts.slice(sources.length).map((post, index) => ({
    ...post,
    title: `첫 커뮤니티의 이전 관련 글 ${index + 1}`,
    community: primary.communityId,
    communityId: primary.communityId,
    communityLabel: primary.communityLabel,
  }));
  const cluster = [primary, hiddenMember, alternate, otherAlternate, finalMember, ...olderMembers];
  return [
    {
      ...primary,
      clusterId: 'fixture-issue',
      clusterSize: cluster.length,
      issueMembers: cluster.map(({ id, title, communityId, communityLabel, url }) => ({ id, title, communityId, communityLabel, url })),
      alternatives: [alternate, otherAlternate].map(post => ({
        ...post,
        clusterId: 'fixture-issue',
        clusterSize: cluster.length,
        readerAvailable: true,
        content: undefined,
      })),
    },
    {
      ...nextIssue,
      clusterId: 'fixture-next-issue',
      clusterSize: 1,
      thumbnail: '/placeholder.jpg',
      ...(adjacentActions && {
        communityLabel: '공동 검증',
        clusterSize: 2,
        issueMembers: [nextIssue, finalMember].map(({ id, title, communityId, communityLabel, url }) => ({ id, title, communityId, communityLabel, url })),
      }),
      home: {
        section: 'today', slot: 2, initial: true, preview: true, version: 'issue-fixture',
        windowEnd: Date.parse('2026-12-16T00:00:00Z'), computedAt: Date.parse('2026-12-16T00:05:00Z'),
      },
    },
    { ...hiddenIssue, clusterId: 'fixture-hidden-issue', clusterSize: 1 },
  ];
}

export default async function TestFeedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const params = await searchParams;
  const value = (key: string, fallback: string) => typeof params[key] === 'string' ? params[key] as string : fallback;
  const categoryView = value('categoryView', '0');
  if (categoryView === '1' || categoryView === 'reader') {
    const posts = categoryView === 'reader'
      ? makeFixturePosts('category', FIXTURE_PAGE_SIZE).map((post, index) => index === 2 ? { ...post, content: null } : post)
      : makeFixturePosts('category', 6).map(post => ({ ...post, thumbnail: '/placeholder.jpg' }));
    return (
      <main className="mx-auto max-w-[1200px] px-3 py-4">
        <CategoryFeed category="test-fixture" categoryLabel="검증 카테고리" initialPosts={posts} initialRange="24h" />
      </main>
    );
  }

  const compact = value('compact', '0') === '1';
  const issues = compact && value('issues', '0') === '1';
  const communities = issues ? issueFixtureCommunities
    : compact || value('communities', '0') === '1' ? fixtureCommunities : undefined;
  const issueSection = issues ? (
    <PostGrid title="오늘의 이슈 검증" compact={{ title: '오늘의 이슈', period: '최근 24시간' }}
      layout="grid" initialPosts={makeIssueFixturePosts(value('adjacentIssueActions', '0') === '1')} enablePaging={false} />
  ) : undefined;
  const feed = <FeedFixture scenario={value('scenario', 'normal')} topHeight={Number(value('top', compact ? '0' : '629'))} mixed={value('mixed', '0') === '1'} legacy={value('legacy', '0') === '1'} columns={value('columns', '2')} emptySeed={value('emptySeed', '0') === '1'} fixed={value('fixed', compact ? '0' : '1') === '1'} naturalUpper={value('naturalUpper', '0') === '1'} communities={communities} compact={compact} issueSection={issueSection} communityPaging={compact && value('paging', '0') === '1'} />;

  const body = compact && value('inserts', '0') === '1' ? (
    <DiscoveryInserts pause={makeFixturePosts('pause', 3)} again={makeFixturePosts('again', 2)} slots>
      {feed}
    </DiscoveryInserts>
  ) : feed;
  return (
    <>
      {communities && <HeaderClient communities={communities} homeControls={compact} />}
      {compact || value('shortNames', '0') === '1' ? (
        <CommunityDisplayNamesProvider shortNames={fixtureShortNames}>
          {compact && value('home', '0') === '1' ? <HomePostLinks>{body}</HomePostLinks> : body}
        </CommunityDisplayNamesProvider>
      ) : feed}
    </>
  );
}
