import { getHomeReaderImageUrl } from "@/lib/home-reader";
import { getHomeReaderData, type HomeReaderImage } from "@/lib/home-reader-data";

export type ReaderArticle = {
  id: string;
  title: string;
  site: string | null;
  timestamp: string | null;
  originalUrl: string | null;
  content: string;
  images: HomeReaderImage[];
  videos: string[];
};

export type ReaderResult =
  | { status: "ready"; article: ReaderArticle }
  | { status: "missing"; originalUrl: string | null }
  | { status: "error"; originalUrl: string | null };

function readCrawledHtml(html: string, originalUrl: string | null): { content: string; images: HomeReaderImage[] } {
  if (!html) return { content: "", images: [] };

  // Parse into an inert template. Only plain text and checked image URLs leave it.
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content.querySelectorAll("script, style, template, noscript, iframe, object, embed, svg, form, [hidden]")
    .forEach((node) => node.remove());
  template.content.querySelectorAll("br, p, div, li, blockquote, figcaption, h1, h2, h3, h4, h5, h6")
    .forEach((node) => node.after("\n"));

  const images = Array.from(template.content.querySelectorAll("img[src]")).flatMap((image) => {
    const src = image.getAttribute("src")?.trim();
    if (!src) return [];
    try {
      const url = getHomeReaderImageUrl(originalUrl ? new URL(src, originalUrl).href : src);
      return url ? [{ url, alt: image.getAttribute("alt")?.trim() ?? "" }] : [];
    } catch {
      return [];
    }
  });

  return {
    content: (template.content.textContent ?? "").replace(/\n\s*\n\s*\n/g, "\n\n").trim(),
    images,
  };
}

export async function loadReaderArticle(
  postId: string,
  fallback: { originalUrl: string | null; thumbnail: string | null },
  signal: AbortSignal,
  retry: boolean,
): Promise<ReaderResult> {
  const failed = { status: "error", originalUrl: fallback.originalUrl } as const;

  try {
    const result = await getHomeReaderData(postId, signal, retry);
    if (signal.aborted) return failed;
    if (result.status === "missing") {
      return { status: "missing", originalUrl: fallback.originalUrl };
    }
    if (result.status !== "ready") return failed;

    const { title, site, timestamp, content: plainContent, contentHtml, images: structuredImages, videos } = result.data;
    const originalUrl = result.data.originalUrl ?? fallback.originalUrl;
    const fromHtml = !plainContent || structuredImages.length === 0
      ? readCrawledHtml(contentHtml, originalUrl)
      : null;
    const content = plainContent || fromHtml?.content || "";
    const bodyImages = structuredImages.length > 0 ? structuredImages : fromHtml?.images ?? [];
    const thumbnail = result.data.thumbnail ?? fallback.thumbnail;
    const images = bodyImages.length > 0 || !thumbnail || videos.length > 0
      ? bodyImages
      : [{ url: thumbnail, alt: "" }];
    if (!content && images.length === 0 && videos.length === 0) {
      return { status: "missing", originalUrl };
    }

    return {
      status: "ready",
      article: {
        id: postId,
        title,
        site,
        timestamp,
        originalUrl,
        content,
        images: Array.from(new Map(images.map((image) => [image.url, image])).values()),
        videos,
      },
    };
  } catch {
    return failed;
  }
}
