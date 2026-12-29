import assert from "node:assert/strict";
import test from "node:test";
import { cluster, pairProof, similarHeadlines, uniquePosts } from "../discovery/cluster";
import type { Post, Visit } from "../discovery/model";
import { exclusion, hour, mixWindows, observations, rank } from "../discovery/rank";

const end = Date.UTC(2026, 11, 28, 7, 30);
const old = 3 * 365 * 24 * hour;
function post(n: number, opts: Partial<Post> = {}): Post {
  return {
    id: String(n).padStart(16,"0"), site: "s"+n, board:"best", number: String(n),
    name:"게시판"+n, title:"글 "+n, time:end-n*1000, decision:end,
    url:"https://example.com/posts/"+n, labels:["짤"], flags:[], playful:false, legacy:null,
    videos:[], files:[], youtube:[], imageCount:0, body:"", ocr:[], ...opts,
  };
}
const passage = "이른 아침 시장 골목에서 가게를 지키던 강아지가 보이지 않았다" +
  "흰 눈을 밟고 간 발자국이 건너편 빵집 계단까지 이어졌다" +
  "평소 붕어빵 굽는 냄새가 나면 줄부터 서는 녀석이었다" +
  "그런데 오늘은 작은 고양이 옆에 바싹 붙어서 한참을 기다렸다" +
  "지나가던 손님이 멈춰 선 이유도 바로 그 모습 때문이었다";
const visit = (id: string, at: number, comments: number | null): Visit => ({
  id, at, comments, commentMedian:5, likes:null, likeMedian:4,
});

test("세 해 전 영상과 제목이 달라진 재게시를 연결하고 옛 건수를 현재 인기에서 뺀다",()=>{
  const a = post(11,{videos:["x","y","z"],files:["1","2","3"],time:end-old,title:"아침 일찍 일어난 이유"});
  const b = post(12,{videos:["r","s","t"],files:["3","1","2"],title:"저녁 산책"});
  const c = post(13,{videos:["l","m","n"],files:["1","8","9"],title:b.title});
  const groups = cluster([c,b,a]);
  assert.equal(groups.length,2);
  const p = rank(groups,new Map(),end,3).find(x=>x.lead===b)!;
  assert.deepEqual(p.eligible,[a,b]);
  assert.deepEqual(p.recent,[b]);
  assert.equal(p.sites,1);
  assert.deepEqual(pairProof(p.group,b.id,a.id),{kind:"file",matches:3});
});

test("확산은 생성일과 무관하고 같은 URL, 제목, 게시물 재관측만으로 늘지 않는다",()=>{
  const a = post(1,{title:"두 사람이 만나는 멋진 장면"});
  const b = post(2,{title:a.title,site:a.site,board:"all",url:a.url+"#comments"});
  const c = post(3,{title:a.title,site:a.site,board:a.board,number:a.number});
  const d = post(4,{title:a.title});
  assert.equal(uniquePosts([a,b,c,d]).length,2);
  assert.equal(cluster([a,d]).length,2);
  assert.ok(similarHeadlines([a],[d]));
});

test("긴 OCR은 띄어쓰기와 한두 글자 오류를 허용하고 제목이나 공통 자막만으로 합치지 않는다",()=>{
  const a = post(1,{ocr:[passage],title:"눈이 내리던 날"});
  const b = post(2,{ocr:[passage.replace("아침","이른아침").replace(/\s/g,"").replace("붕어빵","붕어방")],title:"친구를 기다리며"});
  const c = post(3,{ocr:["구독과 좋아요. 감사합니다."],title:a.title});
  const d = post(4,{ocr:c.ocr,title:a.title});
  const groups=cluster([d,c,b,a]);
  assert.equal(groups.length,3);
  const g=groups.find(x=>x.members.length>1)!;
  assert.equal(pairProof(g,a.id,b.id)?.kind,"ocr");
  assert.deepEqual(cluster([a,b,c,d]),groups);
});

test("동영상 조작 안내, 매일 다른 적립 광고와 짧은 공통 꼬리말은 묶음 근거에서 뺀다",()=>{
  const player="Video Player\nUse Up/Down Arrow keys to increase or decrease volume.\n"+passage;
  const a=post(1,{body:player,videos:["a"]}), b=post(2,{body:player,videos:["b"]});
  const c=post(3,{title:"오늘의 핫딜 12월 3일",ocr:[passage]}), d=post(4,{title:"오늘의 핫딜 12월 4일",ocr:[passage]});
  assert.equal(cluster([a,b,c,d]).length,4);
});

test("공통 영상 하나를 타고 서로 다른 두 글이 한 묶음으로 이어지지 않는다",()=>{
  const a=post(3,{videos:["1","2","3"],files:["a","b","c"]});
  const b=post(2,{videos:["4","5","6"],files:["b","c","d"]});
  const c=post(1,{videos:["7","8","9"],files:["c","d","e"]});
  assert.equal(cluster([a,b]).length,1);
  assert.equal(cluster([b,c]).length,1);
  assert.equal(cluster([a,c]).length,2);
  assert.deepEqual(cluster([a,b,c]).map(g=>g.members.length),[2,1]);
});

test("집계 구간은 시작 초과와 종료 이하, 누락 반응은 0과 구분하고 미래 반응은 쓰지 않는다",()=>{
  const input=[post(1,{time:end-6*hour}),post(2,{time:end-6*hour+1}),post(3,{time:end}),post(4,{time:end+1})];
  const v=observations([visit(input[1].id,end+1,9999),visit(input[1].id,end,0),visit(input[1].id,end-50,20)],end);
  const results=rank(cluster(input),v,end,6);
  assert.deepEqual(results.map(p=>p.lead.number),["2","3"]);
  assert.equal(results[0].peak?.ratio,0);
  assert.equal(results[1].peak,null);
  assert.equal(results[1].fresh,4);
});

test("정상 처리 가정에서 분류 완료 시각은 가점이 없고 제한 출처는 반응과 확산에 포함하지 않는다",()=>{
  const a=post(1,{youtube:["abcd1234efg"],decision:end+hour});
  const b=post(2,{youtube:a.youtube,flags:["promo"]});
  const c=post(3,{youtube:a.youtube,labels:["후방"]});
  const d=post(4,{youtube:a.youtube,flags:null,decision:null});
  const seen=observations([visit(b.id,end,1000),visit(a.id,end,10)],end);
  const [p]=rank(cluster([a,b,c,d]),seen,end,6);
  assert.equal(exclusion(a),null);
  assert.equal(p.recent.length,1);
  assert.equal(p.spread,10);
  assert.equal(p.response,2);
  assert.equal(p.score,rank(cluster([{...a,decision:end}]),seen,end,6)[0].score);
  assert.deepEqual(p.eligible,[a]);
});

test("같은 곳의 반복 게시보다 서로 다른 커뮤니티의 확산을 우선한다", () => {
  const same = [1,2,3,4].map(n => post(n, {site: "same", youtube: ["repeat"]}));
  const broad = [5,6].map(n => post(n, {youtube: ["broad"]}));
  const rows = rank(cluster([...same, ...broad]), new Map(), end, 3);
  const mixed = mixWindows(rows, rows, rows);
  assert.deepEqual(mixed.map(p => p.sites), [2, 1]);
  assert.equal(mixed[1].spread, 12.5);
});

test("시사와 유사 제목은 편성에서만 조절하고 글이나 출처 자체를 합치지 않는다", () => {
  const a = post(1,{labels:["정치"]}), b = post(2,{labels:["뉴스"]});
  const c = post(3,{title:"여름철에 가장 많이 찾는 동네 음식점"});
  const d = post(4,{title:c.title+".jpg"});
  const rows = rank(cluster([a,b,c,d]), new Map(), end, 3);
  assert.equal(rows.length, 4);
  const result = mixWindows(rows, [], []);
  assert.equal(result.length, 2);
  assert.ok(result.every(p => p.eligible.length === 1));
});

test("세 구간은 3·4·7개를 겹치지 않게 선정하고 한 커뮤니티는 3개까지만 대표가 된다", () => {
  const posts = Array.from({length: 26}, (_,i) => post(i+1, {
    site: i < 5 ? "one" : "site"+i, time: end - (i+1) * hour / 3, title: "글"+i,
  }));
  const groups = cluster(posts);
  const get = (hours: number) => rank(groups,new Map(),end,hours);
  const mixed = mixWindows(get(3), get(6), get(12));
  assert.equal(new Set(mixed.map(p => p.group)).size, 14);
  assert.equal(mixed.filter(p => p.lead.site === "one").length, 3);
  assert.ok(mixed.every(p => p.bonus === 0));
  assert.deepEqual(mixed.map(p => p.lead.number), ["1","2","3","6","7","8","9","10","11","12","13","14","15","16"]);
  for (const [start, stop, hours] of [[0,3,3], [3,7,6], [7,14,12]]) {
    const originals = get(hours);
    for (const item of mixed.slice(start, stop)) {
      assert.equal(item.score, originals.find(p => p.group === item.group)?.score);
    }
  }
});

test("볼거리 가점은 검증된 확산 또는 반응이 있어야 하며 원래 점수는 바꾸지 않는다", () => {
  const a = post(1,{youtube:["same"]}), b = post(2,{youtube:a.youtube});
  const c = post(3), d = post(4), e = post(5,{labels:["정보"]});
  const groups = cluster([a,b,c,d,e]);
  const seen = observations([visit(c.id,end,8),visit(d.id,end,7),visit(e.id,end,100)],end);
  const get = (hours: number) => rank(groups, seen, end, hours);
  const rows = get(3);
  const bonus = mixWindows(rows, get(6), get(12)).filter(p => p.bonus);
  assert.deepEqual(bonus.map(p => p.lead.id),[a.id,c.id]);
  assert.ok(rows.every(p => p.bonus === 0));
});
