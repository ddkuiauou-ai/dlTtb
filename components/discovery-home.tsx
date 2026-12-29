import Link from "next/link";
import { CirclePlay, Images, Laugh, Heart, MessageCircleMore, Sparkles, EyeOff, Lightbulb } from "lucide-react";
import { DiscoveryInserts } from "./discovery-inserts";
import { FeedShell } from "./feed-shell";
import PostGrid from "./post-grid";
import { DiscoveryLinks } from "@/context/home-post-links";
import { recordHomeRotation } from "@/lib/queries";
import type { Edition } from "@/lib/discovery/edition";
import { publishedIssues, timeLabel } from "@/lib/discovery/edition";

const shortcuts = [
  ["유머","humor",Laugh],["짤","zzal",Images],["동영상","video",CirclePlay],
  ["감동","moving",Heart],["정보","info",Lightbulb],["후기","review",MessageCircleMore],
  ["후방","back",EyeOff],["전체","all",Sparkles],
] as const;

export default async function DiscoveryHome({edition}:{edition:Edition}) {
  const {feature,spread} = edition.sections;
  if (!edition.preview) {
    for (const range of ["3h","24h"] as const) {
      await recordHomeRotation(range,edition.rotation.filter(p=>p.range===range));
    }
  }
  return <DiscoveryLinks issues={publishedIssues(edition)} preview={edition.preview}>
    <FeedShell refreshOnPull previewKeywords={edition.keywords}>
      <div data-compact-home-feed data-discovery-home className="grid min-w-0 gap-5">
        {feature.length>0 && <PostGrid title="지금 볼 만한 글" initialPosts={feature} enablePaging={false}
          compact={{title:"지금 볼 만한 글",period:timeLabel(edition.end)+" 기준",accent:"feature"}}/>}
        {spread.length>0 && <PostGrid title="여러 곳에서 화제" initialPosts={spread} enablePaging={false}
          compact={{title:"여러 곳에서 화제",period:"최근 12시간",accent:"spread"}}/>}
        <nav aria-label="카테고리 바로가기" className="grid grid-cols-4 gap-1.5 @min-[650px]/home:grid-cols-8">
          {shortcuts.map(([label,key,Icon])=><Link prefetch={false} key={key} href={"/"+key+"/"}
            className="flex min-h-10 items-center justify-center gap-1.5 rounded-lg border bg-card px-1 text-[13px] font-semibold transition-colors hover:border-teal-600 hover:text-teal-700 dark:hover:text-teal-300">
            <Icon size={16} aria-hidden className="text-muted-foreground"/>{label}
          </Link>)}
        </nav>
        <DiscoveryInserts pause={edition.sections.pause} again={edition.sections.again}
          slots={edition.preview && edition.testSlots}>
          <PostGrid title="최신" compact={{title:"최신",period:"24시간 · 작성순"}} layout="list" mode="fresh"
            initialPosts={edition.fresh} excludedPostIds={edition.omit}
            jsonBase={edition.preview?"/api/discovery":"/data/home/v1/24h/fresh"} enablePaging/>
        </DiscoveryInserts>
      </div>
    </FeedShell>
  </DiscoveryLinks>;
}
