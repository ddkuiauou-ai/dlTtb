/** Window virtualizers use document coordinates; row transforms use local coordinates. */
export function feedDocumentOffset(viewportTop: number, scrollY: number): number {
  const offset = viewportTop + scrollY;
  return Number.isFinite(offset) ? Math.max(0, offset) : 0;
}

export type FeedViewportAnchor = { id: string; top: number };

/** A soft refresh can repeat a retained post in a newly selected upper section. */
export function findFeedAnchorElement(root: HTMLElement | null, id: string): HTMLElement | null {
  if (!root) return null;
  for (const element of root.querySelectorAll<HTMLElement>('.post-anchor[id]')) {
    if (element.id === id) return element;
  }
  return null;
}

export function feedStickyHeaders() {
  return document.querySelectorAll<HTMLElement>('header.sticky, [data-sticky="top"], [data-slot="app-header"]');
}

export function readFeedViewportAnchor(root: HTMLElement, headers = feedStickyHeaders()): FeedViewportAnchor | null {
  if (window.scrollY <= 0.5) return null;
  const viewportBottom = window.innerHeight;
  const bounds = root.getBoundingClientRect();
  if (bounds.top >= viewportBottom || bounds.bottom <= 0) return null;

  let topEdge = 0;
  for (const header of headers) {
    const rect = header.getBoundingClientRect();
    if (rect.top <= 0 && rect.bottom > 0) topEdge = Math.max(topEdge, rect.bottom);
  }
  let closest: FeedViewportAnchor | null = null;
  let distance = Infinity;
  // Rows (including pinned rows) are in index order. Grid cells stretch to
  // the same bottom edge, so skip the offscreen buffer by binary search.
  const cards = root.getElementsByClassName('post-anchor');
  let first = 0;
  let end = cards.length;
  while (end - first > 4) {
    const mid = (first + end) >>> 1;
    if (cards[mid].getBoundingClientRect().bottom <= topEdge) first = mid + 1;
    else end = mid;
  }
  // Compare the clipped row with the next, keeping the first card on ties.
  for (let i = first; i < cards.length; i++) {
    const element = cards[i];
    if (!element.id) continue;
    const rect = element.getBoundingClientRect();
    if (rect.top >= viewportBottom) break;
    if (rect.bottom <= topEdge) continue;
    const nextDistance = Math.abs(rect.top - topEdge);
    if (nextDistance < distance) {
      distance = nextDistance;
      closest = { id: element.id, top: rect.top };
    }
    if (rect.top >= topEdge) break;
  }
  return closest;
}

/** Correct the remaining viewport offset and return the measured delta. */
export function correctFeedViewportAnchor(root: HTMLElement, anchor: FeedViewportAnchor): number | null {
  const element = findFeedAnchorElement(root, anchor.id);
  if (!element) return null;
  const delta = element.getBoundingClientRect().top - anchor.top;
  if (Math.abs(delta) > 0.5) window.scrollBy({ top: delta, behavior: 'auto' });
  return delta;
}
