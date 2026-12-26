import { noteReaderSource, recordReaderJson } from "@/lib/home-reader-timing";
import { getHomeReaderHttpUrl, getHomeReaderImageUrl, isHomeReaderPostId } from "@/lib/home-reader";

export type HomeReaderImage = { url: string; alt: string; size?: { width: number; height: number } };
export type HomeReaderRelatedPost = {
  id: string;
  title: string;
  site: string;
  siteName: string | null;
  originalUrl: string | null;
};

type ReaderData = {
  title: string;
  site: string | null;
  timestamp: string | null;
  originalUrl: string | null;
  content: string;
  contentHtml: string;
  thumbnail: string | null;
  images: HomeReaderImage[];
  videos: string[];
  clusterId: string | null;
  clusterMembers: HomeReaderRelatedPost[];
};

type ReaderDataResult = { status: "ready"; data: ReaderData } | { status: "missing" | "error" };

type PendingRequest = {
  promise: Promise<ReaderDataResult>;
  controller: AbortController;
  speculativeUntil: number | null;
  reload: boolean;
  readers: number;
};

const cacheLifetime = 45_000;
const cacheCapacity = 12;
const speculativeLifetime = 5_000;
const failed = { status: "error" } as const;
const cache = new Map<string, { data: ReaderData; expiresAt: number }>();
const pending = new Map<string, PendingRequest>();
let speculativeRequest: PendingRequest | null = null;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isImageDimension(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function readImages(value: unknown): HomeReaderImage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const image = asRecord(item);
    const url = getHomeReaderImageUrl(image?.url);
    if (!image || !url) return [];
    const { width, height } = image;
    const size = isImageDimension(width) && isImageDimension(height)
      ? { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) }
      : undefined;
    return [{ url, alt: asText(image.alt), size }];
  });
}

function readVideos(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const embed = asRecord(item);
    const type = asText(embed?.type).toLowerCase();
    const url = getHomeReaderHttpUrl(embed?.url);
    return (type === "mp4" || type === "video") && url ? [url] : [];
  });
}

function readClusterMembers(value: unknown, postId: string): HomeReaderRelatedPost[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set([postId]);
  return value.flatMap((item) => {
    const member = asRecord(item);
    if (!member || !isHomeReaderPostId(member.id) || seen.has(member.id)) return [];
    const title = asText(member.title);
    const site = asText(member.site);
    if (!title || !site) return [];
    seen.add(member.id);
    return [{
      id: member.id,
      title,
      site,
      siteName: asText(member.siteName) || null,
      originalUrl: getHomeReaderHttpUrl(member.url),
    }];
  });
}

function readData(value: unknown, postId: string): ReaderData | null {
  const post = asRecord(value);
  const title = asText(post?.title);
  if (!post || post.id !== postId || !title) return null;

  const timestamp = asText(post.timestamp);
  return {
    title,
    site: asText(post.siteName) || asText(post.site) || null,
    timestamp: timestamp && Number.isFinite(Date.parse(timestamp)) ? timestamp : null,
    originalUrl: getHomeReaderHttpUrl(post.url),
    content: asText(post.content),
    contentHtml: asText(post.contentHtml),
    thumbnail: getHomeReaderImageUrl(post.thumbnail),
    images: readImages(post.images),
    videos: Array.from(new Set(readVideos(post.embeds))),
    clusterId: asText(post.clusterId) || null,
    clusterMembers: readClusterMembers(post.clusterMembers, postId),
  };
}

function getCached(postId: string): ReaderData | null {
  const entry = cache.get(postId);
  if (!entry) return null;
  cache.delete(postId);
  if (entry.expiresAt <= Date.now()) return null;
  cache.set(postId, entry);
  return entry.data;
}

function cacheData(postId: string, data: ReaderData) {
  cache.set(postId, { data, expiresAt: Date.now() + cacheLifetime });
  if (cache.size > cacheCapacity) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

async function fetchData(postId: string, signal: AbortSignal, reload: boolean, speculative: boolean): Promise<ReaderDataResult> {
  try {
    const start = performance.now();
    const response = await fetch(`/data/posts/v1/${encodeURIComponent(postId)}.json`, {
      signal,
      mode: speculative ? "same-origin" : undefined,
      cache: reload ? "reload" : "default",
    });
    if (response.status === 404 || response.status === 410) return { status: "missing" };
    if (!response.ok) return failed;

    const json = await response.text();
    const received = performance.now();
    const value: unknown = JSON.parse(json);
    recordReaderJson(response.url, speculative, start, received, performance.now());
    const data = readData(value, postId);
    return data ? { status: "ready", data } : failed;
  } catch {
    return failed;
  }
}

function cancelRequest(postId: string, request: PendingRequest) {
  if (pending.get(postId) === request) pending.delete(postId);
  if (speculativeRequest === request) speculativeRequest = null;
  request.controller.abort();
}

function startRequest(postId: string, speculative: boolean, reload: boolean): PendingRequest {
  const controller = new AbortController();
  const timeout = speculative ? setTimeout(() => {
    if (request.readers === 0) cancelRequest(postId, request);
  }, speculativeLifetime) : undefined;
  const request: PendingRequest = {
    controller,
    speculativeUntil: speculative ? Date.now() + speculativeLifetime : null,
    reload,
    readers: 0,
    promise: fetchData(postId, controller.signal, reload, speculative).then((result) => {
      clearTimeout(timeout);
      if (pending.get(postId) === request) {
        pending.delete(postId);
        if (result.status === "ready") cacheData(postId, result.data);
      }
      if (speculativeRequest === request) speculativeRequest = null;
      return result;
    }),
  };
  pending.set(postId, request);
  return request;
}

export function canPrefetchFeedMedia(): boolean {
  if (typeof navigator === "undefined" || navigator.onLine === false) return false;
  const { connection } = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  return !connection?.saveData && connection?.effectiveType !== "2g" && connection?.effectiveType !== "slow-2g";
}

export function prefetchHomeReader(postId: string): void {
  if (typeof window === "undefined" || document.visibilityState !== "visible" || !canPrefetchFeedMedia()) return;
  if (!isHomeReaderPostId(postId) || speculativeRequest || pending.has(postId) || getCached(postId)) return;
  speculativeRequest = startRequest(postId, true, false);
}

function waitForRequest(postId: string, request: PendingRequest, signal: AbortSignal): Promise<ReaderDataResult> {
  request.readers++;
  return new Promise((resolve) => {
    let settled = false;

    function finish(result: ReaderDataResult) {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      request.readers--;
      resolve(result);
    }

    function onAbort() {
      finish(failed);
      // A reader remounted in the same turn can adopt the foreground request.
      queueMicrotask(() => {
        if (request.readers > 0) return;
        if (request.speculativeUntil !== null && Date.now() < request.speculativeUntil) return;
        cancelRequest(postId, request);
      });
    }

    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
    void request.promise.then(finish);
  });
}

// Keep one foreground response (including a fast 404) until the destination
// mounts. This is an explicit click, not speculation on touch or pointer-down.
let opening: { postId: string; request: PendingRequest } | undefined;
export function startHomeReaderNavigation(postId: string) {
  if (!isHomeReaderPostId(postId)) return;
  opening = undefined;
  if (getCached(postId) || pending.has(postId)) return;
  const request = startRequest(postId, false, false);
  opening = { postId, request };
  noteReaderSource(postId, "network");
  const timer = setTimeout(() => {
    if (opening?.request === request) opening = undefined;
    if (!request.readers && pending.get(postId) === request) cancelRequest(postId, request);
  }, speculativeLifetime);
  // A response may arrive before React mounts. It remains available for a
  // same-turn remount without forcing a second request for a missing file.
  if (typeof timer === "object") timer.unref?.();
}

export function getHomeReaderData(postId: string, signal: AbortSignal, retry: boolean): Promise<ReaderDataResult> {
  if (signal.aborted || !isHomeReaderPostId(postId)) return Promise.resolve(failed);
  if (opening?.postId === postId) {
    const handoff = opening;
    if (retry) opening = undefined;
    else {
      queueMicrotask(() => { if (opening === handoff) opening = undefined; });
      return waitForRequest(postId, handoff.request, signal);
    }
  }
  if (retry) {
    cache.delete(postId);
  } else {
    const data = getCached(postId);
    if (data) {
      noteReaderSource(postId, "memory");
      return Promise.resolve({ status: "ready", data });
    }
  }

  const existing = pending.get(postId);
  const request = existing && (!retry || existing.reload) ? existing : startRequest(postId, false, retry);
  noteReaderSource(postId, request.speculativeUntil === null ? "network" : "prefetch");
  const result = waitForRequest(postId, request, signal);
  if (request.speculativeUntil === null) return result;

  // A failed speculative fetch must not change what happens on an actual click.
  return result.then((response) => {
    if (response.status === "ready" || signal.aborted) return response;
    const data = getCached(postId);
    if (data) return { status: "ready", data };
    noteReaderSource(postId, "network");
    const next = pending.get(postId);
    const foreground = next?.speculativeUntil === null ? next : startRequest(postId, false, true);
    return waitForRequest(postId, foreground, signal);
  });
}
