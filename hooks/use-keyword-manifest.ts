'use client';

import { useState, useEffect, useCallback } from 'react';
import { useDiscoveryPreview } from '@/context/home-post-links';

type SlugMap = Record<string, string>;
let pending: Promise<SlugMap> | undefined;

function publicSlugs() {
  return pending ??= fetch('/data/keywords/manifest.json')
    .then(async response => {
      if (!response.ok) return {};
      const data = await response.json();
      return data?.slugMap ?? {};
    })
    .catch(() => ({}));
}

export function useKeywordManifest() {
  const preview = useDiscoveryPreview();
  const [slugs, setSlugs] = useState<SlugMap | null>(null);

  useEffect(() => {
    if (preview) return;
    let active = true;
    void publicSlugs().then(data => { if (active) setSlugs(data); });
    return () => { active = false; };
  }, [preview]);

  const getKeywordLink = useCallback((keyword: string) => {
    const slug = !preview && slugs && Object.hasOwn(slugs, keyword) ? slugs[keyword] : null;
    if (slug && slug === encodeURIComponent(keyword)) return `/keywords/${slug}/`;
    return `/search/?q=${encodeURIComponent(keyword)}`;
  }, [preview, slugs]);

  return { getKeywordLink, isLoading: !preview && !slugs };
}
