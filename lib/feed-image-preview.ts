import { LIST_IMAGE_BYTE_LIMIT, LIST_IMAGE_PIXEL_LIMIT, type ThumbnailMeta } from './types';

// Keep the ordinary <img> path for origins where a canvas copy introduced
// long tasks on first scroll. Only prepaint the remaining measured formats.
const readableJpeg = /^https:\/\/(?:img-cdn\.theqoo\.net\/[\w-]+|s3\.damoang\.net\/data\/editor\/\d{4}\/[\w-]+)\.jpe?g$/i;
const displayOnly = /^https:\/\/(?:file1\.bobaedream\.co\.kr\/[\w/-]+\.(?:jpe?g|webp)|i\.aagag\.com\/o\/[\w-]+\.webp)$/i;

const previewWidth = 176;
const previewHeight = 128;

// Large decoded surfaces can stall the first GPU raster even for an 80KB file.
export function prepaintMode(src: string, meta?: ThumbnailMeta) {
  if (meta?.animated !== false || !meta.bytes || meta.bytes < 0 || meta.bytes >= LIST_IMAGE_BYTE_LIMIT) return;
  if (!meta.width || !meta.height || meta.width < 0 || meta.height < 0) return;
  const pixels = meta.width * meta.height;
  const tall = meta.height > meta.width * 2;
  const minPixels = tall && src.startsWith('https://cdn.instiz.net/') ? 1_250_000 : 1_500_000;
  if (pixels < minPixels || pixels >= LIST_IMAGE_PIXEL_LIMIT) return;
  // Use the publisher's signed URL unchanged. This host only allows display
  // as an image, so shrink large stills on the existing display-only path.
  if (tall && src.startsWith('https://ac.arca.live/') && meta.mime === 'image/jpeg') return 'prepaint';
  if (src.startsWith('https://s3.damoang.net/') && meta.mime === 'image/webp') {
    // Only these .jpg URLs returned the compact WebP to fetch. PNG URLs
    // can return a much larger file, so leave them on the native <img> path.
    if (!readableJpeg.test(src) || !src.endsWith('.jpg')) return;
    return meta.width * previewHeight > meta.height * previewWidth ? 'fit-height' : 'fit-width';
  }
  if (/^https:\/\/(?:cdn\.instiz\.net|img-cdn\.theqoo\.net|s3\.damoang\.net|file1\.bobaedream\.co\.kr)\//.test(src)
      && (meta.mime === 'image/jpeg' || meta.mime === 'image/webp')) return 'prepaint';
}

export function canDrawFeedPreview(src: string, meta?: ThumbnailMeta) {
  // On Damoang a browser image request negotiates the measured WebP, while
  // fetch for the same .jpg can return a much larger JPEG and trip the limit.
  if (src.startsWith('https://s3.damoang.net/') && meta?.mime === 'image/webp' && meta.animated === false) return false;
  return readableJpeg.test(src) || displayOnly.test(src);
}

const prefixBytes = 64 * 1024;

// Only used when the publisher has no usable cover. The larger still budget
// applies to a card that stays in view, never to virtual overscan or SSR.
export function deferredPreviewMode(src: string, meta?: ThumbnailMeta) {
  if (meta?.animated === false && meta.bytes && meta.bytes > 0 && meta.bytes <= 2 * LIST_IMAGE_BYTE_LIMIT &&
      meta.width && meta.width > 0 && meta.height && meta.height > 0 && meta.width * meta.height <= 2 * LIST_IMAGE_PIXEL_LIMIT &&
      /^image\/(?:jpeg|png|webp|avif)$/i.test(meta.mime ?? '')) return 'still';
  // Only this path reliably allowed anonymous range requests from the home
  // page. A short animation would fit in the prefix, so keep it hover-only.
  if (meta?.animated && meta.bytes && meta.bytes > prefixBytes && meta.width && meta.height &&
      meta.width * meta.height < LIST_IMAGE_PIXEL_LIMIT &&
      /^https:\/\/s3\.damoang\.net\/data\/editor\/\d{4}\/[\w-]+\.(?:webp|gif)$/i.test(src)) return 'range';
  return null;
}

// A small, tab-local set of already painted tiles for the reverse journey.
// 64 × 176 × 128 RGBA pixels is 5.5 MiB. Never retain original bitmaps.
const tiles = new Map<string, HTMLCanvasElement>();

export function cachedFeedPreview(src: string) {
  const tile = tiles.get(src);
  if (tile) {
    tiles.delete(src);
    tiles.set(src, tile);
  }
  return tile;
}

export class PreviewImageLoadError extends Error {}
export class PreviewRequiresHover extends Error {}

async function loadFirstFrame(src: string, signal: AbortSignal) {
  if (typeof ImageDecoder === 'undefined') throw new PreviewRequiresHover();
  const response = await fetch(src, {
    signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
    headers: { Range: `bytes=0-${prefixBytes - 1}`, Accept: 'image/avif,image/webp,image/*,*/*;q=0.8' },
  });
  const length = Number(response.headers.get('content-length'));
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (response.status !== 206 || length !== prefixBytes || (type !== 'image/webp' && type !== 'image/gif')) {
    await response.body?.cancel();
    throw new PreviewRequiresHover();
  }
  const blob = await response.blob();
  signal.throwIfAborted();
  if (blob.size !== prefixBytes) throw new PreviewRequiresHover();
  // The stream can end before subsequent frames. Only paint a complete frame.
  const decoder = new ImageDecoder({ type, data: blob.stream() });
  try {
    const frame = await decoder.decode({ frameIndex: 0, completeFramesOnly: false });
    if (frame.complete) return frame.image;
    frame.image.close();
    throw new PreviewRequiresHover();
  } finally {
    decoder.close();
  }
}

type PrepaintMode = NonNullable<ReturnType<typeof prepaintMode>>;
export type PreviewMode = NonNullable<ReturnType<typeof deferredPreviewMode>> | PrepaintMode;

// Measuring a row during a fast jump can unmount and remount it a frame
// later. Share the tile until painting finishes. Deferred originals and
// partial animations remain tied to their visible card and cancel immediately.
const pending = new Map<string, {
  canvas: HTMLCanvasElement;
  ready: Promise<HTMLCanvasElement>;
  controller: AbortController;
  readers: number;
}>();

export function startFeedPreview(src: string, mode?: PrepaintMode) {
  let task = pending.get(src);
  if (!task) {
    const canvas = document.createElement('canvas');
    const controller = new AbortController();
    const ready = drawFeedPreview(src, controller.signal, mode, canvas).finally(() => {
      if (pending.get(src) === task) pending.delete(src);
    });
    task = { canvas, ready, controller, readers: 0 };
    pending.set(src, task);
  }
  const current = task;
  current.readers++;
  return {
    canvas: current.canvas,
    ready: current.ready,
    release() {
      if (--current.readers || pending.get(src) !== current) return;
      window.setTimeout(() => {
        if (current.readers || pending.get(src) !== current) return;
        pending.delete(src);
        current.controller.abort();
      }, 100);
    },
  };
}

async function loadBitmap(src: string, signal: AbortSignal, mode?: PreviewMode) {
  if (mode === 'range') return loadFirstFrame(src, signal);
  if (mode === 'still' || mode === 'prepaint' || displayOnly.test(src)) {
    const image = new Image();
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    if (mode === 'still') image.fetchPriority = 'low';
    await new Promise<void>((resolve, reject) => {
      const cancel = () => {
        image.removeAttribute('src');
        reject(signal.reason);
      };
      signal.addEventListener('abort', cancel, { once: true });
      image.onload = () => {
        signal.removeEventListener('abort', cancel);
        resolve();
      };
      image.onerror = () => {
        signal.removeEventListener('abort', cancel);
        reject(new PreviewImageLoadError());
      };
      image.src = src;
    });
    await image.decode();
    await new Promise(requestAnimationFrame);
    return image;
  }
  if (!readableJpeg.test(src)) throw new Error('Unsupported preview source');
  const response = await fetch(src, {
    signal, credentials: 'omit', referrerPolicy: 'no-referrer',
    // Some image hosts negotiate a smaller WebP for the same .jpg URL.
    headers: { Accept: 'image/avif,image/webp,image/jpeg,image/*;q=0.8' },
  });
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if ((mode === 'fit-width' || mode === 'fit-height') && mime === 'image/jpeg') {
    // Some origins negotiate the small WebP only for an <img> request.
    // Cancel the JPEG before reading it and use the native fallback.
    void response.body?.cancel().catch(() => {});
    throw new Error('Expected a WebP preview');
  }
  if (Number(response.headers.get('content-length')) >= LIST_IMAGE_BYTE_LIMIT ||
      mime === 'image/gif' || mime === 'image/apng') {
    void response.body?.cancel().catch(() => {});
    throw new PreviewRequiresHover();
  }
  if (!response.ok || !['image/jpeg', 'image/webp', 'image/avif'].includes(mime ?? '')) {
    throw new Error('No supported preview');
  }
  // Passing the encoded blob lets the browser decode asynchronously. Resizing
  // a loaded HTMLImageElement can synchronously decode the full image again.
  const blob = await response.blob();
  signal.throwIfAborted();
  if (blob.size >= LIST_IMAGE_BYTE_LIMIT) throw new PreviewRequiresHover();
  // Resize from encoded bytes before uploading to the GPU. Specifying just
  // the limiting axis preserves the actual aspect ratio for the cover crop.
  if (mode === 'fit-width') return createImageBitmap(blob, { resizeWidth: previewWidth, resizeQuality: 'medium' });
  if (mode === 'fit-height') return createImageBitmap(blob, { resizeHeight: previewHeight, resizeQuality: 'medium' });
  return createImageBitmap(blob);
}

export async function drawFeedPreview(src: string, signal: AbortSignal, mode?: PreviewMode, target?: HTMLCanvasElement) {
  // A virtual row (or a Strict Mode ref) can be detached in the same commit.
  await Promise.resolve();
  signal.throwIfAborted();
  const bitmap = await loadBitmap(src, signal, mode);
  try {
    signal.throwIfAborted();
    const tile = target ?? document.createElement('canvas');
    tile.width = previewWidth;
    tile.height = previewHeight;
    const context = tile.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    const width = 'displayWidth' in bitmap ? bitmap.displayWidth : bitmap.width;
    const height = 'displayHeight' in bitmap ? bitmap.displayHeight : bitmap.height;
    const scale = Math.max(tile.width / width, tile.height / height);
    const w = width * scale;
    const h = height * scale;
    const top = height > width * 2 ? 0 : (tile.height - h) / 2;
    context.drawImage(bitmap, (tile.width - w) / 2, top, w, h);
    tiles.set(src, tile);
    if (tiles.size > 64) tiles.delete(tiles.keys().next().value!);
    return tile;
  } finally {
    if ('close' in bitmap) bitmap.close();
  }
}
