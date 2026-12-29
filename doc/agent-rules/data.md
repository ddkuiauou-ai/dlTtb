# 데이터 생산자와 웹 소비 계약

[DB 연결](../../lib/db.ts)·[스키마](../../lib/schema.ts)·[쿼리](../../lib/queries.ts), `scripts/`의 JSON 생성,
피드 누락·지연 조사와 Temporal 연동에 적용한다. 관련 [DB](../learnings.md#db)·[JSON](../learnings.md#json) 교훈을 먼저 읽는다.

## 경계와 인계

- 별도 저장소 `tem`의 `src/is_temporal/`이 게시판 수집·관측·재시도·분석·집계를 담당한다.
  IS 웹은 `POSTGRES_*`로 업무 PostgreSQL의 글·댓글·미디어, `post_enrichment`, 집계 결과를 소비한다.
  현재 앱에서 Workflow를 직접 호출하거나 완료 콜백을 받는 경로는 확인되지 않았다.
  `tem`의 `/api/is/*`는 운영 화면용이다. 웹에 Temporal SDK·Worker·수집기를 복제하지 않는다.
- 생산자 저장소의 실제 checkout 위치를 확인한다. 웹과 `tem`의 상대 경로는 서버마다 다를 수 있다.
  생산자와 연동되는 작업은 그 루트의 `AGENTS.md` → `src/is_temporal/AGENTS.md` → `docs/agent-rules/is.md`와
  `docs/agent-learnings/is.md` → `docs/is-implementation.md`의 소비 계약과 `docs/is-operations.md`를 읽는다.
  구 `../dag`와 [Dagster 조사](../DATA_PIPELINE.md)는 이전 구현의 근거다. 옛 writer·sensor를 다시 켜지 않는다.
- Temporal 개발·디버깅·검증은 플러그인의 `temporal:temporal-developer` 지침과 해당 Python·공통 참고 자료,
  지표·경보는 `temporal:temporal-observability`를 사용한다. CLI를 쓸 때는 먼저 설치 여부와 대상 환경을 확인한다.
  플러그인·저장소에 접근할 수 없으면 웹 코드와 격리 시험에서 확인한 범위만 보고한다.
- 생산자 수정이 필요하면 필드·키·시간 범위·누락값·상태·배포 순서·양쪽 검증을 기록해 담당자에게 전달한다.
  별도 위임을 받았다면 `tem`의 `docs/agent-rules/temporal.md`와 `docs/agent-rules/verification.md`에 따라
  그곳에서 Workflow·Activity·Worker의 변경 구간을 검증한다. 관련 pytest는 `tests/test_is_analytics.py`,
  `tests/test_is_freshness.py` 등에서 선택한다. 웹 빌드와 Python Worker 실행 환경은 독립적이다.

## 식별자와 시간

- 생산자의 자연키는 `(site, board, post_id)`다. 앱 선언의 `posts_site_post_id_unique`는 `(site, post_id)`다.
  실제 DB 제약은 별도로 확인한다. 기존 `posts.id`와 자식 FK를 유지하고 원문 변경과 반응 관측을 구분한다.
  앱 스키마 변경은 [Drizzle Kit 설정](../../drizzle.config.ts)을 따르고 생산자 SQL과 대조한다.
  선언 차이만으로 migration을 실행하지 않는다. `tem/src/is_temporal/sql/007_fixed_consumer_windows.sql`은 자동 bootstrap 대상에서 빠져 있다.
- 편성 파일이 없는 기존 홈의 `mv_post_trends_agg` ranked는 활동 시각으로 감쇠한다. 이전에 발행된 글도 최근 활동이 있으면 후보가 될 수 있다.
  최신 목록은 원문 작성 시각 내림차순과 ID 오름차순으로 정렬한다. 미래 시각의 글은 제외한다.
  이 경로의 이슈는 `cluster_trends`와 대표 글, 인기 키워드는 `keyword_trends`의 해당 범위 최신 집계를 본다.
  관측 부족과 측정값 0, 정상 빈 결과와 DB 접속·권한 오류를 구분한다.
- [홈](../../app/(feed)/page.tsx)에 [편성 파일](../discovery.md)이 있으면 지금 볼 만한 글, 여러 곳에서 화제와 최신 목록의 추천 행을 확인한다. 편성 전 개발 홈은 기존 급상승·지금 주목·오늘·이번 주 순서를 쓴다.
  실제 표시한 ID, 사이트 상한, 삭제·노출 억제 조건을 점검한다. 추천은 최신 JSON의 글 수에 넣지 않는다.
  ranked·이슈 쿼리는 개발 중에도 기존 노출 제한을 적용한다. `post_rotation`·`cluster_rotation`은
  Next.js가 홈을 사전 생성하는 `PHASE_PRODUCTION_BUILD`에서만 갱신한다. 홈 JSON 생성기는 노출을 기록하지 않는다.

## 카테고리 판정

- 동영상과 유튜브는 [본문 매체 판정](../../lib/media-categories.ts)을 공유한다. 글 단위로 각각 독립 판정해 일반 영상과 유튜브가 함께 있으면 두 메뉴에 모두 표시한다. 유튜브는 실제 링크나 임베드, 동영상은 유튜브 외 재생 가능한 영상의 근거가 필요하다. 제목·주제 태그·썸네일·GIF·X 게시물 번호만으로 분류하지 않는다.

- [웹 분류](../../lib/kanana-categories.ts)는 같은 원문 해시·게시판 분류·사용한 이미지 분석 세대의 유효한 카나나 판단을 우선한다. `tem`의 `decision_fields.py`와 `field_decisions.py`에서 입력이나 질문이 변할 때 호환 규격과 우선순위를 함께 검토한다. 유효한 판단이 없으면 기존 카테고리를 사용한다.
- ‘감동’은 `moving` 속성을 쓰며 ‘일상 대화’라는 글의 성격과 구분한다. 정보는 정보 전달이 주목적이거나 구체적인 활용 근거가 확인된 글이다. 후방과 짤 표시는 기존 분석의 편집 결과를 유지한다.
- 필터·상세·관련 글에는 같은 판정을 적용한다. 모델이 늦게 완료된 경우에도 다음 JSON 생성에서 분류 변경을 반영한다. 기본 24시간 페이지와 다른 시간대의 정적 페이지를 각각 확인한다.

## 목록 기반 홈 버전

- [편성 생성](../../scripts/build-discovery.ts)에서는 [조회 범위](../../scripts/discovery/snapshot.ts)를 먼저 고정한다. 개발은 `selected_posts`의 ID로만 계산한다. 키를 생략하면 해당 범위의 최신 유효 집계를 고른다. 집계가 없으면 개발판 생성을 중단한다.
- 공개편은 `MOBOM_HOME_KEY`가 없으면 DB 현재 시각을 쓴다. 명시한 키는 최근 3시간의 유효한 `global` 집계여야 한다. `global.post_ids`는 **빈 배열**이므로 이 배열로 후보를 거르지 않는다. `window_end`까지 7일의 미삭제 글에서 시작하고, 과거 출처는 재대조한다. 최신 목록은 마감까지 24시간이다. [집계 범위 시험](../../scripts/utils/__tests__/discovery-window.integration.test.ts)으로 두 범위를 따로 확인한다.
- [묶음](../../lib/discovery/cluster.ts), [점수](../../lib/discovery/rank.ts), [선정](../../lib/discovery/select.ts)과 [UUID 이력](../../lib/discovery/identity.ts)은 서비스 코드 한 곳에서 관리한다. 비교 화면은 저장된 편성을 읽는다. 반복 문구·제목만으로 묶거나 수집·OCR 대기 시간을 점수로 보상하지 않는다. 집계 안의 게시 건수와 서로 다른 커뮤니티 수를 구분한다.
- [비공개 이력](../discovery.md#비공개-이력)은 환경별로 같은 시점의 파일을 함께 복원한다. 선택 시각·출처·점수는 비공개 `evidence.json`으로 확인한다. `discovery:check`는 DB에 접속하지 않는다.

### 기존 홈의 조회 경로

- [홈 조회](../../lib/home-sections.ts)는 서버 설정이 비어 있으면 기존 집계 쿼리를 사용한다. 급상승 3개, 지금 주목 6개를 순위대로 배치하고 앞 섹션의 글과 묶음을 제외한다. 빌드 기록은 실제 브라우저 노출과 구분한다.
- 서버 전용 `MOBOM_HOME_KEY`는 `is_list_home`의 명시적인 전역 버전만 허용한다. 최근 3시간 안의 집계가 필요하다. 명시한 버전의 조건이 맞지 않으면 다른 결과를 게시하지 않는다. 전역 전환 전 해당 키와 상세 파일을 함께 검증한다.
- 개발 중에만 `MOBOM_HOME_PREVIEW_KEY`에 준운영 버전 키 또는 `latest`를 지정한다. 한 번에 한 버전만 읽고 범위 밖의 글은 거부한다. 실험과 전역 키를 함께 지정하지 않는다. 기존 노출 제한과 삭제를 적용하되 준운영 조회는 기록을 쓰지 않는다.
- 개발 미리보기의 [최신·카테고리 목록](../../lib/preview-feed.ts)은 준운영 집계 시각과 대상 글에 맞춰 첫 페이지와 후속 페이지를 조회한다. 후속 페이지는 로컬 개발 호스트에서만 조회하며 공개 정적 파일에는 쓰지 않는다.
- v2의 `first_growth_at`은 목록에서 처음 증가를 확인한 관측 시각이다. `source_posts`는 이슈의 출처별 후보이며 전체 글 수를 나타내지 않는다. 초기 반응은 실측보다 앞세우지 않는다. 시각이 없는 과거 버전에 성장 시각을 임의로 넣지 않는다.
- 브라우저의 `mobom:home:visible` 마크는 카드가 활성 탭에 절반 이상 들어올 때 남는다. 버전·섹션·원래 순번으로 확인한다. `mobom:reader:*` 측정은 요청·파싱과 탭 후 텍스트·첫 사진의 표시 시점을 구분한다. 화면 안에 처음부터 있었던 항목과 스크롤 후 보인 항목, 캐시와 미리 받기를 따로 비교한다. 브라우저 밖으로 전송하지 않으며 실제 발행 시각은 배포 기록으로 확인한다.

## 홈 이슈 관련 글과 대표 후보

- 발행 편성에서는 [출처 목록](../../lib/discovery/select.ts)을 카드와 함께 전달한다. 발행 이슈에는 별도의 UUID가 있고 과거 출처를 현재 확산 수에 합산하지 않는다. 아래는 편성 파일을 사용하기 전의 조회 경로다.
- [홈 조회](../../lib/home-sections.ts)에서 오늘의 이슈와 이번 주를 선정한 뒤 해당 묶음의 관련 글을 한꺼번에 조회한다. 삭제 여부와 해당 기간의 노출 제한을 확인한 뒤 표시 가능한 모든 글의 공개 ID·제목·출처·원문 링크를 싣는다.
- 대표로 바꿀 수 있는 출처에 기존 후보가 없으면 출처당 한 건의 카드 정보를 함께 준비한다. 대체 카드에는 본문을 싣지 않고 읽기 화면 연결 여부를 전달한다.
- 기존 홈의 준운영 버전에서 관련 글과 대체 후보에도 버전의 `post_ids` 범위를 적용한다. 이슈의 기존 순위와 빌드 노출 기록 기준을 유지한다. 사용자별 커뮤니티 선택은 브라우저에서 적용한다.
- 관련 글이 늘 때는 실제 초기 HTML/RSC 전송량과 조회·빌드 시간을 각각 확인한다. 개발 홈의 노출 이력 조회는 읽기 전용이다.

## 목록 사진

- 홈 첫 목록, [개발 미리보기](../../lib/preview-feed.ts), [후속 JSON](../../scripts/build-main-json.ts)은 [hydratePosts](../../lib/queries.ts)와 [대표 사진 매핑](../../lib/post-thumbnail-data.ts)을 공유한다. 첨부 주소와 너비·높이·바이트·형식·애니메이션 여부는 같은 `post_images` 행에서 가져온다.
- `posts.list_thumbnail_url`과 `list_thumbnail_metadata`는 공식 목록 사진 전용이다. [출처별 규칙](../../lib/list-thumbnail.ts)에 맞는 주소와 해당 사진의 측정값만 `thumbnailMeta.list*`에 공개한다. 개드립은 수집한 `?t=`까지 보존한다. 글 시각으로 조립하거나 서명 주소의 만료값을 고쳐 쓰지 않는다. 수집기 진단 필드는 공개하지 않는다.
- 첨부가 있고 측정값이 없으면 `thumbnailMeta: {}`를 유지한다. 구형 응답처럼 필드를 생략하면 자동 로딩 정책이 달라진다. [사진 조회 시험](../../lib/__tests__/post-thumbnail-data.test.ts)과 [목록 정책 시험](../../lib/__tests__/list-thumbnail.test.ts)으로 두 경우를 구분한다.
- [같은 이슈의 사진](../../lib/issue-cover.ts)은 제목과 비율, 단일 첨부 여부와 OCR 일치가 확인된 경우에만 대체한다. 커뮤니티 선택에서 빠진 출처는 제외하고 대표 글의 ID·원문·상세는 유지한다.

## 게시와 확인

- [홈 생성기](../../scripts/build-main-json.ts)는 `24h/fresh`만 만든다.
  [JSON 계약](../HOME_FEED_JSON_CONTRACT.md)의 `live-seed-dedupe`에서는 서버 첫 목록을 추측해 빼지 않는다.
  2페이지부터 후보를 제공하고 클라이언트가 실제 표시 ID를 제외한다. 중복만 있는 페이지를 끝으로 보지 않는다.
  `generatedAt`이 달라지면 기존 목록을 유지하고 갱신을 안내한다. 구형 manifest에는 이 계약을 소급하지 않는다.
- 집계 완료, 업무 결과의 부분 실패, 전역 집계 시각·관측 범위·`sla_status`, 웹 빌드, 외부 게시를 따로 확인한다.
  생산자가 기대하는 `is-publication.json` 기록기는 이 앱과 CI에서 확인되지 않았다. 기록이 없으면 해당 게시 상태는 미확인이다.
- [격리 시험](verification.md)에서 입력 식별자와 시간 경계, 누락·삭제·억제 사례, 쿼리 결과와 생성 JSON,
  [실제 제공 경로](server.md)의 카드·상세까지 변경된 구간을 추적한다. 옛 로컬 파일만 보고 운영 최신성을 판단하지 않는다.
