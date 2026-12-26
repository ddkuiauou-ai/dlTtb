import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getListThumbnail, isPublisherThumbnail, planListThumbnail } from '../list-thumbnail';
import { canDrawFeedPreview, deferredPreviewMode, drawFeedPreview, prepaintMode, PreviewRequiresHover } from '../feed-image-preview';

test('a tall measured still can be expensive to raster even when small on the wire', () => {
  const url = 'https://cdn.instiz.net/file3/example';
  const photo = { bytes: 757283, width: 1636, height: 4722, animated: false, mime: 'image/jpeg' };
  assert.equal(prepaintMode(url, photo), 'prepaint');
  assert.equal(prepaintMode(url.replace('.net/', '.net.example.org/'), photo), undefined);
  assert.equal(prepaintMode(url, { ...photo, width: 637, height: 2048 }), 'prepaint');
  assert.equal(prepaintMode(url, { ...photo, width: 1280, height: 1024 }), undefined);
  for (const changes of [{ width: 260 }, { width: 2000 }, { bytes: 1_000_000 }, { mime: 'image/png' },
    { animated: true }, { animated: undefined }]) {
    assert.equal(prepaintMode(url, { ...photo, ...changes }), undefined);
  }
});

test('a verified publisher cover is independent of the original and its probe', () => {
  const listUrl = 'https://www.dogdrip.net/files/thumbnails/193/549/740/100x100.crop.jpg?t=1797746054';
  const original = 'https://www.dogdrip.net/dvs/d/26/12/20/abc.webp';
  const article = 'https://www.dogdrip.net/740549193';
  assert.equal(isPublisherThumbnail('dogdrip', listUrl), true);
  for (const bad of [listUrl.split('?')[0], listUrl + '&signature=test',
    listUrl.replace('.net/', '.net.example.org/'), listUrl.replace('100x100', '800x800')]) {
    assert.equal(isPublisherThumbnail('dogdrip', bad), false);
  }
  assert.equal(isPublisherThumbnail('inven', listUrl), false);
  assert.deepEqual(planListThumbnail(original, article, 'dogdrip', { listUrl, animated: true, bytes: 2300 }),
    { src: listUrl, deferred: true, motion: true });
  assert.equal(planListThumbnail(null, article, 'dogdrip', { listUrl }).src, listUrl);
  assert.equal(planListThumbnail(original, article, 'dogdrip', { listUrl, listAnimated: true }).src, null);
  assert.equal(planListThumbnail(original, article, 'dogdrip', { listUrl, listBytes: 1_000_000 }).src, null);
});

test('only a safe still enters the immediate loading path', () => {
  const photo = 'https://img-cdn.theqoo.net/photo.jpg';
  for (const meta of [{}, { bytes: 1_000_000 }, { bytes: 1, animated: true },
    { bytes: 1, mime: 'image/gif' }, { bytes: 1, mime: 'image/apng' }, { bytes: 20_000, mime: 'image/webp' },
    { bytes: 100_000, width: 800, height: 10_000 }]) {
    const result = planListThumbnail(photo, '', 'theqoo', meta);
    assert.equal(result.src, null);
    assert.equal(result.deferred, true);
  }
  assert.equal(planListThumbnail(photo, '', 'theqoo', { bytes: 999_999 }).src, photo);
  assert.equal(planListThumbnail(photo, '', 'theqoo', { bytes: 20_000, mime: 'image/webp', animated: false }).src, photo);
  assert.equal(planListThumbnail(photo, '', 'theqoo').src, photo);
  assert.equal(planListThumbnail('https://example.org/photo.GIF?i=1', '', 'theqoo').src, null);
  const gif = 'https://upload3.inven.co.kr/upload/2026/12/20/bbs/i123.gif';
  const listUrl = getListThumbnail(gif);
  assert.equal(planListThumbnail(gif, '', 'inven', { animated: true }).src, listUrl);
  assert.equal(planListThumbnail(gif, '', 'inven', { listUrl, listAnimated: true }).src, null);
});

test('a tall signed Arca JPEG uses display-only drawing and keeps its original URL', () => {
  const url = 'https://ac.arca.live/example/photo.jpg?expires=123&key=fixture';
  const photo = { width: 1280, height: 3676, bytes: 319199, animated: false, mime: 'image/jpeg' };
  assert.equal(planListThumbnail(url, '', 'arca', photo).src, url);
  assert.equal(prepaintMode(url, photo), 'prepaint');
  assert.equal(canDrawFeedPreview(url, photo), false);
  assert.equal(prepaintMode(url, { ...photo, height: 1800 }), undefined);
  assert.equal(prepaintMode(url, { ...photo, animated: true }), undefined);
  assert.equal(prepaintMode(url.replace('.live/', '.live.example/'), photo), undefined);
});

test('Damoang WebP uses a single resize axis only for measured, supported JPEG paths', () => {
  const url = 'https://s3.damoang.net/data/editor/2612/abc.jpg';
  const photo = { width: 1968, height: 1890, bytes: 84462, mime: 'image/webp', animated: false };
  assert.equal(prepaintMode(url, photo), 'fit-width');
  assert.equal(prepaintMode(url, { ...photo, height: 960 }), 'fit-height');
  assert.equal(prepaintMode(url, { ...photo, mime: 'image/jpeg' }), 'prepaint');
  for (const path of [url + '?v=2', url.replace('.jpg', '.png'), url.replace('.jpg', '.jpeg')]) {
    assert.equal(prepaintMode(path, photo), undefined);
    assert.equal(canDrawFeedPreview(path, photo), false);
  }
  for (const changes of [{ bytes: 1_000_000 }, { animated: true }, { height: undefined }, { width: 600 }]) {
    assert.equal(prepaintMode(url, { ...photo, ...changes }), undefined);
  }
});

test('automatic previews require a measured still or a verified animation range endpoint', () => {
  const photo = 'https://example.test/long.jpg';
  const still = { bytes: 2_000_000, width: 800, height: 20_000, animated: false, mime: 'image/jpeg' };
  assert.equal(deferredPreviewMode(photo, still), 'still');
  for (const changes of [{ bytes: 2_000_001 }, { height: 20_001 }, { height: undefined },
    { animated: undefined }, { animated: true }, { bytes: undefined }, { mime: 'image/gif' }]) {
    assert.equal(deferredPreviewMode(photo, { ...still, ...changes }), null);
  }
  const clip = 'https://s3.damoang.net/data/editor/2612/abc.webp';
  const motion = { bytes: 7_800_976, width: 999, height: 919, animated: true, mime: 'image/webp' };
  assert.equal(deferredPreviewMode(clip, motion), 'range');
  assert.equal(deferredPreviewMode(clip, { ...motion, bytes: 65536 }), null);
  assert.equal(deferredPreviewMode(clip, { ...motion, width: 10_000 }), null);
  assert.equal(deferredPreviewMode(clip + '?token=opaque', motion), null);
  assert.equal(deferredPreviewMode(clip.replace('.net/', '.net.example.test/'), motion), null);
  assert.equal(deferredPreviewMode(clip), null);
});

test('a Damoang JPEG response is cancelled and leaves the native WebP fallback available', async t => {
  let cancelled = false;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), {
    headers: { 'content-type': 'image/jpeg', 'content-length': '1769106' },
  }));
  const url = 'https://s3.damoang.net/data/editor/2612/abc.jpg';
  await assert.rejects(drawFeedPreview(url, new AbortController().signal, 'fit-width'),
    error => error instanceof Error && !(error instanceof PreviewRequiresHover));
  assert.equal(cancelled, true);
});

test('a changed CDN response stops preview loading before its body is decoded', async t => {
  for (const headers of [
    { 'content-type': 'image/jpeg', 'content-length': '1000000' },
    { 'content-type': 'image/gif', 'content-length': '4000' },
  ]) {
    let cancelled = false;
    const fetchMock = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
      assert.match(new Headers(init.headers).get('accept') ?? '', /image\/webp/);
      return new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers });
    });
    await assert.rejects(drawFeedPreview('https://img-cdn.theqoo.net/photo.jpg', new AbortController().signal), PreviewRequiresHover);
    assert.equal(cancelled, true);
    fetchMock.mock.restore();
  }
});

test('compact thumbnails use the same publisher and media ID', () => {
  const pairs = [
    ['https://i3.ruliweb.com/img/26/12/20/abc123.webp', 'https://i3.ruliweb.com/thumb/26/12/20/abc123.webp'],
    ['https://i1.ruliweb.com/ori/26/12/20/abc123.gif', 'https://i1.ruliweb.com/thumb/26/12/20/abc123.avif'],
    ['https://i.imgur.com/w7Qm8kf.jpeg', 'https://i.imgur.com/w7Qm8kfm.jpeg'],
    ['https://img.youtube.com/vi/abc-ef_1234/maxresdefault.jpg', 'https://img.youtube.com/vi_webp/abc-ef_1234/mqdefault.webp'],
    ['https://upload3.inven.co.kr/upload/2026/12/20/bbs/i123.jpg?MW=800', 'https://upload3.inven.co.kr/upload/2026/12/20/bbs/thumb/s123.jpg'],
    ['https://upload3.inven.co.kr/upload/2026/12/20/bbs/i0123980695771446.gif', 'https://upload3.inven.co.kr/upload/2026/12/20/bbs/thumb/s0123980695771446.gif'],
    ['https://edgio.clien.net/F01/2026/12/123/abc.png?scale=width:740', 'https://edgio.clien.net/F01/2026/12/123/abc.png?scale=width:480'],
    ['https://media.slrclub.com/2612/20/abc.jpeg', 'https://media.slrclub.com/2612/20/thumb/abc.jpeg'],
    ['https://down.humoruniv.com/hwiparambbs/data/pds/img-1.webp', 'https://timg.humoruniv.com/thumb.php?url=https://down.humoruniv.com/hwiparambbs/data/pds/img-1.webp?SIZE=80x60'],
  ];
  for (const [original, preview] of pairs) {
    assert.equal(getListThumbnail(original), preview);
    assert.equal(getListThumbnail(preview), preview);
  }
});

test('only the originating board can supply a compact article cover', () => {
  const fm = 'https://image.fmkorea.com/files/attach/new5/20261220/12345_78_0123456789abcdef0123456789abcdef.mp4.thumb.webp';
  const pp = 'https://cdn3.ppomppu.co.kr/zboard/data3/2026/1220/900w_abc.png';
  const fmPage = 'https://www.fmkorea.com/best/12345';
  const ppPage = 'https://www.ppomppu.co.kr/zboard/view.php?id=freeboard&no=012380';
  assert.equal(getListThumbnail(fm, fmPage), 'https://image.fmkorea.com/filesn/cache/thumb/20261220/12345_70x50.crop.webp');
  assert.equal(getListThumbnail(pp, ppPage), 'https://cdn4.ppomppu.co.kr/zboard/data/_thumb/freeboard/0/small_012380.jpg');
  assert.equal(getListThumbnail(fm, fmPage + '6'), fm);
  assert.equal(getListThumbnail(pp, ppPage.replace('freeboard', 'other')), pp);
  for (const image of [fm, pp]) {
    assert.equal(getListThumbnail(image), image);
    assert.equal(getListThumbnail(image, 'https://example.org/12345'), image);
    const query = image + '?signature=fixture';
    assert.equal(getListThumbnail(query, image === fm ? fmPage : ppPage), query);
  }
});

test('unknown hosts, query strings, small images and unsupported paths are preserved', () => {
  for (const src of [
    '/local.png',
    'https://i.imgur.com/w7Qm8kf.jpeg?token=test',
    'https://i.imgur.com/w7Qm8kf.gif',
    'https://i1.ruliweb.com.example.org/img/26/12/20/abc123.webp',
    'https://i1.ruliweb.com/img/26/12/20/abc123.webp?signature=test',
    'https://i1.ruliweb.com/cmt/26/12/20/abc123.jpg',
    'https://i1.ruliweb.com/img/21/06/01/abc123.png',
    'https://upload3.inven.co.kr/upload/2026/12/20/bbs/i123.jpg?MW=80',
    'https://edgio.clien.net/F01/2026/12/123/abc.png?scale=width:740&v=1',
    'https://img.youtube.com/vi/abc-ef_1234/default.jpg',
    'https://media.slrclub.com/2612/20/photo.png?key=fixture',
    'https://down.humoruniv.com/hwiparambbs/data/pds/abc.jpg?next=other',
    'https://down.humoruniv.com.example.org/hwiparambbs/data/pds/abc.png',
  ]) {
    assert.equal(getListThumbnail(src), src);
  }
});

test('only measured formats and paths are eligible for canvas previews', () => {
  const sources = [
    'https://img-cdn.theqoo.net/photo.jpg',
    'https://s3.damoang.net/data/editor/2612/abc.jpeg',
    'https://i.aagag.com/o/image.webp',
    'https://file1.bobaedream.co.kr/humor/2026/12/20/11/abc_123.jpg',
    'https://file1.bobaedream.co.kr/humor/2026/12/20/11/abc_123.webp',
  ];
  for (const src of sources) {
    assert.equal(canDrawFeedPreview(src), true);
    assert.equal(canDrawFeedPreview(src + '?token=opaque'), false);
    assert.equal(canDrawFeedPreview(src.replace(/\.\w+$/, '.gif')), false);
    assert.equal(canDrawFeedPreview(src.replace('://', '://other.')), false);
  }
  assert.equal(canDrawFeedPreview('https://img-cdn.theqoo.net.example.org/photo.jpg'), false);
  assert.equal(canDrawFeedPreview('https://s3.damoang.net/data/editor/2612/abc.jpeg',
    { bytes: 856202, mime: 'image/webp', animated: false }), false);
  for (const src of [
    'https://www.dogdrip.net/dvs/d/26/12/20/0123456789abcdef0123456789abcdef.webp',
    'https://btcdn.etoland.co.kr/static/media/freebbs/2026/1220/file.jpg',
    'https://file1.bobaedream.co.kr/humor/2026/12/20/11/abc_123.png',
    'https://i.aagag.com/o/image.jpg',
  ]) assert.equal(canDrawFeedPreview(src), false);
});
