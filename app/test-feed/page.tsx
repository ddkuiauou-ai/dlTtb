import { notFound } from 'next/navigation';
import { HeaderClient } from '@/components/header-client';
import FeedFixture from './feed-fixture';

export const dynamic = 'force-dynamic';

const fixtureCommunities = [
  { id: 'fixture-first', label: '첫 커뮤니티' },
  { id: 'fixture-second', label: '둘째 커뮤니티' },
  { id: 'fixture-third', label: '셋째 커뮤니티' },
];

export default async function TestFeedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const params = await searchParams;
  const value = (key: string, fallback: string) => typeof params[key] === 'string' ? params[key] as string : fallback;
  const communities = value('communities', '0') === '1' ? fixtureCommunities : undefined;
  return (
    <>
      {communities && <HeaderClient communities={communities} />}
      <FeedFixture scenario={value('scenario', 'normal')} topHeight={Number(value('top', '629'))} mixed={value('mixed', '0') === '1'} legacy={value('legacy', '0') === '1'} columns={value('columns', '2')} emptySeed={value('emptySeed', '0') === '1'} fixed={value('fixed', '1') === '1'} naturalUpper={value('naturalUpper', '0') === '1'} communities={communities} />
    </>
  );
}
