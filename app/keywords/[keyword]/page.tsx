import { redirect } from 'next/navigation';
import { getPostsByKeyword, getTopKeywords } from '@/lib/queries';
import CategoryFeed from '@/components/CategoryFeed.client';
import { FeedShell } from '@/components/feed-shell';
import { DiscoveryLinks } from '@/context/home-post-links';
import { currentEdition } from '@/lib/discovery/server';
import { publishedIssues } from '@/lib/discovery/edition';
import { timelineCard } from '@/lib/timeline-card';

export const dynamicParams = false;
export const revalidate = false;

export async function generateStaticParams() {
  const topKeywords = await getTopKeywords(50);
  return topKeywords.map(({ keyword }) => ({ keyword }));
}

export default async function Page({ params }: { params: Promise<{ keyword: string }> }) {
  const { keyword: slug } = await params;
  const keyword = decodeURIComponent(slug);
  const edition = await currentEdition();
  if (edition?.preview) redirect(`/search/?q=${encodeURIComponent(keyword)}`);

  const posts = await getPostsByKeyword(keyword, { page: 1, pageSize: 20, range: '1w' });
  return (
    <DiscoveryLinks issues={publishedIssues(edition)}>
      <FeedShell>
        <CategoryFeed keyword={keyword} initialPosts={posts.map(timelineCard)} initialRange="1w" />
      </FeedShell>
    </DiscoveryLinks>
  );
}
