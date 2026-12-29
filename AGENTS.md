# Isshoo 웹 에이전트 지침

IS는 여러 한국 커뮤니티의 인기 글과 이슈를 탐색하고 읽는 Next.js App Router 서비스다.
이 저장소는 PostgreSQL 조회, 페이지와 JSON 생성, 검색·읽기 화면, Workers용 빌드를 맡는다.
수집·분석·집계는 별도 Python Temporal 프로젝트 `tem`이 맡는다.
기업·소상공인용 모니터링과 광고·유료화는 [제품 방향](README.md)이며 구현 여부는 코드로 확인한다.

새 서버 인수인계는 [Git 동기화와 개발판 재생성](doc/discovery.md#새-서버에서-시작)을 따른다.
[현재 동선](doc/discovery.md#브라우저에서-확인하기)과 [후속 범위](doc/discovery.md#후속-범위)를 구분한다.
비공개 편성 이력·첨부·DB 설정은 Git 밖에 둔다. 과거 조사 문서의 버전이나 로컬 실험 경로를 새 작업의 기준으로 삼지 않는다.

## 필수 규칙

- 작업 경로와 성공 조건을 먼저 정하고 **아래 표에서 해당 Rules와 Learnings를 읽은 뒤** 수정한다.
  화면과 데이터처럼 여러 영역에 걸치면 관련 행을 함께 적용한다.
- 개발 DB 연결과 읽기 확인은 기존 `POSTGRES_*` 설정으로 직접 접속해 읽기 전용 SQL로 한다.
- 개발 홈은 기존 노출 제한만 적용하고, Next.js가 홈을 빌드할 때만 노출을 기록한다. 쓰기가 발생할 수 있는 검증은 격리된 fixture를 쓴다.
  실제 DB 쓰기·마이그레이션·외부 게시를 로컬 검증에 섞지 않는다.
- 자격증명과 `.env*` 값을 문서·로그·커밋에 남기지 않는다.
  `NEXT_PUBLIC_*`과 `public/data`는 브라우저에 공개된다. 사용자별 상태를 공유 캐시에 넣지 않는다.
- 이 앱의 변경 범위를 다른 저장소, Temporal Worker·예약, 전역 도구 설정으로 넓히지 않는다.
  오래된 보고서의 승인·실행 상태·버전보다 현재 요청, 설정, 코드와 실제 검증을 우선한다.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## 일반 작업 원칙

1. **구현 전 판단** — 중요한 가정과 모호성을 확인한다. 결과가 크게 달라질 때만 선택지와 영향을 설명하고 묻는다.
   명확한 작은 작업은 바로 진행한다.
2. **단순성** — 요청을 충족하는 가장 단순한 방법을 쓴다. 추측한 확장·기능·추상화를 추가하지 않는다.
3. **범위 준수** — 모든 변경을 요청과 연결한다. 무관한 포맷·리팩터링·미사용 코드 정리를 섞지 않는다.
   별개 문제는 알려 주고 작업 중 넣은 임시 조회 조건·진단 코드·시험 산출물은 검증 후 정리한다.
   재현에 필요한 회귀 시험은 보존하고, 완료된 인계 요청은 현행 계약에 필요한 내용만 합친다.
4. **결과 검증** — 관찰할 입력·동작·결과를 정하고 위험에 맞는 작은 검사부터 한다.
   완료 보고에는 실제 결과와 실패·생략·미확인 범위를 구분한다.
5. **도구 선택** — 정의된 스크립트는 Bun으로 호출하고 기존 실행기·설치 체계를 보존한다.
   UI는 Impeccable, Temporal 연동은 Temporal 스킬을 해당 Rules에 따라 활용한다.
   접근하지 못했다면 가능한 로컬 검증을 하고 사용하지 못한 도구와 한계를 밝힌다.
6. **교훈 갱신** — 사용자 교정이나 재사용할 실패를 확인하면 먼저 수정·검증한다.
   다음 작업에도 필요한 원인과 대처만 [Learnings](doc/learnings.md)에 근거와 함께 합친다.

### Git과 위임

- 시작할 때 `git status --short --branch`로 기존 작업을 확인한다. 위임할 때는 파일 범위를 나눈다.
- Git 작업은 사용자가 직접 하거나 범위를 정해 위임한다. branch·commit·push·PR은 맡은 범위에서 수행한다.
  같은 범위의 승인을 반복해 묻지 않는다. 미정인 부분은 그 Git 작업이 실제로 필요할 때만 확인한다.
- 실행 전 변경분·대상 브랜치와 원격·검증 결과를 확인한다. 무관한 작업을 함께 스테이징하지 않는다.
  일반 위임을 이력 재작성·작업 폐기로 확대하지 않는다. `main` push는 R2 업로드를 유발할 수 있다.
  첫 운영 배포·도메인·R2 연결의 분담은 [배포 가이드](DEPLOYMENT.md)를 따른다.

## 도구와 검증

[package.json](package.json)의 scripts와 engines, [.nvmrc](.nvmrc)를 확인한다.
Node는 `>=24.19.0 <25`다. 로컬 명령은 저장소 루트에서 `bun run <스크립트>`로 실행한다.
로컬 설치는 `bun install --frozen-lockfile --no-save`, 설치된 패키지의 CLI는 `bunx --no-install`을 쓴다.
설치 직후 [Bun 변환 결과](doc/agent-rules/verification.md#설치-직후)를 확인한다.
CI는 pnpm 12.31.0을 쓰므로 [잠금 파일](pnpm-lock.yaml)과 [설치 설정](pnpm-workspace.yaml)을 보존한다.

| 작업 | 명령과 판정 기준 |
| --- | --- |
| 개발 | `bun run dev`는 모든 인터페이스의 5005 포트에 바인딩한다. 로컬 전용은 `bunx --no-install next dev -H 127.0.0.1 -p 5005`를 쓴다. |
| 로컬 빌드 실행 | 기존 Next 빌드는 `bun run start`로 실행한다. Workers 검증은 아래 빌드 절차를 따른다. |
| 코드 검사 | `bun run typecheck`, `bun run lint`, `bun run test` 중 변경에 맞게 선택한다. 테스트는 기존 Node test + tsx로 실행한다. |
| 화면 | `bun run test:browser`와 실제 브라우저에서 관련 화면·상호작용을 확인한다. |
| 빌드 | `bun run build`는 Next 빌드다. Workers 검증은 Next 빌드를 포함한 `bun run build:cloudflare`와 `bun run preview:cloudflare`를 쓴다. |
| 문서만 변경 | 상대 링크·명령·적용 경로·지침 줄 수와 `git diff --check`를 확인한다. 앱 재빌드는 필요 없다. |

## Rules와 Learnings 읽는 경로

작업 대상 확인 → 해당 행의 규칙과 교훈 읽기 → 필요한 원본·테스트 확인 → 작업·검증 순으로 진행한다.
경로 밖에서 같은 동작을 바꾸는 경우에도 적용한다. 작업 중 범위가 달라지면 표를 다시 확인한다.

| 경로 또는 작업 | Rules | Learnings |
| --- | --- | --- |
| 화면·UX, `components/`, `context/`, `hooks/`, 스타일과 페이지 표시 | [UI](doc/agent-rules/ui.md) | [UI](doc/learnings.md#ui) |
| `app/` 서버 렌더링·라우팅·API·인증, JSON 요청과 캐시 | [서버와 API](doc/agent-rules/server.md) | [JSON](doc/learnings.md#json) |
| `lib/` 쿼리·스키마, `scripts/` 데이터 생성, Temporal 소비 계약 | [데이터](doc/agent-rules/data.md) | [DB](doc/learnings.md#db) · [JSON](doc/learnings.md#json) |
| 테스트·의존성·빌드·CI·배포 또는 검증 환경 선택 | [검증과 배포](doc/agent-rules/verification.md) | [검증](doc/learnings.md#verification) |
| 지침·문서 정비 | 해당 주제의 행과 [문서 검사](doc/agent-rules/verification.md#docs) | [기록 방법](doc/learnings.md) |

[Codex](https://learn.chatgpt.com/docs/agent-configuration/agents-md)는 시작 시 프로젝트 루트부터 작업 디렉터리까지 지침을 탐색한다.
[Claude](https://code.claude.com/docs/en/memory)와 [Gemini](https://geminicli.com/docs/cli/gemini-md/)의 진입 파일도 이 파일을 참조한다.
표의 링크는 직접 찾아 읽는 경로다. 파일명이나 링크만으로 상세 규칙이나 교훈이 자동으로 로딩되지는 않는다.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
