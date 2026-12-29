"use client";

import { memo, useEffect, useRef, useState, useCallback, useMemo, useLayoutEffect } from "react";
import { AdSlot, FeedSuggestion, slotHeight, useDiscoveryInserts, type Suggestion } from "./discovery-inserts";
import { PostCard } from "@/components/post-card";
import { observeHomeCard } from "@/lib/home-exposure";
import { canPrefetchFeedMedia } from "@/lib/home-reader-data";
import type { Post } from "@/lib/types";
import { setCommunitySelection, useCommunitySelection } from "@/lib/communityFilter";
import { getManifest as cacheGetManifest, readPage as cacheReadPage, writePage as cacheWritePage } from "@/lib/idb-cache";
import type { ClientPost } from "@/lib/idb-cache";
import {
  defaultRangeExtractor,
  measureElement as defaultMeasureElement,
  useWindowVirtualizer,
} from "@tanstack/react-virtual";
import type { Range, Virtualizer } from "@tanstack/react-virtual";
import { readAndClearRestore, readRestore } from "@/lib/restore-session";
import { subscribeToPreviewActivations } from "@/lib/preview-activation-store";
import { useFeedScrollMargin } from '@/hooks/use-feed-scroll-margin';
import { correctFeedViewportAnchor, findFeedAnchorElement } from '@/lib/virtual-feed-geometry';
import { findSurvivingFeedAnchor, reconcileFeedSeed } from '@/lib/feed-refresh';
import { READ_POSTS_KEY, subscribeToReadPosts } from '@/lib/read-marker';

// --- Constants ---
const MISSING_LIMIT = 2;
const RETRY_BACKOFFS = [200, 400, 800];
const FAILED_PAGE_RETRY_WINDOW = 10000; // 10s
const MAX_PAGES_PER_CALL = 2;

const FALLBACK_VIEWPORT_HEIGHT = 900;
const FALLBACK_ROW_ESTIMATE = 200;
const DEFAULT_OVERSCAN_RATIO = 0.3;
const COMPACT_OVERSCAN_RATIO = 1;
// The image sets the height of most compact rows. Keep the overscan budget
// independent of photo size so changing the estimate doesn't shrink it.
const COMPACT_BUFFER_ROW_PX = 76;
const MIN_BUFFER_ROWS = 2;
const MAX_BUFFER_ROWS = 64;
const MANIFEST_TTL_MS = 5000;

// Matches the compact static grid's container query.
export const COMPACT_FEED_TWO_COLUMN_WIDTH = 520;

function deriveVirtualBufferSizing(estimatedRowHeight: number, viewportHeight: number, ratio: number) {
  const safeEstimate = Number.isFinite(estimatedRowHeight) && estimatedRowHeight > 0
    ? Math.round(estimatedRowHeight)
    : FALLBACK_ROW_ESTIMATE;
  const safeViewport = Number.isFinite(viewportHeight) && viewportHeight > 0
    ? Math.round(viewportHeight)
    : FALLBACK_VIEWPORT_HEIGHT;

  const visibleRows = Math.round(safeViewport / safeEstimate);
  const overscanRows = Math.max(MIN_BUFFER_ROWS, Math.min(MAX_BUFFER_ROWS, Math.ceil(safeViewport * ratio / safeEstimate)));
  const loadAheadRows = Math.max(overscanRows, Math.min(MAX_BUFFER_ROWS * 2, visibleRows));
  return { overscanRows, loadAheadRows };
}

const MISSING_LOOKAHEAD = 4; // pages to probe ahead before declaring no more content (slightly more tolerant of sparse tails)
const FIRST_JSON_PAGE = 2; // page-1.json은 존재하지 않음. SSR(DB) 결과가 논리적 1페이지.

// --- Types ---
type ManifestSnapshot = { generatedAt: string; lastPage?: number; hasMore?: boolean; seedPolicy?: string };
type FeedPage = { status: 'ok'; posts: Post[] };
type PageResponse = FeedPage | { status: 'missing' } | { status: 'version-changed' };
type LoadResult = FeedPage | { status: 'missing' } | { status: 'error' };

type PendingFeedScrollRef = React.MutableRefObject<(() => void) | null>;

function setFeedPageInUrl(page: number | undefined, section?: string) {
  if (!page || !Number.isFinite(page)) return;
  const url = new URL(window.location.href);
  const value = page > 1 ? String(page) : null;
  if (url.searchParams.get("page") === value) return;
  // A late scroll-end must not replace history during a pending issue
  // navigation. Next treats replaceState as a new navigation on this route.
  if (section && readRestore(section).should) return;
  if (value) url.searchParams.set("page", value);
  else url.searchParams.delete("page");
  try {
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  } catch { /* A tab leaving the document may no longer update history. */ }
}

// Use an absolute offset so row remeasurement does not retarget the jump.
function scrollToFeedRow(
  virtualizer: ReturnType<typeof useWindowVirtualizer>,
  row: number,
  pendingScrollRef: PendingFeedScrollRef,
  onSettled?: (reached: boolean) => void,
) {
  const target = virtualizer.getOffsetForIndex(row, 'start');
  if (!target) return;

  const cancel = () => {
    if (pendingScrollRef.current !== cancel) return;
    pendingScrollRef.current = null;
    virtualizer.cancelScroll();
  };
  pendingScrollRef.current = cancel;
  virtualizer.scrollToOffset(target[0], {
    align: 'start',
    behavior: 'auto',
    onSettled: (reached) => {
      const current = pendingScrollRef.current === cancel;
      if (current) pendingScrollRef.current = null;
      onSettled?.(reached && current);
    },
  });
  return cancel;
}

type FeedNavigationApi = {
  getIds: () => string[];
  hasMore: () => boolean;
  requestLoadMore: () => void;
};

declare global {
  interface Window {
    __FEED_NAV__?: Map<string, FeedNavigationApi>;
  }
}

function compactReturnTop(top: number) {
  return Math.min(top, Math.max(0, window.innerHeight - 44));
}

const RETURN_RING_MS = 1250;
// Spend most of the sweep on the two long edges. Keep the center of the
// light at the same position on both layers and fade only at the end.
const returnSweep: Keyframe[] = [
  { offset: 0, backgroundPosition: '100% 100%', '--feed-return-angle': '0deg' },
  { offset: 0.36, backgroundPosition: '0% 100%' },
  { offset: 0.44, backgroundPosition: '0% 0%' },
  { offset: 0.8, backgroundPosition: '100% 0%' },
  { offset: 0.88, backgroundPosition: '100% 100%', '--feed-return-angle': '360deg', opacity: 1 },
  { offset: 1, backgroundPosition: '100% 100%', '--feed-return-angle': '360deg', opacity: 0 },
];

function markReturnedCard(root: HTMLElement | null, id: string, restoreFocus = false) {
  let card = findFeedAnchorElement(root, id);
  if (!card) return;
  if (restoreFocus) card.querySelector<HTMLAnchorElement>('a.post-thumbnail-link')?.focus({ preventScroll: true });
  card.classList.add('restore-glow');

  // The base CSS always marks the card. Animate the two pseudo-elements
  // directly so a global CSS animation reset doesn't erase the sweep.
  const animations: Animation[] = [];
  if (typeof card.animate === 'function' && typeof KeyframeEffect !== 'undefined' &&
      'pseudoElement' in KeyframeEffect.prototype && CSS.supports('mask-composite', 'exclude') &&
      !window.matchMedia('(forced-colors: active)').matches) {
    const layers = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? ['::after'] : ['::after', '::before'];
    for (const pseudoElement of layers) {
      try {
        animations.push(card.animate(returnSweep, { id: 'feed-return', pseudoElement, duration: RETURN_RING_MS }));
      } catch {
        // Browsers without pseudo-element animation keep the static ring.
        break;
      }
    }
  }

  // Remove the fallback ring too, and never freeze it in the BFCache.
  const clear = () => {
    if (!card) return;
    window.clearTimeout(timer);
    for (const animation of animations) animation.cancel();
    window.removeEventListener('pagehide', clear);
    card.classList.remove('restore-glow');
    card = null;
  };
  const timer = window.setTimeout(clear, RETURN_RING_MS);
  window.addEventListener('pagehide', clear);
  return clear;
}

// Static sections do not use the virtualized restore hook. A document kept in
// the browser's back/forward cache also needs to consume its pending marker.
function useFeedReaderReturn(
  enabled: boolean,
  restoreOnMount: boolean,
  storageKeyPrefix: string,
  rootRef: React.RefObject<HTMLDivElement | null>,
) {
  useEffect(() => {
    if (!enabled || !storageKeyPrefix) return;

    let frame = 0;
    let clearMark: (() => void) | undefined;
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      clearMark?.();
    };
    const interrupt = (event: Event) => {
      if (event instanceof KeyboardEvent && !['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) return;
      if (frame) readAndClearRestore(storageKeyPrefix);
      stop();
    };

    const restore = () => {
      const saved = readRestore(storageKeyPrefix);
      if (!saved.should || !saved.anchorPostId || !saved.viewport) return;
      stop();
      const { anchorTop, scrollY, restoreFocus } = saved.viewport;
      const id = `post-${saved.anchorPostId}`;
      let stable = 0;
      let attempts = 0;
      const align = () => {
        const root = rootRef.current;
        const delta = root ? correctFeedViewportAnchor(root, { id, top: compactReturnTop(anchorTop) }) : null;
        stable = delta !== null && Math.abs(delta) <= 0.5 ? stable + 1 : 0;
        if (stable < 5 && ++attempts < 45) {
          frame = requestAnimationFrame(align);
          return;
        }

        frame = 0;
        readAndClearRestore(storageKeyPrefix);
        if (delta === null) {
          window.scrollTo({ top: scrollY, behavior: 'auto' });
        } else {
          clearMark = markReturnedCard(root, id, restoreFocus);
        }
      };
      frame = requestAnimationFrame(align);
    };
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) restore(); };
    if (restoreOnMount) restore();
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('wheel', interrupt, { passive: true });
    window.addEventListener('touchstart', interrupt, { passive: true });
    window.addEventListener('pointerdown', interrupt, true);
    window.addEventListener('keydown', interrupt);
    return () => {
      stop();
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('wheel', interrupt);
      window.removeEventListener('touchstart', interrupt);
      window.removeEventListener('pointerdown', interrupt, true);
      window.removeEventListener('keydown', interrupt);
    };
  }, [enabled, restoreOnMount, rootRef, storageKeyPrefix]);
}

// --- Restore Hook (extract) ---
function useRestoreFromDetail(params: {
  insertPositions: ReadonlyMap<string, number>;
  storageKeyPrefix: string | undefined;
  initialPage: number;
  colsRef: React.RefObject<number>;
  layoutReady: boolean;
  virtualizer: ReturnType<typeof useWindowVirtualizer>;
  loadMore: () => Promise<void>;
  hasMoreRef: React.MutableRefObject<boolean>;
  pageRef: React.MutableRefObject<number>;
  visiblePostsRef: React.MutableRefObject<Post[]>;
  postIdToPageNumRef: React.MutableRefObject<Map<string, number>>;
  rootRef: React.MutableRefObject<HTMLDivElement | null>;
  restoringRef: React.MutableRefObject<boolean>;
  ensureReturnSpace: (anchorId: string, top: number, isCancelled: () => boolean) => Promise<void>;
  userIntentRef: React.MutableRefObject<number>;
  pendingScrollRef: PendingFeedScrollRef;
  layoutAnchoringRef: React.MutableRefObject<boolean>;
}) {
  const {
    storageKeyPrefix,
    initialPage,
    colsRef,
    layoutReady,
    insertPositions,
    virtualizer,
    loadMore,
    hasMoreRef,
    pageRef,
    visiblePostsRef,
    postIdToPageNumRef,
    rootRef,
    restoringRef,
    ensureReturnSpace,
    userIntentRef,
    pendingScrollRef,
    layoutAnchoringRef,
  } = params;

  useEffect(() => {
    if (!layoutReady || !storageKeyPrefix || restoringRef.current) return;

    const restore = readAndClearRestore(storageKeyPrefix);
    if (!restore.should) return;

    restoringRef.current = true;
    let cancelled = false;
    const intent = userIntentRef.current;
    const isCancelled = () => cancelled || intent !== userIntentRef.current;
    const prevScrollBehavior = document.documentElement.style.scrollBehavior;
    let lateObserver: ResizeObserver | null = null;
    let lateFrame = 0;
    let lateTimeout: ReturnType<typeof setTimeout> | undefined;
    let cancelRowScroll: (() => void) | undefined;
    let clearMark: (() => void) | undefined;

    const run = async () => {
      document.documentElement.style.scrollBehavior = 'auto';

      const waitFrames = (n: number) => new Promise<void>((res) => {
        let i = 0; const step = () => { if (isCancelled() || ++i >= n) return res(); requestAnimationFrame(step); };
        requestAnimationFrame(step);
      });
      const checkActive = () => { if (isCancelled()) throw new Error('feed restore cancelled'); };

      const waitForAnchorStable = async (id: string) => {
        let el: HTMLElement | null = null;
        for (let i = 0; i < 60; i++) {
          checkActive();
          el = findFeedAnchorElement(rootRef.current, `post-${id}`);
          if (el) break;
          await waitFrames(1);
        }
        if (!el) return null;

        let stable = 0;
        let prev = -99999;
        for (let i = 0; i < 60; i++) {
          checkActive();
          const top = el.getBoundingClientRect().top;
          if (Math.abs(top - prev) <= 0.5) {
            stable++;
            if (stable >= 3) break;
          } else {
            stable = 0;
            prev = top;
          }
          await waitFrames(1);
        }
        return el;
      };

      const computeScrollOffset = () => {
        try {
          let offset = 0;
          // 1) Collect sticky/chrome heights
          const sel = [
            'header.sticky',
            '[data-sticky="top"]',
            '[data-slot="app-header"]',
            '.site-header',
            'nav.sticky',
          ];
          for (const s of sel) {
            const e = document.querySelector(s) as HTMLElement | null;
            if (e) offset = Math.max(offset, e.getBoundingClientRect().height || 0);
          }
          // 2) Section title or previous sibling under the header (if exists)
          const prevSibling = rootRef.current?.previousElementSibling as HTMLElement | null;
          if (prevSibling) offset += (prevSibling.getBoundingClientRect().height || 0) + 8;
          // 3) Prefer to keep the anchor a bit lower than the very top (≈12vh)
          const prefer = Math.round((typeof window !== 'undefined' ? window.innerHeight : 0) * 0.12);
          offset += prefer;
          // 4) Clamp to a sensible max: at most ~33vh and not above 360px
          const maxClamp = Math.max(96, Math.round(Math.min((typeof window !== 'undefined' ? window.innerHeight : 0) * 0.33, 360)));
          return Math.min(maxClamp, Math.max(0, Math.round(offset + 8)));
        } catch {
          // Fallback to a modest offset if anything goes wrong
          const safe = Math.round((typeof window !== 'undefined' ? window.innerHeight : 800) * 0.2);
          return Math.min(120, Math.max(64, safe));
        }
      };

      let restoredAnchorId: string | null = null;
      try {
        const anchorId = restore.anchorPostId || null;
        const targetPage = Math.max(parseInt(String(restore.anchorPage ?? initialPage), 10) || initialPage, 1);

        // layoutReady already requires a measured width. An empty filtered
        // feed may need another page before it can render its first row.
        // 타겟 페이지까지 로딩
        while (pageRef.current < targetPage && hasMoreRef.current) {
          checkActive();
          await loadMore();
          await waitFrames(2);
        }

        // 앵커 id가 목록에 들어올 때까지(필요시 더 로드)
        const insertIndex = anchorId ? insertPositions.get(anchorId) : undefined;
        if (anchorId && insertIndex === undefined) {
          // An expired suggestion does not have a JSON position. If it has
          // left this edition, keep the saved viewport without paging to the end.
          if (restore.viewport?.suggestion && !postIdToPageNumRef.current.has(anchorId)) return;
          let guard = 0;
          while (!postIdToPageNumRef.current.has(anchorId) && hasMoreRef.current && guard < 50) {
            checkActive();
            guard++;
            await loadMore();
            await waitFrames(2);
          }
        }

        // 1차: 해당 행으로 거칠게 이동
        checkActive();
        if (anchorId) {
          // Loading updates the raw IDs before React commits the filtered list.
          // Wait for that list and its virtual rows even when the last page ended.
          let rowIndex = -1;
          for (let i = 0; i < 60; i++) {
            checkActive();
            const idx = insertIndex ?? visiblePostsRef.current.findIndex((p) => p.id === anchorId);
            const candidateRow = Math.floor(idx / colsRef.current);
            if (idx >= 0 && candidateRow < virtualizer.options.count) {
              rowIndex = candidateRow;
              break;
            }
            await waitFrames(1);
          }
          checkActive();
          if (rowIndex < 0) return;
          const cardId = `post-${anchorId}`;
          if (!findFeedAnchorElement(rootRef.current, cardId)) {
            // The last row of the current JSON page cannot align to the
            // viewport top before the next page adds height. Its DOM anchor
            // is sufficient to prime that page, even if scrolling is clamped.
            cancelRowScroll = scrollToFeedRow(virtualizer, rowIndex, pendingScrollRef);
            for (let frame = 0; frame < 60 && !findFeedAnchorElement(rootRef.current, cardId); frame++) {
              checkActive();
              await waitFrames(1);
            }
            cancelRowScroll?.();
            checkActive();
          }

          // Wait for the rendered card before correcting its viewport position.
          const returnTop = () => restore.viewport ? compactReturnTop(restore.viewport.anchorTop) : computeScrollOffset();
          const alignCard = () => {
            const root = rootRef.current;
            return root ? correctFeedViewportAnchor(root, { id: cardId, top: returnTop() }) : null;
          };
          const card = await waitForAnchorStable(anchorId);
          checkActive();
          if (card) alignCard();

          await ensureReturnSpace(anchorId, returnTop(), isCancelled);

          // Second-pass correction after tail priming & potential re-measure
          await waitFrames(3);
          checkActive();
          if (alignCard() === null) return;
          restoredAnchorId = anchorId;

          // A row above the anchor can grow without resizing the card itself.
          // Watch the feed too, only while the return is settling.
          try {
            const root = rootRef.current;
            const anchorEl = findFeedAnchorElement(root, cardId);
            if (root && anchorEl && 'ResizeObserver' in window) {
              // Observing a node also queues an initial callback. Appending
              // below the card may resize the root, too. Neither event should
              // pull the user back after focus or script moved the viewport.
              const documentTop = () => window.scrollY + anchorEl.getBoundingClientRect().top;
              let lastTop = documentTop();
              const ro = new ResizeObserver(() => {
                if (isCancelled() || layoutAnchoringRef.current) return;
                if (lateFrame) cancelAnimationFrame(lateFrame);
                lateFrame = requestAnimationFrame(() => {
                  if (isCancelled() || layoutAnchoringRef.current || !rootRef.current?.contains(anchorEl)) return;
                  const nextTop = documentTop();
                  if (Math.abs(nextTop - lastTop) < 0.5) return;
                  lastTop = nextTop;
                  alignCard();
                });
              });
              lateObserver = ro;
              ro.observe(anchorEl);
              ro.observe(root);
              lateTimeout = setTimeout(() => {
                try { ro.disconnect(); } catch { }
                if (lateFrame) cancelAnimationFrame(lateFrame);
              }, 800);
            }
          } catch { /* ignore */ }


          // 복원 완료 후 URL의 ?page=를 앵커 카드의 JSON 페이지로 정규화
          checkActive();
          if (anchorId) {
            const owner = insertIndex === undefined ? anchorId : visiblePostsRef.current[insertIndex]?.id;
            setFeedPageInUrl(postIdToPageNumRef.current.get(owner));
          }
        }
      } finally {
        if (!cancelled) {
          document.documentElement.style.scrollBehavior = prevScrollBehavior || '';
          restoringRef.current = false;
        }
        if (!restoredAnchorId && restore.viewport && !isCancelled()) {
          window.scrollTo({ top: restore.viewport.scrollY, behavior: 'auto' });
        }
        // Highlight only once the card is back in position.
        if (restoredAnchorId && !isCancelled()) {
          await waitFrames(2);
          if (!isCancelled()) {
            clearMark = markReturnedCard(rootRef.current, `post-${restoredAnchorId}`, restore.viewport?.restoreFocus);
          }
        }
      }
    };

    void run().catch(error => {
      if (!isCancelled() && process.env.NODE_ENV === 'development') console.warn('Feed position restore failed', error);
    });
    return () => {
      cancelled = true;
      clearMark?.();
      cancelRowScroll?.();
      lateObserver?.disconnect();
      if (lateFrame) cancelAnimationFrame(lateFrame);
      if (lateTimeout) clearTimeout(lateTimeout);
      document.documentElement.style.scrollBehavior = prevScrollBehavior || '';
      restoringRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKeyPrefix, initialPage, layoutReady, virtualizer, loadMore]);
}

// --- Read Status Helpers ---
type ReadMarker = { ts: number; title: string; url?: string };

const readMarkersFromStorage = (): Record<string, ReadMarker> => {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(READ_POSTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};

    const entries = Object.entries(parsed as Record<string, unknown>);
    const valid = entries.filter(([, value]) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
      const marker = value as Partial<ReadMarker>;
      if (typeof marker.ts !== 'number' || typeof marker.title !== 'string') return false;
      if (marker.url !== undefined && typeof marker.url !== 'string') return false;
      return true;
    }) as [string, ReadMarker][];

    const normalized: Record<string, ReadMarker> = {};
    for (const [id, marker] of valid) {
      normalized[id] = marker;
    }
    return normalized;
  } catch {
    return {};
  }
};

const getReadSet = (): Set<string> => new Set(Object.keys(readMarkersFromStorage()));

const areSetsEqual = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const value of a) {
    if (!b.has(value)) return false;
  }
  return true;
};

interface ListVirtualizedFeedProps {
  visiblePosts: Post[];
  layout: 'list' | 'grid';
  compact: boolean;
  usePostReader: boolean;
  cardLayoutOverride?: 'grid' | 'list';
  readPostIds: ReadonlySet<string>;
  listColumns: 'auto-2' | '3-2-1';
  threeColAt: 'lg' | 'xl';
  rootRef: React.MutableRefObject<HTMLDivElement | null>;
  visiblePostsRef: React.MutableRefObject<Post[]>;
  postIdToPageNumRef: React.MutableRefObject<Map<string, number>>;
  hasMoreRef: React.MutableRefObject<boolean>;
  pageRef: React.MutableRefObject<number>;
  restoringRef: React.MutableRefObject<boolean>;
  loadMore: () => Promise<void>;
  hasMore: boolean;
  isFetching: boolean;
  page: number;
  enablePaging: boolean;
  initialPage: number;
  storageKeyPrefix: string;
  urlBootstrapDoneRef: React.MutableRefObject<boolean>;
  lastLoadTriggerRef: React.MutableRefObject<{ rowCount: number; page: number }>;
  isFetchingRef: React.MutableRefObject<boolean>;
  windowScrollMargin: number | 'auto';
  pagingNotice: React.ReactNode;
}

type VirtualFeedRowProps = Pick<ListVirtualizedFeedProps,
  "visiblePosts" | "layout" | "compact" | "usePostReader" | "readPostIds" | "initialPage" | "storageKeyPrefix"
> & {
  index: number;
  cols: number;
  measure: React.RefCallback<HTMLDivElement>;
  pageByPost: ReadonlyMap<string, number>;
  insert?: Suggestion;
  ad?: boolean;
};

// TanStack writes each measured row's position and the container height.
// Rows that stay in range can retain their content as the window moves.
const VirtualFeedRow = memo(function VirtualFeedRow({
  index, cols, measure, visiblePosts, layout, compact, usePostReader,
  readPostIds, pageByPost, initialPage, storageKeyPrefix, insert, ad,
}: VirtualFeedRowProps) {
  const start = index * cols;
  const posts = visiblePosts.slice(start, start + cols);
  if (!posts.length) return null;
  return (
    <div ref={measure} data-index={index} style={{
      position: 'absolute', top: compact ? undefined : 0, left: 0, width: '100%',
      // Keep invalidation local to the row, with space for the focus outline.
      contain: compact ? 'content' : undefined,
      overflowClipMargin: compact ? '4px' : undefined,
    }}>
      <div
        className={compact ? "grid gap-px bg-border" : "grid gap-4"}
        style={{ gridTemplateColumns: `repeat(${compact ? posts.length : cols}, minmax(0, 1fr))` }}
      >
        {posts.map((post, offset) => {
          const position = start + offset;
          const page = pageByPost.get(post.id) ?? initialPage;
          const first = !compact && (position === 0 || page !== pageByPost.get(visiblePosts[position - 1].id));
          return (
            <div
              key={post.id}
              id={`post-${post.id}`}
              className={`post-anchor relative isolate${compact ? ' min-w-0 bg-card' : ''}`}
              style={{ scrollMarginTop: 'var(--sticky-top, 0px)' }}
            >
              {first && <div aria-hidden="true" className="h-px" />}
              <PostCard
                post={post}
                layout={layout}
                compact={compact}
                usePostReader={usePostReader}
                page={page}
                storageKeyPrefix={storageKeyPrefix}
                isPriority={position < 5}
                preparePreview={compact && position >= 5}
                isRead={readPostIds.has(post.id)}
              />
            </div>
          );
        })}
      </div>
      {insert && <FeedSuggestion item={insert} page={pageByPost.get(posts[posts.length - 1].id) ?? initialPage}
        storageKeyPrefix={storageKeyPrefix} isRead={readPostIds.has(insert.post.id)} usePostReader={usePostReader} />}
      {ad && <AdSlot after={start + cols} />}
      {compact ? (start + cols < visiblePosts.length && <div className="h-px bg-border" aria-hidden />) : <div className="h-4" aria-hidden />}
    </div>
  );
}, (a, b) => {
  // A page append replaces the posts array but changes only the last row
  // (a partial row or its separator). Keep previously mounted rows intact.
  if (a.index !== b.index || a.insert !== b.insert || a.ad !== b.ad || a.cols !== b.cols || a.layout !== b.layout || a.compact !== b.compact ||
      a.measure !== b.measure || a.pageByPost !== b.pageByPost || a.readPostIds !== b.readPostIds ||
      a.usePostReader !== b.usePostReader || a.initialPage !== b.initialPage || a.storageKeyPrefix !== b.storageKeyPrefix) return false;
  if (a.visiblePosts === b.visiblePosts) return true;
  const start = a.index * a.cols;
  const end = start + a.cols;
  if (a.compact && (end < a.visiblePosts.length) !== (end < b.visiblePosts.length)) return false;
  for (let i = a.compact ? start : Math.max(0, start - 1); i < end; i++) {
    if (a.visiblePosts[i] !== b.visiblePosts[i]) return false;
  }
  return true;
});

function ListVirtualizedFeed({
  visiblePosts,
  layout,
  compact,
  usePostReader,
  cardLayoutOverride,
  readPostIds,
  listColumns,
  threeColAt,
  rootRef,
  visiblePostsRef,
  postIdToPageNumRef,
  hasMoreRef,
  pageRef,
  restoringRef,
  loadMore,
  hasMore,
  isFetching,
  page,
  enablePaging,
  initialPage,
  storageKeyPrefix,
  urlBootstrapDoneRef,
  lastLoadTriggerRef,
  isFetchingRef,
  windowScrollMargin,
  pagingNotice,
}: ListVirtualizedFeedProps) {
  const [cols, setCols] = useState(1);
  const colsRef = useRef(cols);
  useLayoutEffect(() => { colsRef.current = cols; }, [cols]);
  const [containerWidth, setContainerWidth] = useState(0);
  const [previewHeight, setPreviewHeight] = useState(60);
  const [viewportHeight, setViewportHeight] = useState(() => {
    if (typeof window === 'undefined') return FALLBACK_VIEWPORT_HEIGHT;
    const initial = Math.round(window.innerHeight || FALLBACK_VIEWPORT_HEIGHT);
    return initial > 0 ? initial : FALLBACK_VIEWPORT_HEIGHT;
  });
  const [activePreviewIds, setActivePreviewIds] = useState<Set<string>>(() => new Set());
  const layoutAnchoringRef = useRef(false);
  const pendingLayoutAnchorRef = useRef<{ id: string; top: number; intent: number } | null>(null);
  const pendingScrollRef = useRef<(() => void) | null>(null);
  const [anchoredRow, setAnchoredRow] = useState<number | null>(null);


  useEffect(() => {
    const unsubscribe = subscribeToPreviewActivations((ids) => {
      setActivePreviewIds((prev) => (areSetsEqual(prev, ids) ? prev : new Set(ids)));
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let raf = 0;
    const update = () => {
      if (compact) setPreviewHeight(window.matchMedia('(min-width: 64rem)').matches ? 64 : 60);
      const next = Math.round(window.innerHeight || 0);
      if (next <= 0) {
        setViewportHeight((prev) => (prev > 0 ? prev : FALLBACK_VIEWPORT_HEIGHT));
        return;
      }
      setViewportHeight((prev) => (prev === next ? prev : next));
    };
    update();
    const onResize = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = window.requestAnimationFrame(update);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [compact]);

  const effectiveLayout = cardLayoutOverride ?? layout;
  const inserts = useDiscoveryInserts();
  const rowLayoutKey = `${inserts.key}|${compact ? 'compact' + previewHeight : effectiveLayout}|${cols}|${containerWidth}`;
  const estimateCacheRef = useRef<{ key: string; size: number } | null>(null);

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    let raf = 0;
    const mqlWide = typeof window !== 'undefined'
      ? window.matchMedia(`(min-width: ${threeColAt === 'xl' ? 1280 : 1024}px)`)
      : null;
    const compute = () => {
      try {
        const w = el.clientWidth || 0;
        setContainerWidth((prev) => (prev === w ? prev : w));
        if (compact) {
          setCols(w >= COMPACT_FEED_TWO_COLUMN_WIDTH ? 2 : 1);
          return;
        }
        const GAP = 16; // gap-4
        const MIN_ITEM = 22 * 16; // 22rem
        const maxCols = listColumns === '3-2-1' ? 3 : 2;
        let c = Math.max(1, Math.floor((w + GAP) / (MIN_ITEM + GAP)));
        c = Math.min(c, maxCols);
        if (c >= 3 && listColumns === '3-2-1' && mqlWide && !mqlWide.matches) c = 2;
        setCols(c);
      } catch { /* noop */ }
    };
    // Appending or measuring rows changes height, not the column layout.
    let observedWidth: number | undefined;
    const onResize = ([entry]: ResizeObserverEntry[]) => {
      if (entry.contentRect.width === observedWidth) return;
      observedWidth = entry.contentRect.width;
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; compute(); });
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(el);
    compute();
    return () => { ro.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, [compact, listColumns, threeColAt, rootRef]);

  const rowCount = Math.ceil(visiblePosts.length / Math.max(1, cols));
  const activePreviewRowIndexes = useMemo(() => {
    if (activePreviewIds.size === 0) return [] as number[];
    const rows = new Set<number>();
    visiblePosts.forEach((post, index) => {
      if (activePreviewIds.has(post.id)) rows.add(Math.floor(index / cols));
    });
    for (const [id, position] of inserts.positions) {
      if (position < visiblePosts.length && activePreviewIds.has(id)) rows.add(Math.floor(position / cols));
    }
    return Array.from(rows);
  }, [activePreviewIds, visiblePosts, cols, inserts]);
  const estimateRowSize = useCallback(() => {
    // Match the compact card's two 9px paddings and the 1px separator.
    if (compact) return previewHeight + 2 * 9 + 1;
    const cached = estimateCacheRef.current;
    if (cached?.key === rowLayoutKey) return cached.size;

    const ROW_GAP = 16;
    let size = 200 + ROW_GAP;
    if (effectiveLayout === 'grid') {
      const w = Math.max(0, containerWidth || (rootRef.current?.clientWidth || 0));
      const c = Math.max(1, cols);
      const gapTotal = (c - 1) * ROW_GAP;
      const cardW = (w - gapTotal) / c;
      const imgH = Math.max(120, Math.round((cardW * 2) / 3));
      const textBlock = 144;
      size = imgH + textBlock + ROW_GAP;
    }
    estimateCacheRef.current = { key: rowLayoutKey, size };
    return size;
  }, [cols, compact, containerWidth, effectiveLayout, previewHeight, rootRef, rowLayoutKey]);

  const bufferMetrics = useMemo(
    () => {
      const estimated = compact ? COMPACT_BUFFER_ROW_PX : estimateRowSize();
      const ratio = compact && canPrefetchFeedMedia() ? COMPACT_OVERSCAN_RATIO : DEFAULT_OVERSCAN_RATIO;
      return deriveVirtualBufferSizing(estimated, viewportHeight, ratio);
    },
    [compact, estimateRowSize, viewportHeight],
  );

  const readEntryHeight = useCallback((entry: ResizeObserverEntry | undefined): number | null => {
    if (!entry) return null;
    const borderSize = Array.isArray(entry.borderBoxSize) ? entry.borderBoxSize[0] : entry.borderBoxSize;
    if (borderSize && typeof borderSize === 'object' && 'blockSize' in borderSize) {
      const blockSize = Number(borderSize.blockSize);
      if (Number.isFinite(blockSize) && blockSize > 0) return blockSize;
    }
    const height = Number(entry.contentRect?.height ?? 0);
    return Number.isFinite(height) && height > 0 ? height : null;
  }, []);

  const measureRow = useCallback(
    (
      element: Element,
      entry: ResizeObserverEntry | undefined,
      instance: Virtualizer<Window, Element>,
    ) => {
      const estimate = estimateCacheRef.current;
      const cached = estimate?.key === rowLayoutKey ? estimate.size : undefined;
      const entryHeight = readEntryHeight(entry);
      const TOLERANCE = 4;

      let size: ReturnType<typeof defaultMeasureElement>;
      if (
        typeof cached === 'number'
        && Number.isFinite(cached)
        && cached > 0
        && typeof entryHeight === 'number'
        && Math.abs(entryHeight - cached) <= TOLERANCE
      ) {
        size = entryHeight;
      } else {
        size = defaultMeasureElement(element, entry, instance);
      }

      if (typeof size === 'number' && Number.isFinite(size) && size > 0) {
        const next = cached ? Math.round(cached * 0.6 + size * 0.4) : Math.round(size);
        if (!cached || Math.abs(cached - next) > 1) {
          estimateCacheRef.current = { key: rowLayoutKey, size: next };
        }
      }
      return size;
    },
    [readEntryHeight, rowLayoutKey],
  );

  const rangeExtractor = useCallback(
    (range: Range) => {
      const base = defaultRangeExtractor(range);
      if (activePreviewRowIndexes.length === 0 && anchoredRow == null) {
        return base;
      }
      const merged = new Set(base);
      if (anchoredRow != null && anchoredRow < range.count) merged.add(anchoredRow);
      for (const rowIndex of activePreviewRowIndexes) {
        if (rowIndex >= 0 && rowIndex < range.count) {
          merged.add(rowIndex);
        }
      }
      if (merged.size === base.length) {
        return base;
      }
      return Array.from(merged).sort((a, b) => a - b);
    },
    [activePreviewRowIndexes, anchoredRow],
  );

  const feedPosition = useFeedScrollMargin(rootRef, windowScrollMargin, restoringRef, layoutAnchoringRef, pendingScrollRef);
  const { margin: effectiveScrollMargin, ready: positionReady, anchorRef, userIntentRef, captureAnchor } = feedPosition;
  const getItemKey = useCallback((row: number) => visiblePosts[row * cols]?.id ?? row, [visiblePosts, cols]);
  const estimateWithInsert = useCallback((row: number) => {
    const base = estimateRowSize();
    const count = (row + 1) * cols;
    if (inserts.hasSlot(count)) return base + slotHeight;
    return inserts.after.has(count) ? base * 2 + 33 : base;
  }, [cols, estimateRowSize, inserts]);
  const virtualizer = useWindowVirtualizer({
    directDomUpdates: true,
    directDomUpdatesMode: compact ? 'position' : 'transform',
    // The compact feed already has a screen of measured rows on either side.
    // Let React schedule new rows without blocking the scroll event.
    useFlushSync: !compact,
    count: rowCount,
    estimateSize: estimateWithInsert,
    overscan: bufferMetrics.overscanRows,
    // Keep unmeasured compact rows at a stable estimate. Reapplying the last
    // photo row's height to the entire unseen prefix shifts the viewport on append.
    measureElement: compact ? defaultMeasureElement : measureRow,
    getItemKey,
    rangeExtractor,
    scrollMargin: effectiveScrollMargin,
  });

  // Only a changed row layout invalidates measured sizes. Position changes and
  // appended rows are handled by the virtualizer without clearing earlier rows.
  const measuredLayoutRef = useRef<string | null>(null);
  const previousPostsRef = useRef<Post[]>([]);
  useLayoutEffect(() => {
    if (!positionReady || !containerWidth) return;
    const previous = measuredLayoutRef.current;
    const layoutChanged = previous !== rowLayoutKey;
    const previousPosts = previousPostsRef.current;
    const reordered = previousPosts !== visiblePosts && previousPosts.some((post, index) => visiblePosts[index]?.id !== post.id);
    previousPostsRef.current = visiblePosts;
    if (!layoutChanged && !reordered && !pendingLayoutAnchorRef.current) return;
    measuredLayoutRef.current = rowLayoutKey;
    const measureLayout = () => {
      if (!layoutChanged) return;
      virtualizer.measure();
      if (!compact || !previous) return;
      // measure() also forgets mounted rows whose height didn't change.
      // ResizeObserver won't report them again. Read them in one batch
      // before applying any position writes, only on a layout change.
      const sizes = Array.from(virtualizer.elementsCache.values())
        .filter(element => element.isConnected)
        .map(element => [virtualizer.indexFromElement(element), Math.round(element.getBoundingClientRect().height)] as const);
      for (const [index, size] of sizes) {
        if (size > 0) virtualizer.resizeItem(index, size);
      }
    };
    const resetLayoutAnchor = () => {
      pendingLayoutAnchorRef.current = null;
      layoutAnchoringRef.current = false;
      virtualizer.shouldAdjustScrollPositionOnItemSizeChange = undefined;
      setAnchoredRow(null);
    };
    if (window.scrollY <= 0.5) {
      anchorRef.current = null;
      resetLayoutAnchor();
      measureLayout();
      return;
    }
    if (pendingLayoutAnchorRef.current && pendingLayoutAnchorRef.current.intent !== userIntentRef.current) {
      resetLayoutAnchor();
      measureLayout();
      captureAnchor();
      return;
    }
    const previousAnchor = pendingLayoutAnchorRef.current ?? anchorRef.current;
    // Only a reflow or reorder needs anchor lookup. Appending pages must not
    // allocate an ID array and index for the entire scroll history.
    const previousIds = previousPosts.map(post => post.id);
    const idToIndex = new Map(visiblePosts.map((post, index) => [post.id, index]));
    for (const [id, index] of inserts.positions) {
      if (index < visiblePosts.length) idToIndex.set(id, index);
    }
    const survivingId = findSurvivingFeedAnchor(previousIds, idToIndex, previousAnchor?.id.replace(/^post-/, '') ?? null);
    const index = survivingId === null ? undefined : idToIndex.get(survivingId);
    const intent = userIntentRef.current;
    if (!previous || !previousAnchor || index === undefined || restoringRef.current) {
      resetLayoutAnchor();
      measureLayout();
      return;
    }
    const anchor = { id: `post-${survivingId}`, top: previousAnchor.top };
    const row = Math.floor(index / Math.max(1, cols));
    pendingLayoutAnchorRef.current = { ...anchor, intent };
    layoutAnchoringRef.current = true;
    // DOM anchoring owns these corrections. The normal measured-size scroller
    // resumes once this layout has settled or the reader cancels it.
    virtualizer.shouldAdjustScrollPositionOnItemSizeChange = () => false;
    setAnchoredRow(row);
    measureLayout();
    let active = true;
    let cancelRowScroll: (() => void) | undefined;
    let frame = 0;
    let attempts = 0;
    let stableFrames = 0;
    const finish = () => {
      resetLayoutAnchor();
      captureAnchor();
    };
    const interrupted = () => window.scrollY <= 0.5 || restoringRef.current || userIntentRef.current !== intent;
    const correct = () => {
      if (interrupted()) { finish(); return; }
      const delta = rootRef.current ? correctFeedViewportAnchor(rootRef.current, anchor) : null;
      stableFrames = delta !== null && Math.abs(delta) <= 0.5 ? stableFrames + 1 : 0;
      if (stableFrames >= 8 || ++attempts >= 60) { finish(); return; }
      frame = requestAnimationFrame(correct);
    };
    // A mounted card can be corrected directly without jumping to the start of its row.
    if (findFeedAnchorElement(rootRef.current, anchor.id)) {
      frame = requestAnimationFrame(correct);
    } else {
      cancelRowScroll = scrollToFeedRow(virtualizer, row, pendingScrollRef, (reached) => {
        if (!active) return;
        if (!reached || interrupted()) { finish(); return; }
        frame = requestAnimationFrame(correct);
      });
      if (!cancelRowScroll) finish();
    }
    return () => {
      active = false;
      cancelRowScroll?.();
      cancelAnimationFrame(frame);
    };
  }, [anchorRef, captureAnchor, cols, compact, containerWidth, positionReady, restoringRef, rootRef, rowLayoutKey, userIntentRef, virtualizer, visiblePosts, inserts]);

  useEffect(() => () => {
    layoutAnchoringRef.current = false;
    virtualizer.shouldAdjustScrollPositionOnItemSizeChange = undefined;
  }, [virtualizer]);

  const items = virtualizer.getVirtualItems();
  const layoutReady = positionReady && containerWidth > 0;

  useEffect(() => {
    let prev: ScrollRestoration | null = null;
    try {
      const history = window.history as History & { scrollRestoration?: ScrollRestoration };
      prev = history.scrollRestoration ?? null;
      history.scrollRestoration = 'manual';
    } catch { /* ignore */ }
    return () => {
      try {
        const history = window.history as History & { scrollRestoration?: ScrollRestoration };
        history.scrollRestoration = prev ?? 'auto';
      } catch { /* ignore */ }
    };
  }, []);

  const ensureReturnSpace = useCallback(async (anchorId: string, top: number, isCancelled: () => boolean) => {
    // Raw post counts overstate available space with multiple columns or filters.
    // Without enough height below the card the browser clamps scrollBy at the end.
    for (let attempt = 0; attempt < 5 && hasMoreRef.current && !isCancelled(); attempt++) {
      const root = rootRef.current;
      const card = findFeedAnchorElement(root, `post-${anchorId}`);
      if (!root || !card) break;
      const rect = card.getBoundingClientRect();
      const available = root.getBoundingClientRect().bottom - rect.top;
      if (available >= window.innerHeight - top + rect.height) break;
      await loadMore();
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }
  }, [hasMoreRef, loadMore, rootRef]);

  useRestoreFromDetail({
    insertPositions: inserts.positions,
    storageKeyPrefix,
    initialPage,
    colsRef,
    layoutReady,
    userIntentRef,
    pendingScrollRef,
    layoutAnchoringRef,
    virtualizer,
    loadMore,
    hasMoreRef,
    pageRef,
    visiblePostsRef,
    postIdToPageNumRef,
    rootRef,
    restoringRef,
    ensureReturnSpace,
  });

  useEffect(() => {
    if (!enablePaging || !layoutReady) return;
    if (restoringRef.current) return;
    if (urlBootstrapDoneRef.current) return;
    urlBootstrapDoneRef.current = true;

    const pStr = typeof window !== 'undefined'
      ? new URL(window.location.href).searchParams.get('page')
      : null;
    const target = pStr ? Math.max(1, parseInt(pStr, 10) || 1) : 1;
    if (target <= 1) return;

    let cancelled = false;
    let cancelRowScroll: (() => void) | undefined;
    const initialIntent = userIntentRef.current;
    const isCancelled = () => cancelled || userIntentRef.current !== initialIntent;
    const prevScrollBehavior = document.documentElement.style.scrollBehavior;
    document.documentElement.style.scrollBehavior = 'auto';
    restoringRef.current = true;
    const waitFrames = (n: number) => new Promise<void>((res) => {
      let i = 0;
      const step = () => {
        if (isCancelled()) return res();
        if (++i >= n) return res();
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });

    const run = async () => {
      try {
      while (pageRef.current < target && hasMoreRef.current && !isCancelled()) {
        await loadMore();
        await waitFrames(1);
      }
      const requestedId = Array.from(postIdToPageNumRef.current).find(([, page]) => page === target)?.[0];
      for (let attempt = 0; requestedId && attempt < 60 && !isCancelled(); attempt++) {
        if (visiblePostsRef.current.some(post => post.id === requestedId)) break;
        await waitFrames(1);
      }

      const findAnchorOnTarget = () => {
        const list = visiblePostsRef.current;
        for (let i = 0; i < list.length; i++) {
          const id = list[i].id;
          const pn = postIdToPageNumRef.current.get(id);
          if ((pn ?? 1) === target) return id;
        }
        for (let i = 0; i < list.length; i++) {
          const id = list[i].id;
          const pn = postIdToPageNumRef.current.get(id) ?? 1;
          if (pn > target) return id;
        }
        for (let i = list.length - 1; i >= 0; i--) {
          const id = list[i].id;
          const pn = postIdToPageNumRef.current.get(id) ?? 1;
          if (pn < target) return id;
        }
        return list[0]?.id ?? null;
      };

      let anchorId: string | null = findAnchorOnTarget();
      let guard = 0;
      while (!anchorId && hasMoreRef.current && guard < 4 && !isCancelled()) {
        guard++;
        await loadMore();
        await waitFrames(1);
        anchorId = findAnchorOnTarget();
      }
      if (isCancelled()) return;

      if (anchorId) {
        const idx = visiblePostsRef.current.findIndex((p) => p.id === anchorId);
        if (idx >= 0) {
          const rowIndex = Math.floor(idx / Math.max(1, colsRef.current));
          try {
            cancelRowScroll = scrollToFeedRow(virtualizer, rowIndex, pendingScrollRef);
          } catch { /* ignore */ }
          await waitFrames(1);
        }
        if (isCancelled()) return;
        let el: HTMLElement | null = null;
        for (let attempt = 0; attempt < 60 && !isCancelled(); attempt++) {
          el = findFeedAnchorElement(rootRef.current, `post-${anchorId}`);
          if (el) break;
          await waitFrames(1);
        }
        if (isCancelled()) return;
        if (el) {
          await ensureReturnSpace(anchorId, 0, isCancelled);
          if (!isCancelled()) el.scrollIntoView({ behavior: 'auto', block: 'start' });
        }
      }
      if (isCancelled()) return;

      setFeedPageInUrl(anchorId ? postIdToPageNumRef.current.get(anchorId) ?? target : target);
      } finally {
        if (!cancelled) {
          document.documentElement.style.scrollBehavior = prevScrollBehavior || '';
          restoringRef.current = false;
        }
      }
    };

    void run().catch(error => {
      if (!isCancelled() && process.env.NODE_ENV === 'development') console.warn('Feed page restore failed', error);
    });
    return () => {
      cancelled = true;
      cancelRowScroll?.();
      document.documentElement.style.scrollBehavior = prevScrollBehavior || '';
      restoringRef.current = false;
    };
  }, [enablePaging, layoutReady, loadMore, virtualizer, restoringRef, rootRef, urlBootstrapDoneRef, pageRef, hasMoreRef, ensureReturnSpace, postIdToPageNumRef, userIntentRef, visiblePostsRef]);

  // Reserve the restore or URL target first. Otherwise an ordinary page request
  // can start on the initial viewport, change batch size during restoration and
  // immediately start another batch when scroll correction finishes.
  // Recheck the committed range after each batch, even if duplicates or a
  // filter advanced the page without adding any visible rows.
  const viewportEnd = virtualizer.range?.endIndex;
  const isScrolling = virtualizer.isScrolling;
  useEffect(() => {
    if (!layoutReady || restoringRef.current || isFetching || isFetchingRef.current) return;
    if (!enablePaging || !hasMore || viewportEnd == null) return;
    // Only extend the buffer during a scroll. Narrowing the community filter
    // at the top can otherwise append two pages before the first interaction.
    // The home sections can span several screens above row zero. Use that
    // travel time so a late page doesn't mount a full buffer in one frame.
    const lead = compact && (viewportEnd > 0 || isScrolling) && (virtualizer.scrollOffset ?? 0) > 0 && canPrefetchFeedMedia()
      ? Math.ceil(bufferMetrics.overscanRows * cols / 2) : 0;
    if (rowCount - 1 - viewportEnd > bufferMetrics.loadAheadRows + lead) return;

    const prev = lastLoadTriggerRef.current;
    if (prev.rowCount === rowCount && prev.page === page) return;
    lastLoadTriggerRef.current = { rowCount, page };
    void loadMore();
  }, [
    viewportEnd, isScrolling, rowCount, layoutReady, page, isFetching, enablePaging, hasMore, loadMore,
    compact, cols, virtualizer, bufferMetrics.loadAheadRows, bufferMetrics.overscanRows, restoringRef, lastLoadTriggerRef, isFetchingRef,
  ]);

  // A fast scroll can jump over every page start. Use the measured row at
  // the reading line once scrolling settles, without observing recycled nodes.
  useEffect(() => {
    if (!enablePaging || !layoutReady || isScrolling || restoringRef.current || layoutAnchoringRef.current) return;
    const readingLine = window.scrollY + Math.round(window.innerHeight * 0.18);
    if (readingLine < effectiveScrollMargin) {
      setFeedPageInUrl(1, storageKeyPrefix);
      return;
    }
    const row = items.find(item => item.end > readingLine);
    if (!row) return;
    const last = Math.min((row.index + 1) * cols, visiblePosts.length) - 1;
    const post = visiblePosts[last];
    if (post) setFeedPageInUrl(postIdToPageNumRef.current.get(post.id), storageKeyPrefix);
  }, [enablePaging, layoutReady, isScrolling, restoringRef, effectiveScrollMargin, items, cols, visiblePosts, postIdToPageNumRef, storageKeyPrefix]);

  return (
    <div ref={rootRef} data-virtual-feed data-scroll-margin={effectiveScrollMargin} data-layout-ready={layoutReady}>
      <div
        className={compact && rowCount > 0 ? "overflow-clip rounded-lg bg-card ring-1 ring-border" : undefined}
        ref={virtualizer.containerRef}
        style={{ width: '100%', position: 'relative' }}
      >
        {items.map(({ key, index }) => (
          <VirtualFeedRow
            key={key}
            index={index}
            insert={(index + 1) * cols <= visiblePosts.length ? inserts.after.get((index + 1) * cols) : undefined}
            ad={(index + 1) * cols <= visiblePosts.length && inserts.hasSlot((index + 1) * cols)}
            cols={cols}
            measure={virtualizer.measureElement}
            visiblePosts={visiblePosts}
            layout={cardLayoutOverride ?? layout}
            compact={compact}
            usePostReader={usePostReader}
            readPostIds={readPostIds}
            pageByPost={postIdToPageNumRef.current}
            initialPage={initialPage}
            storageKeyPrefix={storageKeyPrefix}
          />
        ))}
      </div>

      {isFetching && hasMore && (!compact || rowCount > 0) && (
        <div className="text-center text-muted-foreground py-4">불러오는 중...</div>
      )}
      {pagingNotice}
    </div>
  );
}

interface InfinitePostListProps {
  initialPosts: Post[];
  excludedPostIds?: string[];
  initialPage?: number;
  layout?: "list" | "grid";
  compact?: boolean;
  usePostReader?: boolean;
  jsonBase?: string;
  storageKeyPrefix?: string;
  enablePaging?: boolean;
  community?: string;
  onColsChange?: (n: number) => void;
  readFilter?: string;
  /**
   * Optional offset applied when virtualizing against the window scroller. When set to "auto",
   * the list measures its distance from the top of the document to keep scroll positions stable
   * with sticky headers.
   */
  windowScrollMargin?: 'auto' | number;
  /** Non-compact lists fit 22rem cards up to this column cap. Compact lists use their own container breakpoint. */
  listColumns?: 'auto-2' | '3-2-1';
  /**
   * When using list virtualization, render cards using this layout style.
   * Useful for category pages wanting grid-style cards with virtualized loading.
   */
  cardLayoutOverride?: 'grid' | 'list';
  /**
   * Breakpoint for 3 columns when listColumns='3-2-1'. Default 'lg' (1024). Set 'xl' for 1280.
   */
  threeColAt?: 'lg' | 'xl';
  /**
   * Force grid column count for layout="grid" path. When set, overrides auto-fit.
   */
  gridColumnsOverride?: number;
}

export default function InfinitePostList({
  initialPosts,
  excludedPostIds,
  initialPage = 1,
  layout = "list",
  compact = false,
  usePostReader = compact,
  jsonBase,
  storageKeyPrefix = "",
  enablePaging = true,
  community,
  onColsChange,
  listColumns = 'auto-2',
  cardLayoutOverride,
  threeColAt = 'lg',
  gridColumnsOverride,
  readFilter = 'all',
  windowScrollMargin: windowScrollMarginProp = 'auto',
}: InfinitePostListProps) {
  // Community filtering is view-only and does not change the section cache.
  const sectionKey = `${jsonBase}|${storageKeyPrefix}`;
  // --- Column change observer (for grid layout) ---
  const prevColsRef = useRef<number>(0);
  useEffect(() => {
    if (!onColsChange || layout !== 'grid') return;
    const el = rootRef.current;
    if (!el) return;

    const compute = () => {
      try {
        const cs = window.getComputedStyle(el);
        const cols = (cs.gridTemplateColumns || '').split(' ').filter(Boolean).length || 1;
        const next = Math.max(1, cols);
        if (prevColsRef.current !== next) {
          prevColsRef.current = next;
          onColsChange(next);
        }
      } catch { }
    };

    let raf = 0;
    const onResize = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        compute();
      });
    };
    const ro = new window.ResizeObserver(onResize);
    ro.observe(el);
    compute();
    return () => { ro.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, [onColsChange, layout]);
  

  // --- State & Refs ---
  const [posts, setPosts] = useState<Post[]>(initialPosts);
  const [page, setPage] = useState(initialPage);
  const [hasMore, setHasMore] = useState(Boolean(enablePaging && jsonBase));
  const [newVersionAvailable, setNewVersionAvailable] = useState(false);
  const newVersionAvailableRef = useRef(false);
  const [loadError, setLoadError] = useState(false);
  const excludedIdsRef = useRef(new Set(excludedPostIds));
  const loadedGenerationRef = useRef<string | null>(null);
  const seedPostsRef = useRef(initialPosts);
  const seedIdsRef = useRef(new Set(initialPosts.map(post => post.id)));
  // A batch can commit another page before React runs the preceding effects.
  // Keep the cursor and posts in sync at the point they are updated.
  const postsRef = useRef(posts);
  const pageRef = useRef(page);
  const hasMoreRef = useRef(hasMore);
  const urlBootstrapDoneRef = useRef(false);
  // Gating: avoid re-triggering loadMore for the same (rowCount,page) tail state
  const lastLoadTriggerRef = useRef<{ rowCount: number; page: number }>({ rowCount: -1, page: -1 });

  // Guard to ensure we run restore only once
  const restoringRef = useRef(false);
  const isFetchingRef = useRef(false);
  const fetchTokenRef = useRef(0);
  const postIdToPageNumRef = useRef<Map<string, number>>(
    new Map(initialPosts.map((p) => [p.id, initialPage]))
  );
  const recentFailRef = useRef<Map<number, number>>(new Map());
  const missingStreakRef = useRef(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useFeedReaderReturn(usePostReader, layout === 'grid', storageKeyPrefix, rootRef);
  const [isFetching, setIsFetching] = useState(false);
  const selection = useCommunitySelection();
  const activeCommunity = community || "전체";
  const activeCommunities = community === undefined ? selection : null;
  // The subscription loads the tab's markers after the initial server render.
  const [readPostIds, setReadPostIds] = useState(() => new Set<string>());

  const prevSectionKeyRef = useRef(sectionKey);
  const sectionEpochRef = useRef(0);
  const manifestRef = useRef<ManifestSnapshot | null>(null);
  const manifestFetchTimeRef = useRef<number | null>(null);
  const manifestRequestRef = useRef<Promise<ManifestSnapshot | null> | null>(null);
  const pageRequestsRef = useRef<{
    controller: AbortController;
    inFlight: Map<string, Promise<PageResponse>>;
    ready: Map<string, FeedPage>;
  } | null>(null);
  useEffect(() => () => {
    sectionEpochRef.current += 1;
    fetchTokenRef.current += 1;
    manifestRequestRef.current = null;
    pageRequestsRef.current?.controller.abort();
    pageRequestsRef.current = null;
    isFetchingRef.current = false;
    lastLoadTriggerRef.current = { rowCount: -1, page: -1 };
  }, []);

  const maybeRefreshManifest = useCallback(
    async (base: string | null | undefined) => {
      const epoch = sectionEpochRef.current;
      const isCurrent = () => sectionEpochRef.current === epoch && prevSectionKeyRef.current === sectionKey;
      if (!isCurrent() || !base) return null;

      const lastFetchedAt = manifestFetchTimeRef.current;
      if (lastFetchedAt !== null && Date.now() - lastFetchedAt < MANIFEST_TTL_MS) {
        return manifestRef.current;
      }
      if (manifestRequestRef.current) return manifestRequestRef.current;

      const request = cacheGetManifest(base, { allowCached: manifestRef.current === null }).catch(() => null).then(manifest => {
        if (!isCurrent()) return null;
        manifestFetchTimeRef.current = Date.now();
        if (typeof manifest?.generatedAt === 'string' && manifest.generatedAt.trim()) {
          manifestRef.current = {
            generatedAt: manifest.generatedAt,
            lastPage: typeof manifest.lastPage === 'number' ? manifest.lastPage : undefined,
            hasMore: typeof manifest.hasMore === 'boolean' ? manifest.hasMore : undefined,
            seedPolicy: typeof manifest.seedPolicy === 'string' ? manifest.seedPolicy : undefined,
          };
        } else if (pageRequestsRef.current) {
          // Revalidate speculative data against the last confirmed generation.
          pageRequestsRef.current.ready.clear();
        }
        // A failed refresh does not change the expected generation of subsequent pages.
        return manifestRef.current;
      }).finally(() => {
        if (manifestRequestRef.current === request) manifestRequestRef.current = null;
      });
      manifestRequestRef.current = request;
      return request;
    },
    [sectionKey],
  );

  const stopForNewGeneration = useCallback(() => {
    newVersionAvailableRef.current = true;
    setNewVersionAvailable(true);
    hasMoreRef.current = false;
    setHasMore(false);
  }, []);

  useLayoutEffect(() => {
    if (prevSectionKeyRef.current === sectionKey) {
      const nextExcluded = new Set(excludedPostIds);
      if (loadedGenerationRef.current && !areSetsEqual(excludedIdsRef.current, nextExcluded)) {
        stopForNewGeneration();
        return;
      }
      excludedIdsRef.current = nextExcluded;
      if (seedPostsRef.current !== initialPosts) {
        const changedIds = seedPostsRef.current.length !== initialPosts.length || seedPostsRef.current.some((post, index) => post.id !== initialPosts[index]?.id);
        if (loadedGenerationRef.current && changedIds) {
          stopForNewGeneration();
          return;
        }
        const next = reconcileFeedSeed({
          currentPosts: postsRef.current,
          previousSeedIds: seedIdsRef.current,
          nextSeed: initialPosts,
          postIdToPageNum: postIdToPageNumRef.current,
          currentPage: pageRef.current,
          currentHasMore: hasMoreRef.current,
          initialPage,
        });
        seedPostsRef.current = initialPosts;
        seedIdsRef.current = next.seedIds;
        postIdToPageNumRef.current = next.postIdToPageNum;
        postsRef.current = next.posts;
        setPosts(next.posts);
        lastLoadTriggerRef.current = { rowCount: -1, page: -1 };
      }
      return;
    }

    prevSectionKeyRef.current = sectionKey;
    sectionEpochRef.current += 1;

    fetchTokenRef.current += 1;

    manifestRef.current = null;
    manifestRequestRef.current = null;
    loadedGenerationRef.current = null;
    excludedIdsRef.current = new Set(excludedPostIds);
    newVersionAvailableRef.current = false;
    setNewVersionAvailable(false);
    setLoadError(false);
    manifestFetchTimeRef.current = null;
    pageRequestsRef.current?.controller.abort();
    pageRequestsRef.current = null;
    recentFailRef.current = new Map();
    missingStreakRef.current = 0;

    const baselinePosts = [...initialPosts];
    seedPostsRef.current = initialPosts;
    seedIdsRef.current = new Set(initialPosts.map(post => post.id));
    postsRef.current = baselinePosts;
    setPosts(baselinePosts);

    const baselinePage = initialPage;
    pageRef.current = baselinePage;
    setPage(baselinePage);

    const nextHasMore = Boolean(enablePaging && jsonBase);
    hasMoreRef.current = nextHasMore;
    setHasMore(nextHasMore);

    postIdToPageNumRef.current = new Map(initialPosts.map((p) => [p.id, baselinePage]));

    isFetchingRef.current = false;
    setIsFetching(false);

    lastLoadTriggerRef.current = { rowCount: -1, page: -1 };
    urlBootstrapDoneRef.current = false;
  }, [
    enablePaging,
    excludedPostIds,
    initialPage,
    initialPosts,
    jsonBase,
    sectionKey,
    stopForNewGeneration,
  ]);

  const requestPage = useCallback((base: string, pageNum: number, manifest: ManifestSnapshot): Promise<PageResponse> => {
    // Prefetch and foreground loading share a request owned by this feed section.
    const requests = pageRequestsRef.current ??= {
      controller: new AbortController(),
      inFlight: new Map<string, Promise<PageResponse>>(),
      ready: new Map<string, FeedPage>(),
    };
    const { inFlight, controller: { signal } } = requests;
    const { generatedAt, seedPolicy } = manifest;
    const key = JSON.stringify([base, pageNum, generatedAt]);
    const ready = requests.ready.get(key);
    if (ready) return Promise.resolve(ready);
    const pending = inFlight.get(key);
    if (pending) return pending;

    const request = (async (): Promise<PageResponse> => {
      const cached = await cacheReadPage(base, pageNum, generatedAt).catch(() => null);
      signal.throwIfAborted();
      if (cached !== null) return { status: 'ok', posts: cached as unknown as Post[] };

      const res = await fetch(`${base}/page-${pageNum}.json`, { signal, cache: 'no-cache' });
      if (res.status === 404) return { status: 'missing' };
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const data: { generatedAt?: unknown; posts?: unknown } | null = await res.json();
      if (!Array.isArray(data?.posts)) throw new Error('Invalid feed page: posts must be an array');
      if (data.posts.some(post => !post || typeof post !== 'object' || typeof post.id !== 'string' || !post.id)) {
        throw new Error('Invalid feed page: each post must have an ID');
      }
      if ((seedPolicy === 'live-seed-dedupe' || typeof data.generatedAt === 'string') && data.generatedAt !== generatedAt) {
        return { status: 'version-changed' };
      }

      const posts = (data.posts as (Post & { site?: string })[]).map(post => ({
        ...post,
        communityId: post.communityId || post.community || post.site || '',
        communityLabel: post.communityLabel || post.community || post.site || '',
      }));
      signal.throwIfAborted();
      if (manifestRef.current?.generatedAt === generatedAt) {
        void cacheWritePage(base, pageNum, generatedAt, posts as unknown as ClientPost[]).catch(() => {});
      }
      return { status: 'ok', posts };
    })().then(result => {
      // Adjacent requests can finish out of order, even without IndexedDB.
      if (result.status === 'ok' && !signal.aborted && manifestRef.current?.generatedAt === generatedAt) {
        requests.ready.set(key, result);
        if (requests.ready.size > 2) requests.ready.delete(requests.ready.keys().next().value!);
      }
      return result;
    }).finally(() => inFlight.delete(key));
    inFlight.set(key, request);
    return request;
  }, []);

  useEffect(() => {
    if (!enablePaging || !jsonBase) return;

    const epoch = sectionEpochRef.current;
    let active = true;
    void maybeRefreshManifest(jsonBase).then(manifest => {
      if (!active || sectionEpochRef.current !== epoch) return;
      if (manifest && manifest.hasMore !== false && manifest.lastPage !== 1) {
        return requestPage(jsonBase, FIRST_JSON_PAGE, manifest);
      }
    }).catch(() => {});

    return () => { active = false; };
  }, [enablePaging, jsonBase, maybeRefreshManifest, requestPage]);

  // --- Core Data Fetching ---
  const loadPage = useCallback(
    async (pageNum: number, isCurrent: () => boolean): Promise<LoadResult> => {
      if (!isCurrent()) return { status: 'error' };
      // Community does not affect network base; it is a pure client-side filter.
      const base = jsonBase;
      if (!base) return { status: "missing" };

      const manifest = await maybeRefreshManifest(base);
      if (!isCurrent() || !manifest) return { status: 'error' };
      const { generatedAt: generation } = manifest;
      if (loadedGenerationRef.current && loadedGenerationRef.current !== generation) {
        stopForNewGeneration();
        return { status: 'error' };
      }

      if (Date.now() - (recentFailRef.current.get(pageNum) ?? 0) < FAILED_PAGE_RETRY_WINDOW) {
        return { status: "error" };
      }

      for (let i = 0; i <= RETRY_BACKOFFS.length; i++) {
        if (!isCurrent()) return { status: 'error' };
        try {
          const current = requestPage(base, pageNum, manifest);
          const next = pageNum + 1;
          // Start the same one-page lookahead while a slow current page is
          // still in flight. Only commit in order, after generation checks.
          const overlap = compact && canPrefetchFeedMedia() && manifest.lastPage !== undefined && next <= manifest.lastPage;
          if (overlap) void requestPage(base, next, manifest).catch(() => {});
          const result = await current;
          if (!isCurrent()) return { status: 'error' };
          if (result.status === 'missing') {
            recentFailRef.current.set(pageNum, Date.now());
            return { status: "missing" };
          }
          if (result.status === 'version-changed') {
            stopForNewGeneration();
            return { status: 'error' };
          }
          loadedGenerationRef.current = generation;
          if (!overlap && (manifest.lastPage === undefined || next <= manifest.lastPage)) {
            void requestPage(base, next, manifest).catch(() => {});
          }
          return result;
        } catch {
          if (!isCurrent()) {
            return { status: "error" };
          }
          if (i === RETRY_BACKOFFS.length) {
            recentFailRef.current.set(pageNum, Date.now());
            return { status: "error" };
          }
          await new Promise((r) => setTimeout(r, RETRY_BACKOFFS[i]));
        }
      }
      return { status: "error" };
    },
    [compact, jsonBase, maybeRefreshManifest, requestPage, stopForNewGeneration]
  );

  const loadMore = useCallback(async () => {
    // A caller may retain an exported navigation API after the section changes.
    // Reject it before it can lock the new section's active request.
    if (prevSectionKeyRef.current !== sectionKey) return;
    if (isFetchingRef.current || !hasMoreRef.current) return;
    const epoch = sectionEpochRef.current;
    const myToken = ++fetchTokenRef.current;
    const isCurrent = () => fetchTokenRef.current === myToken && sectionEpochRef.current === epoch && prevSectionKeyRef.current === sectionKey;
    isFetchingRef.current = true;
    setIsFetching(true);
    try {
      const manifest = await maybeRefreshManifest(jsonBase);
      if (!isCurrent()) return;
      if (!jsonBase || !manifest) {
        setHasMore(false);
        hasMoreRef.current = false;
        if (jsonBase) setLoadError(true);
        return;
      }
      if (loadedGenerationRef.current && loadedGenerationRef.current !== manifest.generatedAt) {
        stopForNewGeneration();
        return;
      }

      // Commit each available page before waiting for the next one. A second
      // slow request must not hold back the rows already fetched for scrolling.
      const commitPage = (pageNum: number, incoming: Post[]) => {
        const unique = incoming.filter(post => {
          if (postIdToPageNumRef.current.has(post.id) || excludedIdsRef.current.has(post.id)) return false;
          postIdToPageNumRef.current.set(post.id, pageNum);
          return true;
        });
        if (unique.length) {
          postsRef.current = [...postsRef.current, ...unique];
          setPosts(postsRef.current);
        }
        // Even a duplicate-only page advances the cursor.
        pageRef.current = pageNum;
        setPage(pageNum);
        missingStreakRef.current = 0;
        return unique.length;
      };

      let currentPage = pageRef.current;
      let hadError = false;
      for (let tried = 0; tried < MAX_PAGES_PER_CALL && hasMoreRef.current; tried++) {
        const lastPage = manifestRef.current?.lastPage;
        currentPage = Math.max(currentPage + 1, FIRST_JSON_PAGE);
        if (lastPage !== undefined && currentPage > lastPage) break;

        let result = await loadPage(currentPage, isCurrent);
        if (!isCurrent()) return;

        if (result.status === 'missing') {
          if (manifest.seedPolicy === 'live-seed-dedupe') {
            hadError = true;
            break;
          }
          if (lastPage !== undefined && currentPage >= lastPage) {
            setHasMore(false);
            hasMoreRef.current = false;
            break;
          }
          // Older manifests may have sparse pages. Probe only a bounded gap.
          if (++missingStreakRef.current < MISSING_LIMIT) continue;
          for (let k = 0; k < MISSING_LOOKAHEAD && result.status === 'missing'; k++) {
            if (lastPage !== undefined && currentPage >= lastPage) break;
            result = await loadPage(++currentPage, isCurrent);
            if (!isCurrent()) return;
          }
        }

        if (result.status === 'error' || result.status === 'missing') {
          hadError = true;
          break;
        }
        const appended = commitPage(currentPage, result.posts);
        // A return needs the target row as soon as it is available. loadPage
        // has already started the following request in the background.
        if (restoringRef.current && appended > 0) break;
      }

      const lastPage = manifestRef.current?.lastPage;
      if (hadError || (lastPage !== undefined && pageRef.current >= lastPage)) {
        hasMoreRef.current = false;
        setHasMore(false);
        if (hadError && !newVersionAvailableRef.current) setLoadError(true);
      }
    } catch {
      if (isCurrent()) {
        hasMoreRef.current = false;
        setHasMore(false);
        if (!newVersionAvailableRef.current) setLoadError(true);
      }
    } finally {
      if (isCurrent()) {
        isFetchingRef.current = false;
        setIsFetching(false);
      }
    }
  }, [loadPage, jsonBase, maybeRefreshManifest, sectionKey, stopForNewGeneration]);

  // --- Rendering ---
  const communityFilteredPosts = useMemo(() => {
    if (activeCommunities) {
      const allowed = new Set(activeCommunities);
      return posts.filter((p) => {
        const id = p.communityId || p.community;
        return id && allowed.has(id);
      });
    }
    if (activeCommunity === "전체") {
      return posts;
    }
    return posts.filter((p) => (p.communityId || p.community) === activeCommunity);
  }, [posts, activeCommunity, activeCommunities]);

  const visiblePosts = useMemo(() => {
    if (readFilter === 'all') {
      return communityFilteredPosts;
    }
    return communityFilteredPosts.filter(post => {
      const isRead = readPostIds.has(post.id);
      if (readFilter === 'unread') {
        return !isRead;
      }
      if (readFilter === 'read') {
        return isRead;
      }
      return true; // Should not happen
    });
  }, [communityFilteredPosts, readFilter, readPostIds]);
  // Keep a ref to always point to the latest visiblePosts
  const visiblePostsRef = useRef<Post[]>(visiblePosts);
  useLayoutEffect(() => { visiblePostsRef.current = visiblePosts; }, [visiblePosts]);

  const hasActiveFilter = activeCommunities !== null || activeCommunity !== '전체' || readFilter !== 'all';
  const shouldLoadEmptyFilteredFeed = enablePaging && hasMore && hasActiveFilter && visiblePosts.length === 0;
  useEffect(() => {
    // The virtual tail cannot trigger loading when the filters hide every row.
    if (!shouldLoadEmptyFilteredFeed || isFetching || isFetchingRef.current) return;
    const previous = lastLoadTriggerRef.current;
    if (previous.rowCount === 0 && previous.page === page) return;
    lastLoadTriggerRef.current = { rowCount: 0, page };
    void loadMore();
  }, [shouldLoadEmptyFilteredFeed, isFetching, page, loadMore]);

  // --- Feed metrics (read/unread counts) broadcast ---
  type FeedMetrics = { key: string; total: number; read: number; unread: number };
  const metricsKey = jsonBase || storageKeyPrefix || "__default__";
  const lastMetricsRef = useRef<{ total: number; read: number; unread: number } | null>(null);
  const metricsRafRef = useRef<number | null>(null);
  const emitMetrics = useCallback(() => {
    try {
      const list = communityFilteredPosts; // before readFilter applied
      const total = list.length;
      let read = 0;
      if (readPostIds.size) {
        for (const p of list) { if (readPostIds.has(p.id)) read++; }
      }
      const unread = Math.max(0, total - read);

      const prev = lastMetricsRef.current;
      if (prev && prev.total === total && prev.read === read && prev.unread === unread) {
        return; // no change -> skip dispatch
      }
      lastMetricsRef.current = { total, read, unread };

      const detail: FeedMetrics = { key: metricsKey, total, read, unread };
      window.dispatchEvent(new CustomEvent<FeedMetrics>('feed:metrics', { detail } satisfies CustomEventInit<FeedMetrics>));
    } catch { /* no-op */ }
  }, [communityFilteredPosts, readPostIds, metricsKey]);
  // Emit on initial mount and whenever list or read set changes (coalesced to next frame)
  useLayoutEffect(() => {
    if (metricsRafRef.current != null) cancelAnimationFrame(metricsRafRef.current);
    metricsRafRef.current = requestAnimationFrame(() => {
      metricsRafRef.current = null;
      emitMetrics();
    });
    return () => {
      if (metricsRafRef.current != null) {
        cancelAnimationFrame(metricsRafRef.current);
        metricsRafRef.current = null;
      }
    };
  }, [emitMetrics]);

  useEffect(() => {
    const onReadUpdated = () => {
      const next = getReadSet();
      // The metrics layout effect reacts to this state change as well.
      setReadPostIds((prev) => areSetsEqual(prev, next) ? prev : next);
    };

    return subscribeToReadPosts(onReadUpdated);
  }, []);

  // Only the development fixture needs to inspect unloaded rows and trigger paging.
  useEffect(() => {
    if (process.env.NODE_ENV !== 'development' || !jsonBase?.startsWith('/api/test-feed/')) return;
    const map = window.__FEED_NAV__ ??= new Map<string, FeedNavigationApi>();
    const api: FeedNavigationApi = {
      getIds: () => visiblePosts.map((p) => p.id),
      hasMore: () => hasMore,
      requestLoadMore: () => { if (hasMore) void loadMore(); },
    };
    map.set(jsonBase, api);
    return () => {
      if (map.get(jsonBase) === api) map.delete(jsonBase);
    };
  }, [jsonBase, visiblePosts, hasMore, loadMore]);

  // The non-virtual grid keeps page starts mounted.
  const pageObserver = useRef<IntersectionObserver | null>(null);
  const observePageStart = useCallback((node: HTMLDivElement | null) => {
    if (!node || !enablePaging) return;
    const observer = pageObserver.current ??= new IntersectionObserver((entries) => {
      if (restoringRef.current) return;
      const anchor = window.innerHeight * 0.18;
      let bestPage = 0;
      let bestDistance = Infinity;
      for (const entry of entries) {
        if (!entry.isIntersecting || !entry.target.isConnected) continue;
        const page = Number((entry.target as HTMLElement).dataset.pageSentinel);
        const distance = Math.abs(entry.boundingClientRect.top - anchor);
        if (distance < bestDistance || (distance === bestDistance && page > bestPage)) {
          bestDistance = distance;
          bestPage = page;
        }
      }
      setFeedPageInUrl(bestPage);
    }, { rootMargin: "0px 0px -60% 0px" });
    observer.observe(node);
    return () => observer.unobserve(node);
  }, [enablePaging]);

  const compactEmptyNotice = compact && visiblePosts.length === 0 && !newVersionAvailable && !loadError ? (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
      <p role="status" className="py-2">
        {shouldLoadEmptyFilteredFeed || (isFetching && hasMore)
          ? '조건에 맞는 글을 찾고 있어요.'
          : activeCommunities !== null ? '선택한 커뮤니티의 글이 없어요.' : '표시할 글이 없어요.'}
      </p>
      {!hasMore && activeCommunities !== null && (
        <button type="button" onClick={() => setCommunitySelection(null)} className="min-h-9 rounded-md border border-border bg-background px-2.5 text-xs font-semibold text-foreground hover:bg-secondary">
          전체 보기
        </button>
      )}
    </div>
  ) : null;
  const pagingNotice = compactEmptyNotice ?? (!enablePaging || hasMore ? null : newVersionAvailable ? (
    <div role="status" className="col-span-full flex items-center justify-center gap-3 py-4 text-sm text-muted-foreground">
      <span>새 글 목록이 업데이트되었습니다.</span>
      <button type="button" className="underline underline-offset-4" onClick={() => {
        readAndClearRestore(storageKeyPrefix);
        const url = new URL(window.location.href);
        url.searchParams.delete('page');
        window.scrollTo({ top: 0, behavior: 'auto' });
        window.location.replace(url.href);
      }}>새로고침</button>
    </div>
  ) : loadError ? (
    <div role="status" className="col-span-full flex items-center justify-center gap-3 py-4 text-sm text-muted-foreground">
      <span>다음 글을 불러오지 못했습니다.</span>
      <button type="button" className="underline underline-offset-4" onClick={() => {
        recentFailRef.current.clear();
        missingStreakRef.current = 0;
        manifestFetchTimeRef.current = null;
        setLoadError(false);
        hasMoreRef.current = true;
        setHasMore(true);
        lastLoadTriggerRef.current = { rowCount: -1, page: -1 };
        void loadMore();
      }}>다시 시도</button>
    </div>
  ) : (
    <div className="col-span-full text-center text-muted-foreground py-4">더 이상 글이 없습니다.</div>
  ));

  if (layout === 'list') {
    return (
      <ListVirtualizedFeed
        key={sectionKey}
        visiblePosts={visiblePosts}
        layout={layout}
        compact={compact}
        usePostReader={usePostReader}
        cardLayoutOverride={cardLayoutOverride}
        listColumns={listColumns}
        threeColAt={threeColAt}
        rootRef={rootRef}
        visiblePostsRef={visiblePostsRef}
        postIdToPageNumRef={postIdToPageNumRef}
        hasMoreRef={hasMoreRef}
        pageRef={pageRef}
        restoringRef={restoringRef}
        loadMore={loadMore}
        hasMore={hasMore}
        isFetching={isFetching}
        page={page}
        enablePaging={enablePaging}
        initialPage={initialPage}
        storageKeyPrefix={storageKeyPrefix}
        urlBootstrapDoneRef={urlBootstrapDoneRef}
        lastLoadTriggerRef={lastLoadTriggerRef}
        isFetchingRef={isFetchingRef}
        readPostIds={readPostIds}
        windowScrollMargin={windowScrollMarginProp}
        pagingNotice={pagingNotice}
      />
    );
  }

  // Grid path
  if (compact && !enablePaging && visiblePosts.length === 0) {
    return <span hidden data-empty-compact-section />;
  }

  return (
    <div
      ref={rootRef}
      className={compact
        ? "grid grid-cols-1 gap-px overflow-clip rounded-lg border border-border bg-border @min-[520px]/feed:grid-cols-2"
        : "grid gap-4"}
      style={gridColumnsOverride && gridColumnsOverride > 0
        ? { gridTemplateColumns: `repeat(${Math.max(1, Math.floor(gridColumnsOverride))}, minmax(0, 1fr))` }
        : compact ? undefined : { gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, 22rem), 1fr))` }}
    >
      {visiblePosts.map((post, index) => (
        <div
          key={post.id}
          ref={post.home ? node => observeHomeCard(node, post.home) : undefined}
          id={`post-${post.id}`}
          className={`post-anchor relative isolate${compact ? ' min-w-0 bg-card odd:last:col-span-full' : ''}`}
          style={{ scrollMarginTop: 'var(--sticky-top, 0px)' }}
        >
          {(() => {
            const pageNum = postIdToPageNumRef.current.get(post.id) || initialPage;
            const prevId = visiblePosts[index - 1]?.id;
            const prevPage = prevId ? postIdToPageNumRef.current.get(prevId) : undefined;
            const isPageStart = index === 0 || pageNum !== prevPage;
            return isPageStart ? (
              <div ref={observePageStart} data-page-sentinel={pageNum} aria-hidden="true" className={compact ? "absolute inset-x-0 top-0" : undefined} style={{ display: 'block', height: 1 }} />
            ) : null;
          })()}
          {!compact && post.home?.initial && <span className="block px-3 pt-1 text-xs font-medium text-muted-foreground">초기 반응</span>}
          <PostCard
            post={post}
            layout={layout}
            compact={compact}
            usePostReader={usePostReader}
            page={postIdToPageNumRef.current.get(post.id) || initialPage}
            storageKeyPrefix={storageKeyPrefix}
            isPriority={index < 10}
            isRead={readPostIds.has(post.id)}
          />
        </div>
      ))}
      {isFetching && hasMore && (
        <div className="text-center text-muted-foreground py-4 col-span-full">불러오는 중...</div>
      )}
      {pagingNotice}
    </div>
  );
}
