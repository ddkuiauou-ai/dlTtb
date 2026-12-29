import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Check, ChevronDown, CirclePlay, Clock3, FileText, Flame,
  Info, Layers, MessageCircle, Network, RefreshCw, Smile, Sparkles, TrendingUp, Video,
} from "lucide-react";
import { MobomLogo } from "../../components/mobom-logo";
import { READ_POSTS_KEY, subscribeToReadPosts } from "../../lib/read-marker";
import { isRead, minute, withinHours, type Block, type Snapshot, type Story } from "./model";
import { Reader, stamp, type Reading } from "./reader";

type View = Snapshot & { token: string };
const video = (s: Story) => s.categories.some(c => c === "동영상" || c === "유튜브");
const filters = [
  { label: "유머·짤", icon: Smile, match: (s: Story) => s.categories.some(c => c === "유머" || c === "짤") },
  { label: "동영상", icon: Video, match: video },
  { label: "여러 곳", icon: Network, match: (s: Story) => s.sources.some(t => s.site !== t.site) },
];
const icons = {
  rising: TrendingUp, spotlight: Flame, today: Flame, week: Layers, fresh: Clock3,
  lead: Sparkles, spread: Network, fun: Smile, returning: RefreshCw,
};

function historyIds(maxMinutes: number) {
  try {
    const data: Record<string, { ts: number }> = JSON.parse(localStorage.getItem(READ_POSTS_KEY) ?? "{}");
    return new Set(Object.keys(data).filter(id => Date.now() - data[id]?.ts < maxMinutes * minute));
  } catch { return new Set<string>(); }
}

function ageText(time: number, end: number) {
  const m = Math.floor((end - time) / minute);
  if (m < 0) return stamp(time);
  if (m < 1) return "방금";
  if (m < 60) return m + "분 전";
  if (m < 1440) return Math.floor(m / 60) + "시간 전";
  return Math.floor(m / 1440) + "일 전";
}

function Card({ item, end, seen, reasons, open }: {
  item: Story; end: number; seen: boolean; reasons: boolean; open: () => void;
}) {
  const [broken, setBroken] = useState(false);
  const places = new Set([item.site, ...item.sources.map(s => s.site)]).size;
  const type = item.categories[0];
  const isVideo = video(item);
  const Fallback = isVideo ? CirclePlay : FileText;
  return <li className={seen ? "story seen" : "story"}>
    <button className="open" onClick={open} aria-label={item.title}>
      <span className="thumbnail" aria-hidden>
        {item.image && !broken ?
          // Serve only the lightweight URL selected by the shared list policy.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.image} loading="lazy" referrerPolicy="no-referrer" alt="" onError={() => setBroken(true)} />
          : <Fallback size={23} strokeWidth={1.6} />}
        {isVideo && item.image && !broken && <CirclePlay className="play" size={18} />}
      </span>
      <span className="copy">
        <span className="metadata">
          {item.label && <b className={item.label === "급상승" ? "hot" : ""}>{item.label}</b>}
          <strong>{item.name}</strong>
          <time dateTime={new Date(item.time).toISOString()} title={stamp(item.time)}>{ageText(item.time, end)}</time>
          {item.comments !== null && <span className="comment"><MessageCircle size={12} aria-label="댓글" />{item.comments.toLocaleString("ko-KR")}</span>}
          {seen && <Check size={14} aria-label="읽음" />}
        </span>
        <span className="headline">{item.title}</span>
        {(item.sources.length > 0 || type || (reasons && item.reason)) && <span className="subline">
          {item.sources.length > 0 && <span className="source-link">
            {`출처 ${places}곳 · ${item.sources.length + 1}건`}
          </span>}
          {type && <span>{type}</span>}
          {isVideo && !["동영상", "유튜브"].includes(type) && <Video size={14} aria-label="영상" />}
          {reasons && item.reason && <span className="why">{item.reason}</span>}
        </span>}
      </span>
    </button>
  </li>;
}

type ListOptions = {
  end: number; read: Set<string>; reasons: boolean; show: (reading: Reading) => void;
};

function Section({ block, options }: { block: Block; options: ListOptions }) {
  const [expanded, setExpanded] = useState(false);
  const { stories, title, note, key } = block;
  if (!stories.length) return null;
  const limit = key === "fresh" ? 12 : key === "today" ? 6 : 4;
  const Icon = icons[key];
  return <section className="section" aria-label={title}>
    <div className="section-head">
      <Icon size={17} strokeWidth={2.2} /><h3>{title}</h3>
      <span>{note}</span>
    </div>
    <ol>
      {(expanded ? stories : stories.slice(0, limit)).map((s, index) => <Card
        key={s.id} item={s} end={options.end} seen={isRead(s, options.read)} reasons={options.reasons}
        open={() => options.show({ list: stories, index })} />)}
    </ol>
    {stories.length > limit && <button className="more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? "접기" : `${title} ${stories.length - limit}개 더 보기`}<ChevronDown size={15} />
    </button>}
  </section>;
}

function Feed({ blocks, options, match }: {
  blocks: Block[]; options: ListOptions; match: (s: Story, end: number) => boolean;
}) {
  const visible = blocks.map(b => ({ ...b, stories: b.stories.filter(s => match(s, options.end)) })).filter(b => b.stories.length);
  return visible.length ? visible.map(b => <Section key={b.key} block={b} options={options} />)
    : <p className="empty">이 조건에 맞는 글이 없어요.</p>;
}

function App() {
  const [data, setData] = useState<View>();
  const [reload, setReload] = useState(0);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const [right, setRight] = useState(true);
  const [reasons, setReasons] = useState(false);
  const [reading, setReading] = useState<Reading>();
  const [filter, setFilter] = useState<string[]>([]);
  const [hours, setHours] = useState(0);
  const [read, setRead] = useState(() => historyIds(30 * 1440));
  const [unread, setUnread] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => subscribeToReadPosts(() => setRead(historyIds(30 * 1440))), []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    fetch("/snapshot", { signal, credentials: "omit" }).then(async response => {
      if (response.status === 404) throw new Error("비교할 개발판이 없어요. 같은 DB로 bun run discovery:preview를 실행해 주세요.");
      if (!response.ok) throw new Error("집계를 불러오지 못했어요.");
      const result: View = await response.json();
      if (!signal.aborted) setData(result);
    }).catch(e => {
      if (!signal.aborted) setError(e instanceof Error ? e.message : "연결을 확인해 주세요.");
    }).finally(() => { if (!signal.aborted) setPending(false); });
    return () => controller.abort();
  }, [reload]);

  function refresh() {
    setPending(true);
    setError("");
    setReading(undefined);
    setReload(n => n + 1);
    window.scrollTo(0, 0);
  }
  const match = (s: Story, end: number) => withinHours(s, end, hours) && (!unread || !isRead(s, read))
    && filters.every(f => !filter.includes(f.label) || f.match(s));
  const show = (r: Reading) => {
    opener.current = document.activeElement as HTMLElement;
    setReading(r);
  };
  const reset = () => { setFilter([]); setUnread(false); setHours(0); };
  const filtered = !!(filter.length || unread || hours);
  const loading = pending || !!error;
  return <>
    <header className="mast">
      <div className="wrap top">
        <div className="brand"><MobomLogo size={30} /><h1>홈 비교</h1></div>
        <div className="time-controls">
          {data && !loading && <span className="timestamp">{stamp(data.end)} 집계</span>}
          <button className="reload" disabled={pending} onClick={refresh} aria-label="새로고침" title="새로고침">
            <RefreshCw size={16} className={pending ? "spin" : ""} />
          </button>
        </div>
      </div>
    </header>
    <main className="wrap">
      <div className="tools">
        <div className="chips" role="group" aria-label="두 홈 함께 필터">
          <button aria-pressed={!filtered} onClick={reset}>전체</button>
          {filters.map(({ label, icon: Icon }) => <button key={label} aria-pressed={filter.includes(label)}
            onClick={() => setFilter(old => old.includes(label) ? old.filter(l => l !== label) : [...old, label])}>
            <Icon size={15} />{label}</button>)}
          <button aria-pressed={unread} onClick={() => setUnread(!unread)}>안 읽은 글</button>
          <label className="select period"><Clock3 size={14} />
            <select aria-label="글 작성 시간" value={hours} onChange={e => setHours(Number(e.target.value))}>
              <option value="0">작성 시간 전체</option>
              {[3, 6, 24].map(n => <option key={n} value={n}>{n}시간 이내</option>)}
            </select><ChevronDown size={14} />
          </label>
        </div>
        <div className="toggles">
          <label><input type="checkbox" checked={reasons} onChange={e => setReasons(e.target.checked)} />선정 이유</label>
        </div>
      </div>
      {loading ? error ? <div className="empty" role="alert">{error}
        <button className="retry" onClick={refresh}>다시 시도</button></div>
        : <div className="loading" role="status">
          <p>같은 시점의 글을 비교하고 있어요.</p>
          <div className="columns">{[0, 1].map(n => <div className="side" key={n}>
            {[0, 1, 2, 3].map(i => <div className="skeleton" key={i}><i /><span /></div>)}
          </div>)}</div>
        </div>
      : data && <>
        <div className="tabs">
          <button aria-pressed={!right} onClick={() => setRight(false)}>이전 홈</button>
          <button aria-pressed={right} onClick={() => setRight(true)}>현재 홈</button>
        </div>
        <div key={data.token} className={"columns " + (right ? "show-right" : "show-left")}>
          <section className="side previous" aria-label="이전 홈">
            <div className="side-head">
              <div><h2>이전 홈</h2><span>{stamp(data.end)} 집계</span></div>
            </div>
            <Feed blocks={data.previous} options={{ end: data.end, read, reasons, show }} match={match} />
          </section>
          <section className="side current" aria-label="현재 홈">
            <div className="side-head">
              <div><h2>현재 홈</h2><span>{stamp(data.end)} 집계</span></div>
            </div>
            <Feed blocks={data.current} options={{ end: data.end, read, reasons, show }} match={match} />
          </section>
        </div>
        <footer><Info size={15} />같은 집계에서 고른 글을 비교해요. 출처별 읽기는 이 로컬 화면에서만 시험할 수 있어요.
          <button onClick={() => window.scrollTo(0, 0)}>맨 위로 ↑</button></footer>
      </>}
    </main>
    {reading && data && <Reader reading={reading} token={data.token}
      move={index => setReading({ list: reading.list, index })}
      close={() => {
        setReading(undefined);
        requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
      }} />}
  </>;
}

createRoot(document.getElementById("root")!).render(<App />);
