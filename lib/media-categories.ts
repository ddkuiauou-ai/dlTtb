import { sql } from "drizzle-orm";

// Match actual media destinations. A tweet ID, GIF or a subject tag doesn't
// establish video playback. YouTube and a separate video can coexist.
const youtubeHost = String.raw`(?:https?:)?//(?:[a-z0-9-]+\.)*(?:youtube(?:-nocookie)?\.com|youtu\.be)(?=[/?#\s"'<>]|$)`;
const youtubeUrl = youtubeHost + String.raw`(?!/redirect(?:[/?#]|$))`;
const file = String.raw`(?:https?:)?//[^\s"'<>{}/?#]+/[^\s"'<>?#]*\.(?:mp4|m4v|webm|mov|ogv|m3u8)(?=[?#\s"',<>)\]]|$)`;
const player = String.raw`(?:https?:)?//(?:(?:www\.)?instagram\.com/reel/|(?:player\.)?vimeo\.com/(?:video/)?(?=[0-9])|(?:www\.)?tiktok\.com/(?:@[^/\s]+/video/|embed/))[a-z0-9_-]+`;
const videoUrl = `(?!${youtubeHost})(?:${file}|${player})`;
const textLink = String.raw`(?:^|[\s("'<])`;
const attribute = String.raw`<(?:a|iframe|embed|video|source)(?=\s)[^>]*\s(?:href|src|data-src)\s*=\s*["']?`;
const inlineVideo = String.raw`<video(?=\s|>)[^>]*(?:>\s*<source[^>]*)?\s(?:data-)?src\s*=\s*["']?(?!${youtubeHost})(?:https?:)?//`;
const expandVideo = String.raw`\sonclick\s*=\s*["'][^>]*(?:mp4|video)[\w.]*\(\s*[^,>]+,\s*["']${videoUrl}`;

// Both the category index and the reader badges must use these predicates.
// Keep the fallback limited to the body. Never interpret HTML or run scripts.
export function postMedia(alias: "p" | "posts") {
  const p = sql.identifier(alias);
  const hasYouTube = sql<boolean>`(
    EXISTS (SELECT 1 FROM post_embeds e WHERE e.post_id = ${p}.id
      AND (lower(e.type) = 'youtube' OR e.url ~* ${"^" + youtubeUrl}))
    OR COALESCE(${p}.content, '') ~* ${textLink + youtubeUrl}
    OR COALESCE(${p}.content_html, '') ~* ${attribute + youtubeUrl}
  )`;
  const hasVideo = sql<boolean>`(
    EXISTS (SELECT 1 FROM post_embeds e WHERE e.post_id = ${p}.id
      AND lower(e.type) <> 'youtube' AND e.url !~* ${"^" + youtubeHost}
      AND e.url !~* '\\.gif([?#]|$)' AND COALESCE(e.mime_type,'') NOT ILIKE 'image/%'
      AND (lower(e.type) IN ('video','mp4') OR e.mime_type ILIKE 'video/%'
           OR e.url ~* ${"^" + videoUrl}))
    OR COALESCE(${p}.content, '') ~* ${textLink + videoUrl}
    OR COALESCE(${p}.content_html, '') ~* ${`${attribute}${videoUrl}|${inlineVideo}|${expandVideo}`}
  )`;
  return { hasYouTube, hasVideo };
}

export function displayCategories(categories: string[], flags: { hasVideo: boolean; hasYouTube: boolean }) {
  const labels = categories.filter(value => !/^(?:video|youtube|동영상|비디오|유튜브)$/i.test(value));
  if (flags.hasVideo) labels.push("동영상");
  if (flags.hasYouTube) labels.push("유튜브");
  return labels;
}
