"use client";

import { useEffect, useRef, useState, useCallback, useMemo, useLayoutEffect } from "react";
import { PostCard } from "@/components/post-card";
import { observeHomeCard } from "@/lib/home-exposure";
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
import { usePostCache } from "@/context/post-cache-context";
import { subscribeToPreviewActivations } from "@/lib/preview-activation-store";
import { useFeedScrollMargin } from '@/hooks/use-feed-scroll-margin';
import { correctFeedViewportAnchor, findFeedAnchorElement, virtualRowOffset } from '@/lib/virtual-feed-geometry';
import { findSurvivingFeedAnchor, reconcileFeedSeed } from '@/lib/feed-refresh';
import { READ_POSTS_KEY, subscribeToReadPosts } from '@/lib/read-marker';

// --- Constants ---
const MISSING_LIMIT = 2;
const RETRY_BACKOFFS = [200, 400, 800];
const FAILED_PAGE_RETRY_WINDOW = 10000; // 10s
const MAX_PAGES_PER_CALL = 2;

const FALLBACK_VIEWPORT_HEIGHT = 900;
const FALLBACK_ROW_ESTIMATE = 200;
const HALF_VIEWPORT_BUFFER_RATIO = 0.3;
const MIN_BUFFER_ROWS = 2;
const MAX_BUFFER_ROWS = 64;
const LOAD_AHEAD_VIEWPORT_MULTIPLIER = 1.0;
const MANIFEST_TTL_MS = 5000;

// Matches the compact static grid's container query.
export const COMPACT_FEED_TWO_COLUMN_WIDTH = 520;

export type VirtualBufferSizing = {
  overscanRows: number;
  loadAheadRows: number;
  estimatedRowHeight: number;
  viewportHeight: number;
};

export function deriveVirtualBufferSizing({
  estimatedRowHeight,
  viewportHeight,
  ratio = HALF_VIEWPORT_BUFFER_RATIO,
  minRows = MIN_BUFFER_ROWS,
  maxRows = MAX_BUFFER_ROWS,
  overscanOverride,
  loadAheadOverride,
}: {
  estimatedRowHeight: number;
  viewportHeight: number;
  ratio?: number;
  minRows?: number;
  maxRows?: number;
  overscanOverride?: number;
  loadAheadOverride?: number;
}): VirtualBufferSizing {
  const safeEstimate = Number.isFinite(estimatedRowHeight) && estimatedRowHeight > 0
    ? Math.round(estimatedRowHeight)
    : FALLBACK_ROW_ESTIMATE;
  const safeViewport = Number.isFinite(viewportHeight) && viewportHeight > 0
    ? Math.round(viewportHeight)
    : FALLBACK_VIEWPORT_HEIGHT;

  const estimatedViewportRows = Math.max(1, Math.round(safeViewport / safeEstimate));
  const derived = Math.ceil(((safeViewport * ratio) || 0) / safeEstimate);
  const clampedOverscan = overscanOverride != null
    ? Math.max(minRows, Math.min(maxRows, Math.round(overscanOverride)))
    : Math.max(minRows, Math.min(maxRows, derived || minRows));

  const loadAheadBase = loadAheadOverride != null
    ? Math.max(1, Math.round(loadAheadOverride))
    : Math.max(1, Math.round(estimatedViewportRows * LOAD_AHEAD_VIEWPORT_MULTIPLIER));
  const clampedLoadAhead = Math.max(clampedOverscan, Math.min(maxRows * 2, loadAheadBase));

  return {
    overscanRows: clampedOverscan,
    loadAheadRows: clampedLoadAhead,
    estimatedRowHeight: safeEstimate,
    viewportHeight: safeViewport,
  };
}

const MISSING_LOOKAHEAD = 4; // pages to probe ahead before declaring no more content (slightly more tolerant of sparse tails)
const FIRST_JSON_PAGE = 2; // page-1.json은 존재하지 않음. SSR(DB) 결과가 논리적 1페이지.

// --- Debug ---
const DEBUG_IPL = process.env.NODE_ENV !== 'production';
// Generate unique instance ID for debugging React Strict Mode
let instanceCounter = 0;
const dlog = (...args: unknown[]) => {
  if (DEBUG_IPL) {
    // Prefix with component tag and timestamp for easier tracing
    const ts = new Date().toISOString();
    // eslint-disable-next-line no-console
    console.log(`[InfinitePostList ${ts}]`, ...args);
  }
};

// --- Types ---
type LoadStatus = "ok-new" | "ok-dup" | "missing" | "error";
type LoadResult = { status: LoadStatus; newPosts: Post[] };
type ManifestSnapshot = { generatedAt: string; lastPage?: number; hasMore?: boolean; seedPolicy?: string };
type PageResponse =
  | { status: 'ok'; posts: Post[] }
  | { status: 'missing' }
  | { status: 'version-changed' };

type PendingFeedScrollRef = React.MutableRefObject<(() => void) | null>;

// Use an absolute offset so row remeasurement does not retarget the jump.
function scrollToFeedRow(
  virtualizer: ReturnType<typeof useWindowVirtualizer>,
  row: number,
  pendingScrollRef: PendingFeedScrollRef,
  onSettled?: (reached: boolean) => void,
) {
  const target = virtualizer.getOffsetForIndex(row, 'start');
  dlog('scroll:coarse', { row, count: virtualizer.options.count, offset: target?.[0], margin: virtualizer.options.scrollMargin });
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
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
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
        } else if (restoreFocus) {
          findFeedAnchorElement(root, id)?.querySelector<HTMLAnchorElement>('a.post-thumbnail-link')?.focus({ preventScroll: true });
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
  storageKeyPrefix: string | undefined;
  initialPage: number;
  cols: number;
  layoutReady: boolean;
  virtualizer: ReturnType<typeof useWindowVirtualizer>;
  loadMore: () => Promise<void>;
  hasMoreRef: React.MutableRefObject<boolean>;
  pageRef: React.MutableRefObject<number>;
  colsReadyRef: React.MutableRefObject<boolean>;
  visiblePostsRef: React.MutableRefObject<Post[]>;
  seenIdsRef: React.MutableRefObject<Set<string>>;
  postIdToPageNumRef: React.MutableRefObject<Map<string, number>>;
  rootRef: React.MutableRefObject<HTMLDivElement | null>;
  restoringRef: React.MutableRefObject<boolean>;
  ensureBelowBufferRows: (anchorId: string) => Promise<void>;
  userIntentRef: React.MutableRefObject<number>;
  pendingScrollRef: PendingFeedScrollRef;
  layoutAnchoringRef: React.MutableRefObject<boolean>;
}) {
  const {
    storageKeyPrefix,
    initialPage,
    cols,
    layoutReady,
    virtualizer,
    loadMore,
    hasMoreRef,
    pageRef,
    colsReadyRef,
    visiblePostsRef,
    seenIdsRef,
    postIdToPageNumRef,
    rootRef,
    restoringRef,
    ensureBelowBufferRows,
    userIntentRef,
    pendingScrollRef,
    layoutAnchoringRef,
  } = params;
  const currentColsRef = useRef(cols);
  currentColsRef.current = cols;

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

        // 컬럼 측정 + 가상행 생성까지 대기
        for (let i = 0; i < 60; i++) {
          checkActive();
          try {
            if (colsReadyRef.current && virtualizer.getVirtualItems().length > 0) break;
          } catch { /* ignore */ }
          await waitFrames(1);
        }

        // 타겟 페이지까지 로딩
        while (pageRef.current < targetPage && hasMoreRef.current) {
          checkActive();
          await loadMore();
          await waitFrames(2);
        }

        // 앵커 id가 목록에 들어올 때까지(필요시 더 로드)
        if (anchorId) {
          let guard = 0;
          while (!seenIdsRef.current.has(anchorId) && hasMoreRef.current && guard < 50) {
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
            const idx = visiblePostsRef.current.findIndex((p) => p.id === anchorId);
            const candidateRow = Math.floor(idx / Math.max(1, currentColsRef.current));
            if (idx >= 0 && candidateRow < virtualizer.options.count) {
              rowIndex = candidateRow;
              break;
            }
            await waitFrames(1);
          }
          checkActive();
          if (rowIndex < 0) {
            dlog('restore:anchor-unavailable', { anchorId });
            return;
          }
          const cardId = `post-${anchorId}`;
          if (!findFeedAnchorElement(rootRef.current, cardId)) {
            const reached = await new Promise<boolean>((resolve) => {
              cancelRowScroll = scrollToFeedRow(virtualizer, rowIndex, pendingScrollRef, resolve);
              if (!cancelRowScroll) resolve(false);
            });
            checkActive();
            if (!reached) return;
          }

          // Wait for the rendered card before correcting its viewport position.
          const alignCard = () => {
            const top = restore.viewport ? compactReturnTop(restore.viewport.anchorTop) : computeScrollOffset();
            const root = rootRef.current;
            return root ? correctFeedViewportAnchor(root, { id: cardId, top }) : null;
          };
          const card = await waitForAnchorStable(anchorId);
          checkActive();
          if (card) alignCard();

          await ensureBelowBufferRows(anchorId);

          // Second-pass correction after tail priming & potential re-measure
          await waitFrames(3);
          checkActive();
          if (alignCard() === null) return;
          restoredAnchorId = anchorId;

          // Third-pass: watch for late reflow on the anchor for a short window
          try {
            const anchorEl = findFeedAnchorElement(rootRef.current, `post-${anchorId}`);
            if (anchorEl && 'ResizeObserver' in window) {
              const ro = new ResizeObserver(() => {
                if (isCancelled() || layoutAnchoringRef.current) return;
                if (lateFrame) cancelAnimationFrame(lateFrame);
                lateFrame = requestAnimationFrame(() => {
                  if (isCancelled() || layoutAnchoringRef.current || !rootRef.current?.contains(anchorEl)) return;
                  alignCard();
                });
              });
              lateObserver = ro;
              ro.observe(anchorEl);
              lateTimeout = setTimeout(() => {
                try { ro.disconnect(); } catch { }
                if (lateFrame) cancelAnimationFrame(lateFrame);
              }, 800);
            }
          } catch { /* ignore */ }


          // 복원 완료 후 URL의 ?page=를 앵커 카드의 JSON 페이지로 정규화
          checkActive();
          try {
            const setPageInUrl = (n: number) => {
              const u = new URL(window.location.href);
              if (n <= 1) u.searchParams.delete('page');
              else u.searchParams.set('page', String(n));
              const qs = u.searchParams.toString();
              window.history.replaceState(
                null,
                '',
                u.pathname + (qs ? `?${qs}` : '') + u.hash
              );
            };
            if (anchorId) {
              const n = postIdToPageNumRef.current.get(anchorId);
              if (typeof n === 'number' && Number.isFinite(n)) {
                setPageInUrl(n);
              }
            }
          } catch { /* noop */ }
        }
      } finally {
        if (!cancelled) {
          document.documentElement.style.scrollBehavior = prevScrollBehavior || '';
          restoringRef.current = false;
        }
        if (!restoredAnchorId && restore.viewport && !isCancelled()) {
          window.scrollTo({ top: restore.viewport.scrollY, behavior: 'auto' });
        }
        // Schedule neon highlight AFTER all scrolling/restoration is complete
        try {
          const id = restoredAnchorId;
          if (id && !isCancelled()) {
            const RESTORE_MS = 850; // keep in sync with CSS --restore-ms
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                if (isCancelled()) return;
                const t = findFeedAnchorElement(rootRef.current, `post-${id}`);
                if (t) {
                  if (restore.viewport?.restoreFocus) {
                    t.querySelector<HTMLAnchorElement>('a.post-thumbnail-link')?.focus({ preventScroll: true });
                  }
                  t.classList.remove('restore-glow');
                  void t.offsetWidth; // restart animation timeline without layout shifts
                  t.classList.add('restore-glow');
                  setTimeout(() => { try { t.classList.remove('restore-glow'); } catch { } }, RESTORE_MS + 50);
                }
              });
            });
          }
        } catch { /* ignore */ }
      }
    };

    void run().catch(error => { if (!isCancelled()) dlog('restore:error', String(error)); });
    return () => {
      cancelled = true;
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
  initialPosts: Post[];
  visiblePosts: Post[];
  layout: 'list' | 'grid';
  compact: boolean;
  usePostReader: boolean;
  cardLayoutOverride?: 'grid' | 'list';
  readPostIds: ReadonlySet<string>;
  sectionKey: string;
  listColumns: 'auto-2' | '3-2-1';
  threeColAt: 'lg' | 'xl';
  virtualOverscanOverride?: number;
  loadAheadRowsOverride?: number;
  onBufferSizeChange?: (metrics: VirtualBufferSizing) => void;
  rootRef: React.MutableRefObject<HTMLDivElement | null>;
  loaderRef: React.MutableRefObject<HTMLDivElement | null>;
  colsReadyRef: React.MutableRefObject<boolean>;
  visiblePostsRef: React.MutableRefObject<Post[]>;
  postIdToPageNumRef: React.MutableRefObject<Map<string, number>>;
  hasMoreRef: React.MutableRefObject<boolean>;
  pageRef: React.MutableRefObject<number>;
  seenIdsRef: React.MutableRefObject<Set<string>>;
  restoringRef: React.MutableRefObject<boolean>;
  ensureBelowBufferRows: (anchorId: string) => Promise<void>;
  loadMore: () => Promise<void>;
  hasMore: boolean;
  isFetching: boolean;
  enablePaging: boolean;
  initialPage: number;
  storageKeyPrefix: string;
  urlBootstrapDoneRef: React.MutableRefObject<boolean>;
  lastLoadTriggerRef: React.MutableRefObject<{ rowCount: number; page: number }>;
  isFetchingRef: React.MutableRefObject<boolean>;
  windowScrollMargin: number | 'auto';
  pagingNotice: React.ReactNode;
}

function ListVirtualizedFeed({
  initialPosts,
  visiblePosts,
  layout,
  compact,
  usePostReader,
  cardLayoutOverride,
  readPostIds,
  sectionKey,
  listColumns,
  threeColAt,
  virtualOverscanOverride,
  loadAheadRowsOverride,
  onBufferSizeChange,
  rootRef,
  loaderRef,
  colsReadyRef,
  visiblePostsRef,
  postIdToPageNumRef,
  hasMoreRef,
  pageRef,
  seenIdsRef,
  restoringRef,
  ensureBelowBufferRows,
  loadMore,
  hasMore,
  isFetching,
  enablePaging,
  initialPage,
  storageKeyPrefix,
  urlBootstrapDoneRef,
  lastLoadTriggerRef,
  isFetchingRef,
  windowScrollMargin,
  pagingNotice,
}: ListVirtualizedFeedProps) {
  // Instance ID for debugging React Strict Mode double mounting
  const instanceIdRef = useRef(++instanceCounter);
  
  const [cols, setCols] = useState(1);
  const colsRef = useRef(cols);
  colsRef.current = cols;
  const [containerWidth, setContainerWidth] = useState(0);
  const [hasMounted, setHasMounted] = useState(false);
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
    colsRef.current = cols; 
    if (DEBUG_IPL && cols) {
      dlog(`ListVirtualizedFeed instance #${instanceIdRef.current} initialized`, { 
        initialPage, 
        layout, 
        storageKeyPrefix, 
        enablePaging, 
        initialPostsCount: initialPosts.length,
        cols
      });
    }
  }, [cols, initialPage, layout, storageKeyPrefix, enablePaging, initialPosts.length]);

  useEffect(() => { setHasMounted(true); }, []);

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
  }, []);

  const effectiveLayout = cardLayoutOverride ?? layout;
  const rowLayoutKey = `${compact ? 'compact' : effectiveLayout}|${cols}|${containerWidth}`;
  const estimateCacheRef = useRef<{ key: string; size: number } | null>(null);

  useEffect(() => {
    if (!hasMounted) return;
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
          colsReadyRef.current = true;
          return;
        }
        const GAP = 16; // gap-4
        const MIN_ITEM = 22 * 16; // 22rem
        const maxCols = listColumns === '3-2-1' ? 3 : 2;
        let c = Math.max(1, Math.floor((w + GAP) / (MIN_ITEM + GAP)));
        c = Math.min(c, maxCols);
        if (c >= 3 && listColumns === '3-2-1' && mqlWide && !mqlWide.matches) c = 2;
        setCols(c);
        colsReadyRef.current = true;
      } catch { /* noop */ }
    };
    const onResize = () => { if (raf) cancelAnimationFrame(raf); raf = requestAnimationFrame(compute); };
    const ro = new ResizeObserver(onResize);
    ro.observe(el);
    compute();
    return () => { ro.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, [compact, hasMounted, listColumns, threeColAt, rootRef, colsReadyRef]);

  const rowCount = Math.ceil(visiblePosts.length / Math.max(1, cols));
  const { ids: visiblePostIds, idToIndex } = useMemo(() => {
    const ids: string[] = [];
    const idToIndex = new Map<string, number>();
    for (let i = 0; i < visiblePosts.length; i++) {
      const { id } = visiblePosts[i];
      ids.push(id);
      idToIndex.set(id, i);
    }
    return { ids, idToIndex };
  }, [visiblePosts]);

  const activePreviewRowIndexes = useMemo(() => {
    if (activePreviewIds.size === 0) return [] as number[];
    const colCount = Math.max(1, cols);
    const rows = new Set<number>();
    activePreviewIds.forEach((id) => {
      const idx = idToIndex.get(id);
      if (idx != null) {
        rows.add(Math.floor(idx / colCount));
      }
    });
    if (rows.size === 0) return [] as number[];
    return Array.from(rows).sort((a, b) => a - b);
  }, [activePreviewIds, idToIndex, cols]);
  const estimateRowSize = useCallback(() => {
    const cached = estimateCacheRef.current;
    if (cached?.key === rowLayoutKey) return cached.size;

    const ROW_GAP = 16;
    let size = compact ? 76 : 200 + ROW_GAP;
    if (!compact && effectiveLayout === 'grid') {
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
  }, [cols, compact, containerWidth, effectiveLayout, rootRef, rowLayoutKey]);

  const bufferMetrics = useMemo(
    () => {
      const estimated = Number(estimateRowSize());
      return deriveVirtualBufferSizing({
        estimatedRowHeight: estimated,
        viewportHeight,
        overscanOverride: virtualOverscanOverride,
        loadAheadOverride: loadAheadRowsOverride,
      });
    },
    [estimateRowSize, viewportHeight, virtualOverscanOverride, loadAheadRowsOverride],
  );

  useEffect(() => {
    onBufferSizeChange?.(bufferMetrics);
  }, [bufferMetrics, onBufferSizeChange]);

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
  const virtualizer = useWindowVirtualizer({
    count: rowCount,
    estimateSize: estimateRowSize,
    overscan: bufferMetrics.overscanRows,
    measureElement: measureRow,
    getItemKey,
    rangeExtractor,
    scrollMargin: effectiveScrollMargin,
  });

  // Only a changed row layout invalidates measured sizes. Position changes and
  // appended rows are handled by the virtualizer without clearing earlier rows.
  const measuredLayoutRef = useRef<string | null>(null);
  const previousFeedIdsRef = useRef<string[]>([]);
  useLayoutEffect(() => {
    if (!positionReady || !containerWidth) return;
    const previous = measuredLayoutRef.current;
    const layoutChanged = previous !== rowLayoutKey;
    const previousIds = previousFeedIdsRef.current;
    const reordered = previousIds !== visiblePostIds && previousIds.some((id, index) => visiblePostIds[index] !== id);
    previousFeedIdsRef.current = visiblePostIds;
    if (!layoutChanged && !reordered && !pendingLayoutAnchorRef.current) return;
    measuredLayoutRef.current = rowLayoutKey;
    const resetLayoutAnchor = () => {
      pendingLayoutAnchorRef.current = null;
      layoutAnchoringRef.current = false;
      virtualizer.shouldAdjustScrollPositionOnItemSizeChange = undefined;
      setAnchoredRow(null);
    };
    if (window.scrollY <= 0.5) {
      anchorRef.current = null;
      resetLayoutAnchor();
      if (layoutChanged) virtualizer.measure();
      return;
    }
    if (pendingLayoutAnchorRef.current && pendingLayoutAnchorRef.current.intent !== userIntentRef.current) {
      resetLayoutAnchor();
      if (layoutChanged) virtualizer.measure();
      captureAnchor();
      return;
    }
    const previousAnchor = pendingLayoutAnchorRef.current ?? anchorRef.current;
    const survivingId = findSurvivingFeedAnchor(previousIds, idToIndex, previousAnchor?.id.replace(/^post-/, '') ?? null);
    const index = survivingId === null ? undefined : idToIndex.get(survivingId);
    const intent = userIntentRef.current;
    if (!previous || !previousAnchor || index === undefined || restoringRef.current) {
      resetLayoutAnchor();
      if (layoutChanged) virtualizer.measure();
      return;
    }
    const anchor = { id: `post-${visiblePostIds[index]}`, top: previousAnchor.top };
    const row = Math.floor(index / Math.max(1, cols));
    pendingLayoutAnchorRef.current = { ...anchor, intent };
    layoutAnchoringRef.current = true;
    // DOM anchoring owns these corrections. The normal measured-size scroller
    // resumes once this layout has settled or the reader cancels it.
    virtualizer.shouldAdjustScrollPositionOnItemSizeChange = () => false;
    setAnchoredRow(row);
    if (layoutChanged) virtualizer.measure();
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
  }, [anchorRef, captureAnchor, cols, containerWidth, idToIndex, positionReady, restoringRef, rootRef, rowLayoutKey, userIntentRef, virtualizer, visiblePostIds]);

  useEffect(() => () => {
    layoutAnchoringRef.current = false;
    virtualizer.shouldAdjustScrollPositionOnItemSizeChange = undefined;
  }, [virtualizer]);

  const items = virtualizer.getVirtualItems();
  const layoutReady = positionReady && containerWidth > 0 && colsReadyRef.current;

  useEffect(() => {
    if (restoringRef.current) return;
    if (!enablePaging || !hasMoreRef.current) return;
    const last = items[items.length - 1];
    if (!last) return;
    const range = virtualizer.range;
    const viewportStart = Math.max(0, range?.startIndex ?? items[0]?.index ?? 0);
    const viewportEnd = Math.max(viewportStart, range?.endIndex ?? last.index);
    const manualTail = loadAheadRowsOverride != null ? Math.max(1, Math.round(loadAheadRowsOverride)) : null;
    const derivedTail = Math.max(1, bufferMetrics.loadAheadRows);
    const desiredTail = manualTail ?? derivedTail;
    // Smart threshold: trigger when approaching the end minus buffer size
    // This ensures smooth scrolling while preventing premature loading
    const threshold = Math.max(0, rowCount - desiredTail);
    const inTail = viewportEnd >= threshold;
    
    if (DEBUG_IPL) {
      dlog(`infinite-scroll:check (instance #${instanceIdRef.current})`, {
        sectionKey,
        viewportEnd,
        threshold,
        rowCount,
        visiblePostsLength: visiblePosts.length,
        seenIdsSize: seenIdsRef.current.size,
        desiredTail,
        inTail,
        isFetching: isFetchingRef.current,
        hasMore: hasMoreRef.current,
      });
    }
    
    if (!inTail) return;

    const prev = lastLoadTriggerRef.current;
    const cur = { rowCount, page: pageRef.current };
    if (prev.rowCount === cur.rowCount && prev.page === cur.page) {
      return;
    }
    lastLoadTriggerRef.current = cur;

    if (!isFetchingRef.current) {
      if (DEBUG_IPL) {
        dlog('infinite-scroll:trigger-load', { viewportEnd, threshold, rowCount, page: pageRef.current });
      }
      loadMore();
    }
  }, [
    items,
    rowCount,
    enablePaging,
    loadMore,
    loadAheadRowsOverride,
    restoringRef,
    hasMoreRef,
    pageRef,
    lastLoadTriggerRef,
    isFetchingRef,
    virtualizer,
    bufferMetrics.loadAheadRows,
  ]);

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

  useRestoreFromDetail({
    storageKeyPrefix,
    initialPage,
    cols,
    layoutReady,
    userIntentRef,
    pendingScrollRef,
    layoutAnchoringRef,
    virtualizer,
    loadMore,
    hasMoreRef,
    pageRef,
    colsReadyRef,
    visiblePostsRef,
    seenIdsRef,
    postIdToPageNumRef,
    rootRef,
    restoringRef,
    ensureBelowBufferRows,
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
          el.scrollIntoView({ behavior: 'auto', block: 'start' });
        }
        await ensureBelowBufferRows(anchorId);
      }
      if (isCancelled()) return;

      try {
        const setPageInUrl = (n: number) => {
          const u = new URL(window.location.href);
          if (n <= 1) u.searchParams.delete('page'); else u.searchParams.set('page', String(n));
          const qs = u.searchParams.toString();
          window.history.replaceState(null, '', u.pathname + (qs ? `?${qs}` : '') + u.hash);
        };
        if (anchorId) {
          const n = postIdToPageNumRef.current.get(anchorId);
          if (typeof n === 'number' && Number.isFinite(n)) setPageInUrl(n);
          else setPageInUrl(target);
        } else {
          setPageInUrl(target);
        }
      } catch { /* ignore */ }
      } finally {
        if (!cancelled) {
          document.documentElement.style.scrollBehavior = prevScrollBehavior || '';
          restoringRef.current = false;
        }
      }
    };

    void run().catch(error => dlog('page-restore:error', error instanceof Error ? error.message : String(error)));
    return () => {
      cancelled = true;
      cancelRowScroll?.();
      document.documentElement.style.scrollBehavior = prevScrollBehavior || '';
      restoringRef.current = false;
    };
  }, [enablePaging, layoutReady, loadMore, virtualizer, restoringRef, rootRef, urlBootstrapDoneRef, pageRef, hasMoreRef, ensureBelowBufferRows, postIdToPageNumRef, userIntentRef, visiblePostsRef]);

  return (
    <>
      <style jsx global>{`
        /* Restore neon glow effect for the post anchor on return from detail */
        .post-anchor.restore-glow { --restore-ms: 850ms; }
        .post-anchor { position: relative; }
        .post-anchor.restore-glow::after,
        .post-anchor.restore-glow::before { content: ""; position: absolute; inset: 0; border-radius: 12px; pointer-events: none; }

        /* Dim the content briefly so the neon ring pops on light backgrounds */
        .post-anchor.restore-glow::before {
          background: #000;
          opacity: 0;
          z-index: 2; /* above children */
          animation: restore-dim var(--restore-ms) ease-out forwards;
        }

        /* Rainbow neon ring that swirls once around the card and fades out */
        .post-anchor.restore-glow::after {
          z-index: 3; /* top-most */
          padding: 2px; /* ring thickness */
          border-radius: 14px; /* slightly larger than card corners */
          background: conic-gradient(
            from 0turn,
            #ff0066, #ff8a00, #ffdc00, #00e676, #00b0ff, #8e24aa, #ff0066
          );
          -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
          -webkit-mask-composite: xor;
          mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
          mask-composite: exclude;
          filter: saturate(1.6) brightness(1.2) blur(0.2px);
          box-shadow: 0 0 18px rgba(255,255,255,0.18);
          will-change: filter, opacity;
          animation: hue-spin var(--restore-ms) linear forwards,
                     ring-fade var(--restore-ms) ease-out forwards;
        }

        @keyframes hue-spin { from { filter: hue-rotate(0deg); } to { filter: hue-rotate(360deg); } }
        @keyframes ring-fade { from { opacity: 1; } to { opacity: 0; } }
        @keyframes restore-dim {
          0% { opacity: 0; }
          10% { opacity: .32; }
          30% { opacity: .18; }
          55% { opacity: .26; }
          100% { opacity: 0; }
        }

        @media (prefers-reduced-motion: reduce) {
          .post-anchor.restore-glow::after, .post-anchor.restore-glow::before { animation: none !important; opacity: 0 !important; }
        }
      `}</style>
      <div ref={rootRef} data-virtual-feed data-scroll-margin={effectiveScrollMargin} data-layout-ready={layoutReady}>
        <div
          className={compact && rowCount > 0 ? "overflow-clip rounded-lg bg-card ring-1 ring-border" : undefined}
          style={{ height: virtualizer.getTotalSize(), width: '100%', position: 'relative' }}
        >
          {items.map((vi) => {
            const start = vi.index * cols;
            const rowPosts = visiblePosts.slice(start, start + cols);
            if (rowPosts.length === 0) return null;
            return (
              <div
                key={`row-${vi.index}-${rowPosts[0].id}`}
                ref={virtualizer.measureElement}
                data-index={vi.index}
                style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translate3d(0, ${virtualRowOffset(vi.start, effectiveScrollMargin)}px, 0)`, willChange: 'transform' }}
              >
                <div
                  className={compact ? "grid gap-px bg-border" : "grid gap-4"}
                  style={{ gridTemplateColumns: `repeat(${compact ? rowPosts.length : Math.max(1, cols)}, minmax(0, 1fr))` }}
                >
                  {rowPosts.map((post, i) => (
                    <div
                      key={post.id}
                      id={`post-${post.id}`}
                      className={`post-anchor relative isolate${compact ? ' min-w-0 bg-card' : ''}`}
                      style={{ scrollMarginTop: 'var(--sticky-top, 0px)' }}
                    >
                      {(() => {
                        const indexGlobal = start + i;
                        const pageNum = postIdToPageNumRef.current.get(post.id) || initialPage;
                        const prevId = visiblePosts[indexGlobal - 1]?.id;
                        const prevPage = prevId ? postIdToPageNumRef.current.get(prevId) : undefined;
                        const isPageStart = indexGlobal === 0 || pageNum !== prevPage;
                        return isPageStart ? (
                          <div data-page-sentinel={pageNum} aria-hidden="true" className={compact ? "absolute inset-x-0 top-0" : undefined} style={{ display: 'block', height: 1 }} />
                        ) : null;
                      })()}
                      <PostCard
                        postId={post.id}
                        layout={cardLayoutOverride ?? layout}
                        compact={compact}
                        usePostReader={usePostReader}
                        page={postIdToPageNumRef.current.get(post.id) || initialPage}
                        storageKeyPrefix={storageKeyPrefix}
                        sectionKey={sectionKey}
                        isNew={(start + i) >= initialPosts.length}
                        isPriority={(start + i) < 5}
                        isRead={readPostIds.has(post.id)}
                      />
                    </div>
                  ))}
                </div>
                {compact ? (vi.index < rowCount - 1 && <div className="h-px bg-border" aria-hidden />) : <div className="h-4" aria-hidden />}
              </div>
            );
          })}
        </div>

        {enablePaging && <div ref={loaderRef} aria-label="infinite-loader" className="h-1" />}
        {isFetching && hasMore && (!compact || rowCount > 0) && (
          <div className="text-center text-muted-foreground py-4">불러오는 중...</div>
        )}
        {pagingNotice}
      </div>
    </>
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
  /**
   * Virtualized list column mode.
   * - 'auto-2': 1 → 2 columns at md breakpoint (default)
   * - '3-2-1': 1 → 2 → 3 columns at md/lg breakpoints
   */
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
  /**
   * Optional override for the derived tail buffer. The list now derives a
   * symmetric ~0.5 viewport warmup automatically, so manual overrides are
   * rarely necessary.
   */
  loadAheadRows?: number;
  /**
   * Optional override for the derived overscan rows. When omitted the list
   * keeps roughly half a viewport of posts rendered before and after the
   * window.
   */
  virtualOverscan?: number;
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
  loadAheadRows,
  virtualOverscan,
  readFilter = 'all',
  windowScrollMargin: windowScrollMarginProp = 'auto',
}: InfinitePostListProps) {
  const { addPostsToSection, replacePostsForSection } = usePostCache();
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
  
  // Instance ID for debugging React Strict Mode double mounting
  const instanceIdRef = useRef(++instanceCounter);
  
  useEffect(() => {
    dlog(`InfinitePostList instance #${instanceIdRef.current} mount`, { 
      initialPage, 
      layout, 
      jsonBase, 
      storageKeyPrefix, 
      enablePaging, 
      community,
      initialPostsCount: initialPosts.length
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
  // --- Live postsRef for up-to-date list ---
  const postsRef = useRef(posts);
  useEffect(() => { postsRef.current = posts; }, [posts]);
  // Refs to observe page/hasMore changes during async restore
  const pageRef = useRef(page);
  useEffect(() => { pageRef.current = page; }, [page]);
  const hasMoreRef = useRef(hasMore);
  const urlBootstrapDoneRef = useRef(false);
  useEffect(() => { hasMoreRef.current = hasMore; }, [hasMore]);
  // Gating: avoid re-triggering loadMore for the same (rowCount,page) tail state
  const lastLoadTriggerRef = useRef<{ rowCount: number; page: number }>({ rowCount: -1, page: -1 });
  // Tracks the latest visiblePosts snapshot during restore (already exists below)
  // Tracks when columns have been measured at least once
  const colsReadyRef = useRef(false);

  // Guard to ensure we run restore only once
  const restoringRef = useRef(false);
  const loaderRef = useRef<HTMLDivElement | null>(null);
  const isFetchingRef = useRef(false);
  const fetchTokenRef = useRef(0);
  const bufferMetricsRef = useRef<VirtualBufferSizing>(
    deriveVirtualBufferSizing({ estimatedRowHeight: FALLBACK_ROW_ESTIMATE, viewportHeight: FALLBACK_VIEWPORT_HEIGHT }),
  );
  const handleBufferSizeChange = useCallback((metrics: VirtualBufferSizing) => {
    bufferMetricsRef.current = metrics;
  }, []);
  const seenIdsRef = useRef<Set<string>>(new Set(initialPosts.map((p) => p.id)));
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
  const [readPostIds, setReadPostIds] = useState(() => getReadSet());

  // Community filtering is view-only; section reset is keyed only by base.
  const sectionKey = useMemo(
    () => `${jsonBase}|${storageKeyPrefix}`,
    [jsonBase, storageKeyPrefix]
  );
  const prevSectionKeyRef = useRef(sectionKey);
  const sectionEpochRef = useRef(0);
  const manifestRef = useRef<ManifestSnapshot | null>(null);
  const manifestFetchTimeRef = useRef<number | null>(null);
  const manifestRequestRef = useRef<Promise<ManifestSnapshot | null> | null>(null);
  const pageRequestsRef = useRef<{ controller: AbortController; inFlight: Map<string, Promise<PageResponse>> } | null>(null);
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
    const prevKey = prevSectionKeyRef.current;
    if (prevKey === sectionKey) {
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
        seenIdsRef.current = next.seenIds;
        postIdToPageNumRef.current = next.postIdToPageNum;
        postsRef.current = next.posts;
        setPosts(next.posts);
        replacePostsForSection(sectionKey, next.posts);
        lastLoadTriggerRef.current = { rowCount: -1, page: -1 };
      } else {
        replacePostsForSection(sectionKey, postsRef.current);
      }
      return;
    }

    prevSectionKeyRef.current = sectionKey;
    sectionEpochRef.current += 1;

    dlog("section-change", {
      from: prevKey,
      to: sectionKey,
      initialPage,
      initialCount: initialPosts.length,
    });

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
    replacePostsForSection(sectionKey, baselinePosts);

    const baselinePage = initialPage;
    pageRef.current = baselinePage;
    setPage(baselinePage);

    const nextHasMore = Boolean(enablePaging && jsonBase);
    hasMoreRef.current = nextHasMore;
    setHasMore(nextHasMore);

    seenIdsRef.current = new Set(initialPosts.map((p) => p.id));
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
    replacePostsForSection,
    sectionKey,
    stopForNewGeneration,
  ]);

  const requestPage = useCallback((base: string, pageNum: number, manifest: ManifestSnapshot): Promise<PageResponse> => {
    // Prefetch and foreground loading share a request owned by this feed section.
    const requests = pageRequestsRef.current ??= {
      controller: new AbortController(),
      inFlight: new Map<string, Promise<PageResponse>>(),
    };
    const { inFlight, controller: { signal } } = requests;
    const { generatedAt, seedPolicy } = manifest;
    const key = JSON.stringify([base, pageNum, generatedAt]);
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
        await cacheWritePage(base, pageNum, generatedAt, posts as unknown as ClientPost[]).catch(() => {});
      }
      return { status: 'ok', posts };
    })().finally(() => inFlight.delete(key));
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
  // Expose minimal navigation API for modal to query sequence and request more
  const navRegistryKey = jsonBase || storageKeyPrefix || "__default__";
  const navApiRef = useRef<FeedNavigationApi | null>(null);

  // No resume/restore or user-interaction gating.

  // --- Core Data Fetching ---
  const loadPage = useCallback(
    async (pageNum: number, isCurrent: () => boolean): Promise<LoadResult> => {
      if (!isCurrent()) return { status: 'error', newPosts: [] };
      // Community does not affect network base; it is a pure client-side filter.
      const base = jsonBase;
      if (!base) return { status: "missing", newPosts: [] };
      dlog("loadPage:start", { pageNum, url: `${base}/page-${pageNum}.json` });

      const manifest = await maybeRefreshManifest(base);
      if (!isCurrent() || !manifest) return { status: 'error', newPosts: [] };
      const { generatedAt: generation } = manifest;
      if (loadedGenerationRef.current && loadedGenerationRef.current !== generation) {
        stopForNewGeneration();
        return { status: 'error', newPosts: [] };
      }

      if (Date.now() - (recentFailRef.current.get(pageNum) ?? 0) < FAILED_PAGE_RETRY_WINDOW) {
        return { status: "error", newPosts: [] };
      }

      for (let i = 0; i <= RETRY_BACKOFFS.length; i++) {
        if (!isCurrent()) return { status: 'error', newPosts: [] };
        try {
          const result = await requestPage(base, pageNum, manifest);
          if (!isCurrent()) return { status: 'error', newPosts: [] };
          if (result.status === 'missing') {
            dlog("loadPage:404", { pageNum });
            recentFailRef.current.set(pageNum, Date.now());
            return { status: "missing", newPosts: [] };
          }
          if (result.status === 'version-changed') {
            stopForNewGeneration();
            return { status: 'error', newPosts: [] };
          }
          loadedGenerationRef.current = generation;
          const next = pageNum + 1;
          if (manifest.lastPage === undefined || next <= manifest.lastPage) {
            void requestPage(base, next, manifest).catch(() => {});
          }
          const incoming = result.posts;
          const sampleIds = incoming.slice(0, 5).map((p) => p.id);
          dlog("loadPage:ok", { pageNum, incomingCount: incoming.length, sampleIds });
          const uniques = incoming.filter((p) => !seenIdsRef.current.has(p.id) && !excludedIdsRef.current.has(p.id));
          dlog("loadPage:dedup", {
            pageNum,
            uniquesCount: uniques.length,
            status: uniques.length > 0 ? "ok-new" : "ok-dup",
          });
          return {
            status: uniques.length > 0 ? "ok-new" : "ok-dup",
            newPosts: uniques,
          };
        } catch (e: unknown) {
          const message = e instanceof Error ? e.message : String(e);
          dlog("loadPage:error", { pageNum, attempt: i, message });
          if (!isCurrent()) {
            return { status: "error", newPosts: [] };
          }
          if (i === RETRY_BACKOFFS.length) {
            recentFailRef.current.set(pageNum, Date.now());
            return { status: "error", newPosts: [] };
          }
          dlog("loadPage:retrying", { pageNum, backoffMs: RETRY_BACKOFFS[i] });
          await new Promise((r) => setTimeout(r, RETRY_BACKOFFS[i]));
        }
      }
      return { status: "error", newPosts: [] };
    },
    [jsonBase, maybeRefreshManifest, requestPage, stopForNewGeneration]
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

    dlog(`loadMore:start (instance #${instanceIdRef.current})`, { 
      page: pageRef.current, 
      hasMore: hasMoreRef.current, 
      firstJson: FIRST_JSON_PAGE, 
      streak: missingStreakRef.current 
    });

    let currentPage = pageRef.current;
    const collected: Post[] = [];
    let appendedCount = 0;
    let lastSuccessfulPage = currentPage;
    let pagesTried = 0;
    const collectedPairs: { post: Post; pageNum: number }[] = [];
    let hadError = false;

    while (pagesTried < MAX_PAGES_PER_CALL && hasMoreRef.current) {
      const lastPage = manifestRef.current?.lastPage;
      const nextPage = Math.max(currentPage + 1, FIRST_JSON_PAGE);
      if (typeof lastPage === 'number' && nextPage > lastPage) {
        setHasMore(false);
        hasMoreRef.current = false; // Sync ref immediately
        break;
      }
      currentPage = nextPage;
      pagesTried++;
      const { status, newPosts } = await loadPage(currentPage, isCurrent);
      dlog("loadMore:pageResult", {
        triedPage: currentPage,
        pagesTried,
        status,
        newCount: newPosts.length,
        appendedCount,
        missingStreak: missingStreakRef.current,
      });

      if (!isCurrent()) return;

      if (status === "ok-new") {
        collected.push(...newPosts);
        for (const p of newPosts) collectedPairs.push({ post: p, pageNum: currentPage });
        appendedCount += newPosts.length;
        lastSuccessfulPage = currentPage;
        missingStreakRef.current = 0;
        dlog("loadMore:append", { page: currentPage, appendedNow: newPosts.length, totalAppended: appendedCount });
      } else if (status === "ok-dup") {
        // Page exists but no new items; still advance the page pointer so we don't get stuck
        lastSuccessfulPage = currentPage;
        missingStreakRef.current = 0;
        dlog("loadMore:ok-dup", { page: currentPage, lastSuccessfulPage });
      } else if (status === "missing") {
        if (manifestRef.current?.seedPolicy === 'live-seed-dedupe') {
          setHasMore(false);
          hasMoreRef.current = false;
          hadError = true;
          break;
        }
        if (manifestRef.current?.lastPage && currentPage >= manifestRef.current.lastPage) {
          setHasMore(false);
          hasMoreRef.current = false; // Sync ref immediately
          break;
        }
        missingStreakRef.current++;
        dlog("loadMore:missing", { page: currentPage, missingStreak: missingStreakRef.current });
        if (missingStreakRef.current >= MISSING_LIMIT) {
          // Look ahead a few pages to see if it's just a hole in the sequence
          let foundAhead = false;
          for (let k = 1; k <= MISSING_LOOKAHEAD; k++) {
            const probePage = currentPage + k;
            const probe = await loadPage(probePage, isCurrent);
            if (!isCurrent()) return;
            if (probe.status === 'error') {
              hadError = true;
              hasMoreRef.current = false;
              setHasMore(false);
              break;
            }
            if (probe.status !== "missing") {
              dlog("loadMore:lookahead-hit", { probePage, probeStatus: probe.status, newCount: probe.newPosts.length });
              foundAhead = true;
              // reset streak since there's still content beyond the hole
              missingStreakRef.current = 0;
              if (probe.status === "ok-new" && probe.newPosts.length > 0) {
                collected.push(...probe.newPosts);
                for (const p of probe.newPosts) collectedPairs.push({ post: p, pageNum: probePage });
                appendedCount += probe.newPosts.length;
              }
              // whether ok-new or ok-dup, we have consumed up to probePage
              lastSuccessfulPage = probePage;
              currentPage = probePage; // jump forward past the hole
              break;
            }
          }
          if (!foundAhead) {
            dlog("loadMore:lookahead-exhausted", { fromPage: currentPage, lookahead: MISSING_LOOKAHEAD });
            setHasMore(false);
            hasMoreRef.current = false; // Sync ref immediately
            hadError = true;
            break;
          }
        }
      } else { // error
        dlog("loadMore:error-stop", { atPage: currentPage, fromPageState: pageRef.current });
        setHasMore(false);
        hasMoreRef.current = false; // Sync ref immediately - prevent endless IO retriggers
        hadError = true;
        break;
      }
    }
    dlog("loadMore:loop-end", { appendedCount, lastSuccessfulPage, prevPage: pageRef.current });
    if (collected.length > 0) {
      const uniquePairs = collectedPairs.filter(({ post }) => {
        if (seenIdsRef.current.has(post.id) || excludedIdsRef.current.has(post.id)) return false;
        seenIdsRef.current.add(post.id);
        return true;
      });
      const uniquePosts = uniquePairs.map(({ post }) => post);
      addPostsToSection(sectionKey, uniquePosts);
      // Commit visibility before rendering
      uniquePairs.forEach(({ post, pageNum }) => {
        postIdToPageNumRef.current.set(post.id, pageNum);
      });
      const nextPosts = [...postsRef.current, ...uniquePosts];
      postsRef.current = nextPosts;
      setPosts(nextPosts);
    }
    // Even if nothing new was appended (ok-dup), advance the page pointer when we successfully traversed pages
    if (lastSuccessfulPage > pageRef.current) {
      setPage(lastSuccessfulPage);
      pageRef.current = lastSuccessfulPage; // Update ref immediately to prevent duplicate calls
    }
    if (manifestRef.current?.lastPage !== undefined && lastSuccessfulPage >= manifestRef.current.lastPage) {
      hasMoreRef.current = false;
      setHasMore(false);
    }

    dlog("loadMore:end", { newPage: lastSuccessfulPage > pageRef.current ? lastSuccessfulPage : pageRef.current, hasMore: hasMoreRef.current });

    if (hadError) {
      if (!newVersionAvailableRef.current) setLoadError(true);
      return;
    }

    // --- Auto-prime the tail after a programmatic jump/restore ---
    // A duplicate-only batch still consumed pages. Continue from that cursor
    // when near the tail, without re-requesting the same pages indefinitely.
    if (appendedCount > 0 || lastSuccessfulPage > 0 && pagesTried > 0) {
      try {
        const doc = document.documentElement;
        const scrollTop = (doc.scrollTop || window.scrollY || 0);
        const winBottom = scrollTop + window.innerHeight;
        const docHeight = doc.scrollHeight;

        const NEED_FILL_THRESHOLD_PX = 48;    // Fill if slightly short
        const NEAR_BOTTOM_THRESHOLD_PX = 800; // ~4-6 rows

        const needFill = docHeight <= window.innerHeight + NEED_FILL_THRESHOLD_PX;
        const nearBottom = (docHeight - winBottom) <= NEAR_BOTTOM_THRESHOLD_PX;

        if ((needFill || nearBottom) && hasMoreRef.current) {
          // Defer to next tick to re-check gates
          setTimeout(() => {
            if (sectionEpochRef.current === epoch && prevSectionKeyRef.current === sectionKey && !isFetchingRef.current && hasMoreRef.current) {
              void loadMore();
            }
          }, 0);
        }
      } catch {
        // no-op
      }
    }
    } catch (error) {
      if (isCurrent()) {
        dlog('loadMore:error', String(error));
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
  }, [loadPage, addPostsToSection, jsonBase, maybeRefreshManifest, sectionKey, stopForNewGeneration]);

  const ensureBelowBufferRows = useCallback(async (anchorId: string) => {
    const metrics = bufferMetricsRef.current;
    const BELOW_BUFFER = Math.max(6, Math.round(metrics?.overscanRows ?? 12));
    let guard = 0;
    while (guard < 5 && hasMoreRef.current) {
      const list = postsRef.current;
      const idx = list.findIndex(p => p.id === anchorId);
      if (idx === -1) break;
      const below = list.length - idx - 1;
      if (below >= BELOW_BUFFER) break;
      await loadMore();
      await new Promise(r => setTimeout(r, 0));
      guard++;
    }
  }, [loadMore]);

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
  const lastMetricsRef = useRef<{ total: number; read: number; unread: number } | null>(null);
  const metricsRafRef = useRef<number | null>(null);
  const emitMetrics = useCallback(() => {
    try {
      const list = communityFilteredPosts; // before readFilter applied
      const total = list.length;
      let read = 0;
      for (const p of list) { if (readPostIds.has(p.id)) read++; }
      const unread = Math.max(0, total - read);

      const prev = lastMetricsRef.current;
      if (prev && prev.total === total && prev.read === read && prev.unread === unread) {
        return; // no change -> skip dispatch
      }
      lastMetricsRef.current = { total, read, unread };

      const detail: FeedMetrics = { key: navRegistryKey, total, read, unread };
      window.dispatchEvent(new CustomEvent<FeedMetrics>('feed:metrics', { detail } satisfies CustomEventInit<FeedMetrics>));
    } catch { /* no-op */ }
  }, [communityFilteredPosts, readPostIds, navRegistryKey]);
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

  // Register feed order + loadMore hook for modal navigation while dialog is open
  useEffect(() => {
    const w = typeof window !== 'undefined' ? window : null;
    if (!w) return;
    if (!w.__FEED_NAV__) w.__FEED_NAV__ = new Map<string, FeedNavigationApi>();
    const map = w.__FEED_NAV__;
    navApiRef.current = {
      getIds: () => visiblePosts.map((p) => p.id),
      hasMore: () => hasMore,
      requestLoadMore: () => { if (!isFetchingRef.current && hasMore) loadMore(); },
    };
    map.set(navRegistryKey, navApiRef.current);
    return () => { try { map.delete(navRegistryKey); } catch { /* no-op */ } };
  }, [navRegistryKey, visiblePosts, hasMore, loadMore]);

  // Page sentinel -> URL sync via IntersectionObserver (layout-agnostic)
  useEffect(() => {
    if (!enablePaging) return;
    const root = rootRef.current;
    if (!root) return;

    let raf = 0;
    const io = new IntersectionObserver((entries) => {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (restoringRef.current) return;
        try {
          // Choose the sentinel closest to a top anchor (≈18% from top)
          const anchorY = Math.round((typeof window !== 'undefined' ? window.innerHeight : 0) * 0.18);
          let bestPage: number | null = null;
          let bestDist = Infinity;

          for (const e of entries) {
            if (!e.isIntersecting) continue;
            const el = e.target as HTMLElement;
            const n = Number(el.dataset.pageSentinel ?? NaN);
            if (!Number.isFinite(n)) continue;
            const rect = el.getBoundingClientRect();
            // Only consider sentinels within the top 60% of the viewport to reduce jitter
            if (rect.bottom < 0 || rect.top > (typeof window !== 'undefined' ? window.innerHeight : 0) * 0.6) continue;
            const dist = Math.abs(rect.top - anchorY);
            if (dist < bestDist || (dist === bestDist && (bestPage === null || n > bestPage))) {
              bestDist = dist;
              bestPage = n;
            }
          }

          if (bestPage !== null) {
            const u = new URL(window.location.href);
            if (bestPage <= 1) u.searchParams.delete('page');
            else u.searchParams.set('page', String(bestPage));
            const qs = u.searchParams.toString();
            window.history.replaceState(null, '', u.pathname + (qs ? `?${qs}` : '') + u.hash);
          }
        } catch { /* ignore */ }
      });
    }, {
      root: null,
      // Make the active detection zone the TOP 40% of the viewport (smoother, earlier updates)
      rootMargin: '0px 0px -60% 0px',
      threshold: 0,
    });

    const observed = new Set<Element>();
    const syncSentinels = () => {
      const current = new Set(root.querySelectorAll('[data-page-sentinel]'));
      for (const element of observed) {
        if (!current.has(element)) {
          io.unobserve(element);
          observed.delete(element);
        }
      }
      for (const element of current) {
        if (!observed.has(element)) {
          io.observe(element);
          observed.add(element);
        }
      }
    };
    syncSentinels();
    const mutation = new MutationObserver(syncSentinels);
    mutation.observe(root, { childList: true, subtree: true });

    return () => { mutation.disconnect(); io.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, [enablePaging, visiblePosts]);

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
      <>
      <ListVirtualizedFeed
        key={sectionKey}
        initialPosts={initialPosts}
        visiblePosts={visiblePosts}
        layout={layout}
        compact={compact}
        usePostReader={usePostReader}
        cardLayoutOverride={cardLayoutOverride}
        sectionKey={sectionKey}
        listColumns={listColumns}
        threeColAt={threeColAt}
        virtualOverscanOverride={virtualOverscan}
        loadAheadRowsOverride={loadAheadRows}
        onBufferSizeChange={handleBufferSizeChange}
        rootRef={rootRef}
        loaderRef={loaderRef}
        colsReadyRef={colsReadyRef}
        visiblePostsRef={visiblePostsRef}
        postIdToPageNumRef={postIdToPageNumRef}
        hasMoreRef={hasMoreRef}
        pageRef={pageRef}
        seenIdsRef={seenIdsRef}
        restoringRef={restoringRef}
        ensureBelowBufferRows={ensureBelowBufferRows}
        loadMore={loadMore}
        hasMore={hasMore}
        isFetching={isFetching}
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
      </>
    );
  }

  // Grid path
  if (compact && !enablePaging && visiblePosts.length === 0) {
    return <span hidden data-empty-compact-section />;
  }

  return (
    <>
      <style jsx global>{`
        /* Restore neon glow effect for the post anchor on return from detail */
        .post-anchor.restore-glow { --restore-ms: 1500ms; }
        .post-anchor { position: relative; }
        .post-anchor.restore-glow::after,
        .post-anchor.restore-glow::before { content: ""; position: absolute; inset: 0; border-radius: 12px; pointer-events: none; }
        .post-anchor.restore-glow::before { background: #000; opacity: 0; z-index: 2; animation: restore-dim var(--restore-ms) ease-out forwards; }
        .post-anchor.restore-glow::after {
          z-index: 3; padding: 2px; border-radius: 14px;
          background: conic-gradient(from 0turn, #ff0066, #ff8a00, #ffdc00, #00e676, #00b0ff, #8e24aa, #ff0066);
          -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
          -webkit-mask-composite: xor;
          mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
          mask-composite: exclude;
          filter: saturate(1.6) brightness(1.2) blur(0.2px);
          box-shadow: 0 0 18px rgba(255,255,255,0.18);
          will-change: filter, opacity;
          animation: hue-spin var(--restore-ms) linear forwards,
                     ring-fade var(--restore-ms) ease-out forwards;
        }
        @keyframes hue-spin { from { filter: hue-rotate(0deg); } to { filter: hue-rotate(360deg); } }
        @keyframes ring-fade { from { opacity: 1; } to { opacity: 0; } }
        @keyframes restore-dim { 0% { opacity: 0; } 10% { opacity: .32; } 30% { opacity: .18; } 55% { opacity: .26; } 100% { opacity: 0; } }
        @media (prefers-reduced-motion: reduce) { .post-anchor.restore-glow::after, .post-anchor.restore-glow::before { animation: none !important; opacity: 0 !important; } }
      `}</style>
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
                <div data-page-sentinel={pageNum} aria-hidden="true" className={compact ? "absolute inset-x-0 top-0" : undefined} style={{ display: 'block', height: 1 }} />
              ) : null;
            })()}
            {!compact && post.home?.initial && <span className="block px-3 pt-1 text-xs font-medium text-muted-foreground">초기 반응</span>}
            <PostCard
              postId={post.id}
              layout={layout}
              compact={compact}
              usePostReader={usePostReader}
              page={postIdToPageNumRef.current.get(post.id) || initialPage}
              storageKeyPrefix={storageKeyPrefix}
              sectionKey={sectionKey}
              isNew={index >= initialPosts.length}
              isPriority={index < 10}
              isRead={readPostIds.has(post.id)}
            />
          </div>
        ))}
        {enablePaging && <div ref={loaderRef} aria-label="infinite-loader" className="col-span-full h-1" />}
        {isFetching && hasMore && (
          <div className="text-center text-muted-foreground py-4 col-span-full">불러오는 중...</div>
        )}
        {pagingNotice}
      </div>
    </>
  );
}
