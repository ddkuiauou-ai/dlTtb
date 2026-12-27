# Next.js 16.5와 TanStack Virtual 업데이트

2026년 12월 27일 기준으로 [직접 의존성](../package.json) 56개(실행 46개, 개발 10개)와 CI용 pnpm을 갱신했다.
아래 개선점은 각 프로젝트의 릴리스 노트에 따른 것이다. 모봄의 빌드 시간이나 스크롤 성능을 전후 비교한 수치는 없다.

## 모봄에서 달라지는 점

| 패키지 | 이전 → 적용 | 개선점 |
| --- | --- | --- |
| Next.js · eslint-config-next | 16.4.6 → 16.5.3 | [Turbopack의 병렬 빌드와 디스크 캐시 자동 정리](https://nextjs.org/blog/next-16-5)가 개선됐다. 빌드 중 `--analyze`로 번들 보고서도 만들 수 있다. [App Router의 다른 출처 링크 미리 받기 등 12월 보안 수정](https://github.com/vercel/next.js/releases/tag/v16.5.2)이 포함된다. |
| [TanStack React Virtual](https://github.com/TanStack/virtual/releases/tag/%40tanstack%2Freact-virtual%403.15.4) | 3.14.34 → 3.15.4 | 코어가 3.20.0에서 3.22.2로 올라갔다. [가상 피드](../components/infinite-post-list.tsx)처럼 한 줄씩 배치하는 긴 목록에서 [행 높이만 바뀔 때 뒤쪽 행의 재계산을 줄이고](https://github.com/TanStack/virtual/releases/tag/%40tanstack%2Fvirtual-core%403.22.0), [React Strict Mode에서 Next.js 이동 후 이전 스크롤 위치로 튀는 문제](https://github.com/TanStack/virtual/releases/tag/%40tanstack%2Fvirtual-core%403.22.2)를 수정했다. |
| React · React DOM | 19.3.0 → 19.3.1 | [서버 컴포넌트 전송 프로토콜](https://github.com/react/react/releases/tag/v19.3.1)이 개선됐다. |
| Radix UI와 개별 구성 요소 27개 | 1.7.0 → 1.9.1 | [팝오버 위치, 브라우저 탭 복귀 시 의도하지 않은 닫힘, 중첩 모달의 접근성 문제](https://www.radix-ui.com/primitives/docs/overview/releases#december-17-2026)를 수정했다. 개별 패키지도 이 릴리스에 맞췄다. |
| Tailwind CSS · @tailwindcss/postcss | 4.3.3 → 4.3.5 | [감시 모드의 소스 변경 감지](https://github.com/tailwindlabs/tailwindcss/releases/tag/v4.3.4)와 [일부 색상 혼합 구문의 처리](https://github.com/tailwindlabs/tailwindcss/releases/tag/v4.3.5)를 수정했다. |
| MiniSearch | 7.2.0 → 7.3.0 | [문서 교체·제거 후 검색 점수 계산](https://github.com/lucaong/minisearch/blob/master/CHANGELOG.md#v730)을 수정했다. 모봄은 정적 인덱스를 통째로 만들기 때문에 이 수정의 직접 영향은 작다. |
| OpenNext Cloudflare · Wrangler | 1.20.9 → 1.21.2 · 4.149.0 → 4.177.0 | [Next.js 16.5의 매니페스트와 동적 import 문제](https://github.com/opennextjs/opennextjs-cloudflare/pull/1533)를 해결하고 [API 경로마다 중복되던 Worker 번들 내용](https://github.com/opennextjs/opennextjs-cloudflare/releases/tag/%40opennextjs%2Fcloudflare%401.21.2)을 줄였다. Wrangler는 [새 최소 버전](https://github.com/opennextjs/opennextjs-cloudflare/releases/tag/%40opennextjs%2Fcloudflare%401.21.0)을 충족한다. |
| pnpm | 12.9.1 → 12.31.0 | [전역 가상 저장소의 경로 검증 수정](https://github.com/advisories/GHSA-jg5c-8mvg-5wph)을 포함한다. [CI의 여섯 설치 단계](../.github/workflows/build-contents.yml)와 잠금 파일의 버전을 맞췄다. |

이 밖에 Clerk React 6.22.4, DayPicker 10.0.3, Lucide React 1.96.0, Motion 14.14.0, React Hook Form 7.94.0과 resolvers 5.9.2, React Resizable Panels 4.28.1, Recharts 3.11.3, tailwind-merge 3.7.3, Autoprefixer 10.7.1, PostCSS 8.5.35, dotenv 18.0.10, Drizzle ORM 0.45.4, [Zod 4.6.7](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), Playwright 1.66.1, tsx 4.23.16, Node 타입 24.19.5와 React 타입 19.3.4를 적용했다.

기존 메이저 버전을 유지했다. 설치된 TypeScript ESLint 파서는 TypeScript 6.1 미만을, React ESLint 플러그인은 ESLint 9까지 지원해 TypeScript 6.0.3과 ESLint 9.39.5를 유지했다.

## 설치와 Worker 호환성

OpenNext가 [preview-props.json을 직접 포함](https://github.com/opennextjs/opennextjs-cloudflare/pull/1356)하므로 1.20.9용 패치를 제거했다.
Windows에서는 Next가 만든 절대 경로 정션을 복사할 때 권한 오류가 발생했다. [새 패치](../patches/@opennextjs__aws@4.3.1.patch)는 Windows에서만 빌드 내부 디렉터리 정션을 Worker 출력 안으로 연결한다. 원래 경로를 가리키면 `pg-cloudflare`의 Worker용 파일을 찾지 못한다.

## 검증과 남은 범위

- Windows, Node 24.22.1, Bun 1.4.2에서 새로 설치했다. 별도 사본에서 pnpm 12.31.0으로 설치 스크립트를 제외한 frozen 설치도 수행해 [잠금 파일](../pnpm-lock.yaml) 불변성과 패치 적용을 확인했다.
- 타입 검사 통과. ESLint 오류 0개, 경고 57개로 변경 전과 동일했다. 전용 PostgreSQL에서 단위·통합 시험 94개가 생략 없이 통과했다.
- Playwright 1.66.1의 Chromium에서 비로그인 상태로 피드·검색·원문 이동·읽음 표시 등 109개 시험이 통과했다. 처음에는 가상 Clerk 주소로 인해 인증 상태가 로딩에 머물러 일부 카드가 비었다. 별도 시험 사본의 로컬 탭에만 비로그인 상태를 주입했다. [읽기 화면 검사](../tests/browser/home-compact.spec.ts)는 Next.js 개발 도구의 컴파일 상태와 글 로딩 문구를 구분하도록 수정했다.
- 합성 글을 넣고 DB를 읽기 전용으로 제한한 뒤 Next.js 정적 페이지 27개와 Worker를 빌드했다. DB 없이 실행한 로컬 workerd에서 HTML·RSC 12건, 해시 자산 1건, 상세·매니페스트·검색 JSON 3건, 404 응답 5건, 리디렉션 1건을 확인했다.
- `pnpm audit --prod`에서 알려진 취약점은 0건이었다. 전체 검사에서 개발 도구에 중간 등급 4건이 남았다. Drizzle Kit의 [esbuild](https://github.com/advisories/GHSA-67mh-4wv8-2f99), 린트 도구의 minimatch [패턴 처리](https://github.com/advisories/GHSA-g3hv-75wg-m249)와 [이스케이프](https://github.com/advisories/GHSA-c859-jr93-m5j4), OpenNext의 [Terser](https://github.com/advisories/GHSA-6jpm-p5cq-9q44)다. 각각 상위 패키지의 버전 범위를 벗어나 강제 교체를 보류했다.
- 실제 로그인, 모바일 실기기, 운영 DB·R2, 원격 CI와 배포는 검증 범위에서 제외했다.
