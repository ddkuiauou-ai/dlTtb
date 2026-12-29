import { notFound } from "next/navigation";
import Link from "next/link";
import { currentEdition, readEdition, readIssue } from "@/lib/discovery/server";
import { discoveryCategories } from "@/lib/discovery/categories";
import { timeLabel } from "@/lib/discovery/edition";
import { IssueBack, IssueSourceJump, IssueSources } from "@/components/issue-sources";

export const dynamicParams = false;
export const revalidate = false;
type Props = { params:Promise<{id:string}> };

export async function generateStaticParams() {
  const edition = await readEdition(process.env.NODE_ENV==="development" && !process.env.MOBOM_HOME_KEY);
  return (edition?.issues ?? []).map(id=>({id}));
}

async function load({params}:Props) {
  const {id} = await params;
  const edition = await currentEdition();
  if (!edition) notFound();
  const story = await readIssue(edition,id);
  if (!story) notFound();
  return {story,base:edition.preview ? "/api/discovery/" : "/data/issue-media/"};
}

export async function generateMetadata(props:Props) {
  const {story} = await load(props);
  return { title:story.title+" · 모봄 이슈",description:story.summary,
    alternates:{canonical:"/issues/"+story.id+"/"} };
}

export default async function Page(props:Props) {
  const {story,base} = await load(props);
  const {title,summary,sources,media,category} = story;
  const sites = new Set(sources.map(s=>s.site)).size;
  const attribution = sources.find(s=>s.id===story.mediaSource);
  return <div className="min-h-screen bg-muted">
    <header className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-[820px] items-center justify-between px-4">
        <IssueBack/>
        <Link href="/" prefetch={false} className="text-lg font-extrabold tracking-tight">모봄</Link>
        <IssueSourceJump count={sources.length}/>
      </div>
    </header>
    <main className="mx-auto max-w-[820px] space-y-4 pb-12 sm:px-4 sm:pt-5">
      <article className="overflow-hidden border-y bg-card sm:rounded-xl sm:border" data-issue-id={story.id}>
        <div className="space-y-3 px-5 py-6 sm:px-8">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            <span className="text-teal-700 dark:text-teal-300">모봄 이슈</span>
            {category && Object.hasOwn(discoveryCategories,category) &&
              <Link href={"/"+discoveryCategories[category]+"/"} prefetch={false} className="rounded bg-muted px-2 py-1 hover:underline">{category}</Link>}
            <time dateTime={new Date(story.updated).toISOString()} className="ml-auto font-normal tabular-nums text-muted-foreground">{timeLabel(story.updated)}</time>
          </div>
          <h1 className="text-[24px] font-bold leading-snug tracking-tight break-keep [overflow-wrap:anywhere] sm:text-3xl">{title}</h1>
          <p className="text-[15px] leading-7 break-keep text-muted-foreground">{summary}</p>
          {story.body && <div className="whitespace-pre-line border-t pt-5 text-[17px] leading-8 [overflow-wrap:anywhere]">{story.body}</div>}
        </div>
        {media.length>0 && <figure className="flex flex-col items-center gap-2 pb-5">
          {media.map((m,i)=>m.video ?
            <video key={m.name} controls playsInline preload="metadata" src={base+m.name}
              className="max-h-[80svh] w-full bg-black" aria-label={title+" 영상 "+(i+1)}/> :
            // eslint-disable-next-line @next/next/no-img-element
            <img key={m.name} src={base+m.name} width={m.width} height={m.height} alt={title+" 사진 "+(i+1)}
              className="h-auto max-w-full" loading={i ? "lazy":"eager"}/>)}
          {attribution && <figcaption className="px-4 pt-2 text-xs text-muted-foreground">
            {story.partialMedia && "일부 첨부만 표시 · "}출처 · {attribution.name}
          </figcaption>}
        </figure>}
      </article>
      <section id="sources" tabIndex={-1} aria-labelledby="sources-title" className="scroll-mt-16 border-y bg-card px-5 py-5 sm:rounded-xl sm:border sm:px-8">
        <h2 id="sources-title" className="text-lg font-bold">출처
          <span className="ml-2 text-sm font-normal text-muted-foreground">{sites}곳 · {sources.length}개 글</span></h2>
        <IssueSources sources={sources}/>
      </section>
    </main>
  </div>;
}
