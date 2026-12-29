"use client";

import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import Link from "next/link";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { usePreferOriginal } from "@/context/home-post-links";
import { useCommunitySelection } from "@/lib/communityFilter";
import { getCommunityIconUrl, getCommunityName } from "@/lib/community-sites";
import { getHomeReaderHref, getHomeReaderHttpUrl, getHomeReaderPath } from "@/lib/home-reader";
import { getHomeReaderData, type HomeReaderRelatedPost } from "@/lib/home-reader-data";
import { cn } from "@/lib/utils";
import type { HomeIssueMember, Post } from "@/lib/types";
import { timeLabel } from "@/lib/discovery/edition";

type RelatedPost = HomeReaderRelatedPost & { source?: Post; timestamp?: number; comments?:number|null };

export function RelatedIssuePosts({ post, count, hasInitialReaction, onNavigate }: {
  post: Post;
  count: number;
  hasInitialReaction: boolean;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, post: RelatedPost, reader: boolean, anchor: HTMLElement | null) => void;
}) {
  const selection = useCommunitySelection();
  const preferOriginal = usePreferOriginal();
  const [byComments, setByComments] = useState(false);
  const discovery = !!post.discovery;
  const [mode, setMode] = useState<"hover" | "selected" | null>(null);
  const [detail, setDetail] = useState<HomeReaderRelatedPost[] | "error" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const selected = useRef(false);
  const issueMembers = post.issueMembers;
  const open = mode !== null;

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (issueMembers !== undefined || !open || detail !== null) return;
    const controller = new AbortController();
    void getHomeReaderData(post.id, controller.signal, false).then(result => {
      if (controller.signal.aborted) return;
      if (result.status !== "ready") return setDetail("error");
      const { clusterId, clusterMembers } = result.data;
      setDetail(post.clusterId && clusterId && post.clusterId !== clusterId ? [] : clusterMembers);
    });
    return () => controller.abort();
  }, [post.id, post.clusterId, issueMembers, open, detail]);

  const close = () => {
    clearTimeout(timer.current);
    setMode(null);
    if (detail === "error") setDetail(null);
  };

  const handlePointerEnter = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    clearTimeout(timer.current);
    if (!open) timer.current = setTimeout(() => setMode("hover"), 180);
  };

  const handlePointerLeave = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    clearTimeout(timer.current);
    if (mode === "hover") timer.current = setTimeout(close, 240);
  };

  const canShow = (id: string, site: string) => (discovery || id !== post.id) && (!selection || selection.includes(site));
  const bundledVisible = issueMembers?.filter(item => canShow(item.id, item.communityId));
  const sources = post.alternatives ?? [];
  let visible: RelatedPost[] = [];
  if (open) {
    const memberMap = new Map<string, RelatedPost>();
    const addMember = ({ id, title, communityId, communityLabel, url, timestamp, comments }: HomeIssueMember) => {
      memberMap.set(id, { id, title, site: communityId, siteName: communityLabel, originalUrl: url, timestamp, comments });
    };
    bundledVisible?.forEach(addMember);
    if (bundledVisible === undefined && Array.isArray(detail)) {
      for (const item of detail) {
        if (canShow(item.id, item.site)) memberMap.set(item.id, item);
      }
    }
    for (const source of discovery ? [] : sources) {
      if (bundledVisible !== undefined ? !memberMap.has(source.id) : !canShow(source.id, source.communityId)) continue;
      memberMap.set(source.id, {
        id: source.id,
        title: source.title,
        site: source.communityId,
        siteName: source.communityLabel,
        originalUrl: getHomeReaderHttpUrl(source.url),
        source,
      });
    }
    visible = [...memberMap.values()];
    if (discovery && byComments) visible.sort((a,b)=>(b.comments ?? -1)-(a.comments ?? -1));
  }
  const displayCount = bundledVisible?.length ?? (selection ? 0 : count);
  const label = discovery ? "출처 " + displayCount : displayCount > 0 ? `관련 글 ${displayCount.toLocaleString("ko-KR")}개` : "관련 글";

  return (
    <Popover open={open} onOpenChange={next => { if (!next) close(); }}>
      <PopoverTrigger
        ref={trigger}
        type="button"
        className={cn(
          "relative z-10 -my-1 shrink-0 cursor-pointer rounded-sm py-1 underline decoration-dotted underline-offset-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          discovery && "font-semibold text-teal-700 dark:text-teal-300",
          hasInitialReaction && "[@media(pointer:coarse)]:-mb-px [@media(pointer:coarse)]:pb-px",
        )}
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        onClick={event => {
          event.preventDefault();
          clearTimeout(timer.current);
          if (mode === "selected") {
            close();
          } else {
            selected.current = true;
            setMode("selected");
            if (open && event.detail === 0) content.current?.focus();
          }
        }}
      >
        {label}
      </PopoverTrigger>
      <PopoverContent
        ref={content}
        aria-label={discovery ? "출처 목록" : "관련 글"}
        align="start"
        collisionPadding={12}
        sideOffset={6}
        className="z-[60] max-h-[min(19rem,var(--radix-popover-content-available-height))] w-[min(21rem,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain p-1.5"
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        onOpenAutoFocus={event => { if (!selected.current) event.preventDefault(); }}
        onCloseAutoFocus={event => {
          if (!selected.current) event.preventDefault();
          selected.current = false;
        }}
      >
        {discovery && <div className="sticky top-0 z-10 flex items-center gap-2 border-b bg-popover px-2 pb-2 pt-1 text-xs">
          <strong className="mr-auto">출처 목록</strong>
          {["시간순","댓글순"].map((title,i)=><button key={title} type="button" aria-pressed={byComments===!!i}
            onClick={()=>setByComments(!!i)} className="rounded px-2 py-1.5 text-muted-foreground aria-pressed:bg-muted aria-pressed:font-bold aria-pressed:text-foreground">{title}</button>)}
        </div>}
        {open && (visible.length > 0 ? (
          <ul className="divide-y divide-border">
            {visible.map(item => {
              const original = getHomeReaderHttpUrl(item.originalUrl);
              const readerHref = discovery || (preferOriginal && original) ? null
                : item.source ? getHomeReaderHref(item.source) : getHomeReaderPath(item.id);
              const href = readerHref ?? original;
              const communityName = getCommunityName(item.site, item.siteName);
              const iconUrl = getCommunityIconUrl(item.site);
              const row = (
                <>
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                    <Avatar className="size-4 bg-muted text-[9px] font-bold" aria-hidden="true">
                      {iconUrl && <AvatarImage src={iconUrl} alt="" referrerPolicy="no-referrer" className="size-3 m-auto object-contain" />}
                      <AvatarFallback>{communityName.slice(0, 1).toUpperCase()}</AvatarFallback>
                    </Avatar>
                    {communityName}
                    {discovery && item.timestamp && <span className="ml-auto text-[11px] font-normal tabular-nums">
                      {timeLabel(item.timestamp)}{item.comments!=null && " · 댓글 "+item.comments}
                    </span>}
                  </span>
                  <span className="mt-0.5 block break-keep text-sm leading-snug [overflow-wrap:anywhere]">{item.title}</span>
                </>
              );
              return (
                <li key={item.id}>
                  {href ? (
                    <Link href={href} prefetch={false} rel={readerHref ? undefined : "noopener noreferrer"}
                      className="block rounded-sm px-2.5 py-2 hover:bg-muted focus-visible:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                      onClick={event => onNavigate(event, item, Boolean(readerHref), trigger.current?.closest(".post-anchor") ?? null)}>
                      {row}
                    </Link>
                  ) : <div className="px-2.5 py-2">{row}</div>}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-2.5 py-2 text-sm text-muted-foreground" role="status">
            {issueMembers === undefined && detail === null ? "관련 글을 불러오는 중…"
              : issueMembers === undefined && detail === "error" ? "관련 글을 불러오지 못했어요. 다시 열어 주세요."
                : selection ? "선택한 커뮤니티의 관련 글이 없어요."
                  : "표시할 관련 글이 없어요."}
          </p>
        ))}
      </PopoverContent>
    </Popover>
  );
}
