import { LIST_IMAGE_BYTE_LIMIT, LIST_IMAGE_PIXEL_LIMIT, type ThumbnailMeta } from './types';

// Use the exact published URL. In particular, Dogdrip's version parameter
// cannot be reconstructed from a post ID or timestamp.
export function isPublisherThumbnail(site: string, url: string): boolean {
  if (site === 'dogdrip') {
    return /^https:\/\/www\.dogdrip\.net\/files\/thumbnails\/(?:\d+\/)+100x100\.crop\.jpg\?t=\d+$/.test(url);
  }
  return site === 'inven' && /^https:\/\/upload\d*\.inven\.co\.kr\/upload\/\d{4}\/\d{2}\/\d{2}\/bbs\/thumb\/s\d+\.(?:webp|jpe?g|png|gif)$/.test(url);
}

// These are the publishers' own renditions. Never change the URL kept in the
// post or reader, or send unknown hosts and signed URLs through a resizer.
export function getListThumbnail(original: string, articleUrl = ''): string {
  // GIFs have a gallery still at the AVIF path. Many legacy PNGs and
  // JPEGs have no gallery rendition, so leave those alone.
  const ruli = /^(https:\/\/i[123]\.ruliweb\.com)\/(?:img|ori)\/(\d{2}\/\d{2}\/\d{2}\/[a-f0-9]+)\.(webp|gif|avif)$/.exec(original);
  if (ruli) return ruli[1] + '/thumb/' + ruli[2] + (ruli[3] === 'webp' ? '.webp' : '.avif');

  const youtube = /^(https:\/\/(?:img\.youtube\.com|i\.ytimg\.com))\/vi\/([\w-]{11})\/(?:maxres|sd|hq)default\.jpg$/.exec(original);
  if (youtube) return youtube[1] + '/vi_webp/' + youtube[2] + '/mqdefault.webp';

  const imgur = /^(https:\/\/i\.imgur\.com\/[a-zA-Z0-9]{7})(\.jpe?g)$/.exec(original);
  if (imgur) return imgur[1] + 'm' + imgur[2];

  const inven = /^(https:\/\/upload\d*\.inven\.co\.kr\/upload\/\d{4}\/\d{2}\/\d{2}\/bbs)\/i(\d+\.(?:webp|jpe?g|png|gif))(?:\?MW=800)?$/.exec(original);
  if (inven) return inven[1] + '/thumb/s' + inven[2];

  // Clien serves a fixed set of widths. Arbitrary card widths can fail.
  if (/^https:\/\/edgio\.clien\.net\/F01\/[\w/.-]+\?scale=width:740$/.test(original)) {
    return original.replace(/740$/, '480');
  }

  const slr = /^(https:\/\/media\.slrclub\.com\/\d{4}\/\d{2}\/)([\w-]+\.(?:jpe?g|png))$/.exec(original);
  if (slr) return slr[1] + 'thumb/' + slr[2];

  if (/^https:\/\/down\.humoruniv\.com\/{1,2}hwiparambbs\/data\/(?:editor\/pdswait|pds)\/[\w-]+\.(?:jpe?g|png|webp)$/.test(original)) {
    // The publisher's thumbnail endpoint expects a literal second '?'.
    return 'https://timg.humoruniv.com/thumb.php?url=' + original + '?SIZE=80x60';
  }

  // These boards publish a cover per article, which can be a different
  // photo from the same post. Only use it for that board's own attachments.
  const fm = /^https:\/\/image\.fmkorea\.com\/files\/attach\/new5\/(\d{8})\/(\d+)_\d+_[a-f0-9]{32}(?:\.(?:png|jpe?g|mp4\.thumb))?\.(?:webp|avif)$/.exec(original);
  if (fm && articleUrl === 'https://www.fmkorea.com/best/' + fm[2]) {
    return 'https://image.fmkorea.com/filesn/cache/thumb/' + fm[1] + '/' + fm[2] + '_70x50.crop.webp';
  }

  if (/^https:\/\/cdn[34]\.ppomppu\.co\.kr\/zboard\/data3\/\d{4}\/\d{4}\/[\w-]+\.(?:jpe?g|png|webp)$/.test(original)) {
    const post = /^https:\/\/www\.ppomppu\.co\.kr\/zboard\/view\.php\?id=(freeboard|ppomppu)&no=(\d+)$/.exec(articleUrl);
    if (post) return 'https://cdn4.ppomppu.co.kr/zboard/data/_thumb/' + post[1] + '/' + post[2].slice(-1) + '/small_' + post[2] + '.jpg';
  }

  return original;
}

// A missing measurement on a collected attachment is different from an old
// feed with no metadata at all (or a video provider's existing poster).
export function planListThumbnail(original: string | null, articleUrl: string, site: string, meta?: ThumbnailMeta) {
  const listed = meta?.listUrl && isPublisherThumbnail(site, meta.listUrl) ? meta.listUrl : null;
  const derived = original && getListThumbnail(original, articleUrl);
  const motion = meta?.animated ?? (/^image\/(?:gif|apng)$/i.test(meta?.mime ?? '') || /\.(?:gif|apng)(?:[?#]|$)/i.test(original ?? ''));
  // Older probes reported a WebP/AVIF content type without checking its frames.
  const unverifiedAnimation = meta != null && meta.animated == null &&
    (/^image\/(?:webp|avif)$/i.test(meta.mime ?? '') || /\.(?:webp|avif)(?:[?#]|$)/i.test(original ?? ''));
  const pixels = (meta?.width ?? 0) * (meta?.height ?? 0);
  const deferred = !!original && (motion || unverifiedAnimation || pixels >= LIST_IMAGE_PIXEL_LIMIT ||
    (meta != null && (!meta.bytes || meta.bytes >= LIST_IMAGE_BYTE_LIMIT)));

  // A measured heavy/animated cover must not get picked again by a URL rule.
  const unsafeCover = (meta?.listAnimated ?? /^image\/(?:gif|apng)$/i.test(meta?.listMime ?? '')) ||
    (meta?.listBytes ?? 0) >= LIST_IMAGE_BYTE_LIMIT ||
    (meta?.listWidth ?? 0) * (meta?.listHeight ?? 0) >= LIST_IMAGE_PIXEL_LIMIT;
  const cover = listed && !unsafeCover && listed !== original ? listed
    : derived && derived !== original && derived !== listed ? derived : null;
  return { src: cover ?? (deferred ? null : original), deferred, motion };
}
