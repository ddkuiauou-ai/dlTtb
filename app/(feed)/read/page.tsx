import { Suspense } from "react";
import type { Metadata } from "next";
import { HomePostReader } from "./reader";

export const metadata: Metadata = {
  title: "게시물 읽기 | 모봄",
  referrer: "no-referrer",
};

export default function ReadPostPage() {
  return (
    <Suspense fallback={<p role="status" className="mx-auto max-w-3xl px-4 py-8 text-sm text-muted-foreground">글을 불러오는 중…</p>}>
      <HomePostReader />
    </Suspense>
  );
}
