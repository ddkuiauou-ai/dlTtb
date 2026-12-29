"use client";

import { useState } from "react";
import { ArrowLeft, Layers3 } from "lucide-react";
import { useRouter } from "next/navigation";
import { timeLabel, type Source } from "@/lib/discovery/edition";
import { markPostAsRead } from "@/lib/read-marker";

function cameFromFeed() {
  try { return sessionStorage.getItem("mobom:issue-from")===location.pathname; }
  catch { return false; }
}

export function IssueBack() {
  const router = useRouter();
  return <button type="button" className="flex min-h-10 items-center gap-1 text-sm font-medium"
    onClick={()=>{
      if (window.history.length>1 && (cameFromFeed() ||
        document.referrer.startsWith(location.origin+"/"))) router.back();
      else router.push("/");
    }}><ArrowLeft size={17} aria-hidden/> 목록</button>;
}

export function IssueSourceJump({ count }: { count: number }) {
  // An in-page jump should not consume the Back step to the feed.
  return <a href="#sources" className="flex min-h-10 items-center gap-1.5 px-1 text-sm font-semibold text-teal-700 dark:text-teal-300"
    onClick={event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = document.getElementById("sources");
      if (!target) return;
      event.preventDefault();
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
    }}>
    <Layers3 size={16} aria-hidden/> 출처 {count}
  </a>;
}

export function IssueSources({sources}:{sources:Source[]}) {
  const [byComments,sort] = useState(false);
  const ordered = byComments ? [...sources].sort((a,b)=>(b.comments ?? -1)-(a.comments ?? -1)) : sources;
  return <>
    <div className="mt-3 flex gap-1.5 text-xs">
      {["시간순","댓글순"].map((label,i)=><button key={label} type="button" aria-pressed={byComments===!!i}
        onClick={()=>sort(!!i)} className="cursor-pointer rounded-md px-3 py-2 text-muted-foreground aria-pressed:bg-foreground aria-pressed:font-semibold aria-pressed:text-background">{label}</button>)}
    </div>
    <ol className="mt-3 divide-y border-t">
      {ordered.map(s=><li key={s.id}><a href={s.url} rel="noopener noreferrer"
        onClick={e=>{ if (e.button===0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) markPostAsRead(s); }}
        className="group flex items-center gap-4 py-3.5">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <strong className="text-teal-700 dark:text-teal-300">{s.name}</strong>
            <time dateTime={new Date(s.time).toISOString()}>{new Date(s.time+9*3600000).getUTCFullYear()}.{timeLabel(s.time)}</time>
            {s.comments!=null && <span>댓글 {s.comments.toLocaleString("ko-KR")}</span>}
          </div>
          <span className="text-[15px] font-medium leading-6 break-keep group-hover:underline [overflow-wrap:anywhere]">{s.title}</span>
        </div>
      </a></li>)}
    </ol>
  </>;
}
