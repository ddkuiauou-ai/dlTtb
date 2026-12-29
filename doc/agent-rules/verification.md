# 검증과 배포

테스트·의존성·빌드·CI 변경과 검증 환경 선택에 적용한다. [검증 교훈](../learnings.md#verification)과
[공통 명령](../../AGENTS.md)을 참고한다. 변경의 영향을 입증하는 검사만 선택한다.

## 설치 직후

- 루트에서 `git status --short --branch`로 기존 변경을 확인한다. [설치 버전](../../package.json)과 [Node 기준](../../.nvmrc)을 맞추고 `bun install --frozen-lockfile --no-save`를 쓴다.
- Bun 1.4.2는 처음 pnpm 잠금 파일을 변환할 때 `--no-save`를 줘도 `package.json`에 `patchedDependencies`를 복제하고 `bun.lock`을 만들 수 있다. `git diff -- package.json pnpm-lock.yaml pnpm-workspace.yaml`과 `git status --short`로 확인한다. **이번 설치가 만든 것만** 정리한다. 새 복제본에서 중복 등록만 추가됐다면 그 항목만 되돌린다. 기존 편집은 보존한다.
- `bun.lock`은 로컬 설치에서 생성되는 파일로 Git에서 제외한다. OpenNext는 미리보기를 시작할 때도 잠금 파일로 실행 도구를 고른다. Bun으로 설치한 환경에서는 미리보기를 마칠 때까지 이 파일을 유지한다. 의존성이 바뀌었다면 CI의 `pnpm-lock.yaml`과 일치하는 새 설치로 검증한다.
- CI의 패치 등록은 [pnpm 설정](../../pnpm-workspace.yaml)에 둔다. Windows에서는 설치된 `node_modules/@opennextjs/aws/dist/build/copyTracedFiles.js`에 정션 처리가 있는지 확인한다. 누락 시 [패치](../../patches/@opennextjs__aws@4.3.1.patch)와 버전·줄 끝을 대조한다. Git의 패치 파일은 LF를 유지한다.
- [OpenNext 설정](../../open-next.config.ts)은 Bun으로 시작한 빌드에서 `bun run build`를 호출한다. 로컬에서 CI용 잠금 파일만 보고 pnpm이 실행 중인 Bun 바이너리 위에 재설치하는 것을 방지한다. CI의 pnpm 실행은 유지한다.

## 코드와 브라우저

- `bun run test`는 `node --import tsx --test`로 `lib/__tests__`와 `scripts/utils/__tests__`를 실행한다.
  `bun test`로 바꾸지 않는다. 한 파일만 확인할 때는 `node --import tsx --test lib/__tests__/ranked-query.test.ts`처럼 실행한다.
  SQL 문자열 검사는 DB 실행 결과를 보증하지 않는다. 타입과 린트는 `bun run typecheck`, `bun run lint`로 확인한다.
- [Playwright 설정](../../playwright.config.ts)은 `FEED_TEST_BASE_URL`이 없으면 `pnpm dev`를 시작하거나 로컬 서버를 재사용한다.
  URL을 지정하면 직접 관리하는 서버를 쓴다. 설치된 Chromium을 먼저 확인한다.
  브라우저 버전에 따라 새 탭이나 중간 버튼 동작이 다른 경우 지정된 Chromium으로 재현한다.
  전용 브라우저 설치가 필요한 경우에만 `bun run test:browser:install`을 검토한다.
- [브라우저 시험](../../tests/browser/README.md)은 `/test-feed/` 합성 글과 실제 컴포넌트를 쓴다.
  `bun run test:browser`에서 [목록](../../tests/browser/feed.spec.ts), [읽음](../../tests/browser/read-status.spec.ts),
  [모봄 상호작용](../../tests/browser/mobom.spec.ts) 중 영향받은 시나리오를 선택한다. 실제 화면도 [UI 규칙](ui.md)으로 확인한다.
  [개발판](../../tests/browser/discovery.spec.ts)과 [로컬 비교](../../tests/browser/home-compare.spec.ts)는 서로 다른 서버를 명시해야 실제로 실행된다. 생략된 시험을 통과로 세지 않는다.
  Chromium 모바일 폭은 에뮬레이션이다. 실기기·Safari·실제 로그인 검증은 별도다.
- 무한 스크롤은 [회귀 시험과 실제 홈 측정](../../tests/browser/README.md)을 구분한다. 결과를 확인한 뒤 이번 실행에서 생성한 `test-results/`, `playwright-report/`와 일회성 추적 파일을 정리한다. 공유할 실패 근거는 필요한 범위만 보존한다.

## DB와 생성물

- 개발 DB 연결 확인은 기존 `POSTGRES_*` 설정으로 직접 접속한다. 읽기 전용 트랜잭션에서
  `SELECT 1`로 연결을 확인하고 앱이 사용하는 테이블을 조회해 읽기 권한을 확인한다.
- 빌드·홈 조회·통합 시험은 업무 환경 파일과 분리한다. 전용 빈 fixture부터 사용하고 빌드용 데이터는 통합 시험 뒤에 넣는다.
  DB가 없으면 독립 검사를 진행하고 생략한 시험은 통과 수에서 뺀다.
- [소비 시험](../../scripts/utils/__tests__/feed-consumer.integration.test.ts)은 `HOME_FEED_CONSUMER_FIXTURE=1`과
  코드가 고정한 로컬 `iss_web_fixture` 연결을 요구한다. INSERT·DELETE와 뷰 갱신이 있으므로 보호 조건을 풀지 않는다.
- [집계 범위 시험](../../scripts/utils/__tests__/discovery-window.integration.test.ts)은 같은 전용 연결에서 임시 테이블로 집계 범위와 시각을 검증한다.
- [생성기 시험](../../scripts/utils/__tests__/home-feed-builder.integration.test.ts)은 `HOME_FEED_FIXTURE_DATABASE`가
  `_fixture`로 끝나는 전용 DB에서 임시 스키마를 만들고 정리한다. 환경 지정이 없으면 해당 통합 시험은 skip된다.
- 기존 홈 파일의 구조만 검증할 때는 DB 없이 `node --import tsx scripts/validate-main-json.ts public/data/home/v1/24h/fresh`를 쓴다.
  `bun run build:main`과 `bun run build:data`는 실제 조회와 파일 쓰기를 수행한다.
  후자는 내부에서 pnpm을 쓰며 CI의 `it`·`sports`·`game` 및 별도 `all/v1` 생성까지 재현하지 않는다.

## Workers와 CI

- [워크플로](../../.github/workflows/build-contents.yml)는 Node 24·pnpm frozen 설치 후 콘텐츠를 만들고
  `pnpm exec tsc --noEmit`, `pnpm lint`, `pnpm test`, `pnpm build:cloudflare`를 실행한다.
  키워드가 있는 시험 DB로 한글 키워드 경로도 생성한다. [공개 편성](../discovery.md#공개-빌드와-검증)의 실제 파일 목록과 이력은 `bun run discovery:check` 결과와 대조한다.
  브라우저 회귀는 별도다. 로컬 Next 빌드와 Workers 빌드를 이유 없이 중복 실행하지 않는다.
- OpenNext 1.21.2는 [preview-props.json 포함 수정](https://github.com/opennextjs/opennextjs-cloudflare/pull/1356)과
  [Next.js 16.5 호환 수정](https://github.com/opennextjs/opennextjs-cloudflare/pull/1533)을 포함한다.
  Windows에서는 [OpenNext AWS 4.3.1 정션 패치](../../patches/@opennextjs__aws@4.3.1.patch)를
  [설치 설정](../../pnpm-workspace.yaml)과 [잠금 파일](../../pnpm-lock.yaml)에 함께 등록한다.
  Next.js나 OpenNext를 갱신하면 깨끗한 설치와 실제 workerd 요청을 다시 확인한다.
- 배포 관련 변경은 [배포 가이드](../../DEPLOYMENT.md)를 따라 로컬 Worker에서 HTML·RSC, 리디렉션,
  정적 자산, 404, 캐시 헤더, 동일 출처 상세 JSON을 확인한다. 로컬 응답으로 운영 R2 연결을 보증하지 않는다.
- `main` push 및 수동 실행은 `deploy_site=false`여도 실제 R2에 상세 JSON을 업로드할 수 있다.
  검증 목적으로 원격 실행하지 않는다. Workers 사이트 배포는 별도 수동 실행에서 `deploy_site=true`일 때만 진행된다.
  계정·도메인·R2 라우팅·복구 경로를 확인하고 위임받은 작업만 수행한다.

## Docs

지침만 바꿀 때는 서버·DB·제품 시험을 실행할 필요가 없다.

1. `wc -l AGENTS.md`로 300줄 이내인지 보고, Claude·Gemini 진입 파일이 공통 원본을 참조하는지 확인한다.
2. Next 지침과 업그레이드 알림 블록이 각각 한 번만 있는지 확인한다. 설치된 생성기의
   `hasCurrentAgentRules(process.cwd())`와 `hasCurrentAgentUpgrade(process.cwd())` 결과를 확인한다.
3. 상대 링크·앵커·스크립트를 실제 파일과 [manifest](../../package.json)에 대조한다.
   신규 미추적 문서도 확인한다. `git diff --check`만으로는 새 파일 내용을 검사할 수 없다.
4. 대표 변경에서 공통 지침 → 해당 규칙과 교훈 → 검증 절차를 따라간다.
   정적 경로 확인, 새 세션에서 실제로 읽은 내용, 실행하지 않은 검사를 구분한다.
