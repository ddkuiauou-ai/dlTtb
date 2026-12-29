import { cluster, similarHeadlines, type Group } from "./cluster";
import { canIndex, exclusion, hasInterest, hour, isLight, isTopical, mixWindows, observations, rank, type Pick } from "./rank";
import type { Corpus, Post } from "./model";
import type { Issue, Media, Section, Source } from "./edition";

// Broad discovery and recent momentum are two different signals. A single
// fast-growing post can be featured, but never counted as cross-site.
export function selectEdition(corpus: Corpus) {
  const {end} = corpus;
  const valid = corpus.posts.filter(p => p.time <= end && canIndex(p));
  const duplicates = new Map<string,string>();
  const groups = cluster(valid,duplicates);
  const seen = observations(corpus.visits,end);
  return { groups, seen, duplicates, ...arrangeSections(groups,seen,end) };
}

export function arrangeSections(groups: Group[], seen: ReturnType<typeof observations>, end: number) {
  const period = (hours:number) => rank(groups, seen, end, hours);
  const three = period(3), six = period(6), twelve = period(12), day = period(24);
  const mix = mixWindows(three, six, twelve);
  const byScore = (a:Pick,b:Pick) => b.score-a.score || b.lead.time-a.lead.time || a.lead.id.localeCompare(b.lead.id);
  const used: Pick[] = [];
  const cap = new Map<string,number>();
  const sections: Record<Section,Pick[]> = { feature:[],spread:[],pause:[],again:[] };
  function fill(section:Section, list:Pick[], count:number) {
    for (const item of list) {
      if (sections[section].length >= count) break;
      if (used.some(p=>p.group===item.group || similarHeadlines(p.recent,item.recent))) continue;
      if (!item.lead.url || (cap.get(item.lead.site) ?? 0)>=3) continue;
      if (isTopical(item) && sections[section].some(isTopical)) continue;
      cap.set(item.lead.site, (cap.get(item.lead.site) ?? 0)+1);
      used.push(item);
      sections[section].push(item);
    }
  }
  const spreading = [...twelve].filter(p=>p.sites>=2).sort(byScore);
  fill("feature", mix.filter(hasInterest), 2);
  fill("feature", [...mix, ...three.sort(byScore), ...twelve.sort(byScore)], 4);
  const today = day.sort(byScore);
  // A reappearance needs a real quiet interval before the latest wave.
  // Continuous circulation is already represented by the spread score.
  const returns = today.filter(p=>resurfacingGap(p) >= 72*hour);
  const lightReturns = returns.filter(p=>p.eligible.some(s=>s.labels.some(t=>["유머","감동"].includes(t))));
  fill("again", [...lightReturns,...returns.filter(isLight)], 2);
  fill("spread", spreading, 6);
  fill("pause", today.filter(hasInterest), 3);
  fill("again", [...returns.filter(isLight), ...returns], 2);
  return { sections, used };
}

export function resurfacingGap(p: Pick) {
  const previous = p.eligible[p.eligible.length - p.recent.length - 1];
  const comeback = p.recent.at(-1);
  if (!previous || !comeback || !p.eligible.some(s=>s.site!==p.lead.site)) return 0;
  return comeback.time - previous.time;
}

export function sourceList(pick:Pick, seen:ReturnType<typeof observations>): Source[] {
  return pick.eligible.filter(p=>p.url).map(p=>{
    const visit = seen.get(p.id);
    return { id:p.id, title:p.title, url:p.url!, name:p.name, site:p.site, time:p.time,
      comments:visit?.comments, likes:visit?.likes };
  }).sort((a,b)=>b.time-a.time || a.id.localeCompare(b.id));
}

export function category(post:Post) {
  return post.labels.find(value=>value && value!=="기타") ?? (post.videos.length ? "동영상" : undefined);
}

export function signal(p:Pick, section:Section) {
  if (section==="again") return Math.floor(resurfacingGap(p)/(24*hour))+"일 만에 다시";
  if (p.sites>=2) return "최근 "+p.sites+"곳에서 화제";
  if (p.peak && p.peak.ratio>=1.5) return p.peak.kind+" "+Math.min(99,p.peak.ratio).toFixed(1)+"배";
  return "새로 올라온 글";
}

export function createIssue(id:string, pick:Pick, sources:Source[], media:Media[], mediaSource?:string):Issue | undefined {
  const sites = new Set(sources.map(s=>s.site));
  const multi = sites.size>=2;
  const standout = isLight(pick) && (pick.peak?.ratio ?? 0)>=2;
  if (!sources.length || !(multi || (standout && media.length))) return;
  const last = sources[0], first = sources[sources.length-1];
  const minutes = Math.round((last.time - first.time)/60000);
  const elapsed = minutes >= 1440 ? Math.floor(minutes/1440)+"일" : minutes>=60
    ? Math.floor(minutes/60)+"시간" : minutes+"분";
  const intro = multi
    ? first.name+"에서 처음 확인한 뒤 "+(minutes ? elapsed+" 동안 " : "같은 분에 ")+sites.size+"개 커뮤니티에서 "+
      sources.length+"건이 올라왔어요."
    : last.name+"에서 특히 반응이 컸던 "+(media[0]?.video ? "영상" : "사진")+"이에요.";
  const peak = pick.peak;
  const details = peak && peak.ratio >= 1.5
    ? " "+peak.post.name+"의 "+peak.kind+" 수는 같은 시각에 확인한 게시판 기준치의 "+peak.ratio.toFixed(1)+"배였어요."
    : "";
  return { id, title:pick.lead.title, category:category(pick.lead), summary:intro+details,
    updated:last.time,first:first.time,media,mediaSource,sources };
}

export function indexGroups(groups:Group[]) {
  const bySource = new Map<string,Group>();
  for (const group of groups) for (const p of group.members) if (!exclusion(p)) bySource.set(p.id,group);
  return bySource;
}
