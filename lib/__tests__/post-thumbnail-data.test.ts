import assert from "node:assert/strict";
import test from "node:test";
import { postThumbnail } from "../post-thumbnail-data";

const listUrl = "https://www.dogdrip.net/files/thumbnails/123/456/100x100.crop.jpg?t=123456789";
const url = "https://example.test/source.webp";
const row = {
  site: "dogdrip", yt_thumb: null, x_thumb: null,
  attachment: { url, width: 500, height: 600, mime_type: "image/webp", file_size: 27000000, is_animated: true },
  listThumbnailUrl: listUrl,
  listThumbnailMetadata: {
    width: 100, height: 100, file_size: 2400, mime_type: "image/webp", is_animated: false,
    probe_method: "range", reason: "ok",
  },
};

test("a list cover keeps its own measurements and does not replace the reader's image", () => {
  assert.deepEqual(postThumbnail(row), {
    thumbnail: url,
    thumbnailMeta: {
      width: 500, height: 600, bytes: 27000000, mime: "image/webp", animated: true,
      listUrl, listWidth: 100, listHeight: 100, listBytes: 2400, listMime: "image/webp", listAnimated: false,
    },
  });
  assert.deepEqual(postThumbnail({ ...row, attachment: null, listThumbnailMetadata: null }), {
    thumbnail: null, thumbnailMeta: { listUrl },
  });
});

test("embedded previews never inherit an unrelated image's measurements or publisher cover", () => {
  const yt_thumb = "https://img.youtube.com/vi/123456789ab/hqdefault.jpg";
  const x_thumb = "https://example.test/tweet.jpg";
  assert.deepEqual(postThumbnail({ ...row, yt_thumb, x_thumb }), { thumbnail: yt_thumb });
  assert.deepEqual(postThumbnail({ ...row, x_thumb }), { thumbnail: x_thumb });
  assert.deepEqual(postThumbnail({ ...row, yt_url: "https://youtu.be/123456789ab", attachment: null }), { thumbnail: null });
});

test("reject unsupported, denied or signed covers and mark an unmeasured attachment explicitly", () => {
  for (const changes of [
    { listThumbnailMetadata: { reason: "thumbnail_reported_403" } },
    { listThumbnailUrl: listUrl + "&token=fixture" },
    { listThumbnailUrl: "javascript:void(0)" },
    { site: "another-board" },
  ]) {
    assert.deepEqual(postThumbnail({
      ...row, ...changes, attachment: { url, height: -1, width: 0, file_size: null, mime_type: "text/html" },
    }), { thumbnail: url, thumbnailMeta: {} });
  }
});
