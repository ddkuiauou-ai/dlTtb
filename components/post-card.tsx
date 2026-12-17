"use client";
import * as React from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ArrowUpRight, MessageCircle, ThumbsUp, Clock, Eye } from "lucide-react";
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
import { prefetchHomeReader, startHomeReaderNavigation } from "@/lib/home-reader-data";
import { startReaderTiming } from "@/lib/home-reader-timing";
import { markNavigateToPost } from "@/lib/restore-session";
import { markPostAsRead } from "@/lib/read-marker";
import {
  markPreviewActive,
  markPreviewInactive,
} from "@/lib/preview-activation-store";

import { useModal } from "@/context/modal-context";
import { usePostList } from "@/context/post-list-context";
import { usePostCache } from "@/context/post-cache-context";
import { useCommunityShortName } from "@/context/community-display-names";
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
  const startDelay = React.useMemo(() => Math.floor(Math.random() * 1200), []);
  React.useEffect(() => {
    if (segmentsLength <= 1) return; // 단일 세그먼트면 타이머 불필요
    const t = setTimeout(() => setReady(true), startDelay);
    return () => clearTimeout(t);
  }, [startDelay, segmentsLength]);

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

function CompactPostContent({ post, timeInfo, priority, communityId, sourceLabel, initialReaction, linkTitle, related }: {
  post: Post;
  timeInfo: ReturnType<typeof formatPostTime>;
  priority: boolean;
  communityId: string;
  sourceLabel: React.ReactNode;
  initialReaction?: string;
  linkTitle?: (title: React.ReactNode) => React.ReactNode;
  related?: React.ReactNode;
}) {
  const thumbnail = getHomeReaderImageUrl(post.thumbnail);
  const [failedThumbnail, setFailedThumbnail] = React.useState<string | null>(null);
  const thumbnailSrc = thumbnail === failedThumbnail ? null : thumbnail;
  const relatedCount = post.issueMembers === undefined ? (post.clusterSize ?? 1) - 1 : 0;
  const reaction = relatedCount > 0
    ? `관련 글 ${relatedCount.toLocaleString("ko-KR")}개`
    : `댓글 ${(post.comments ?? 0).toLocaleString("ko-KR")}`;
  const title = (
    <h3 className="post-title line-clamp-2 text-[15px] leading-[1.4] font-[650] break-keep text-foreground [overflow-wrap:anywhere]" title={post.title}>
      {post.title}
    </h3>
  );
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
        {linkTitle ? linkTitle(title) : title}
        <p className={cn("mt-1 flex min-w-0 items-center gap-1.5 whitespace-nowrap text-xs leading-[1.4] text-muted-foreground tabular-nums",
          initialReaction && "flex-wrap gap-y-0.5")}>
          {initialReaction ? (
            <>
              <span className="flex min-w-0 max-w-full items-center gap-1.5">{metadata}</span>
              <InitialReactionBadge description={initialReaction} hasRelated={Boolean(related)} />
            </>
          ) : metadata}
        </p>
      </div>
      {thumbnailSrc && (
        <div data-compact-post-media className="relative h-[60px] w-20 shrink-0 overflow-hidden rounded-md lg:h-16 lg:w-[88px]">
          <Image
            src={thumbnailSrc}
            alt=""
            fill
            sizes="(min-width: 1024px) 88px, 80px"
            className="object-cover"
            preload={priority}
            referrerPolicy="no-referrer"
            onError={() => setFailedThumbnail(thumbnailSrc)}
          />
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

function ReaderCardContent({ signedIn, guest }: { signedIn: React.ReactNode; guest: React.ReactNode }) {
  const { isSignedIn } = useAuth();
  return isSignedIn ? signedIn : guest;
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
  postId: string;
  layout: "list" | "grid";
  page?: number;
  storageKeyPrefix?: string;
  sectionKey: string;
  isNew?: boolean;
  isPriority?: boolean;
  isRead?: boolean;
  compact?: boolean;
  usePostReader?: boolean;
}

export const PostCard = React.memo(
  function PostCard({ postId, layout, page, storageKeyPrefix = "", sectionKey, isNew = false, isPriority = false, isRead = false, compact = false, usePostReader = compact }: PostCardProps) {
    const router = useRouter();
    const { openModal } = useModal();
    const { postIds } = usePostList();
    const { posts } = usePostCache(sectionKey);
    const post = posts.get(postId) as Post;
    const { setReasonActive: setPreviewActivationReason } = usePreviewActivationTracker(postId);
    const handleHoverCardOpenChange = React.useCallback(
      (open: boolean) => {
        setPreviewActivationReason("hovercard", open);
      },
      [setPreviewActivationReason],
    );
    const isMobile = useIsMobile();

    if (!post) {
      return null; // Or a loading skeleton
    }

    const timeInfo = formatPostTime(post.timeAgo || '');
    const sourceHref = compact || usePostReader ? getHomeReaderHttpUrl(post.url) : null;
    const readerHref = usePostReader ? getHomeReaderHref(post) : null;
    const externalHref = usePostReader && !readerHref ? sourceHref : null;
    const communityId = post.communityId || post.community || (externalHref ? new URL(externalHref).hostname : '');
    const sourceLabel = externalHref ? (
      <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground">
        원문 <ArrowUpRight aria-hidden="true" className="size-3" />
      </span>
    ) : null;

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

    const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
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

    const linkClassName = cn(
      "post-thumbnail-link",
      compact
        ? "flex h-full min-h-[62px] min-w-0 items-center gap-2.5 bg-card px-3 py-[9px] hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        : "block rounded-lg",
      isNew && "fade-in",
      isRead && "is-read",
    );

    const compactContent = compact ? (
      <CompactPostContent post={post} timeInfo={timeInfo} priority={isPriority} communityId={communityId} sourceLabel={sourceLabel} />
    ) : null;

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
      if (compact && (relatedCount > 0 || initialReaction)) {
        const titleLinkClass = "post-thumbnail-link block after:absolute after:inset-0";
        const linkTitle = (title: React.ReactNode) => readerHref ? (
          <PostReaderLink postId={post.id} href={readerHref} className={titleLinkClass} aria-description={initialReaction} onClick={handleReaderClick}>{title}</PostReaderLink>
        ) : externalHref ? (
          <a href={externalHref} rel="noopener noreferrer" className={titleLinkClass} aria-description={initialReaction} onClick={handleReaderClick}>{title}</a>
        ) : title;
        const related = relatedCount > 0 ? (
          <RelatedIssuePosts key={`${post.id}:${post.clusterId ?? ""}`} post={post} count={relatedCount} hasInitialReaction={Boolean(initialReaction)}
            onNavigate={(event, member, inReader, anchor) => {
              openReaderPost(event, member.source ?? { id: member.id, title: member.title, url: member.originalUrl ?? "" }, inReader, anchor);
            }} />
        ) : undefined;

        return (
          <div {...cardProps} className={cn(linkClassName, "relative")}>
            <CompactPostContent post={post} timeInfo={timeInfo} priority={isPriority} communityId={communityId} sourceLabel={sourceLabel}
              initialReaction={initialReaction} linkTitle={linkTitle} related={related} />
          </div>
        );
      }
      const content = compactContent ?? (
        <Card className={readerHref || externalHref ? "cursor-pointer transition-shadow hover:shadow-md" : undefined}>
          <ReaderCardContent signedIn={renderSignedInCardContent()} guest={renderSignedOutCardContent()} />
        </Card>
      );

      if (readerHref) {
        return <PostReaderLink postId={post.id} href={readerHref} {...cardProps} onClick={handleReaderClick}>{content}</PostReaderLink>;
      }
      if (externalHref) {
        return <a href={externalHref} rel="noopener noreferrer" {...cardProps} onClick={handleReaderClick}>{content}</a>;
      }

      return <div {...cardProps}>{content}</div>;
    }

    return (
      <>
        <Show when="signed-in">
          <Link
            id={compact ? undefined : `post-${post.id}`}
            href={`/posts/${post.id}`}
            prefetch={!isMobile}
            className={linkClassName}
            data-compact-post-card={compact || undefined}
            data-read={isRead ? '1' : undefined}
            onClick={handleClick}
          >
            {compactContent ?? <Card className="transition-shadow cursor-pointer hover:shadow-md">
              {renderSignedInCardContent()}
            </Card>}
          </Link>
        </Show>
        <Show when="signed-out">
          {compact && !sourceHref ? (
            <div className={linkClassName} data-compact-post-card data-read={isRead ? '1' : undefined}>{compactContent}</div>
          ) : <a
            id={compact ? undefined : `post-${post.id}`}
            href={sourceHref ?? post.url}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClassName}
            data-compact-post-card={compact || undefined}
            data-read={isRead ? '1' : undefined}
            onClick={() => markPostAsRead({ id: post.id, title: post.title, url: post.url })}
          >
            {compactContent ?? <Card className="transition-shadow cursor-pointer hover:shadow-md">
              {renderSignedOutCardContent()}
            </Card>}
          </a>}
        </Show>
      </>
    );
  });
