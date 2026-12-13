"use client";

import { useRouter, usePathname } from "next/navigation";
import { getScopedRange } from "@/lib/feed-prefs";
import { BrandIcon } from "./brand-icon";
import { brands } from "@/lib/brands";

const categories = [
  { label: "전체", slug: "all" },
  { label: "유머", slug: "humor" },
  { label: "동영상", slug: "video" },
  { label: "유튜브", slug: "youtube", icon: "youtube" as keyof typeof brands },
  { label: "정보", slug: "info" },
  { label: "IT", slug: "it" },
  { label: "스포츠", slug: "sports" },
  { label: "게임", slug: "game" },
  { label: "질문", slug: "qna" },
  { label: "후기", slug: "review" },
  { label: "뉴스", slug: "news" },
  { label: "토론", slug: "debate" },
  { label: "후방", slug: "back" },
  { label: "짤", slug: "zzal" },
  { label: "정치", slug: "politics" },
  { label: "쇼핑", slug: "shopping" },
  { label: "기타", slug: "etc" },
];

export function CategoryList({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const router = useRouter();

  const handleCategoryClick = (slug: string) => {
    // Set a global timestamp to signal that a navigation is in progress.
    (window as Window & { lastNavigationTime?: number }).lastNavigationTime = Date.now();

    // 1. Get the stored range for this category, defaulting to 24h
    const range = getScopedRange('category', slug, '24h');

    // 2. Construct the destination URL
    const destination = range === '24h' ? `/${slug}` : `/${slug}/${range}`;

    // 3. Navigate
    router.push(destination);
    onNavigate?.();
  };

  return (
    <div className="grid grid-cols-4 gap-2">
      {categories.map(({ label, slug, icon }) => {
        const href = `/${slug}`;
        const isActive = pathname === href || pathname.startsWith(`${href}/`) || (slug === "all" && pathname === "/");

        return (
          <button
            type="button"
            key={slug}
            onClick={() => handleCategoryClick(slug)}
            aria-label={icon ? label : undefined}
            aria-current={isActive ? "page" : undefined}
            className={`flex min-h-9 items-center justify-center whitespace-nowrap rounded-md px-1 py-1.5 transition-colors ${isActive
              ? "bg-primary text-primary-foreground"
              : "bg-secondary text-secondary-foreground hover:bg-secondary/75"
              }`}
          >
            {icon ? (
              <BrandIcon name={icon} aria-hidden="true" className="size-5" />
            ) : (
              <span className="font-semibold text-sm">{label}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
