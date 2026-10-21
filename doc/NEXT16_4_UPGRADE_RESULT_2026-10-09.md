# Next.js 16.4와 의존성 업데이트 결과

기준일: **2026-10-09, Asia/Seoul**. Next.js와 eslint-config-next를 **16.3.8 → 16.4.0**으로 올리고 직접 의존성 **38개**를 갱신했다. 설치·검증은 Node **24.19.0**, pnpm **12.9.1**로 실행했다.

## 디스크 캐시 개선 확인

[Next.js 16.4 공식 발표](https://nextjs.org/blog/next-16-4#smaller-disk-cache-size)는 Turbopack 디스크 캐시가 **20~25% 작아진다**고 설명한다. 큰 데이터에 Zstandard, 메타데이터에 LZ4를 적용하고 오래된 데이터의 compaction을 개선했다. 추가 설정 없이 적용된다. 이 비율은 공식 발표 수치이며 이 프로젝트의 전후 벤치마크 결과는 아니다.

기존 개발·빌드 파일시스템 캐시 기본 설정을 유지했다. 새 `experimental.turbopackGc`는 기본값인 비활성 상태로 두었다. [GC 문서](https://nextjs.org/docs/app/api-reference/config/next-config-js/turbopackGc).

이 프로젝트에서 불필요해진 설치 패키지를 `pnpm prune`으로 정리해 `node_modules`의 `du -sh` 표시가 **1.8G → 1.1G**로 줄었다. 기존 Webpack 빌드 캐시 **503M**도 제거해 `.next` 표시가 **908M → 405M**로 줄었다. 이 로컬 정리 결과와 Turbopack의 공식 절감률은 별개다. 임시 검증 소스·빌드도 작업 종료 시 정리했다.

## 적용 버전과 호환성 대응

| 항목 | 적용 버전 |
| --- | --- |
| Next.js / eslint-config-next | 16.4.0 |
| OpenNext Cloudflare | 1.20.9 + 아래 패키지 패치 |
| Wrangler | 4.149.0 |
| Clerk React | 6.17.7 |
| Radix UI umbrella | 1.7.0, 개별 패키지도 함께 정렬 |
| Lucide React | 1.53.0 |
| Playwright | 1.64.0 |
| PostCSS / dotenv / resizable panels | 8.5.29 / 18.0.6 / 4.14.3 |

TypeScript **6.0.3**, ESLint **9.39.5**, Node 타입 **24.19.1**은 유지했다. 현재 typescript-eslint는 TypeScript `<6.1`을 지원하며 React/import/jsx-a11y lint 플러그인은 ESLint 10 지원을 선언하지 않는다. Node 타입은 프로젝트의 Node 24와 맞췄다. React와 React DOM **19.3.0** 등 나머지 직접 의존성은 확인 당시 최신 상태였다.

Wrangler의 `latest` 태그 4.148.0은 Miniflare를 통해 취약한 sharp 0.35.4를 설치했다. npm 공개가 확인된 [Wrangler 4.149.0 공식 릴리스](https://github.com/cloudflare/workers-sdk/releases/tag/wrangler%404.149.0)를 적용해 모든 sharp 참조를 **0.35.5**로 맞췄다. pnpm이 기록한 release-age 예외는 해당 Wrangler·Miniflare의 정확한 버전에만 한정했다.

### OpenNext 패키지 패치

Next 16.4 빌드는 성공했지만 실제 Worker 요청은 `Unexpected loadManifest(/.next/server/preview-props.json)`으로 500 오류를 냈다. OpenNext 1.20.9가 새 필수 manifest를 번들에 넣지 않는 문제다.

아직 병합·출시되지 않은 upstream [PR #1356](https://github.com/opennextjs/opennextjs-cloudflare/pull/1356)과 동일하게 manifest glob에 `preview-props`를 추가했다. `patches/@opennextjs__cloudflare@1.20.9.patch`의 **한 줄 수정**이며 `pnpm-workspace.yaml`과 잠금 파일에 정확한 버전으로 등록했다. 빈 객체 fallback 대신 실제 draft-mode 값 세 개를 번들에 포함하는 것을 확인했다.

빈 `node_modules`에서 frozen 설치해 패치 자동 적용과 잠금 파일 불변성을 확인했다. 패치 파일·workspace·잠금 파일을 함께 유지해야 CI에서도 적용된다. 향후 공식 OpenNext에 수정이 포함되면 버전을 갱신하고 해당 패치 항목·파일을 제거한 뒤 Worker 실행 검증을 반복한다.

## 검증 결과

업무 `.env*`를 복사하지 않은 임시 소스와 전용 `127.0.0.1:55442/iss_web_fixture`를 사용했다. 빌드에는 DB 읽기 전용 옵션을 적용했다.

| 검사 | 결과 |
| --- | --- |
| 빈 node_modules의 오프라인 frozen 설치 | 성공, 패치 적용, 잠금 파일 SHA-256 일치 |
| 타입 검사 | 통과; 전체 Next 빌드의 TypeScript 검사도 통과 |
| 단위·전용 DB 통합 검사 | **37/37**, 생략 0 |
| Chromium 156.0.8078.4, revision 1248 | **37/37**, 실패·생략·flaky 0 |
| Next + OpenNext 전체 빌드 | 통과 |
| 패치 후 실제 workerd HTTP/RSC 검사 | **17/17** |
| ESLint | 오류 **0**, 경고 **86**; 업데이트 전과 동일 |
| 운영 의존성 audit | 모든 심각도 **0** |
| 전체 audit | 기존 개발 도구 경고 **High 1, Moderate 1** 유지 |

DB 통합 검사는 처음에 빌드용 대표 seed와 충돌했다. 빈 fixture로 바로잡고 다시 실행해 37개 모두 통과한 뒤 빌드용 seed를 넣었다. 테스트 기대값은 변경하지 않았다. 개발 도구 audit의 잔존 항목은 lint 경로의 `braces`와 drizzle-kit 경로의 `esbuild`다.

Worker 검사는 HTML·RSC, 합성 글 제목/본문/댓글, 상세 JSON·manifest의 실제 생성 바이트, 404, redirect, 캐시 헤더를 확인했다. 생성 JSON은 상세 글 하나와 posts manifest이며 카테고리·키워드 후속 JSON 생성 검증은 포함하지 않는다. 실제 로그인, 운영 R2 경로, 실기기 브라우저, Cloudflare 배포는 이번 검증 범위가 아니다.

[검증 기록](validation/next164-upgrade-2026-10-09.json)에 버전·검사 결과와 Worker 응답을 보존했다. 업무 DB·배포는 변경하지 않았고, 합성 데이터와 이 작업의 서버는 검증 후 정리했다. 기존 개발 서버는 재시작하지 않았으므로 Node 24 환경에서 재시작해야 실행 중인 서버에도 새 버전이 적용된다.

공식적으로 [10월 14일 upstream 보안 수정이 예고](https://nextjs.org/blog/upcoming-nextjs-security-update-october-2026)되어 있다. 영향·패치 버전은 아직 공개되지 않았으며, 이번 16.4.0 업데이트로 그 예정 수정이 적용됐다고 판단하지 않는다.
