# UI와 읽기 동선

페이지 표시, `components/`, `hooks/`, `context/`, 스타일, 클라이언트 저장소와 복원 동작에 적용한다.
시작 전에 [UI 교훈](../learnings.md#ui)을 읽는다. 데이터 세대나 API도 바뀌면 [서버 규칙](server.md)을 함께 읽는다.

## 설계와 구현

- UX/UI 설계·구현·검토에는 설치된 `impeccable:impeccable`의 `SKILL.md`를 확인한다.
  프로젝트 루트에서 세션당 한 번 `<스킬 디렉터리>/scripts/impeccable context`를 실행한다.
  대상 경로가 정해졌으면 `--target <경로>`를 붙인다. 설치 경로를 저장소에 고정하지 않는다.
- 작업에 맞는 안내를 읽는다. 레이아웃은 `layout`, 사용성 검토는 `critique`, 접근성·반응형은 `audit`가 해당한다.
  UI 수정 직전에는 `reference/craft-floor.md`를 읽는다. 도구가 없거나 실패하면 그 사실을 알리고
  현재 화면·코드와 아래 디자인 설정을 직접 검토한다. 계획만 세울 때는 화면 수정 절차를 생략한다.
- [컴포넌트 설정](../../components.json), [전역 CSS](../../app/globals.css),
  [호환 스타일](../../styles/tailwind-compat.css), [Tailwind 설정](../../tailwind.config.ts)을 기준으로 삼는다.
  Tailwind 4 유틸리티와 CSS 변수, `components/ui/`의 shadcn·Radix, Lucide, 기존 motion 패턴을 재사용한다.
  [Arial 검사 예외](../../.impeccable/config.json)는 지정된 두 파일에만 적용한다.
- 작은 수정에서는 요청한 요소만 바꾼다. 진단 문구를 화면에 상시 노출하지 않는다.
  색·간격·정보 밀도·탐색 동선을 바꿀 때는 비교할 크기와 사용자 행동을 정한다.

## 보존할 동작과 예외

- [게시글 카드](../../components/post-card.tsx)의 로그인 상태 일반 클릭은 읽음과 복원 위치를 기록하고 모달을 연다.
  보조 키를 누른 클릭은 기본 링크 동작을 유지한다. 로그아웃 상태는 읽음 처리 후 원문을 새 탭에서 연다.
  외부 링크의 `noopener noreferrer`를 보존한다. 이 구분을 검색 등 다른 진입점에 일괄 적용하지 않는다.
- [모달](../../components/post-viewer-modal.tsx)은 현재 열린 글에 해당하는 응답만 표시한다.
  빠른 이전·다음, 닫기 뒤의 늦은 응답은 표시나 읽음 기록을 변경하지 않아야 한다.
  [읽음 기록](../../lib/read-marker.ts)은 `readPosts:v2`의 30일·5,000건 제한과 탭 간 동기화를 유지한다.
- [가상 목록](../../components/infinite-post-list.tsx)의 복원 대상은 활성 피드 안에서 찾는다.
  행 위치는 실제 목록 시작점과 `scrollMargin`을 반영한다. 열 변경 시 읽던 글을 유지하고 사용자 입력으로 복원을 취소한다.
  단순 추가 로딩이나 위쪽 높이 변화만으로 전체 측정값을 버리지 않는다.

## 확인

Impeccable의 해당 검토 절차와 실제 브라우저 확인을 함께 한다. 변경 전후 같은 조건에서 좁은 폭과 넓은 폭,
긴 제목·빈 목록·실패 상태, 키보드 포커스와 클릭을 영향 범위에 맞게 확인한다.
피드라면 [좌표 시험](../../lib/__tests__/virtual-feed-geometry.test.ts)과 스크롤·상세 복귀·중복 ID를 확인한다.
모달 닫기 후에는 복원 표식 삭제와 실제 화면 위치를 각각 확인한다. 읽음 변경은 로그인 분기·새 탭·모달 전환을 재현한다.
[검증 규칙](verification.md)의 브라우저 절차를 따른다. 합성 글 확인과 실제 계정·원문 확인을 구분한다.
