"use client";

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { Show } from '@clerk/react';
import { READ_POSTS_KEY, subscribeToReadPosts } from '@/lib/read-marker';

interface ReadRecord {
  ts: number;
  title: string;
  url?: string;
}

interface ReadPost extends ReadRecord {
  id: string;
}

const linkClassName = "text-sm text-muted-foreground hover:text-foreground truncate block";

export function ReadPostList() {
  const [readPosts, setReadPosts] = useState<ReadPost[]>([]);

  const loadReadPosts = () => {
    try {
      const raw = localStorage.getItem(READ_POSTS_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      if (!parsed || typeof parsed !== "object") {
        setReadPosts([]);
        return;
      }

      const sortedPosts = Object.entries(parsed as Record<string, unknown>)
        .reduce<ReadPost[]>((acc, [id, value]) => {
          if (!value || typeof value !== "object" || Array.isArray(value)) {
            return acc;
          }
          const record = value as Partial<ReadRecord>;
          if (typeof record.ts !== "number" || typeof record.title !== "string") {
            return acc;
          }
          const url = typeof record.url === "string" ? record.url : undefined;
          acc.push({ id, ts: record.ts, title: record.title, url });
          return acc;
        }, [])
        .sort((a, b) => b.ts - a.ts)
        .slice(0, 20); // Show top 20 most recent

      setReadPosts(sortedPosts);
    } catch (e) {
      console.error("Failed to load read posts from localStorage", e);
    }
  };

  useEffect(() => {
    return subscribeToReadPosts(loadReadPosts);
  }, []);

  if (readPosts.length === 0) {
    return null; // Don't show the section if there are no read posts
  }

  return (
    <div className="p-4 border-t border-gray-200">
      <h3 className="font-semibold mb-2 text-sm text-foreground">최근 읽은 글</h3>
      <ul className="space-y-2">
        {readPosts.map(post => (
          <li key={post.id}>
            <Show when="signed-in">
              <Link
                href={`/posts/${post.id}`}
                className={linkClassName}
                title={post.title}
              >
                {post.title}
              </Link>
            </Show>
            <Show when="signed-out">
              <a
                href={post.url ?? `/posts/${post.id}`}
                className={linkClassName}
                title={post.title}
                target="_blank"
                rel="noopener noreferrer"
              >
                {post.title}
              </a>
            </Show>
          </li>
        ))}
      </ul>
    </div>
  );
}
