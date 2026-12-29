import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { markPostAsRead } from "../../lib/read-marker";
import type { Article, Source, Story } from "./model";

const timeFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "numeric", day: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export const stamp = (value: number) => timeFormat.format(value);
const fullDate = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function Medium({ item }: { item: Article["media"][number] }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <p className="media-missing">이 첨부 파일은 불러올 수 없어요.</p>;
  return item.type === "image"
    // A private, client-only reader. No optimizer, proxy or fallback download.
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={item.url} alt="본문 첨부 이미지" referrerPolicy="no-referrer" loading="lazy" onError={() => setFailed(true)} />
    : <video controls preload="none" playsInline src={item.url} onError={() => setFailed(true)} />;
}

function Body({ source, token }: { source: Source; token: string }) {
  const [body, setBody] = useState<Article | "error" | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    fetch(`/article/${token}/${source.id}`, { signal, credentials: "omit" })
      .then(async response => {
        if (!response.ok) throw new Error();
        const data: Article = await response.json();
        if (!signal.aborted) {
          setBody(data);
          if (data.text.trim() || data.media.length) markPostAsRead(source);
        }
      }).catch(() => { if (!signal.aborted) setBody("error"); });
    return () => controller.abort();
  }, [source, token]);
  return <article className="article">
    <div className="article-meta">
      <strong>{source.name}</strong> {stamp(source.time)}
      {source.comments != null && <span>댓글 {source.comments.toLocaleString("ko-KR")}</span>}
      {source.likes != null && <span>추천 {source.likes.toLocaleString("ko-KR")}</span>}
    </div>
    <h3>{source.title}</h3>
    {body === null ? <p role="status">글을 불러오는 중…</p>
      : body === "error" ? <p role="alert">본문을 열 수 없어요. 목록을 새로고침해 주세요.</p>
      : <>
        {body.text.trim() && <p className="body-text">{body.text.trim()}</p>}
        {body.media.map((item, index) => <Medium key={index} item={item} />)}
        {!body.text.trim() && !body.media.length && <p>수집된 본문이 없어요.</p>}
      </>}
  </article>;
}

export type Reading = { list: Story[]; index: number };

export function Reader({ reading, token, close, move }: {
  reading: Reading; token: string; close: () => void; move: (index: number) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<string>();
  const [popular, setPopular] = useState(false);
  const { list, index } = reading;
  const story = list[index];
  const sources = [story, ...story.sources].sort((a, b) =>
    (popular ? (b.comments ?? -1) - (a.comments ?? -1) : 0) || b.time - a.time);
  const active = sources.find(s => s.id === selected) ?? story;
  const times = sources.map(s => s.time);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  function navigate(next: number) {
    setSelected(undefined);
    move(next);
    dialog.current?.scrollTo(0, 0);
  }
  return <dialog ref={dialog} aria-label="글 읽기"
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) close();
    }}>
    <div className="reader-bar">
      <b>{sources.length > 1 ? "출처별로 읽기" : "글 읽기"}</b>
      {list.length > 1 && <>
        <button aria-label="이전 글" disabled={!index} onClick={() => navigate(index - 1)}><ChevronLeft size={20} /></button>
        <span>{index + 1} / {list.length}</span>
        <button aria-label="다음 글" disabled={index + 1 >= list.length} onClick={() => navigate(index + 1)}><ChevronRight size={20} /></button>
      </>}
      <button aria-label="닫기" onClick={close}><X size={20} /></button>
    </div>
    {story.reason && <div className="reader-reason"><b>{story.label}</b>{story.reason}</div>}
    {sources.length > 1 && <section className="source-list">
      <div className="source-toolbar">
        <b>커뮤니티 {new Set(sources.map(s => s.site)).size}곳 · 글 {sources.length}건</b>
        <button aria-pressed={!popular} onClick={() => setPopular(false)}>시간순</button>
        <button aria-pressed={popular} onClick={() => setPopular(true)}>댓글순</button>
      </div>
      <p className="span">작성 기간 {fullDate.format(Math.min(...times))} ~ {fullDate.format(Math.max(...times))}</p>
      <div className="source-items">
        {sources.map(s => <button key={s.id} onClick={() => setSelected(s.id)} aria-pressed={active.id === s.id}>
          <b>{s.name}</b><span>{s.title}</span>
          <small>{stamp(s.time)} · 댓글 {s.comments ?? "–"}</small>
        </button>)}
      </div>
    </section>}
    <Body key={active.id} source={active} token={token} />
  </dialog>;
}
