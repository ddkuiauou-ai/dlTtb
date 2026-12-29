# Next.js 서버, 경로와 API

`app/`의 서버 컴포넌트·경로·Route Handler, 인증 경계, 클라이언트의 JSON 요청이나 캐시를 바꿀 때 적용한다.
먼저 [JSON 교훈](../learnings.md#json)을 읽고, 조회·생성도 바꾸면 [데이터 규칙](data.md)을 적용한다.

## 요청과 렌더링

- [Next 설정](../../next.config.mjs)과 [OpenNext 설정](../../open-next.config.ts)을 확인한다.
  App Router의 서버 코드에서 DB를 조회하고 클라이언트에는 공개 가능한 데이터만 넘긴다.
  요청 검증·권한 확인·렌더링·캐시는 웹의 책임이다. 백그라운드 수집·재시도를 요청 처리에 넣지 않는다.
- [홈](../../app/(feed)/page.tsx)의 첫 목록은 [발행된 편성](../discovery.md)을 사용한다. 편성이 없는 개발 환경의 [기존 조회](../../lib/home-sections.ts)를 구분한다.
  개발 요청과 배포용 사전 생성을 구분한다. Workers는 빌드 때 만든 HTML/RSC를 읽기 전용 자산으로 제공한다.
  이슈별 출처 메타데이터는 홈의 초기 HTML/RSC와 함께 전달한다. 공유 자산과 캐시에는 모든 방문자에게 공개 가능한 목록을 담고, 각 사용자의 커뮤니티 선택은 브라우저에서 적용한다.
  `trailingSlash`, `cacheComponents: false`, `pg-cloudflare` 외부 패키지 설정을 보존한다.
- 로컬 개발판은 [허용된 호스트와 편성](../../lib/discovery/server.ts)을 확인한다. [개발 파일 API](../../app/api/discovery/[file]/route.ts)는 이 판의 최신 후속 페이지·manifest·검색 색인과 허용 목록에 있는 첨부만 `private, no-store`로 보낸다. `current.json`, `evidence.json`, 비교용 지문이나 임의 파일을 전달하지 않는다.
- 로컬 준운영 미리보기에서는 [목록 API](../../app/api/preview-feed/[section]/[range]/[file]/route.ts)가 카테고리 후속 페이지와 시간 필터, 편성 도입 전 최신 목록을 처리한다. 지정된 준운영 범위만 읽고 목록 세대를 검증하며 공개 빌드나 타 호스트의 직접 조회는 거부한다.
- [카테고리](../../app/[category]/page.tsx), [키워드](../../app/keywords/[keyword]/page.tsx),
  [예전 주소](../../app/(feed)/posts/[id]/page.tsx)는 `generateStaticParams`, `dynamicParams = false`,
  `revalidate = false`를 따른다. 미생성 경로는 404다. 최근 미삭제 글 중 생성된 최대 100개 주소는 [자체 이슈](../../app/issues/[id]/page.tsx)나 커뮤니티로 리디렉션한다.
  발행된 이슈는 별도 경로에서 공개하며, 발행 목록 밖의 UUID는 404다. 키워드의 기본 목록은 정적으로 만들고 URL에 의존하는 상태는 [목록의 Suspense](../../components/CategoryFeed.client.tsx) 안에서 적용한다.
  이 제한을 모달 JSON에 적용하지 않는다. 런타임 DB 대체 조회, ISR·PPR·태그 캐시 도입은 별도 계약 변경이다.
- 남아 있는 Clerk 로그인 표시는 화면 동작이다. 비공개 기능을 추가한다면 서버에서 권한을 확인한다.
  [상세 본문](../../components/post-detail.tsx)의 수집 HTML·외부 URL은 신뢰하지 않는다.
  출력 경로를 바꿀 때 정제 지점과 허용 태그·속성·URL을 확인하고 미검증 HTML 삽입을 늘리지 않는다.

## 파일 응답과 예외

- 로컬 개발에서 준운영 미리보기 키를 지정하면 [Next 설정](../../next.config.mjs)이 상세 JSON을 정적 파일보다 먼저 [미리보기 경로](../../app/api/preview-post/[id]/route.ts)로 연결한다. 같은 버전의 선택 범위와 삭제 여부를 읽기 전용 트랜잭션으로 확인한다. 응답은 공유 캐시에 저장하지 않는다. 배포용 빌드와 미리보기를 끈 환경은 기존 정적 파일을 유지한다.

- [모달](../../components/post-viewer-modal.tsx)과 개발용 [읽기 시험](../../app/(feed)/read/page.tsx)은 같은 출처의 `/data/posts/v1/{id}.json`을 읽는다. 이 파일은 유료 접근 제어를 제공하지 않는다.
  운영 빌드의 `/read/`와 개발 편성 API는 404다. 홈의 출처 목록은 초기 데이터를 사용한다. [홈 링크 규칙](ui.md)에 따라 커뮤니티로 바로 이동할 때는 상세 JSON을 요청하지 않는다.
  검색창을 열 때 공개판은 `/data/search-index.json`, 로컬 편성은 `/api/discovery/search-index.json`을 쓴다. 로컬 키워드 링크는 이 색인의 검색으로 이동한다. 공개판은 생성한 키워드만 별도 목록으로 연결한다. 키워드 페이지의 URL과 [정적 파일 주소](../../lib/keyword-path.ts)를 구분한다. 한글 제목과 2페이지 응답까지 검증한다.
  해시 자산의 장기 캐시를 JSON이나 manifest에 복사하지 않는다.
- 목록에서는 [홈 JSON 계약](../HOME_FEED_JSON_CONTRACT.md)을 따른다. 캐시는 base·페이지·세대별 원본 배열을 보존한다.
  손상되거나 구형인 항목은 다시 요청한다. 정상 빈 배열은 유효하다. IndexedDB 거부 시에도 네트워크 조회를 유지한다.
- [테스트 GET](../../app/api/test-feed/[scenario]/[file]/route.ts)은 개발 전용 예외다.
  `params`를 await하고 시나리오와 파일명을 제한한다. 성공 응답은 `no-store`이며 지연·오류 응답은 의도된 시험 입력이다.
  `/test-feed/`와 `/api/test-feed/*`는 운영 빌드에서 404를 유지하고 업무 DB를 사용하지 않는다.

## 확인

경로를 바꾸면 생성 대상과 대상 밖의 URL, 리디렉션, HTML과 RSC를 확인한다.
JSON은 성공 시 본문과 Content-Type, 누락 시 404, 갱신 시 세대와 캐시 동작을 확인한다.
HTML 오류 페이지가 200으로 반환된 경우는 실패다. 배포 경계는 [검증과 배포](verification.md)를 따른다.
