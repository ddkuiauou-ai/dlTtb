'use client';

import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { useKeywordManifest } from '@/hooks/use-keyword-manifest';

interface TrendingKeywordListProps {
  keywords: Array<{ keyword: string; count: number }>;
  compact?: boolean;
}

export function TrendingKeywordList({ keywords, compact = false }: TrendingKeywordListProps) {
  const { getKeywordLink } = useKeywordManifest();

  if (compact) {
    return (
      <ol role="list" className="grid grid-cols-2 gap-x-2 gap-y-0.5">
        {keywords.map(({ keyword }, index) => (
          <li key={keyword} className="min-w-0">
            <Link
              href={getKeywordLink(keyword)}
              className="grid h-full min-h-8 grid-cols-[0.875rem_minmax(0,1fr)] items-center gap-1 rounded-md px-0.5 py-1.5 text-xs font-medium hover:bg-accent hover:underline focus-visible:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span aria-hidden="true" className="text-center text-[0.6875rem] font-normal tabular-nums text-muted-foreground">
                {index + 1}
              </span>
              <span className="wrap-anywhere underline-offset-2">{keyword}</span>
            </Link>
          </li>
        ))}
      </ol>
    );
  }

  return (
    <div className="flex flex-wrap gap-2">
      {keywords.map((item, index) => (
        <Link key={item.keyword} href={getKeywordLink(item.keyword)}>
          <Badge variant="secondary" className="cursor-pointer hover:opacity-80">
            {index + 1}. {item.keyword}
          </Badge>
        </Link>
      ))}
    </div>
  );
}
