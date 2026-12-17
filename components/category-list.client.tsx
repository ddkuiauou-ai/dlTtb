"use client";

import { useRouter, usePathname } from "next/navigation";
import { getScopedRange } from "@/lib/feed-prefs";
import { ALL_RANGES } from "@/lib/types";
import { BrandIcon } from "./brand-icon";
import { brands } from "@/lib/brands";

const categories = [
  { label: "전체", slug: "all" },
  { label: "유머", slug: "humor" },
  { label: "감동", slug: "moving" },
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

export function CategoryList({ onNavigate, compact = false }: { onNavigate?: () => void; compact?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();

  const handleCategoryClick = (slug: string) => {
    (window as Window & { lastNavigationTime?: number }).lastNavigationTime = Date.now();
    const path = slug === "all" ? "/" : `/${slug}/`;
    const range = slug === "all" ? "24h" : getScopedRange("category", slug);
    const destination = range !== "24h" && ALL_RANGES.includes(range) ? `${path}?range=${range}` : path;
    router.push(destination);
    onNavigate?.();
  };

  return (
    <div className={compact ? "grid grid-cols-3 gap-1" : "grid grid-cols-4 gap-2"}>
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
              : compact ? "text-muted-foreground hover:bg-secondary hover:text-foreground" : "bg-secondary text-secondary-foreground hover:bg-secondary/75"
              }`}
          >
            {icon ? (
              <BrandIcon name={icon} aria-hidden="true" className="size-5" />
            ) : (
              <span className={compact ? "text-xs font-medium" : "text-sm font-semibold"}>{label}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
