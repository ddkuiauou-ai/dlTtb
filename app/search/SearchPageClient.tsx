'use client';

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import MiniSearch from 'minisearch';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

import { rememberIssueVisit, useDiscoveryPreview, usePublishedIssues } from "@/context/home-post-links";
import { searchFields, searchDocuments, searchHint, resultHref, type SearchDocument as Doc } from "@/lib/search-documents";

export default function SearchPageClient() {
  const searchParams = useSearchParams();
  const preview = useDiscoveryPreview();
  const issues = usePublishedIssues();
  const query = searchParams.get('q') || '';

  const [loaded, setLoaded] = useState<{ preview: boolean; index: MiniSearch<Doc> | null }>();
  const miniSearch = loaded?.preview === preview ? loaded.index : undefined;
  const results = useMemo(() => miniSearch && query.trim() ? searchDocuments(miniSearch, query) : [], [miniSearch, query]);
  const { hint } = searchHint(query);

  useEffect(() => {
    const abort = new AbortController();
    fetch(preview ? '/api/discovery/search-index.json' : '/data/search-index.json', { signal: abort.signal })
      .then(res => {
        if (!res.ok) throw new Error("Search index unavailable");
        return res.text();
      })
      .then(data => {
        if (!abort.signal.aborted) setLoaded({ preview, index: MiniSearch.loadJSON<Doc>(data, searchFields) });
      })
      .catch(() => {
        if (!abort.signal.aborted) setLoaded({ preview, index: null });
      });
    return () => abort.abort();
  }, [preview]);

  const renderContent = () => {
    if (miniSearch === undefined) {
      return (
        <div className="space-y-4">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      )
    }

    if (!miniSearch) return <p role="alert">검색 자료를 불러오지 못했어요. 새로고침해 주세요.</p>;
    if (!results.length) {
      return <p>검색 결과가 없습니다.</p>;
    }

    return (
      <ul className="space-y-4">
        {results.map((result) => {
          const href = resultHref(result, issues);
          if (!href) return null;
          return (
          <li key={result.id}>
            <Link href={href} prefetch={false} rel="noopener noreferrer" className="post-thumbnail-link group block rounded-lg"
              onNavigate={() => { if (href.startsWith("/issues/")) rememberIssueVisit(href); }}>
              <div className="flex items-center p-4 border rounded-lg group-hover:bg-accent group-focus-visible:bg-accent">
                {result.image && (
                  <img src={result.image} alt="" loading="lazy" className="post-thumbnail w-24 h-24 object-cover rounded-md mr-4" />
                )}
                <div>
                  <h3 className="text-lg font-semibold text-foreground group-hover:underline group-focus-visible:underline">{result.title}</h3>
                  {result.categories && result.categories.length > 0 && <p className="text-sm text-muted-foreground mt-1">{result.categories.join(" · ")}</p>}
                </div>
              </div>
            </Link>
          </li>
          );
        })}
      </ul>
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl">
          <span className="font-bold">{query}</span> 검색 결과
        </CardTitle>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </CardHeader>
      <CardContent>
        {renderContent()}
      </CardContent>
    </Card>
  );
}
