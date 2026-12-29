import CategoryFeedClient from '@/components/CategoryFeed.client';
import { getPostsByCategory } from '@/lib/queries';
import { developmentPreviewKey } from '@/lib/home-preview';
import { CATEGORIES, previewFeed } from '@/lib/preview-feed';
import { currentEdition } from '@/lib/discovery/server';
import { timelineCard } from '@/lib/timeline-card';

export const dynamicParams = false;
export const revalidate = false;



const CATEGORY_LABELS: Record<string, string> = {
  news: "뉴스",
  humor: "유머",
  moving: "감동",
  info: "정보",
  qna: "질문",
  review: "후기",
  debate: "토론",
  back: "후방",
  zzal: "짤",
  politics: "정치",
  shopping: "쇼핑",
  etc: "기타",
  video: "동영상",
  youtube: "유튜브",
  it: "IT",
  sports: "스포츠",
  game: "게임",
  all: "전체",
};

export async function generateStaticParams() {
  return CATEGORIES.map((category) => ({ category }));
}

type PageProps = {
  params: Promise<{
    category: string;
  }>;
};

export default async function Page({ params }: PageProps) {
  const { category } = await params;

  const range: "3h" | "6h" | "24h" | "1w" = '24h'; // Hardcode to default range

  const edition = await currentEdition();
  const preview = edition?.preview ? edition.key : developmentPreviewKey();
  const initialPosts = preview
    ? (await previewFeed(preview, category, range, 1)).posts
    : await getPostsByCategory(category, { page: 1, pageSize: 30, range });

  const categoryLabel = CATEGORY_LABELS[category] ?? "전체";

  return <CategoryFeedClient
    category={category}
    categoryLabel={categoryLabel}
    initialPosts={initialPosts.map(timelineCard)}
    initialRange={range}
    preview={Boolean(preview)}
  />;
}
