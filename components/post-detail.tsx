"use client";

import { useEffect, useRef, useState } from "react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { BrandIcon } from "@/components/brand-icon";
import { getCommunityName } from "@/lib/community-sites";
import { getHomeReaderHttpUrl } from "@/lib/home-reader";
import {
  ThumbsUp,
  MessageCircle,
  Eye,
  ArrowLeft,
} from "lucide-react";
import Link from "next/link";

import type { getPostDetail } from "@/lib/queries";
import { useKeywordManifest } from "@/hooks/use-keyword-manifest";

export type ModalArticle = NonNullable<Awaited<ReturnType<typeof getPostDetail>>>;

export function PostDetail({ post, onBack }: { post: ModalArticle; onBack: () => void }) {
  const [copied, setCopied] = useState(false);
  const shareUrl = getHomeReaderHttpUrl(post.url);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const { getKeywordLink } = useKeywordManifest();

  const copyShareLink = async () => {
    if (!shareUrl) return;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
      } else {
        const ta = document.createElement("textarea");
        ta.value = shareUrl;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (e) {
      console.error("Failed to copy share link", e);
    }
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString("ko-KR", {
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  // Normalize enrichment arrays
  const categories = Array.isArray(post.categories) ? post.categories : [];
  const tags = Array.isArray(post.keywords) ? post.keywords : [];
  const hasYouTube = categories.includes('유튜브') || post.embeds.some((e) => e.type === 'youtube');
  const hasX = post.embeds.some((e) => e.type === 'X');

  // Enhance media UX inside crawled HTML (open large images in new tab)
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      // If user clicks an image without a link, open original in new tab
      if (target.tagName === 'IMG') {
        const img = target as HTMLImageElement;
        const parentLink = img.closest('a');
        if (!parentLink && img.src) {
          window.open(img.src, '_blank', 'noopener,noreferrer');
        }
      }
    };
    el.addEventListener('click', handler);
    return () => el.removeEventListener('click', handler);
  }, [post.id]);

  // Effect to handle cross-origin videos via client-side fetch and blob URL
  useEffect(() => {
    const contentEl = contentRef.current;
    if (!contentEl) return;

    const videos = contentEl.querySelectorAll('video');

    videos.forEach(async (video) => {
      let originalSrc = video.src;
      if (!originalSrc) {
        const source = video.querySelector('source');
        if (source) {
          originalSrc = source.src;
        }
      }

      if (originalSrc && (originalSrc.startsWith('http:') || originalSrc.startsWith('https:'))) {
        // Avoid re-fetching blob URLs
        if (originalSrc.startsWith('blob:')) {
          return;
        }

        // Set a loading state
        video.style.opacity = '0.5';
        const poster = video.poster;
        video.poster = ''; // Clear poster to show loading state if any

        try {
          const response = await fetch(originalSrc, { referrerPolicy: 'no-referrer' });

          if (!response.ok) {
            throw new Error(`Failed to fetch video: ${response.status} ${response.statusText}`);
          }

          const videoBlob = await response.blob();
          const blobUrl = URL.createObjectURL(videoBlob);

          video.src = blobUrl;
          video.style.opacity = '1';
          video.poster = poster; // Restore original poster
        } catch (error) {
          console.error("Video preview unavailable", error instanceof Error ? error.name : "error");
          // Indicate the error on the video element itself
          video.style.opacity = '0.2';
          video.poster = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0iI2ZmZmZmZiI+PHBhdGggZD0iTTEyIDJDNi40OCA MiAyIDYuNDggMiAxMnM0LjQ4IDEwIDEwIDEwIDEwLTQuNDggMTAtMTBTMTcuNTIgMiAxMiAyem0wIDE4Yy00LjQxIDAtOC0zLjU5LTgtOHMzLjU5LTggOC04IDggMy41OSA4IDh6TTExIDE1aDJ2MmgxMXYtMnpNMT EgN2gydjZoLTF6Ii8+PC9zdmc+'; // Simple error icon
        }
      }
    });
  }, [post.id]);

  useEffect(() => {
    const el = contentRef.current;
    const enrichments = Array.isArray(post.imageEnrichments) ? post.imageEnrichments : [];
    if (!el || enrichments.length === 0) return;

    const normalizeUrl = (raw: string) => {
      if (!raw) return '';
      try {
        const url = new URL(raw, typeof window !== 'undefined' ? window.location.href : 'https://example.invalid');
        if (url.protocol === 'http:') url.protocol = 'https:';
        return url.href;
      } catch {
        return raw;
      }
    };

    const enrichmentMap = new Map<string, (typeof enrichments)[number]>();
    for (const item of enrichments) {
      if (!item?.imageUrl) continue;
      const full = normalizeUrl(item.imageUrl);
      const noHash = full.split('#')[0] ?? full;
      const noQuery = noHash.split('?')[0] ?? noHash;
      for (const key of [full, noHash, noQuery]) {
        if (key && !enrichmentMap.has(key)) enrichmentMap.set(key, item);
      }
    }

    const ensureFigure = (img: HTMLImageElement) => {
      const existing = img.closest('figure');
      if (existing) {
        existing.classList.add('reader-ai-figure');
        return existing as HTMLElement;
      }

      const wrapper = document.createElement('figure');
      wrapper.classList.add('reader-ai-figure');
      wrapper.dataset.aiWrapper = '1';

      const anchor = img.closest('a');
      const parent = anchor?.parentElement ?? img.parentElement;
      if (!parent) return null;

      if (anchor && anchor.contains(img) && anchor.querySelectorAll('img').length === 1 && anchor.textContent?.trim() === '') {
        parent.insertBefore(wrapper, anchor);
        wrapper.appendChild(anchor);
      } else {
        parent.insertBefore(wrapper, img);
        wrapper.appendChild(img);
      }

      return wrapper;
    };

    const buildCaption = (item: (typeof enrichments)[number]) => {
      const caption = document.createElement('figcaption');
      caption.classList.add('ai-figcaption');

      const titleRow = document.createElement('div');
      titleRow.classList.add('ai-figcaption-title');
      titleRow.textContent = 'AI 이미지 설명';
      caption.appendChild(titleRow);

      const captionText = document.createElement('p');
      captionText.classList.add('ai-figcaption-text');
      captionText.textContent = item.caption?.trim() || '설명을 가져오지 못했습니다.';
      caption.appendChild(captionText);

      const detailsContent: HTMLElement[] = [];

      if (Array.isArray(item.labels) && item.labels.length > 0) {
        const dd = document.createElement('dd');
        dd.textContent = item.labels.map((label: unknown) => String(label)).join(', ');
        const dt = document.createElement('dt');
        dt.textContent = '키워드';
        detailsContent.push(dt, dd);
      }

      if (Array.isArray(item.ocrLines)) {
        const lines = item.ocrLines.map((line: unknown) => String(line).trim()).filter(Boolean);
        if (lines.length > 0) {
          const dt = document.createElement('dt');
          dt.textContent = 'OCR';
          const dd = document.createElement('dd');
          lines.forEach((line, idx) => {
            const span = document.createElement('span');
            span.textContent = line;
            dd.appendChild(span);
            if (idx < lines.length - 1) dd.appendChild(document.createElement('br'));
          });
          detailsContent.push(dt, dd);
        }
      }

      if (Array.isArray(item.objects) && item.objects.length > 0) {
        const formatted = item.objects.map((obj: { name?: string; count?: number; confidence?: number }) => {
          const parts = [String(obj?.name ?? '')];
          if (typeof obj?.count === 'number' && obj.count > 0) parts.push(`x${obj.count}`);
          if (typeof obj?.confidence === 'number') parts.push(`${Math.round(obj.confidence * 100)}%`);
          return parts.filter(Boolean).join(' ');
        }).filter(Boolean);
        if (formatted.length > 0) {
          const dt = document.createElement('dt');
          dt.textContent = '감지 객체';
          const dd = document.createElement('dd');
          dd.textContent = formatted.join(', ');
          detailsContent.push(dt, dd);
        }
      }

      if (item.safety && typeof item.safety === 'object') {
        const safetyEntries = Object.entries(item.safety as Record<string, unknown>)
          .filter(([, value]) => typeof value === 'number');
        if (safetyEntries.length > 0) {
          const dt = document.createElement('dt');
          dt.textContent = '안전성';
          const dd = document.createElement('dd');
          dd.textContent = safetyEntries
            .map(([key, value]) => `${key}: ${(value as number).toFixed(2)}`)
            .join(', ');
          detailsContent.push(dt, dd);
        }
      }

      if (item.model) {
        const dt = document.createElement('dt');
        dt.textContent = '모델';
        const dd = document.createElement('dd');
        dd.textContent = String(item.model);
        detailsContent.push(dt, dd);
      }

      if (item.enrichedAt) {
        try {
          const dt = document.createElement('dt');
          dt.textContent = '생성 시간';
          const dd = document.createElement('dd');
          const date = new Date(String(item.enrichedAt));
          dd.textContent = Number.isNaN(date.valueOf())
            ? String(item.enrichedAt)
            : date.toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
          detailsContent.push(dt, dd);
        } catch {
          /* ignore date parse errors */
        }
      }

      if (detailsContent.length > 0) {
        const details = document.createElement('details');
        details.classList.add('ai-figcaption-details');
        const summary = document.createElement('summary');
        summary.textContent = '추가 정보 보기';
        details.appendChild(summary);

        const dl = document.createElement('dl');
        dl.classList.add('ai-figcaption-meta');
        detailsContent.forEach((node) => dl.appendChild(node));
        details.appendChild(dl);
        caption.appendChild(details);
      }

      return caption;
    };

    const applyCaptions = () => {
      const images = Array.from(el.querySelectorAll<HTMLImageElement>('img'));
      images.forEach((img) => {
        const srcAttr = img.getAttribute('src') || img.currentSrc || img.src;
        if (!srcAttr) return;
        const normalizedSrc = normalizeUrl(srcAttr);
        const lookupKeys = [
          normalizedSrc,
          normalizedSrc.split('#')[0] ?? normalizedSrc,
          normalizedSrc.split('?')[0] ?? normalizedSrc,
        ];

        let data: (typeof enrichments)[number] | undefined;
        for (const key of lookupKeys) {
          if (!key) continue;
          data = enrichmentMap.get(key);
          if (data) break;
        }

        if (!data) return;

        const figure = ensureFigure(img);
        if (!figure) return;

        const signature = JSON.stringify({
          caption: data.caption ?? '',
          labels: Array.isArray(data.labels) ? data.labels : [],
          ocr: Array.isArray(data.ocrLines) ? data.ocrLines : [],
          model: data.model ?? '',
          safety: data.safety ?? null,
          enrichedAt: data.enrichedAt ?? '',
        });

        if (figure.dataset.aiCaptionKey === signature && figure.querySelector('.ai-figcaption')) {
          return;
        }

        figure.querySelectorAll('.ai-figcaption').forEach((node) => node.remove());
        const caption = buildCaption(data);
        figure.appendChild(caption);
        figure.dataset.aiCaptionKey = signature;
      });
    };

    // Initial pass once content is ready
    applyCaptions();

    // Observe future changes (lazy image loading, ads stripped, etc.)
    const observer = new MutationObserver(() => {
      // Run in next frame to batch rapid mutations
      requestAnimationFrame(applyCaptions);
    });
    observer.observe(el, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
    };
  }, [post.id, post.imageEnrichments, post.imageEnrichmentUpdatedAt]);

  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" className="mb-4" onClick={onBack}>
        <ArrowLeft className="h-4 w-4 mr-2" />
        목록으로 돌아가기
      </Button>

      {/* Post Header */}
      <Card>
        <CardHeader className="space-y-4">
          <div className="flex items-center justify-between">
            <Badge variant="secondary">{getCommunityName(post.site, post.siteName)}</Badge>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              {hasYouTube && <BrandIcon name="youtube" className="h-3.5 w-3.5" />}
              {hasX && <BrandIcon name="X" className="h-3.5 w-3.5" />}
              <Eye className="h-4 w-4" />
              <span>{post.viewCount?.toLocaleString?.() ?? 0}</span>
            </div>
          </div>

          <h1 className="text-2xl md:text-3xl font-bold text-foreground leading-tight">
            {post.title}
          </h1>

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Avatar className="h-8 w-8">
                {post.avatar ? (
                  <AvatarImage src={post.avatar} alt={post.author ?? "Avatar"} />
                ) : (
                  <AvatarFallback>{post.author?.[0] ?? "?"}</AvatarFallback>
                )}
              </Avatar>
              <div>
                <div className="font-medium text-sm">
                  {post.author ?? "익명"}
                </div>
                <div className="text-xs text-muted-foreground">
                  {formatDate(post.timestamp)}
                </div>
              </div>
            </div>
          </div>

          {/* Categories & Tags (LLM Enrichment) */}
          {(categories.length > 0 || tags.length > 0) && (
            <div className="mt-2 space-y-2">
              {categories.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">카테고리</span>
                  {categories.map((c: string | number, idx: number) => (
                    <Badge key={`cat-${idx}`} variant="secondary">
                      {String(c)}
                    </Badge>
                  ))}
                </div>
              )}
              {tags.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">태그</span>
                  {tags.map((t: string | number, idx: number) => (
                    <Link key={`tag-${idx}`} href={getKeywordLink(String(t))}>
                      <span
                        className="inline-flex items-center rounded-full border bg-muted px-2 py-0.5 text-xs text-foreground hover:bg-accent hover:underline"
                      >
                        #{String(t)}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}
        </CardHeader>
      </Card>

      {/* Post Content */}
      <Card>
        <CardContent className="p-6">
          <div
            ref={contentRef}
            className="reader reader--dialog"
            dangerouslySetInnerHTML={{ __html: post.contentHtml || "" }}
          />
        </CardContent>
      </Card>

      <div className="flex items-center gap-4 text-sm text-muted-foreground">
        <span className="flex items-center gap-2">
          <ThumbsUp className="h-4 w-4" /> 추천 {post.likeCount ?? 0}
        </span>
        <span className="flex items-center gap-2">
          <MessageCircle className="h-4 w-4" /> 댓글 {post.commentCount ?? 0}
        </span>
        {shareUrl && <Button className="ml-auto" variant="outline" size="sm" onClick={copyShareLink}>
          {copied ? "복사됨!" : "공유하기"}
        </Button>}
      </div>
    </div>
  );
}
