// User Timing stays local. Measurements omit post IDs, URLs and article text.
type Source = "network" | "prefetch" | "memory";
type Tap = { visit: string; postId: string; start: number; source: Source; recorded: Set<string> };
let current: Tap | undefined;

function measure(name: string, start: number, end: number, detail: Record<string, unknown>) {
  try {
    window.performance.measure(`mobom:reader:${name}`, { start, end, detail: { ...detail, width: window.innerWidth } });
  } catch { /* Optional metrics must never affect reading. */ }
}

function abandonHiddenTap() {
  current = undefined;
}

export function startReaderTiming(postId: string, href: string, clickedAt: number) {
  const visit = new URLSearchParams(href.split("?")[1]).get("visit");
  if (!visit || document.visibilityState !== "visible") return;
  const now = performance.now();
  const start = clickedAt > 0 && clickedAt <= now ? clickedAt : now;
  current = { visit, postId, start, source: "network", recorded: new Set() };
  document.addEventListener("visibilitychange", abandonHiddenTap, { once: true });
  measure("tap", start, start, {});
}

export function noteReaderSource(postId: string, source: Source) {
  if (current?.postId === postId) current.source = source;
}

function bytes(url: string, since: number) {
  if (!url || !window.performance?.getEntriesByName) return null;
  const entries = window.performance.getEntriesByName(url, "resource") as PerformanceResourceTiming[];
  const resource = entries.at(-1);
  // Missing Resource Timing / cross-origin restrictions are unknown, not a cache hit.
  if (!resource || resource.startTime < since || !resource.responseStart) return null;
  return resource.transferSize;
}

export function recordReaderJson(url: string, prefetch: boolean, start: number, received: number, parsed: number) {
  if (typeof window === "undefined" || !window.performance) return;
  measure("json-fetch", start, received, { prefetch, transferBytes: bytes(url, start) });
  measure("json-parse", received, parsed, { prefetch });
}

export function endFailedReaderTiming(visit: string | null, reason: "missing" | "error") {
  if (!current || current.visit !== visit) return;
  measure(reason, current.start, performance.now(), { source: current.source });
  current = undefined;
}

export function observeReaderContent(
  visit: string | null, text: HTMLElement | null, image: HTMLImageElement | null,
) {
  if (!current || current.visit !== visit || typeof IntersectionObserver === "undefined") return;
  const tap = current;
  let disposed = false;
  let decoded = false;
  const visible = new Set<Element>();
  const first = new Map<Element, boolean>();

  // A rendered article can start with many photos. Keep text reached by scrolling
  // separate from text already in view, and never count a placeholder as a photo.
  function afterPaint(element: Element) {
    if (element === image && !decoded) return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const kind = element === image ? "first-image" : "text";
      if (disposed || current !== tap || !visible.has(element) || tap.recorded.has(kind)) return;
      if (document.visibilityState !== "visible" || !element.isConnected) return;
      tap.recorded.add(kind);
      observer.unobserve(element);
      const detail = { source: tap.source, initiallyVisible: first.get(element) };
      if (image && element === image) {
        measure("first-image", tap.start, performance.now(), {
          ...detail, transferBytes: bytes(image.currentSrc, tap.start),
        });
      } else {
        measure("text", tap.start, performance.now(), detail);
      }
    }));
  }

  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!first.has(target)) first.set(target, isIntersecting);
      if (isIntersecting) {
        visible.add(target);
        afterPaint(target);
      } else visible.delete(target);
    }
  });
  if (text) observer.observe(text);
  if (image) {
    observer.observe(image);
    void image.decode?.().then(() => {
      if (disposed) return;
      decoded = true;
      if (visible.has(image)) afterPaint(image);
    }, () => {
      if (!disposed && current === tap) measure("image-error", tap.start, performance.now(), { source: tap.source });
    });
  }

  return () => {
    disposed = true;
    observer.disconnect();
  };
}
