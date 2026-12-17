"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowUpRight, ChevronLeft } from "lucide-react";
import { MobomLogo } from "@/components/mobom-logo";
import { Button } from "@/components/ui/button";
import { getHomeReaderEntry, isHomeReaderPostId } from "@/lib/home-reader";
import { endFailedReaderTiming, observeReaderContent } from "@/lib/home-reader-timing";
import { markPostAsRead } from "@/lib/read-marker";
import { loadReaderArticle, type ReaderArticle, type ReaderResult } from "./article";

const emptyFallback = { originalUrl: null, thumbnail: null };
const articleDate = new Intl.DateTimeFormat("ko-KR", {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "Asia/Seoul",
});

type ReaderState = ReaderResult | { status: "loading"; originalUrl?: string | null };

function ArticleBody({ article, visit }: { article: ReaderArticle; visit: string | null }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstImage = useRef<HTMLImageElement>(null);
  const text = useRef<HTMLDivElement>(null);

  useEffect(() => observeReaderContent(visit, text.current, firstImage.current), [visit]);

  useEffect(() => {
    const heading = headingRef.current;
    const active = document.activeElement;
    if (heading && (!active || active === document.body || active === heading.closest("main"))) {
      heading.focus({ preventScroll: true });
    }
  }, []);

  return (
    <article aria-labelledby="home-reader-title">
      <header className="mb-5 space-y-2 sm:mb-7">
        <h1 ref={headingRef} id="home-reader-title" tabIndex={-1} className="wrap-anywhere text-2xl leading-tight font-bold break-keep focus:outline-none sm:text-3xl">{article.title}</h1>
        {(article.site || article.timestamp) && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            {article.site && <span>{article.site}</span>}
            {article.timestamp && <time dateTime={article.timestamp}>{articleDate.format(new Date(article.timestamp))}</time>}
          </div>
        )}
      </header>
      {article.images.length > 0 && (
        <div className="space-y-4">
          {article.images.map(({ url, alt, size }, index) => (
            <Image
              key={url}
              ref={index === 0 ? firstImage : undefined}
              src={url}
              alt={alt}
              width={size?.width ?? 768}
              height={size?.height ?? 576}
              unoptimized
              loading={index === 0 ? "eager" : "lazy"}
              referrerPolicy="no-referrer"
              className="block h-auto w-full rounded-lg"
            />
          ))}
        </div>
      )}
      {article.videos.map((url) => (
        <video key={url} src={url} controls playsInline preload="none" className="my-4 block max-h-[75svh] w-full rounded-lg bg-muted" />
      ))}
      {article.content && (
        <div ref={text} className="mt-5 wrap-anywhere whitespace-pre-wrap text-base leading-relaxed break-keep sm:mt-6">{article.content}</div>
      )}
    </article>
  );
}

function Reader({ postId, visit }: { postId: string | null; visit: string | null }) {
  const router = useRouter();
  const [state, setState] = useState<ReaderState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!postId) return;
    const entry = getHomeReaderEntry(postId, visit);
    const controller = new AbortController();
    if (entry?.originalUrl) {
      setState({ status: "loading", originalUrl: entry.originalUrl });
    }

    void loadReaderArticle(postId, entry ?? emptyFallback, controller.signal, attempt > 0).then((result) => {
      if (controller.signal.aborted) return;
      if (result.status !== "ready") endFailedReaderTiming(visit, result.status);
      if (result.status === "missing" && result.originalUrl && entry && window.history.length > 1) {
        // Replace the loading reader entry so Back returns straight to the feed.
        window.location.replace(result.originalUrl);
        return;
      }
      if (result.status === "ready" && !entry) {
        markPostAsRead({ id: postId, title: result.article.title, url: result.article.originalUrl });
      }
      setState(result);
    });

    return () => controller.abort();
  }, [postId, visit, attempt]);

  const originalUrl = state.status === "ready" ? state.article.originalUrl
    : state.originalUrl;

  return (
    <div data-home-reader className="min-h-screen bg-background">
      <header className="sticky top-0 z-40 border-b bg-background">
        <div className="mx-auto grid min-h-14 max-w-5xl grid-cols-[1fr_auto_1fr] items-center gap-1 px-3 sm:px-6">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label="목록으로 돌아가기"
            className="min-h-11 justify-self-start gap-1 px-2"
            onClick={() => {
              const entry = postId ? getHomeReaderEntry(postId, visit) : null;
              if (entry && window.history.length > 1) router.back();
              else router.replace(entry?.returnPath ?? "/");
            }}
          >
            <ChevronLeft aria-hidden="true" /> 목록
          </Button>
          <span aria-label="모봄" className="inline-flex items-center text-foreground">
            <MobomLogo size={25} pause />
          </span>
          {originalUrl && (
            <Button asChild variant="outline" size="sm" className="min-h-11 justify-self-end gap-1 px-2 sm:px-3">
              <a
                href={originalUrl}
                rel="noopener noreferrer"
                onClick={(event) => {
                  if (state.status === "ready" || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  if (!postId || !getHomeReaderEntry(postId, visit)) return;
                  // An in-flight or failed reader should not become an extra Back step.
                  event.preventDefault();
                  window.location.replace(originalUrl);
                }}
              >
                원문 보기 <ArrowUpRight aria-hidden="true" className="size-3.5" />
              </a>
            </Button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-6 pb-16 sm:px-6 sm:pt-8">
        {!postId || state.status === "missing" ? (
          <h1 className="text-lg font-semibold">이 글을 찾을 수 없어요.</h1>
        ) : state.status === "loading" ? (
          <p role="status" className="text-sm text-muted-foreground">글을 불러오는 중…</p>
        ) : state.status === "error" ? (
          <div className="space-y-3">
            <h1 className="text-lg font-semibold">글을 불러오지 못했어요.</h1>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => {
              setState({ status: "loading", originalUrl: state.originalUrl });
              setAttempt((count) => count + 1);
            }}>
              다시 시도
            </Button>
          </div>
        ) : (
          <ArticleBody article={state.article} visit={visit} />
        )}
      </main>
    </div>
  );
}

export function HomePostReader() {
  const params = useSearchParams();
  const post = params.get("post");
  const visit = params.get("visit");
  const postId = isHomeReaderPostId(post) ? post : null;

  return <Reader key={`${postId ?? ""}:${visit ?? ""}`} postId={postId} visit={visit} />;
}
