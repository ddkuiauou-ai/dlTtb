"use client";
import * as React from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { MessageCircle, ThumbsUp, Clock, Eye } from "lucide-react";
import { Show, useAuth } from "@clerk/react";
import { Portal as TooltipPortal } from "@radix-ui/react-tooltip";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  HoverCard,
  HoverCardTrigger,
  HoverCardContent,
} from "@/components/animate-ui/radix/hover-card";
import { PostHoverCard } from "./post-hover-card";
import { RelatedIssuePosts } from "./related-issue-posts";
import { useIsMobile } from "./ui/use-mobile";
import { BrandIcon } from "./brand-icon";
import { RotatingText } from "@/components/animate-ui/text/rotating";
import { cn } from "@/lib/utils";
import { getCommunityName } from "@/lib/community-sites";
import { beginHomeReaderVisit, getHomeReaderHref, getHomeReaderHttpUrl, getHomeReaderImageUrl } from "@/lib/home-reader";
import { planListThumbnail } from "@/lib/list-thumbnail";
import { cachedFeedPreview, canDrawFeedPreview, deferredPreviewMode, drawFeedPreview, prepaintMode, PreviewImageLoadError, PreviewRequiresHover, startFeedPreview, type PreviewMode } from "@/lib/feed-image-preview";
import { canPrefetchFeedMedia, prefetchHomeReader, startHomeReaderNavigation } from "@/lib/home-reader-data";
import { startReaderTiming } from "@/lib/home-reader-timing";
import { markNavigateToPost } from "@/lib/restore-session";
import { markPostAsRead } from "@/lib/read-marker";
import {
  markPreviewActive,
  markPreviewInactive,
} from "@/lib/preview-activation-store";

import { useModal } from "@/context/modal-context";
import { usePostList } from "@/context/post-list-context";
import { useCommunityShortName } from "@/context/community-display-names";
import { rememberIssueVisit, usePreferOriginal, usePublishedIssue } from "@/context/home-post-links";
import { issueHref } from "@/lib/discovery/edition";
import { discoveryCategories } from "@/lib/discovery/categories";
import type { Post } from "@/lib/types";

// Compact time for list layout (ko-KR locale strings like "2025년 8월 24일 오후 06:52")
function formatPostTime(s: string): { display: string, full: string } {
  if (!s) return { display: s, full: s };
  const m = s.match(/(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일\s*(오전|오후)\s*(\d{1,2}):(\d{2})/);
  if (!m) return { display: s, full: s };
  const [, yStr, moStr, dStr, ampm, hStr, min] = m;
  const Y = parseInt(yStr, 10), M = parseInt(moStr, 10), D = parseInt(dStr, 10);
  let h = parseInt(hStr, 10);
  // convert to 24h
  if (ampm === "오전") { if (h === 12) h = 0; }
  else { if (h < 12) h += 12; }
  const hh = String(h).padStart(2, "0");

  const now = new Date();
  const sameDay = (now.getFullYear() === Y && (now.getMonth() + 1) === M && now.getDate() === D);

  if (sameDay) {
    const time = `${hh}:${min}`;
    return { display: time, full: time };
  }

  if (now.getFullYear() === Y) {
    const full = `${M}/${D} ${hh}:${min}`;
    const display = `${M}/${D}`;
    return { display, full };
  }

  const YY = String(Y).slice(-2);
  const full = `${YY}/${M}/${D} ${hh}:${min}`;
  const display = `${YY}/${M}/${D}`;
  return { display, full };
}

function compactKoTime(s: string): string {
  if (!s) return s;
  const m = s.match(/(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일\s*(오전|오후)\s*(\d{1,2}):(\d{2})/);
  if (!m) return s; // fallback if format unexpected
  const [, yStr, moStr, dStr, ampm, hStr, min] = m;
  const Y = parseInt(yStr, 10), M = parseInt(moStr, 10), D = parseInt(dStr, 10);
  let h = parseInt(hStr, 10);
  // convert to 24h
  if (ampm === "오전") { if (h === 12) h = 0; }
  else { if (h < 12) h += 12; }
  const hh = String(h).padStart(2, "0");
  // if same day, show HH:MM only
  const now = new Date();
  const sameDay = (now.getFullYear() === Y && (now.getMonth() + 1) === M && now.getDate() === D);
  if (sameDay) return `${hh}:${min}`;
  // within current year -> "M/D HH:MM"
  if (now.getFullYear() === Y) return `${M}/${D} ${hh}:${min}`;
  // else "YY/M/D HH:MM"
  const YY = String(Y).slice(-2);
  return `${YY}/${M}/${D} ${hh}:${min}`;
}

function formatViewCount(n: number): string {
  if (n === undefined || n === null) return '0';
  if (n < 10000) {
    return n.toLocaleString();
  }
  if (n < 100000) {
    return `${(n / 10000).toFixed(1).replace('.0', '')}만`;
  }
  return `${Math.floor(n / 10000)}만`;
}

function getVisualLength(s: string): number {
  let len = 0;
  for (let i = 0; i < s.length; i++) {
    // Characters outside the ASCII range are treated as wide characters
    if (s.charCodeAt(i) > 127) {
      len += 2;
    } else {
      len += 1;
    }
  }
  return len;
}

// Split long titles into rotating segments so we can keep a single-line layout
function toRotatingSegments(title: string, maxChars: number): string[] {
  const t = (title || "").trim();
  if (!t) return [];

  // Prefer splitting by common separators first
  const seps = [" - ", " | ", ": ", " · ", " — ", " • "];
  for (const sep of seps) {
    if (t.includes(sep)) {
      const parts = t.split(sep).map(s => s.trim()).filter(Boolean);
      // Merge small neighboring parts so each is under maxChars
      const merged: string[] = [];
      let buf = "";
      for (const p of parts) {
        if (!buf) { buf = p; continue; }
        if (getVisualLength(buf + sep + p) <= maxChars) {
          buf = buf + sep + p;
        } else {
          merged.push(buf);
          buf = p;
        }
      }
      if (buf) merged.push(buf);
      return merged.length > 1 ? merged : [t];
    }
  }

  // Fallback: chunk by words to approximate width (no DOM measuring)
  const words = t.split(/\s+/);
  const chunks: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!cur) { cur = w; continue; }
    if (getVisualLength(cur + " " + w) <= maxChars) {
      cur = cur + " " + w;
    } else {
      chunks.push(cur);
      cur = w;
    }
  }
  if (cur) chunks.push(cur);
  return chunks.length > 1 ? chunks : [t];
}

function useTitleSegments(title: string, isMobile: boolean) {
  // Conservative limits so one line fits across typical list/grid widths
  const maxChars = isMobile ? 30 : 44; // tweak as needed
  return toRotatingSegments(title, maxChars);
}

function TitleRotator({ title, className }: { title: string; className?: string }) {
  const isMobile = useIsMobile();
  const segments = useTitleSegments(title, isMobile);
  const innerClass = `${className ?? ''} whitespace-nowrap leading-[1.2]`;
  const segmentsKey = React.useMemo(() => segments.join("\u0001"), [segments]);
  const segmentsLength = segments.length;

  // Hooks must be called unconditionally in the same order.
  // 준비/로테이션 관련 훅은 항상 선언하고, 내부에서 조건으로 동작을 가드한다.
  const containerRef = React.useRef<HTMLSpanElement | null>(null);
  const measureRef = React.useRef<HTMLSpanElement | null>(null);
  const [fits, setFits] = React.useState<boolean | null>(null);
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    if (segmentsLength <= 1) return; // 단일 세그먼트면 타이머 불필요
    const t = setTimeout(() => setReady(true), Math.floor(Math.random() * 1200));
    return () => clearTimeout(t);
  }, [segmentsLength]);

  // 실제 컨테이너 폭에서 원제목이 한 줄로 들어가는지 측정
  React.useEffect(() => {
    const c = containerRef.current;
    const m = measureRef.current;
    if (!c || !m) return;

    let raf = 0;
    const compute = () => {
      try {
        // scrollWidth는 실제 내용 폭, clientWidth는 가용 폭
        const ok = m.scrollWidth <= c.clientWidth + 0.5; // 여유 버퍼
        setFits((prev) => (prev === ok ? prev : ok));
      } catch { }
    };
    const onResize = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(compute);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(c);
    compute();
    return () => { if (raf) cancelAnimationFrame(raf); ro.disconnect(); };
  }, [title, segmentsKey]);

  const segDurations = React.useMemo(() => {
    const perChar = isMobile ? 120 : 100; // ms per non-space char
    const min = 2000;
    const max = 8000;
    return segments.map((s) => {
      const len = Math.max(4, s.replace(/\s+/g, "").length);
      const d = len * perChar;
      return Math.min(max, Math.max(min, Math.round(d)));
    });
  }, [segments, isMobile]);
  const segDurationsKey = React.useMemo(() => segDurations.join(','), [segDurations]);

  const [idx, setIdx] = React.useState(0);
  const [tickKey, setTickKey] = React.useState(0);
  const transitionMs = 320;

  React.useEffect(() => {
    if (!ready || segments.length <= 1) return;
    let i = idx;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const loop = () => {
      const dwell = segDurations[i % segDurations.length] || 2000;
      timer = setTimeout(() => {
        if (cancelled) return;
        i = (i + 1) % segments.length;
        setIdx(i);
        setTickKey((k) => k + 1);
        loop();
      }, dwell + transitionMs);
    };

    loop();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, segmentsKey, segDurationsKey]);

  // 컨테이너 래퍼: 실제 폭 측정용 + 회전/정적 컨텐츠 담는 그릇
  // 높이를 고정해 레이아웃 점프 방지
  return (
    <span ref={containerRef} className="inline-block overflow-hidden h-[1.4em] align-middle w-full">
      {/* 측정 전용: 화면에 보이지 않지만 동일 스타일로 폭 계산 */}
      <span ref={measureRef} className={`pointer-events-none absolute -z-10 opacity-0 ${innerClass}`} aria-hidden>
        {title}
      </span>

      {/* 회전 여부 결정: fits 가 true이면 전체 제목을 고정으로 출력 */}
      {(segments.length <= 1 || fits) ? (
        <span className={innerClass}>{title}</span>
      ) : !ready ? (
        <span className={innerClass}>{segments[0]}</span>
      ) : (
        <RotatingText
          key={tickKey}
          containerClassName="overflow-hidden h-[1.4em]"
          className={innerClass}
          duration={segDurations[idx] || 2000}
          text={[segments[idx], segments[(idx + 1) % segments.length]]}
        />
      )}
    </span>
  );
}

function usePrefersReducedMotion(): boolean {
  const [prefers, setPrefers] = React.useState(false);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setPrefers(mq.matches);

    update();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", update);
      return () => mq.removeEventListener("change", update);
    }

    mq.addListener(update);
    return () => mq.removeListener(update);
  }, []);

  return prefers;
}

type PreviewActivationReason = "hover" | "focus" | "touch" | "hovercard";

const activatedHoverPreviewIds = new Set<string>();

function usePreviewActivationTracker(postId: string) {
  const activeReasonsRef = React.useRef<Set<PreviewActivationReason>>(new Set());
  const isActiveRef = React.useRef(false);

  const updateGlobalState = React.useCallback(() => {
    const nextActive = activeReasonsRef.current.size > 0;
    if (isActiveRef.current === nextActive) return;
    isActiveRef.current = nextActive;
    if (nextActive) {
      markPreviewActive(postId);
    } else {
      markPreviewInactive(postId);
    }
  }, [postId]);

  const setReasonActive = React.useCallback(
    (reason: PreviewActivationReason, active: boolean) => {
      const reasons = activeReasonsRef.current;
      if (active) {
        if (!reasons.has(reason)) {
          reasons.add(reason);
          updateGlobalState();
        }
        return;
      }
      if (reasons.delete(reason)) {
        updateGlobalState();
      }
    },
    [updateGlobalState],
  );

  React.useEffect(() => {
    const reasons = activeReasonsRef.current;
    return () => {
      reasons.clear();
      if (isActiveRef.current) {
        isActiveRef.current = false;
        markPreviewInactive(postId);
      }
    };
  }, [postId]);

  return { setReasonActive } as const;
}

interface InlinePreviewMediaProps {
  post: Post;
  priority?: boolean;
  sizes: string;
  className?: string;
  mediaClassName?: string;
  onActivationChange?: (reason: PreviewActivationReason, active: boolean) => void;
}

function canPlayInline(post: Post) {
  return post.hoverPlayerKind === "mp4" && !post.hasYouTube && !post.hasX && Boolean(post.hoverPlayerUrl);
}

const InlinePreviewMedia = React.forwardRef<HTMLDivElement, InlinePreviewMediaProps>(
  ({
    post,
    priority = false,
    sizes,
    className,
    mediaClassName,
    onActivationChange,
  }, forwardedRef) => {
    const containerRef = React.useRef<HTMLDivElement | null>(null);
    const iframeRef = React.useRef<HTMLIFrameElement | null>(null);
    const warmupLinksRef = React.useRef<HTMLLinkElement[]>([]);
    const prefersReducedMotion = usePrefersReducedMotion();
    const initialActivated = React.useMemo(
      () => activatedHoverPreviewIds.has(post.id),
      [post.id]
    );
    const [prefetched, setPrefetched] = React.useState(initialActivated);
    const [hasActivated, setHasActivated] = React.useState(initialActivated);
    const [isVisible, setIsVisible] = React.useState(false);
    const [iframeLoaded, setIframeLoaded] = React.useState(false);
    const pendingCommandRef = React.useRef<"play" | "pause" | null>(null);
    const lastPostedCommandRef = React.useRef<"play" | "pause" | null>(null);

    const enablePreview = canPlayInline(post);

    const setRefs = React.useCallback(
      (node: HTMLDivElement | null) => {
        containerRef.current = node;
        if (typeof forwardedRef === "function") {
          forwardedRef(node);
        } else if (forwardedRef) {
          (forwardedRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
        }
      },
      [forwardedRef]
    );

    const postCommandToIframe = React.useCallback(
      (command: "play" | "pause") => {
        if (typeof window === "undefined") return;
        const iframeNode = iframeRef.current;
        if (!iframeNode) return;
        try {
          iframeNode.contentWindow?.postMessage({ type: command }, window.location.origin);
        } catch {
          // Swallow cross-origin or detached frame errors
        }
      },
      []
    );

    const notifyActivation = React.useCallback(
      (reason: PreviewActivationReason, active: boolean) => {
        onActivationChange?.(reason, active);
      },
      [onActivationChange],
    );

    const activate = React.useCallback(
      (reason: PreviewActivationReason) => {
        if (!enablePreview) return;
        setPrefetched(true);
        setIsVisible(true);
        notifyActivation(reason, true);
      },
      [enablePreview, notifyActivation],
    );

    const deactivate = React.useCallback(
      (reason: PreviewActivationReason) => {
        notifyActivation(reason, false);
      },
      [notifyActivation],
    );

    const handleMouseEnter = React.useCallback(() => {
      activate("hover");
    }, [activate]);

    const handleMouseLeave = React.useCallback(() => {
      deactivate("hover");
    }, [deactivate]);

    const handleFocus = React.useCallback(() => {
      activate("focus");
    }, [activate]);

    const handleBlur = React.useCallback(() => {
      deactivate("focus");
    }, [deactivate]);

    const handleTouchStart = React.useCallback(() => {
      activate("touch");
    }, [activate]);

    const handleTouchEnd = React.useCallback(() => {
      deactivate("touch");
    }, [deactivate]);

    const handleTouchCancel = React.useCallback(() => {
      deactivate("touch");
    }, [deactivate]);

    React.useEffect(() => {
      const activated = activatedHoverPreviewIds.has(post.id);
      setPrefetched(activated);
      setHasActivated(activated);
      setIsVisible(false);
      setIframeLoaded(false);
      pendingCommandRef.current = null;
      lastPostedCommandRef.current = null;
    }, [post.id]);

    React.useEffect(() => {
      if (!enablePreview) {
        setPrefetched(false);
        setIsVisible(false);
        setHasActivated(false);
        activatedHoverPreviewIds.delete(post.id);
        pendingCommandRef.current = null;
        lastPostedCommandRef.current = null;
        notifyActivation("hover", false);
        notifyActivation("focus", false);
        notifyActivation("touch", false);
        return;
      }

      const node = containerRef.current;
      if (!node) return;
      if (typeof window === "undefined") {
        setPrefetched(true);
        setIsVisible(true);
        return;
      }

      if (!("IntersectionObserver" in window)) {
        setPrefetched(true);
        setIsVisible(true);
        return;
      }

      const prefetchObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              setPrefetched(true);
              break;
            }
          }
        },
        { rootMargin: "50% 0px 50% 0px" }
      );

      const visibilityObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            setIsVisible(entry.isIntersecting);
          }
        },
        { rootMargin: "5% 0px 5% 0px", threshold: 0.25 }
      );

      prefetchObserver.observe(node);
      visibilityObserver.observe(node);

      return () => {
        prefetchObserver.disconnect();
        visibilityObserver.disconnect();
      };
    }, [enablePreview, notifyActivation, post.id]);

    React.useEffect(() => {
      if (!enablePreview) return;
      if (!prefetched) return;
      if (hasActivated) return;
      setHasActivated(true);
      activatedHoverPreviewIds.add(post.id);
    }, [enablePreview, prefetched, hasActivated, post.id]);

    React.useEffect(() => {
      if (!prefetched) return;
      if (!post.hoverPlayerUrl) return;
      if (typeof document === "undefined") return;
      if (warmupLinksRef.current.length > 0) return;

      const links: HTMLLinkElement[] = [];

      try {
        const targetUrl = new URL(post.hoverPlayerUrl);
        const origin = targetUrl.origin;

        const preconnect = document.createElement("link");
        preconnect.rel = "preconnect";
        preconnect.href = origin;
        preconnect.crossOrigin = "anonymous";
        document.head.appendChild(preconnect);
        links.push(preconnect);

        const dnsPrefetch = document.createElement("link");
        dnsPrefetch.rel = "dns-prefetch";
        dnsPrefetch.href = origin;
        document.head.appendChild(dnsPrefetch);
        links.push(dnsPrefetch);

      } catch {
        // ignore URL parsing issues
      }

      const prefetch = document.createElement("link");
      prefetch.rel = "prefetch";
      prefetch.href = post.hoverPlayerUrl;
      prefetch.as = "document";
      prefetch.crossOrigin = "anonymous";
      document.head.appendChild(prefetch);
      links.push(prefetch);

      warmupLinksRef.current = links;

      return () => {
        for (const link of links) {
          link.remove();
        }
        warmupLinksRef.current = [];
      };
    }, [prefetched, post.hoverPlayerUrl]);

    React.useEffect(() => {
      return () => {
        if (warmupLinksRef.current.length > 0) {
          for (const link of warmupLinksRef.current) {
            link.remove();
          }
          warmupLinksRef.current = [];
        }
      };
    }, []);

    const handleIframeLoad = React.useCallback(() => {
      setIframeLoaded(true);
      const command = pendingCommandRef.current;
      if (!command) return;
      postCommandToIframe(command);
      lastPostedCommandRef.current = command;
    }, [postCommandToIframe]);

    React.useEffect(() => {
      if (!enablePreview) return;
      if (!hasActivated) return;

      const desiredCommand: "play" | "pause" =
        !prefersReducedMotion && isVisible ? "play" : "pause";

      if (pendingCommandRef.current !== desiredCommand) {
        pendingCommandRef.current = desiredCommand;
      }

      if (!iframeLoaded) return;
      if (lastPostedCommandRef.current === desiredCommand) return;

      postCommandToIframe(desiredCommand);
      lastPostedCommandRef.current = desiredCommand;
    }, [
      enablePreview,
      hasActivated,
      iframeLoaded,
      isVisible,
      postCommandToIframe,
      prefersReducedMotion,
    ]);

    const iframeSrc = React.useMemo(() => {
      if (!post.hoverPlayerUrl) return undefined;
      return `/embed/video.html?src=${encodeURIComponent(post.hoverPlayerUrl)}`;
    }, [post.hoverPlayerUrl]);

    const showIframe = enablePreview && hasActivated && Boolean(iframeSrc);
    const videoIsViewable = showIframe && !prefersReducedMotion && isVisible;
    const showThumbnail = !showIframe || !iframeLoaded || !videoIsViewable;

    const baseMediaClasses = cn(
      "absolute inset-0 w-full h-full object-cover",
      mediaClassName
    );
    return (
      <div
        ref={setRefs}
        className={cn("relative", className)}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchCancel}
      >
        <Image
          src={post.thumbnail || "/placeholder.svg"}
          alt=""
          fill
          sizes={sizes}
          className={cn(
            baseMediaClasses,
            "post-thumbnail",
            showThumbnail ? "opacity-100" : "opacity-0 pointer-events-none"
          )}
          preload={priority}
          referrerPolicy="no-referrer"
        />
        {showIframe && iframeSrc ? (
          <iframe
            ref={iframeRef}
            src={iframeSrc}
            loading="lazy"
            referrerPolicy="no-referrer"
            className={cn(
              baseMediaClasses,
              "transition-opacity duration-200",
              videoIsViewable ? "opacity-100" : "opacity-0",
              !videoIsViewable && "pointer-events-none",
            )}
            style={{ border: 0 }}
            allow="autoplay; encrypted-media; picture-in-picture"
            onLoad={handleIframeLoad}
            title={post.title}
            aria-hidden={!videoIsViewable}
          />
        ) : null}
      </div>
    );
  }
);

InlinePreviewMedia.displayName = "InlinePreviewMedia";

const postTimeListeners = new Set<() => void>();
let postTimeInterval: number | undefined;

function subscribeToPostTime(listener: () => void) {
  postTimeListeners.add(listener);
  postTimeInterval ??= window.setInterval(() => {
    for (const notify of postTimeListeners) notify();
  }, 60_000);

  return () => {
    postTimeListeners.delete(listener);
    if (postTimeListeners.size === 0) {
      window.clearInterval(postTimeInterval);
      postTimeInterval = undefined;
    }
  };
}

function CompactPostTime({ timestamp, timeInfo }: {
  timestamp: string;
  timeInfo: ReturnType<typeof formatPostTime>;
}) {
  const currentMinute = React.useSyncExternalStore(
    subscribeToPostTime,
    () => Math.floor(Date.now() / 60_000),
    () => null,
  );
  const minutesAgo = currentMinute === null
    ? Number.NaN
    : currentMinute - Math.floor(Date.parse(timestamp) / 60_000);
  let label = timeInfo.display || timestamp?.slice(0, 10);

  if (minutesAgo >= 0 && minutesAgo < 1_440) {
    if (minutesAgo === 0) label = "방금 전";
    else if (minutesAgo < 60) label = `${minutesAgo}분 전`;
    else label = `${Math.floor(minutesAgo / 60)}시간 전`;
  }

  if (!label) return null;

  return (
    <>
      <span aria-hidden="true">·</span>
      <time className="min-w-0 truncate" dateTime={timestamp || undefined} title={timeInfo.full || undefined}>
        {label}
      </time>
    </>
  );
}

function getInitialReactionDescription(home: Post["home"]) {
  if (!home?.initial) return undefined;
  return home.section === "today"
    ? "여러 커뮤니티에서 같은 주제가 보였고, 아직 한 곳에서만 반응 증가가 확인됐어요."
    : "처음 확인했을 때 반응이 많았어요. 반응이 늘고 있는지는 아직 확인 중이에요.";
}

function InitialReactionBadge({ description, hasRelated }: { description: string; hasRelated: boolean }) {
  const [mode, setMode] = React.useState<"tooltip" | "popover" | null>(null);
  const descriptionClass = "z-[60] max-w-[min(16rem,calc(100vw-1.5rem))] whitespace-normal break-keep text-xs leading-snug motion-reduce:animate-none";

  return (
    <TooltipProvider delayDuration={220}>
      <Tooltip open={mode === "tooltip"} onOpenChange={open => {
        setMode(current => current === "popover" ? current : open ? "tooltip" : null);
      }}>
        <Popover open={mode === "popover"} onOpenChange={open => setMode(open ? "popover" : null)}>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <button type="button" className={cn(
                "relative z-10 cursor-help rounded bg-muted px-1.5 text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                "[@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-x-1 [@media(pointer:coarse)]:after:-bottom-[9px]",
                hasRelated ? "[@media(pointer:coarse)]:after:top-0" : "[@media(pointer:coarse)]:after:-top-1",
              )}>
                초기 반응
              </button>
            </PopoverTrigger>
          </TooltipTrigger>
          <PopoverContent aria-label="초기 반응" side="bottom" collisionPadding={12}
            className={cn(descriptionClass, "w-max px-3 py-1.5")}
            onOpenAutoFocus={event => event.preventDefault()}>
            {description}
          </PopoverContent>
        </Popover>
        <TooltipPortal>
          <TooltipContent collisionPadding={12} className={descriptionClass}>{description}</TooltipContent>
        </TooltipPortal>
      </Tooltip>
    </TooltipProvider>
  );
}

// Most thumbnails finish loading in the virtual buffer. Only fade images
// that the reader actually saw waiting. A cached remount should paint at once.
let thumbnailObserver: IntersectionObserver | undefined;
// Bound negative caching to this tab. Reversing direction should not retry a
// blocked host for every recycled card, and a transient error can recover.
const thumbnailFailures = new Map<string, number>();
const FAILURE_RETRY_MS = 60_000;
const MAX_THUMBNAIL_FAILURES = 128;
// URL and pixel count only. The browser owns all image data.
const recentThumbnails = new Map<string, number>();
const MAX_RECENT_THUMBNAILS = 512;
const SMALL_THUMBNAIL_PIXELS = 600 * 450;

function failedRecently(src: string) {
  const failedAt = thumbnailFailures.get(src);
  return failedAt !== undefined && performance.now() - failedAt < FAILURE_RETRY_MS;
}

function observeThumbnail(image: HTMLImageElement | HTMLCanvasElement) {
  const observer = thumbnailObserver ??= new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!target.isConnected || !isIntersecting || target.getAttribute('data-thumbnail') !== 'pending') continue;
      if (target instanceof HTMLCanvasElement || (target instanceof HTMLImageElement && !target.complete)) {
        target.dataset.thumbnail = 'waiting';
      }
      observer.unobserve(target);
    }
  });
  observer.observe(image);
}

function prepareThumbnail(image: HTMLImageElement | null, fallback: string | null) {
  if (!image) return;
  const recentPixels = recentThumbnails.get(image.src);
  // Reuse the virtual buffer to get small, previously loaded images ready
  // before they enter the viewport. Never force a full-size original decode.
  if (recentPixels && recentPixels <= SMALL_THUMBNAIL_PIXELS) {
    // A fast reversal may detach the row before the decode resolves.
    void image.decode?.().catch(() => {});
  }
  if (image.complete) {
    if (image.naturalWidth) showThumbnail(image);
    // An SSR image may have failed before React attached its error handler.
    else if (image.currentSrc) retryThumbnail(image, fallback);
  } else if (!recentPixels) {
    // A cached remount need not wait at opacity zero for another load event.
    image.dataset.thumbnail = 'pending';
    observeThumbnail(image);
  }
  return () => thumbnailObserver?.unobserve(image);
}

function rememberThumbnail(image: HTMLImageElement) {
  const src = image.src;
  recentThumbnails.delete(src);
  recentThumbnails.set(src, image.naturalWidth * image.naturalHeight);
  if (recentThumbnails.size > MAX_RECENT_THUMBNAILS) {
    const oldest = recentThumbnails.keys().next().value;
    if (oldest) recentThumbnails.delete(oldest);
  }
}

function showThumbnail(image: HTMLImageElement) {
  if (image.dataset.thumbnail === 'loaded') return;
  thumbnailObserver?.unobserve(image);
  // Tall screenshots often have blank space between panels in the middle.
  if (image.naturalHeight > image.naturalWidth * 2) image.style.objectPosition = 'center top';
  const recent = recentThumbnails.has(image.src);
  if (image.dataset.thumbnail === 'waiting' && !recent) image.dataset.thumbnail = 'loaded';
  else delete image.dataset.thumbnail;
  rememberThumbnail(image);
}

function rememberThumbnailFailure(src: string) {
  thumbnailFailures.delete(src);
  thumbnailFailures.set(src, performance.now());
  if (thumbnailFailures.size > MAX_THUMBNAIL_FAILURES) {
    const oldest = thumbnailFailures.keys().next().value;
    if (oldest) thumbnailFailures.delete(oldest);
  }
}

function retryThumbnail(image: HTMLImageElement, original: string | null) {
  if (!image.complete || image.naturalWidth) return;
  const src = image.getAttribute('src');
  recentThumbnails.delete(image.src);
  if (src && navigator.onLine !== false) {
    rememberThumbnailFailure(src);
    if (original && src !== original && !failedRecently(original)) {
      // Keep the same reserved space and fade state during the single retry.
      image.src = original;
      return;
    }
  }
  thumbnailObserver?.unobserve(image);
  image.dataset.thumbnail = 'failed';
}

// Overscan can mount many rows that never enter the viewport. Only start an
// extra preview for a settled, visible card, and cancel on virtual recycling.
function waitForPreview(canvas: HTMLCanvasElement, start: () => void) {
  let timer: number | undefined;
  const clear = () => {
    window.clearTimeout(timer);
    window.removeEventListener('scroll', schedule);
    document.removeEventListener('visibilitychange', schedule);
  };
  function schedule() {
    window.clearTimeout(timer);
    if (document.visibilityState !== 'visible') return;
    timer = window.setTimeout(() => {
      clear();
      observer.disconnect();
      if (canvas.isConnected && canPrefetchFeedMedia()) start();
    }, 650);
  }
  const observer = new IntersectionObserver(entries => {
    clear();
    if (entries[entries.length - 1].intersectionRatio < 0.5) return;
    window.addEventListener('scroll', schedule, { passive: true });
    document.addEventListener('visibilitychange', schedule);
    schedule();
  }, { threshold: 0.5 });
  observer.observe(canvas);
  return () => {
    clear();
    observer.disconnect();
  };
}

// Keep an existing poster mounted when the original is played on hover.
function DeferredThumbnail({ original, meta, equivalent, children }: React.PropsWithChildren<{
  original: string; meta?: Post['thumbnailMeta']; equivalent?: boolean;
}>) {
  const [active, setActive] = React.useState(false);
  const [coverFailed, setCoverFailed] = React.useState(false);
  const mode = (!children || coverFailed) && deferredPreviewMode(original, meta);
  const slot = React.useRef<HTMLSpanElement>(null);
  const timer = React.useRef<number | undefined>(undefined);
  const cancel = React.useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  }, []);
  React.useEffect(() => {
    // An SSR publisher cover can fail before React receives its error event.
    if (slot.current?.querySelector('img[data-thumbnail="failed"]')) setCoverFailed(true);
    return cancel;
  }, [cancel]);
  const leave = () => {
    cancel();
    setActive(false);
  };
  return (
    <span
      ref={slot}
      data-deferred-thumbnail={!children && !mode ? 'hover' : ''}
      className="absolute inset-0"
      onError={event => {
        if (event.target instanceof HTMLImageElement && event.target.getAttribute('src') !== original) setCoverFailed(true);
      }}
      onPointerMove={event => {
        // Scrolling rows underneath a stationary mouse can cause pointerenter.
        if (event.pointerType !== 'mouse' || active || timer.current !== undefined || failedRecently(original)) return;
        if (equivalent && children && !coverFailed) return;
        // A still uses the very same source. Don't start a second copy on hover.
        if (mode === 'still' && canPrefetchFeedMedia() && slot.current?.querySelector('canvas')) return;
        const y = window.scrollY;
        timer.current = window.setTimeout(() => {
          timer.current = undefined;
          if (window.scrollY === y && document.visibilityState === 'visible') setActive(true);
        }, 250);
      }}
      onPointerLeave={leave}
      onPointerCancel={leave}
    >
      {!coverFailed && children}
      {mode && <FeedPreview src={original} mode={mode} paused={active} />}
      {active && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={original} alt="" decoding="async" referrerPolicy="no-referrer"
          width={88} height={64} className="absolute inset-0 size-full bg-muted object-cover"
          data-thumbnail="waiting"
          onLoad={event => showThumbnail(event.currentTarget)}
          onError={event => retryThumbnail(event.currentTarget, null)}
        />
      )}
    </span>
  );
}

function FeedPreview({ src, mode, paused, children }: React.PropsWithChildren<{
  src: string; mode?: PreviewMode; paused?: boolean;
}>) {
  const deferred = mode === 'still' || mode === 'range';
  const [fallback, setFallback] = React.useState<'image' | 'missing' | 'hover'>();
  const prepare = React.useCallback((host: HTMLSpanElement | null) => {
    if (!host) return;
    // Paint directly into the displayed tile. Copying a newly drawn canvas
    // can force Chrome to decode the full source synchronously on this frame.
    const cached = cachedFeedPreview(src);
    if (!cached && (paused || (mode && failedRecently(src)))) return;
    if (!cached && !deferred && (!canPrefetchFeedMedia() || (mode !== 'prepaint' && typeof createImageBitmap !== 'function'))) {
      setFallback('image');
      return;
    }
    const request = !cached && !deferred ? startFeedPreview(src, mode) : undefined;
    const tile = cached ?? request?.canvas;
    const canvas = tile && !tile.parentNode ? tile : document.createElement('canvas');
    canvas.className = 'block size-full';
    host.appendChild(canvas);
    const show = (result: HTMLCanvasElement) => {
      if (result !== canvas) {
        // Two simultaneously visible cards can share an image URL.
        canvas.width = result.width;
        canvas.height = result.height;
        canvas.getContext('2d')?.drawImage(result, 0, 0);
      }
    };
    if (cached) {
      show(cached);
      delete canvas.dataset.thumbnail;
      return () => canvas.remove();
    }
    canvas.dataset.thumbnail = 'pending';
    const controller = new AbortController();
    const draw = () => (request?.ready ?? drawFeedPreview(src, controller.signal, mode, canvas)).then(result => {
      if (controller.signal.aborted) return;
      show(result);
      thumbnailObserver?.unobserve(canvas);
      if (deferred || canvas.dataset.thumbnail === 'waiting') canvas.dataset.thumbnail = 'loaded';
      else delete canvas.dataset.thumbnail;
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (deferred) {
        // A missing first frame must never trigger an automatic full download.
        if (navigator.onLine !== false) rememberThumbnailFailure(mode + ':' + src);
        if (error instanceof PreviewImageLoadError && navigator.onLine !== false) rememberThumbnailFailure(src);
        setFallback('missing');
        return;
      }
      if (error instanceof PreviewRequiresHover) {
        rememberThumbnailFailure('oversize:' + src);
        setFallback('hover');
        return;
      }
      if (error instanceof PreviewImageLoadError) {
        // The original itself failed. Avoid sending the identical request twice.
        if (navigator.onLine !== false) rememberThumbnailFailure(src);
        setFallback('missing');
        return;
      }
      rememberThumbnailFailure('preview:' + src);
      setFallback('image');
    });
    const stop = deferred ? waitForPreview(canvas, draw) : undefined;
    if (!deferred) {
      observeThumbnail(canvas);
      void draw();
    }
    return () => {
      stop?.();
      controller.abort();
      request?.release();
      thumbnailObserver?.unobserve(canvas);
      canvas.remove();
    };
  }, [src, mode, paused, deferred]);
  if (deferred && (fallback || failedRecently(mode + ':' + src))) return null;
  if (!deferred && (fallback === 'hover' || failedRecently('oversize:' + src))) {
    return <DeferredThumbnail original={src} />;
  }
  if (fallback === 'missing') return <span data-thumbnail="failed" />;
  if (fallback || failedRecently('preview:' + src) || (!mode && (typeof createImageBitmap !== 'function' || !canPrefetchFeedMedia()))) return children;
  return <span ref={prepare} aria-hidden="true" className="block size-full" />;
}

function CompactPostContent({ post, timeInfo, priority, preparePreview, communityId, sourceLabel, initialReaction, linkPart, related }: {
  post: Post;
  timeInfo: ReturnType<typeof formatPostTime>;
  priority: boolean;
  preparePreview?: boolean;
  communityId: string;
  sourceLabel: React.ReactNode;
  initialReaction?: string;
  linkPart?: (content: React.ReactNode, part: 'title' | 'media') => React.ReactNode;
  related?: React.ReactNode;
}) {
  const thumbnail = getHomeReaderImageUrl(post.thumbnail);
  const plan = planListThumbnail(thumbnail, post.url, communityId, post.thumbnailMeta);
  // A matched still only replaces the list image. Preserve the selected
  // article, its community, destination and the reader's original attachment.
  const copy = !plan.src && plan.deferred && post.issueCoverId
    ? post.alternatives?.find(peer => peer.id === post.issueCoverId) : undefined;
  const poster = plan.src ?? getHomeReaderImageUrl(copy?.thumbnail);
  const fallback = plan.deferred ? null : thumbnail;
  const src = poster && !failedRecently(poster) ? poster
    : fallback && !failedRecently(fallback) ? fallback : undefined;
  const thumbnailRef = React.useCallback((image: HTMLImageElement | null) => prepareThumbnail(image, fallback), [fallback]);
  const nativeImage = poster && (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={poster}
      ref={thumbnailRef}
      src={src}
      data-thumbnail={src ? undefined : 'failed'}
      alt=""
      width={88}
      height={64}
      className={plan.deferred ? "absolute inset-0 size-full bg-muted object-cover" : "size-full object-cover"}
      decoding="async"
      loading={priority ? "eager" : "lazy"}
      referrerPolicy="no-referrer"
      onLoad={event => showThumbnail(event.currentTarget)}
      onError={event => retryThumbnail(event.currentTarget, fallback)}
    />
  );
  const meta = src === thumbnail ? post.thumbnailMeta : undefined;
  const mode = src ? prepaintMode(src, meta) : undefined;
  // Only buffered rows fetch encoded bytes. Display-only prepainting can
  // also prepare a large priority image using its normal browser request.
  const drawPreview = mode === 'prepaint' || (preparePreview && src && (mode || canDrawFeedPreview(src, meta)));
  const media = plan.deferred && thumbnail
    ? <DeferredThumbnail key={thumbnail} original={thumbnail} meta={post.thumbnailMeta} equivalent={!!copy}>{src && nativeImage}</DeferredThumbnail>
    : src && drawPreview
      ? <FeedPreview key={src} src={src} mode={mode}>{nativeImage}</FeedPreview>
      : nativeImage;
  const relatedCount = post.issueMembers === undefined ? (post.clusterSize ?? 1) - 1 : 0;
  const reaction = relatedCount > 0
    ? `관련 글 ${relatedCount.toLocaleString("ko-KR")}개`
    : `댓글 ${(post.comments ?? 0).toLocaleString("ko-KR")}`;
  const title = (
    <h3 className="post-title line-clamp-2 text-[15px] leading-[1.4] font-[650] break-keep text-foreground [overflow-wrap:anywhere]" title={post.title}>
      {post.title}
    </h3>
  );
  const category = post.discovery?.category;
  const categoryKey = category && Object.hasOwn(discoveryCategories, category) ? discoveryCategories[category] : null;
  const metadata = (
    <>
      <CommunityBadge id={communityId} storedName={post.communityLabel} plain />
      {sourceLabel}
      <CompactPostTime timestamp={post.timestamp} timeInfo={timeInfo} />
      <span aria-hidden="true">·</span>
      {related ?? <span className="shrink-0">{reaction}</span>}
    </>
  );

  return (
    <>
      <div className="min-w-0 flex-1">
        {post.discovery && <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold leading-4">
          {categoryKey && <Link href={"/"+categoryKey+"/"} prefetch={false} className="relative z-10 rounded bg-muted px-1.5 py-0.5 hover:underline">{category}</Link>}
          <span className="text-teal-700 dark:text-teal-300">{post.discovery.label}</span>
        </div>}
        {linkPart ? linkPart(title, 'title') : title}
        <p className={cn("mt-1 flex min-w-0 items-center gap-1.5 whitespace-nowrap text-xs leading-[1.4] text-muted-foreground tabular-nums",
          (initialReaction || post.discovery) && "flex-wrap gap-y-0.5")}>
          {initialReaction ? (
            <>
              <span className="flex min-w-0 max-w-full items-center gap-1.5">{metadata}</span>
              <InitialReactionBadge description={initialReaction} hasRelated={Boolean(related)} />
            </>
          ) : metadata}
        </p>
      </div>
      {(thumbnail || plan.src) && (
        <div data-compact-post-media className="relative h-[60px] w-20 shrink-0 overflow-hidden rounded-md bg-muted lg:h-16 lg:w-[88px]">
          {linkPart ? linkPart(media, 'media') : media}
        </div>
      )}
    </>
  );
}

const READER_POINTER_DWELL_MS = 170;
const READER_KEYBOARD_DWELL_MS = 220;
const READER_POINTER_TOLERANCE_PX = 8;

type ReaderPointer = { x: number; y: number };

function PostReaderLink({ postId, ...props }: React.ComponentPropsWithoutRef<typeof Link> & { postId: string }) {
  const intent = React.useRef<{ timer: number; pointer?: ReaderPointer } | null>(null);
  const cancel = React.useCallback(() => {
    if (!intent.current) return;
    window.clearTimeout(intent.current.timer);
    intent.current = null;
  }, []);

  React.useEffect(() => cancel, [cancel, postId]);

  const schedule = (link: HTMLAnchorElement, pointer?: ReaderPointer) => {
    cancel();
    const { top, left } = link.getBoundingClientRect();
    const focus = pointer ? ':hover' : ':focus-visible';
    const delay = pointer ? READER_POINTER_DWELL_MS : READER_KEYBOARD_DWELL_MS;

    const timer = window.setTimeout(() => {
      intent.current = null;
      if (!link.isConnected || !link.matches(focus)) return;
      const position = link.getBoundingClientRect();
      // A moving feed can place a different row beneath an idle pointer.
      if (Math.abs(position.top - top) > 4 || Math.abs(position.left - left) > 4) return;
      prefetchHomeReader(postId);
    }, delay);
    intent.current = { timer, pointer };
  };

  return (
    <Link
      {...props}
      prefetch={false}
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse' && event.buttons === 0 && window.matchMedia('(any-hover: hover) and (any-pointer: fine)').matches) {
          schedule(event.currentTarget, { x: event.clientX, y: event.clientY });
        }
      }}
      onPointerMove={(event) => {
        const start = intent.current?.pointer;
        if (!start || event.pointerType !== 'mouse') return;
        const pointer = { x: event.clientX, y: event.clientY };
        if (Math.hypot(pointer.x - start.x, pointer.y - start.y) > READER_POINTER_TOLERANCE_PX) {
          schedule(event.currentTarget, pointer);
        }
      }}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onPointerDown={cancel}
      onFocus={(event) => {
        if (event.currentTarget.matches(':focus-visible')) {
          schedule(event.currentTarget);
        }
      }}
      onBlur={cancel}
      onKeyDown={(event) => { if (event.key === 'Enter') cancel(); }}
    />
  );
}

function CommunityBadge({ id, storedName, className, plain = false }: {
  id: string;
  storedName?: string | null;
  className?: string;
  plain?: boolean;
}) {
  const shortName = useCommunityShortName(id);
  const name = getCommunityName(id, storedName);
  const abbreviated = shortName && shortName !== name;
  const label = abbreviated ? (
    <>
      <span className="sr-only">{name}</span>
      <span aria-hidden="true">{shortName}</span>
    </>
  ) : name;

  if (plain) {
    return <strong className="truncate font-[650] text-foreground" title={name}>{label}</strong>;
  }

  return <Badge variant="secondary" className={className} title={abbreviated ? name : undefined}>{label}</Badge>;
}

interface PostCardProps {
  post: Post;
  layout: "list" | "grid";
  page?: number;
  storageKeyPrefix?: string;
  isPriority?: boolean;
  preparePreview?: boolean;
  isRead?: boolean;
  compact?: boolean;
  usePostReader?: boolean;
}

type FullPostProps = Pick<PostCardProps, "post" | "layout" | "isPriority"> & {
    communityId: string;
    sourceLabel: React.ReactNode;
    timeInfo: ReturnType<typeof formatPostTime>;
};

function AccountPostContent(props: FullPostProps) {
    const { isSignedIn } = useAuth();
    return <FullPostContent {...props} isSignedIn={isSignedIn} />;
}

function FullPostContent({ post, layout, isPriority, communityId, sourceLabel, timeInfo, isSignedIn }: FullPostProps & { isSignedIn?: boolean }) {
    const { setReasonActive: setPreviewActivationReason } = usePreviewActivationTracker(post.id);
    const handleHoverCardOpenChange = React.useCallback(
      (open: boolean) => {
        setPreviewActivationReason("hovercard", open);
      },
      [setPreviewActivationReason],
    );

    const GridExtras = () => (
      <div className="flex items-center gap-2">
        {typeof post.clusterSize === "number" && post.clusterSize > 1 && (
          <Badge variant="outline" className="border-0 ring-1 ring-inset ring-border">
            통합 +{post.clusterSize - 1}
          </Badge>
        )}
        {post.hasYouTube && (
          <span title="유튜브" className="inline-flex items-center">
            <BrandIcon name="youtube" className="h-3.5 w-3.5" />
          </span>
        )}
        {(post.hasVideo ?? post.hoverPlayerKind === 'mp4') && (
          <Badge variant="secondary" className="border-0">동영상</Badge>
        )}
        {post.hasX && (
          <span title="X 임베드" className="inline-flex items-center">
            <BrandIcon name="X" className="h-3.5 w-3.5" />
          </span>
        )}
      </div>
    );

    const Badges = () => {
      const isClustered = typeof post.clusterSize === "number" && post.clusterSize > 1;
      return (
        <div className="flex items-center gap-2 shrink-0">
          {isClustered && post.clusterSize && (
            <Badge variant="outline" className="border-0 ring-1 ring-inset ring-border">
              통합 +{post.clusterSize - 1}
            </Badge>
          )}
          {!isClustered && (
            <CommunityBadge
              id={communityId}
              storedName={post.communityLabel}
              className="hidden @min-[10rem]:inline-flex"
            />
          )}
          {post.hasYouTube && (
            <span title="유튜브" className="hidden @min-[10rem]:inline-flex items-center">
              <BrandIcon name="youtube" className="h-3.5 w-3.5" />
            </span>
          )}
          {post.hasX && (
            <span title="X 임베드" className="hidden @min-[10rem]:inline-flex items-center">
              <BrandIcon name="X" className="h-3.5 w-3.5" />
            </span>
          )}
          {(post.hasVideo ?? post.hoverPlayerKind === 'mp4') && (
            <Badge
              variant="secondary"
              className="hidden md:@min-[12rem]:inline-flex border-0"
            >
              동영상
            </Badge>
          )}
        </div>
      );
    };


    const renderSignedInCardContent = () => (
      layout === "list"
        ? (
          <CardContent className="flex p-0 h-24">
            <div className="relative shrink-0 w-20 overflow-hidden rounded-l-lg">
              <HoverCard openDelay={1000} onOpenChange={handleHoverCardOpenChange}>
                <HoverCardTrigger asChild>
                  <InlinePreviewMedia
                    post={post}
                    priority={isPriority}
                    sizes="80px"
                    className="absolute inset-0"
                    onActivationChange={setPreviewActivationReason}
                  />
                </HoverCardTrigger>
                {(post.thumbnail || post.hoverPlayerUrl) && (
                  <HoverCardContent className={cn('w-auto', post.hoverPlayerKind === 'youtube' ? ((post.content || '').replace(/\u00a0/g, ' ').trim().length <= 60 && (post.content || '').match(/\n/g) || []).length === 0 ? 'w-[min(95vw,1024px)]' : 'w-[min(90vw,720px)]' : ((post.content || '').replace(/\u00a0/g, ' ').trim().length <= 60 && (post.content || '').match(/\n/g) || []).length === 0 ? 'max-w-2xl' : 'max-w-xl')}>                  <PostHoverCard post={post} />
                  </HoverCardContent>
                )}
              </HoverCard>
            </div>
            <div className="flex-1 min-w-0 p-3 md:p-4">
              <div className="flex flex-col justify-between h-full">
                <h3
                  title={post.title}
                  className="post-title font-semibold text-foreground overflow-hidden mb-2"
                >
                  {<TitleRotator title={post.title} className="align-middle" />}
                </h3>
                <div className="@container flex items-center justify-between w-full">
                  <Badges />
                  <TooltipProvider>
                    <div className="flex items-center gap-3 text-sm text-muted-foreground">
                      <div className="flex items-center gap-1"><Eye className="h-3 w-3" />
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span>{formatViewCount(post.viewCount)}</span>
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>{post.viewCount.toLocaleString()}</p>
                          </TooltipContent>
                        </Tooltip>
                      </div>
                      <div className="flex items-center gap-1"><MessageCircle className="h-3 w-3" /><span>{post.comments}</span></div>
                      <div className="flex items-center gap-1"><ThumbsUp className="h-3 w-3" /><span>{post.upvotes}</span></div>
                      <div className="flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span>{timeInfo.display}</span>
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>{timeInfo.full}</p>
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    </div>
                  </TooltipProvider>
                </div>
              </div>
            </div>
          </CardContent>
        )
        : (
          <CardContent className="p-3 md:p-4">
            <div className="space-y-3">
              {(post.thumbnail || post.hoverPlayerUrl) ? (
                <HoverCard openDelay={1000} onOpenChange={handleHoverCardOpenChange}>
                  <HoverCardTrigger asChild>
                    <div className="relative w-full aspect-[3/2] rounded-lg overflow-hidden">
                      <InlinePreviewMedia
                        post={post}
                        priority={isPriority}
                        sizes="480px"
                        className="absolute inset-0"
                        onActivationChange={setPreviewActivationReason}
                      />
                    </div>
                  </HoverCardTrigger>
                  <HoverCardContent className={cn('w-auto', post.hoverPlayerKind === 'youtube' ? ((post.content || '').replace(/\u00a0/g, ' ').trim().length <= 60 && (post.content || '').match(/\n/g) || []).length === 0 ? 'w-[min(95vw,1024px)]' : 'w-[min(90vw,720px)]' : ((post.content || '').replace(/\u00a0/g, ' ').trim().length <= 60 && (post.content || '').match(/\n/g) || []).length === 0 ? 'max-w-2xl' : 'max-w-xl')}>                  <PostHoverCard post={post} />
                  </HoverCardContent>
                </HoverCard>
              ) : (
                <Image
                  src={post.thumbnail || "/placeholder.svg"}
                  alt=""
                  width={300}
                  height={160}
                  className="post-thumbnail w-full aspect-[3/2] object-cover rounded-lg"
                  priority={isPriority}
                  referrerPolicy="no-referrer"
                />
              )}
              <div className="space-y-2 min-h-[72px] md:min-h-[92px]">
                <h3
                  title={post.title}
                  className="post-title font-semibold text-foreground overflow-hidden"
                >
                  {<TitleRotator title={post.title} className="align-middle" />}
                </h3>
                <div className="flex items-center gap-2 flex-wrap">
                  <CommunityBadge id={communityId} storedName={post.communityLabel} />
                  {sourceLabel}
                  <GridExtras />
                </div>
                <div className="flex items-center justify-between text-muted-foreground pt-1">
                  <div className="flex items-center gap-3 text-sm">
                    <div className="flex items-center gap-1"><Eye className="h-4 w-4" /><span>{post.viewCount.toLocaleString()}</span></div>
                    <div className="flex items-center gap-1"><MessageCircle className="h-4 w-4" /><span>{post.comments.toLocaleString()}</span></div>
                    <div className="flex items-center gap-1"><ThumbsUp className="h-4 w-4" /><span>{post.upvotes.toLocaleString()}</span></div>
                  </div>
                  <span className="text-xs">{compactKoTime(post.timeAgo)}</span>
                </div>
              </div>
            </div>
          </CardContent>
        )
    );

    const renderSignedOutCardContent = () => (
      layout === "list"
        ? (
          <CardContent className="flex p-0 h-24">
            <div className="relative shrink-0 w-20 overflow-hidden rounded-l-lg">
              <InlinePreviewMedia
                post={post}
                priority={isPriority}
                sizes="80px"
                className="absolute inset-0"
                onActivationChange={setPreviewActivationReason}
              />
            </div>
            <div className="flex-1 min-w-0 p-3 md:p-4">
              <div className="flex flex-col justify-between h-full">
                <h3 title={post.title} className="post-title font-semibold text-foreground overflow-hidden mb-2">
                  {<TitleRotator title={post.title} className="align-middle" />}
                </h3>
                <div className="@container flex items-center justify-between w-full">
                  <Badges />
                  <TooltipProvider>
                    <div className="flex items-center gap-3 text-sm text-muted-foreground">
                      <div className="flex items-center gap-1"><Eye className="h-3 w-3" />
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span>{formatViewCount(post.viewCount)}</span>
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>{post.viewCount.toLocaleString()}</p>
                          </TooltipContent>
                        </Tooltip>
                      </div>
                      <div className="flex items-center gap-1"><MessageCircle className="h-3 w-3" /><span>{post.comments}</span></div>
                      <div className="flex items-center gap-1"><ThumbsUp className="h-3 w-3" /><span>{post.upvotes}</span></div>
                      <div className="flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span>{timeInfo.display}</span>
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>{timeInfo.full}</p>
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    </div>
                  </TooltipProvider>
                </div>
              </div>
            </div>
          </CardContent>
        )
        : (
          <CardContent className="p-3 md:p-4">
            <div className="space-y-3">
              <div className="relative w-full aspect-[3/2] rounded-lg overflow-hidden">
                <InlinePreviewMedia
                  post={post}
                  priority={isPriority}
                  sizes="480px"
                  className="absolute inset-0"
                  onActivationChange={setPreviewActivationReason}
                />
              </div>
              <div className="space-y-2 min-h-[72px] md:min-h-[92px]">
                <h3 title={post.title} className="post-title font-semibold text-foreground overflow-hidden">
                  {<TitleRotator title={post.title} className="align-middle" />}
                </h3>
                <div className="flex items-center gap-2 flex-wrap">
                  <CommunityBadge id={communityId} storedName={post.communityLabel} />
                  {sourceLabel}
                  <GridExtras />
                </div>
                <div className="flex items-center justify-between text-muted-foreground pt-1">
                  <div className="flex items-center gap-3 text-sm">
                    <div className="flex items-center gap-1"><Eye className="h-4 w-4" /><span>{post.viewCount.toLocaleString()}</span></div>
                    <div className="flex items-center gap-1"><MessageCircle className="h-4 w-4" /><span>{post.comments.toLocaleString()}</span></div>
                    <div className="flex items-center gap-1"><ThumbsUp className="h-4 w-4" /><span>{post.upvotes.toLocaleString()}</span></div>
                  </div>
                  <span className="text-xs">{compactKoTime(post.timeAgo)}</span>
                </div>
              </div>
            </div>
          </CardContent>
        )
    );

    return isSignedIn ? renderSignedInCardContent() : renderSignedOutCardContent();
}

function ModalPostLink({ post, page, storageKeyPrefix, compact, isRead, className, children }: React.PropsWithChildren<
  Omit<PostCardProps, "layout" | "isPriority" | "usePostReader"> & { className: string }
>) {
    const { openModal } = useModal();
    const { postIds } = usePostList();
    const source = getHomeReaderHttpUrl(post.url);
    const handleClick = (e: React.MouseEvent<HTMLAnchorElement | HTMLButtonElement>) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      markPostAsRead({ id: post.id, title: post.title, url: post.url });
      if (storageKeyPrefix) {
        try {
          markNavigateToPost(storageKeyPrefix, {
            anchorPostId: post.id,
            anchorPage: page,
            sourceUrl: window.location.pathname + window.location.search,
          });
        } catch { }
      }
      openModal(post.id, postIds);
    };

    const attrs = {
      className,
      "data-compact-post-card": compact || undefined,
      "data-read": isRead ? "1" : "0",
      onClick: handleClick,
    };
    return source
      ? <a href={source} rel="noopener noreferrer" {...attrs}>{children}</a>
      : <button type="button" {...attrs}>{children}</button>;
}

export const PostCard = React.memo(
  function PostCard({ post, layout, page, storageKeyPrefix = "", isPriority = false, preparePreview, isRead = false, compact = false, usePostReader: requestedReader = compact }: PostCardProps) {
    const router = useRouter();
    const preferOriginal = usePreferOriginal();
    const usePostReader = preferOriginal || requestedReader;
    const FullContent = preferOriginal || !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ? FullPostContent : AccountPostContent;
    const timeInfo = formatPostTime(post.timeAgo || '');
    const sourceHref = compact || usePostReader ? getHomeReaderHttpUrl(post.url) : null;
    const published = usePublishedIssue(post.id);
    const issueId = post.issueId ?? published;
    const feature = issueId && usePostReader ? issueHref(issueId) : null;
    const readerHref = usePostReader && !feature && !preferOriginal ? getHomeReaderHref(post) : null;
    const externalHref = usePostReader && !readerHref && !feature ? sourceHref : null;
    const communityId = post.communityId || post.community || (externalHref ? new URL(externalHref).hostname : '');
    const sourceLabel = feature && !post.discovery
      ? <span className="text-xs font-semibold text-teal-700 dark:text-teal-300">모봄 이슈</span>
      : null;
    const linkClassName = cn(
      "post-thumbnail-link",
      compact
        ? "flex h-full min-h-[62px] min-w-0 items-center gap-2.5 bg-card px-3 py-[9px] hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        : "block rounded-lg",
      isRead && "is-read",
    );

    if (usePostReader) {
      const openReaderPost = (event: React.MouseEvent<HTMLAnchorElement>, target: Parameters<typeof beginHomeReaderVisit>[0] & { title: string },
        inReader: boolean, anchor: HTMLElement | null) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

        if (storageKeyPrefix) {
          markNavigateToPost(storageKeyPrefix, {
            anchorPostId: post.id,
            anchorPage: page,
            sourceUrl: window.location.pathname + window.location.search,
            anchorTop: anchor?.getBoundingClientRect().top,
            restoreFocus: event.detail === 0,
            suggestion: !!anchor?.closest('[data-discovery-insert]'),
          });
        }
        markPostAsRead({ id: target.id, title: target.title, url: getHomeReaderHttpUrl(target.url) });

        if (inReader) {
          event.preventDefault();
          const href = beginHomeReaderVisit(target);
          startReaderTiming(target.id, href, event.timeStamp);
          startHomeReaderNavigation(target.id);
          router.push(href);
        }
      };
      const handleReaderClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
        if (feature && !event.defaultPrevented && event.button===0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
          rememberIssueVisit(feature);
        }
        openReaderPost(event, post, Boolean(readerHref), event.currentTarget.closest('.post-anchor'));
      };

      const cardProps = {
        className: linkClassName,
        "data-compact-post-card": compact || undefined,
        "data-read": isRead ? '1' : undefined,
      };
      const relatedCount = post.issueMembers === undefined
        ? Math.max((post.clusterSize ?? 1) - 1, post.alternatives?.length ?? 0)
        : post.issueMembers.filter(member => member.id !== post.id).length;
      const initialReaction = compact ? getInitialReactionDescription(post.home) : undefined;
      if (compact && (relatedCount > 0 || initialReaction || post.discovery)) {
        // The positioned thumbnail sits above the title's stretched link.
        // Give it the same native navigation without another keyboard stop.
        const linkPart = (content: React.ReactNode, part: 'title' | 'media') => {
          const props = part === 'title'
            ? { className: 'post-thumbnail-link block after:absolute after:inset-0', 'aria-description': initialReaction }
            : { className: 'block size-full', 'aria-hidden': true, tabIndex: -1 };
          return feature ? (
            <Link href={feature} prefetch={false} {...props} onClick={handleReaderClick}>{content}</Link>
          ) : readerHref ? (
            <PostReaderLink postId={post.id} href={readerHref} {...props} onClick={handleReaderClick}>{content}</PostReaderLink>
          ) : externalHref ? (
            <a href={externalHref} rel="noopener noreferrer" {...props} onClick={handleReaderClick}>{content}</a>
          ) : content;
        };
        const related = relatedCount > 0 || (post.discovery && post.issueMembers?.length) ? (
          <RelatedIssuePosts key={`${post.id}:${post.clusterId ?? ""}`} post={post} count={relatedCount} hasInitialReaction={Boolean(initialReaction)}
            onNavigate={(event, member, inReader, anchor) => {
              openReaderPost(event, member.source ?? { id: member.id, title: member.title, url: member.originalUrl ?? "" }, inReader, anchor);
            }} />
        ) : undefined;

        return (
          <div {...cardProps} className={cn(linkClassName, "relative")}>
            <CompactPostContent post={post} timeInfo={timeInfo} priority={isPriority} preparePreview={preparePreview} communityId={communityId} sourceLabel={sourceLabel}
              initialReaction={initialReaction} linkPart={linkPart} related={related} />
          </div>
        );
      }
      const content = renderContent();
      if (feature) {
        return <Link href={feature} prefetch={false} {...cardProps} onClick={handleReaderClick}>{content}</Link>;
      }
      if (readerHref) {
        return <PostReaderLink postId={post.id} href={readerHref} {...cardProps} onClick={handleReaderClick}>{content}</PostReaderLink>;
      }
      if (externalHref) {
        return <a href={externalHref} rel="noopener noreferrer" {...cardProps} onClick={handleReaderClick}>{content}</a>;
      }

      return <div {...cardProps}>{content}</div>;
    }

    function renderContent() {
      return compact ? (
        <CompactPostContent post={post} timeInfo={timeInfo} priority={isPriority} preparePreview={preparePreview} communityId={communityId} sourceLabel={sourceLabel} />
      ) : (
        <Card className={!usePostReader || readerHref || externalHref ? "cursor-pointer transition-shadow hover:shadow-md" : undefined}>
          <FullContent post={post} layout={layout} timeInfo={timeInfo} isPriority={isPriority} communityId={communityId} sourceLabel={sourceLabel} />
        </Card>
      );
    }
    const content = renderContent();
    return (
      <>
        <Show when="signed-in">
          <ModalPostLink post={post} page={page} storageKeyPrefix={storageKeyPrefix} compact={compact} isRead={isRead} className={linkClassName}>
            {content}
          </ModalPostLink>
        </Show>
        <Show when="signed-out">
          {compact && !sourceHref ? (
            <div className={linkClassName} data-compact-post-card data-read={isRead ? '1' : undefined}>{content}</div>
          ) : <a
            href={sourceHref ?? post.url}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClassName}
            data-compact-post-card={compact || undefined}
            data-read={isRead ? '1' : undefined}
            onClick={() => markPostAsRead({ id: post.id, title: post.title, url: post.url })}
          >
            {content}
          </a>}
        </Show>
      </>
    );
  });
