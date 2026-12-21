---
sources:
  - src/components/tabs/CalendarTab.tsx
  - src/components/calendar/DayEventsSheet.tsx
  - src/components/calendar/EventDetailSheet.tsx
  - src/components/calendar/EventFormModal.tsx
  - src/components/calendar/CalendarGrid.tsx
  - src/hooks/useRealtimeSync.ts
  - src/app/api/events/route.ts
  - src/app/api/events/[id]/route.ts
  - supabase/migrations/20260418000000_event_label_color.sql
  - supabase/migrations/20261116000000_calendar_alarm_offsets.sql
tests:
  - src/__tests__/components/EventDetailSheet.test.tsx
  - src/__tests__/components/CalendarTab.test.tsx
  - src/__tests__/components/EventFormModal.test.tsx
  - src/__tests__/api/events/post.test.ts
  - src/__tests__/api/events/patch.test.ts
  - src/__tests__/hooks/useRealtimeSync.test.ts
---
# 일반 일정 저장과 알람

[기능 목록](INDEX.md) · [전체 구조](../PROJECT_MAP.md)

## 목적과 범위

가족 캘린더에서 일반 일정을 추가하거나 수정할 때 일정과 예약 알람을 함께 저장한다. 저장 결과, 현재 화면의 목록 갱신, 다른 기기의 반영 여부는 각각 확인한다. 반복 전환·분할과 삭제는 제외한다.

## 진입과 구현

| 사용자 조작 | 화면과 저장 경로 | 성공 시 확인 |
|---|---|---|
| 캘린더 추가 버튼 또는 날짜 선택 → 일별 목록에서 추가 | CalendarTab.openNewEvent → EventFormModal → handleEventSave → POST /api/events → create_event_authorized | 201과 생성 행 |
| 날짜 → 일정 상세 → 편집 → 저장 | EventDetailSheet → openEditEvent → EventFormModalWithReminders → handleEventSave → PATCH /api/events/[id] → update_event_authorized | 204, 같은 일정 ID |
| 그리드에서 날짜 이동 | CalendarGrid → handleEventMove → 같은 PATCH | 이동을 먼저 표시하고 실패 시 취소 |

**알람이 사라졌다면** 편집 시 기존 알람을 읽는 `getReminders`와 폼의 `handleSave`를 먼저 확인한다. 일반 일정에서 종일 여부와 알람 집합이 그대로면 `remindersChanged: false`로 표시하고 PATCH 본문에서 `reminderOffsets`를 생략한다. 이때 API는 `p_reminder_minutes`에 null을 전달한다. 명시적 빈 배열은 전체 해제다. 수정 SQL의 `resolve_event_reminder_offsets`와 `replace_event_reminder_offsets`까지 대조한다.

**목록이 갱신되지 않았다면** 먼저 API 응답을 확인한다. 일반 저장 성공 후 `broadcast()`를 호출하고 `reconcileEventsAfterSave`에서 가족 캐시를 비운 뒤 표시 범위를 강제 재조회한다. 전송 요청과 상대 기기 수신은 시점이 다르다. 구독 준비와 refresh 수신은 `useRealtimeSync`가 처리한다.

## 검증 시나리오

격리된 테스트 가족에서 쓰기 가능한 계정과 접근할 수 없는 계정, 표시 범위 안의 미래 날짜를 준비한다. [구현 원칙](../PATTERNS.md) §5·6·10과 [부분 저장 사고 기록](../CHALLENGES.md) §10·11을 함께 본다.

| ID | 조작 | 확인할 결과와 근거 |
|---|---|---|
| create | 알람 하나를 지정해 생성한 뒤 다시 연다. | 같은 ID가 한 번 표시되고 알람이 남는다. POST와 CalendarTab 검사 후 재열기는 별도 확인한다. |
| read-alarm | 일정 상세에서 알람 조회를 실패시킨 뒤 다시 시도한다. | 오류와 재시도 버튼을 표시하고 알람만 다시 읽는다. 성공하면 저장된 알람을 표시하고 0건이면 영역을 숨긴다. EventDetailSheet 검사 참조. |
| edit | 제목만 바꾸고 다시 연다. | 알람 필드 생략과 기존 알람 유지를 각각 확인한다. EventFormModal과 PATCH 검사 참조. |
| clear-alarm | 마지막 알람을 명시적으로 제거한 뒤 다시 연다. | 빈 배열 전달 후 알람이 없어야 한다. 미변경 요청과 구분한다. |
| move | 다른 날짜로 옮기고 별도 시도에서 PATCH를 실패시킨다. | 성공하면 이동한 날짜, 실패하면 원래 날짜로 표시된다. CalendarTab 이동 검사 참조. |
| write-fail | 저장 API만 실패시킨다. | 폼과 입력을 보존하고 저장 실패를 알린다. 성공 후 재조회를 시작하지 않는다. CalendarTab 저장 실패 검사 참조. |
| refresh-fail | 생성 성공 후 목록 조회만 실패시킨다. | 기존 행과 생성 행을 유지하고 ‘일정은 저장됐지만 최신 목록을 확인하지 못했어요’를 표시한다. 재등록 대신 재조회를 시도한다. CalendarTab 재조회 실패 검사 참조. |
| permission | 인증 누락과 쓰기 권한 부재를 구분해 각각 생성·수정한다. | POST·PATCH의 401과 403을 구분하고 DB가 바뀌지 않았는지 별도로 확인한다. |
| atomicity | 격리 DB에서 권한 검사를 통과한 요청의 알람 쓰기 단계만 실패시킨다. | 생성 행만 남지 않고 수정 전 일정과 알람이 함께 보존돼야 한다. API 요청 거절이나 모의 RPC만으로 판정할 수 없다. |
| sync | 같은 가족의 두 세션에서 한쪽만 저장한다. | 상대방이 가족 채널의 refresh를 받아 대상 범위를 다시 읽고 중복 없이 표시한다. 훅 테스트와 두 기기 실측을 구분한다. |

저장소 루트에서 `npm test -- --runInBand --runTestsByPath` 뒤에 위 tests의 경로를 붙인다. Jest는 폼·탭·API·훅의 개별 동작을 확인한다. 실제 DB 롤백, 기기 간 전파와 푸시 도착은 독립된 실행 증거가 필요하다.

## 보존할 동작과 주의점

- 이전 가족의 늦은 저장 응답이나 표시 범위 밖 일정이 현재 목록에 끼어들지 않아야 한다. 종일 여부 변경은 알람 간격 재해석을 별도로 확인한다.
- API의 `after`에서 보내는 일정 변경 알림과 `src/app/api/cron/send-reminders/route.ts`의 예약 알람을 분리한다. 변경이 없는 PATCH는 변경 알림을 보내지 않는다.
- 기존 문서의 `create_event_with_reminders`·`update_event_with_reminders`는 부분 저장 문제를 해결한 이력에 등장한다. 현재 일반 일정 API의 직접 호출 대상은 위 표의 권한 검사 RPC다. 일정과 알람을 분리 저장하지 않는 원칙은 유지한다.
- [프로젝트 지도](../PROJECT_MAP.md) §7과 구현 원칙의 갱신 순서 설명은 현재 일반 저장 코드의 호출 순서와 다르다. 위 설명은 현재 구현 관찰이며 의도한 순서 변경에 대한 결정은 미확인이다.
