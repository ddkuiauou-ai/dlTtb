import { sql } from "drizzle-orm";
import { getHomeReaderHttpUrl } from "./home-reader";
import { isPublisherThumbnail } from "./list-thumbnail";
import { postImages, posts } from "./schema";
import { LIST_IMAGE_BYTE_LIMIT, LIST_IMAGE_PIXEL_LIMIT, type ThumbnailMeta } from "./types";

type ImageFields = {
  width?: number | null;
  height?: number | null;
  file_size?: number | null;
  mime_type?: string | null;
  is_animated?: boolean | null;
};

type Attachment = ImageFields & { url: string };

// Return the URL and its measurements from a single attachment. Among suitable
// pictures prefer a measured still, then a smaller download, with a stable tie break.
export const feedAttachment = sql<Attachment | null>`(
  SELECT json_build_object(
    'url', i.url, 'width', i.width, 'height', i.height,
    'file_size', i.file_size, 'mime_type', i.mime_type, 'is_animated', i.is_animated
  )
  FROM ${postImages} i
  WHERE i.post_id = ${posts.id}
    -- The crawler can mark other attachments from this board with the same
    -- reason. Only skip the CDN that also refused anonymous browser requests.
    AND NOT (i.url LIKE 'https://simg.donga.com/%' AND i.file_size IS NULL
      AND i.image_metadata->>'probe_reason' IS NOT DISTINCT FROM 'cdn_prior_401')
  ORDER BY CASE
    WHEN i.width < 80 OR i.height < 60 THEN 4
    -- Prefer an automatic still to unmeasured files, motion or oversized
    -- originals when no attachment qualifies for immediate loading.
    WHEN (i.file_size >= ${LIST_IMAGE_BYTE_LIMIT} OR i.width::bigint * i.height >= ${LIST_IMAGE_PIXEL_LIMIT})
      AND i.file_size BETWEEN 1 AND ${2 * LIST_IMAGE_BYTE_LIMIT} AND i.width::bigint * i.height BETWEEN 1 AND ${2 * LIST_IMAGE_PIXEL_LIMIT}
      AND i.is_animated IS FALSE AND i.mime_type IN ('image/jpeg','image/png','image/webp','image/avif') THEN 2
    WHEN i.file_size >= ${LIST_IMAGE_BYTE_LIMIT}
      OR i.width::bigint * i.height >= ${LIST_IMAGE_PIXEL_LIMIT}
      OR COALESCE(i.is_animated, i.mime_type IN ('image/gif','image/apng') OR i.url ~* '[.](gif|apng)([?#]|$)') THEN 3
    WHEN i.file_size > 0 AND i.is_animated IS FALSE THEN 0
    WHEN i.file_size > 0 AND COALESCE(i.mime_type, '') NOT IN ('image/webp', 'image/avif')
      AND i.url !~* '[.](webp|avif)([?#]|$)' THEN 1
    ELSE 3
  END, CASE WHEN i.height >= i.width::bigint * 4 THEN 1 ELSE 0 END,
  i.file_size ASC NULLS LAST, i.url ASC
  LIMIT 1
)`;

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function imageMime(value: unknown): value is string {
  return typeof value === "string" && /^image\/[a-z0-9+.-]+$/i.test(value);
}

// The crawler also records probe state and HTTP diagnostics. Only publish the
// fields needed to decide which URL should be requested by a card.
export function postThumbnail(row: {
  site: string;
  yt_thumb: string | null;
  x_thumb: string | null;
  yt_url?: string | null;
  x_url?: string | null;
  attachment: Attachment | null;
  listThumbnailUrl: string | null;
  listThumbnailMetadata: unknown;
}) {
  const embed = row.yt_thumb || row.x_thumb;
  if (embed) return { thumbnail: embed };
  const image = row.attachment;
  const meta: ThumbnailMeta = {};
  if (positive(image?.width)) meta.width = image.width;
  if (positive(image?.height)) meta.height = image.height;
  if (positive(image?.file_size)) meta.bytes = image.file_size;
  if (imageMime(image?.mime_type)) meta.mime = image.mime_type;
  if (typeof image?.is_animated === "boolean") meta.animated = image.is_animated;

  const list = row.listThumbnailMetadata as (ImageFields & { reason?: string }) | null;
  const url = getHomeReaderHttpUrl(row.listThumbnailUrl);
  if (!row.yt_url && !row.x_url && url && isPublisherThumbnail(row.site, url)
    && list?.reason !== "thumbnail_reported_403") {
    meta.listUrl = url;
    if (positive(list?.width)) meta.listWidth = list.width;
    if (positive(list?.height)) meta.listHeight = list.height;
    if (positive(list?.file_size)) meta.listBytes = list.file_size;
    if (imageMime(list?.mime_type)) meta.listMime = list.mime_type;
    if (typeof list?.is_animated === "boolean") meta.listAnimated = list.is_animated;
  }
  return {
    thumbnail: image?.url || null,
    // An empty object marks an attachment that has not yet been measured.
    ...(image || meta.listUrl ? { thumbnailMeta: meta } : {}),
  };
}
