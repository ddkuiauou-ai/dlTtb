# 데이터 생산자와 웹 소비 계약

[DB 연결](../../lib/db.ts)·[스키마](../../lib/schema.ts)·[쿼리](../../lib/queries.ts), `scripts/`의 JSON 생성,
피드 누락·지연 조사와 Temporal 연동에 적용한다. 관련 [DB](../learnings.md#db)·[JSON](../learnings.md#json) 교훈을 먼저 읽는다.

## 경계와 인계

- 별도 저장소 `tem`의 `src/is_temporal/`이 게시판 수집·관측·재시도·분석·집계를 담당한다.
  IS 웹은 `POSTGRES_*`로 업무 PostgreSQL의 글·댓글·미디어, `post_enrichment`, 집계 결과를 소비한다.
  현재 앱에서 Workflow를 직접 호출하거나 완료 콜백을 받는 경로는 확인되지 않았다.
  `tem`의 `/api/is/*`는 운영 화면용이다. 웹에 Temporal SDK·Worker·수집기를 복제하지 않는다.
- 이 작업공간에서 웹 루트 기준 `../../tem`이 생산자 저장소다. 다른 배치에서는 해당 checkout 위치를 확인한다.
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
- `mv_post_trends_agg`의 ranked는 활동 시각으로 감쇠한다. 이전에 발행된 글도 최근 활동이 있으면 후보가 될 수 있다.
  fresh는 글 시각과 `mv_post_trends_30m`을 사용한다. 두 뷰의 기준은 10분 경계이며 미래 입력을 제외한다.
  이슈는 `cluster_trends`와 대표 글, 인기 키워드는 `keyword_trends`의 해당 범위 최신 집계를 본다.
  관측 부족과 측정값 0, 정상 빈 결과와 DB 접속·권한 오류를 구분한다.
- [홈 순서](../../app/(feed)/page.tsx)의 급상승 → 지금 주목 → 오늘의 이슈 → 이번주 → 최신을 따라
  실제 표시한 ID, 사이트 상한, 삭제·노출 억제 조건을 점검한다. 상단 네 영역은 후속 JSON으로 채우지 않는다.
  ranked·이슈 쿼리는 개발 중에도 기존 노출 제한을 적용한다. `post_rotation`·`cluster_rotation`은
  Next.js가 홈을 사전 생성하는 `PHASE_PRODUCTION_BUILD`에서만 갱신한다. 홈 JSON 생성기는 노출을 기록하지 않는다.

## 게시와 확인

- [홈 생성기](../../scripts/build-main-json.ts)는 `24h/fresh`만 만든다.
  [JSON 계약](../HOME_FEED_JSON_CONTRACT.md)의 `live-seed-dedupe`에서는 서버 첫 목록을 추측해 빼지 않는다.
  2페이지부터 후보를 제공하고 클라이언트가 실제 표시 ID를 제외한다. 중복만 있는 페이지를 끝으로 보지 않는다.
  `generatedAt`이 달라지면 기존 목록을 유지하고 갱신을 안내한다. 구형 manifest에는 이 계약을 소급하지 않는다.
- 집계 완료, 업무 결과의 부분 실패, 전역 집계 시각·관측 범위·`sla_status`, 웹 빌드, 외부 게시를 따로 확인한다.
  생산자가 기대하는 `is-publication.json` 기록기는 이 앱과 CI에서 확인되지 않았다. 기록이 없으면 해당 게시 상태는 미확인이다.
- [격리 시험](verification.md)에서 입력 식별자와 시간 경계, 누락·삭제·억제 사례, 쿼리 결과와 생성 JSON,
  [실제 제공 경로](server.md)의 카드·상세까지 변경된 구간을 추적한다. 옛 로컬 파일만 보고 운영 최신성을 판단하지 않는다.
