import { Suspense } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { HomePostReader } from "./reader";

export const metadata: Metadata = {
  title: "게시물 읽기 | 모봄",
  referrer: "no-referrer",
};

export default function ReadPostPage() {
  // Development reader fixtures remain available for the separate paid viewer.
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <Suspense fallback={<p role="status" className="mx-auto max-w-3xl px-4 py-8 text-sm text-muted-foreground">글을 불러오는 중…</p>}>
      <HomePostReader />
    </Suspense>
  );
}
