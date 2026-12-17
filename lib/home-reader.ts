import type { Post } from '@/lib/types';

const STORAGE_KEY = 'mobom:home-reader-visit:v1';
const READER_PATH = '/read/';

export type HomeReaderEntry = {
  postId: string;
  visit: string;
  originalUrl: string | null;
  returnPath: string;
  thumbnail: string | null;
};

// The current tab can still navigate when its storage is unavailable.
let currentEntry: HomeReaderEntry | null = null;

export function isHomeReaderPostId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);
}

export function getHomeReaderHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value.trim())) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function getHomeReaderImageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const url = value.trim();
  if (/(?:^|\/)placeholder\.svg(?:[?#]|$)/i.test(url)) return null;
  if (/^\/(?![\/\\])[^\\\s]+$/.test(url)) return url;
  return getHomeReaderHttpUrl(url);
}

type ReaderSource = Pick<Post, "id" | "url" | "thumbnail" | "embed" | "hasYouTube" | "hasX" | "hoverPlayerKind">;

function getArticleThumbnail(post: ReaderSource) {
  // An embed's thumbnail is an illustration of the player, not an article photo.
  if (post.hasYouTube || post.hasX || post.hoverPlayerKind === 'youtube' || post.hoverPlayerKind === 'x' || post.embed?.type === 'youtube' || post.embed?.type === 'x') return null;
  return getHomeReaderImageUrl(post.thumbnail);
}

export function getHomeReaderPath(postId: string): string | null {
  return isHomeReaderPostId(postId) ? `${READER_PATH}?${new URLSearchParams({ post: postId })}` : null;
}

export function getHomeReaderHref(post: Post): string | null {
  if (post.readerAvailable !== undefined) {
    return post.readerAvailable ? getHomeReaderPath(post.id) : null;
  }
  const video = post.hoverPlayerKind === 'mp4' ? post.hoverPlayerUrl : post.embed?.type === 'mp4' ? post.embed.url : null;
  const text = typeof post.content === 'string' && post.content.replace(/[\s\u200B-\u200D\uFEFF]/g, '');
  if (!text && !getArticleThumbnail(post) && !getHomeReaderHttpUrl(video)) return null;
  return getHomeReaderPath(post.id);
}

export function beginHomeReaderVisit(post: ReaderSource): string {
  const visit = window.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const { pathname, search, hash } = window.location;
  currentEntry = {
    postId: post.id,
    visit,
    originalUrl: getHomeReaderHttpUrl(post.url),
    returnPath: pathname + search + hash,
    thumbnail: getArticleThumbnail(post),
  };
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(currentEntry));
  } catch { /* Keep the in-memory entry for this navigation. */ }
  return `${READER_PATH}?${new URLSearchParams({ post: post.id, visit })}`;
}

export function getHomeReaderEntry(postId: string, visit: string | null): HomeReaderEntry | null {
  if (!isHomeReaderPostId(postId) || !visit || !/^[A-Za-z0-9-]{1,80}$/.test(visit)) return null;
  if (currentEntry?.postId === postId && currentEntry.visit === visit) return currentEntry;

  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const entry = JSON.parse(raw) as Partial<HomeReaderEntry> | null;
    if (!entry || entry.postId !== postId || entry.visit !== visit || typeof entry.returnPath !== 'string') return null;
    const path = new URL(entry.returnPath, window.location.origin);
    // Home, category and fixture feeds live at the root or a single route segment.
    if (path.origin !== window.location.origin || !/^\/(?:[a-z][a-z0-9-]*\/?)?$/.test(path.pathname)) return null;
    return {
      postId,
      visit,
      originalUrl: getHomeReaderHttpUrl(entry.originalUrl),
      returnPath: path.pathname + path.search + path.hash,
      thumbnail: getHomeReaderImageUrl(entry.thumbnail),
    };
  } catch {
    return null;
  }
}
