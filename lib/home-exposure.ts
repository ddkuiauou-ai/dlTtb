import type { Post } from "./types";

const observed = new WeakMap<HTMLElement, string>();

// React 19 ref cleanup keeps this local to the mounted card. No beacon or user ID.
export function observeHomeCard(node: HTMLElement | null, home: Post["home"]) {
  if (!home || !node || observed.get(node) === home.version || typeof IntersectionObserver === "undefined") return;
  let seen = false;
  const observer = new IntersectionObserver(entries => {
    if (seen || document.visibilityState !== "visible" || !node.isConnected) return;
    if (!entries.some(entry => entry.isIntersecting && entry.intersectionRatio >= 0.5)) return;
    const now = performance.now();
    const wall = performance.timeOrigin + now;
    const { section, initial, windowEnd, computedAt, version, preview, firstGrowthAt } = home;
    seen = true;
    observed.set(node, version);
    stop();
    try {
      performance.mark("mobom:home:visible", { startTime: now, detail: {
        section, slot: home.slot, initial, version, preview, width: window.innerWidth,
        windowToCalculationMs: computedAt - windowEnd,
        calculationToViewportMs: wall >= computedAt ? wall - computedAt : null,
        growthToViewportMs: firstGrowthAt && wall >= firstGrowthAt ? wall - firstGrowthAt : null,
      } });
    } catch { /* The feed is functional even without User Timing. */ }
  }, { threshold: 0.5 });

  function resume() {
    if (seen || !node) return;
    observer.disconnect();
    if (document.visibilityState === "visible") observer.observe(node);
  }
  function stop() {
    seen = true;
    observer.disconnect();
    document.removeEventListener("visibilitychange", resume);
  }
  document.addEventListener("visibilitychange", resume);
  resume();
  return stop;
}
