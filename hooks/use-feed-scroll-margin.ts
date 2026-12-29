"use client";

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import {
  correctFeedViewportAnchor,
  feedDocumentOffset,
  feedStickyHeaders,
  readFeedViewportAnchor,
} from '@/lib/virtual-feed-geometry';
import type { FeedViewportAnchor } from '@/lib/virtual-feed-geometry';

/** Observe preceding layout as well as the feed: a feed can move without resizing. */
export function useFeedScrollMargin(
  rootRef: MutableRefObject<HTMLDivElement | null>,
  mode: number | 'auto',
  restoringRef: MutableRefObject<boolean>,
  layoutAnchoringRef: MutableRefObject<boolean>,
  pendingScrollRef: MutableRefObject<(() => void) | null>,
) {
  const [position, setPosition] = useState({ margin: typeof mode === 'number' ? mode : 0, ready: false });
  const positionRef = useRef(position);
  const anchorRef = useRef<FeedViewportAnchor | null>(null);
  const userIntentRef = useRef(0);
  const headersRef = useRef<ReturnType<typeof feedStickyHeaders> | null>(null);

  const captureAnchor = useCallback(() => {
    if (!restoringRef.current && !layoutAnchoringRef.current && rootRef.current) {
      anchorRef.current = readFeedViewportAnchor(rootRef.current, headersRef.current ??= feedStickyHeaders());
    }
  }, [layoutAnchoringRef, restoringRef, rootRef]);

  useLayoutEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    const root: HTMLDivElement = element;
    let alive = true;
    let measureFrame = 0;
    let anchorFrame = 0;
    const observer = new ResizeObserver(scheduleMeasure);
    const mutation = new MutationObserver(records => {
      // An upper section can replace the sticky header. Only rediscover the
      // nodes when the layout changes, not on every wheel frame.
      headersRef.current = null;
      // Only changes to an ancestor's children can replace a watched sibling.
      if (records.some(record => record.type === 'childList' && record.target.contains(root))) {
        observeLayout();
      }
      scheduleMeasure();
    });

    const scheduleAnchor = () => {
      if (anchorFrame) return;
      anchorFrame = requestAnimationFrame(() => {
        anchorFrame = 0;
        captureAnchor();
      });
    };

    const measure = () => {
      measureFrame = 0;
      if (!alive) return;
      // A scroll capture runs on the next frame. Do not consume its stale
      // anchor when a same-frame layout change follows a return to the top.
      if (window.scrollY <= 0.5) anchorRef.current = null;
      const margin = typeof mode === 'number'
        ? mode
        : feedDocumentOffset(root.getBoundingClientRect().top, window.scrollY);
      const previous = positionRef.current;
      if (!previous.ready || Math.abs(margin - previous.margin) > 0.5) {
        if (previous.ready && anchorRef.current && !restoringRef.current && !layoutAnchoringRef.current) {
          correctFeedViewportAnchor(root, anchorRef.current);
        }
        const next = { margin, ready: true };
        positionRef.current = next;
        setPosition(next);
      }
      scheduleAnchor();
    };

    function scheduleMeasure() {
      if (!alive || measureFrame) return;
      measureFrame = requestAnimationFrame(measure);
    }

    function observeLayout() {
      observer.disconnect();
      mutation.disconnect();
      observer.observe(root);
      for (let element: Element | null = root; element?.parentElement; element = element.parentElement) {
        const parent = element.parentElement;
        observer.observe(parent);
        mutation.observe(parent, { childList: true });
        for (let sibling = element.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
          observer.observe(sibling);
          mutation.observe(sibling, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
        }
        if (parent === document.body) break;
      }
    }

    const onLoad = (event: Event) => {
      // Row media cannot move the feed's start. ResizeObserver tracks size changes.
      if (event.target instanceof Node && root.contains(event.target)) return;
      scheduleMeasure();
    };

    const onUserIntent = (event: Event) => {
      if (event instanceof KeyboardEvent && !['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) return;
      // A layout control can be pressed while a column change is still being
      // measured. Preserve the same anchor across both layout changes. Wheel,
      // touch and scroll keys must still be able to cancel the correction.
      if (layoutAnchoringRef.current && (event.type === 'pointerdown' || event.type === 'mousedown') &&
          event instanceof MouseEvent && event.button === 0 && event.target instanceof Element &&
          event.target.closest('button')) return;
      userIntentRef.current += 1;
      pendingScrollRef.current?.();
    };
    observeLayout();
    measure();
    window.addEventListener('scroll', scheduleAnchor, { passive: true });
    window.addEventListener('resize', scheduleMeasure, { passive: true });
    window.addEventListener('wheel', onUserIntent, { passive: true });
    window.addEventListener('touchstart', onUserIntent, { passive: true });
    window.addEventListener('pointerdown', onUserIntent, { passive: true, capture: true });
    window.addEventListener('mousedown', onUserIntent, { passive: true, capture: true });
    window.addEventListener('keydown', onUserIntent);
    document.addEventListener('load', onLoad, true);
    document.fonts?.addEventListener('loadingdone', scheduleMeasure);
    return () => {
      alive = false;
      headersRef.current = null;
      observer.disconnect();
      mutation.disconnect();
      if (measureFrame) cancelAnimationFrame(measureFrame);
      if (anchorFrame) cancelAnimationFrame(anchorFrame);
      window.removeEventListener('scroll', scheduleAnchor);
      window.removeEventListener('resize', scheduleMeasure);
      window.removeEventListener('wheel', onUserIntent);
      window.removeEventListener('touchstart', onUserIntent);
      window.removeEventListener('pointerdown', onUserIntent, true);
      window.removeEventListener('mousedown', onUserIntent, true);
      window.removeEventListener('keydown', onUserIntent);
      document.removeEventListener('load', onLoad, true);
      document.fonts?.removeEventListener('loadingdone', scheduleMeasure);
    };
  }, [captureAnchor, layoutAnchoringRef, mode, pendingScrollRef, restoringRef, rootRef]);

  return { ...position, anchorRef, userIntentRef, captureAnchor };
}
