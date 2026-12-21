# 비공개 사진 배포 및 운영

#282에서 캘린더 대표 사진과 프로필 사진의 코드 게이트(`PHOTO_RELEASE_READY`)를 `true`로 열고 검증된 Storage 자동 정리 크론을 포함했다. 운영 노출은 두 환경 변수 `KOKO_PHOTOS_ENABLED=1`, `NEXT_PUBLIC_KOKO_PHOTOS=1`로 제어한다. 플래그가 꺼져 있거나 `PHOTO_RELEASE_READY`가 `false`이면 사진 API(`/api/photos`)는 인증·DB·Storage를 호출하기 전에 비공개 404를 반환한다.

## 기본 배포 및 마이그레이션 순서

1. 운영 Postgres 17에서 `koko_photo_vnext` 스키마와 `koko-photos-v1` 버킷의 유무, Auth 세션 만료 열, Storage 버킷 유형과 버전 관리 열을 읽기 전용으로 확인한다. 운영 사진 데이터가 이미 있다면 설치 전에 출처를 확인한다.
2. [`20261220105154_prepare_private_photos.sql`](../supabase/migrations/20261220105154_prepare_private_photos.sql)과 정리 추적 마이그레이션 [`20261221014500_add_photo_cleanup_tracking.sql`](../supabase/migrations/20261221014500_add_photo_cleanup_tracking.sql)을 마이그레이션 이력과 함께 적용한다. 기본 설치 마이그레이션의 로컬 잠금 제한은 500ms, 구문 제한은 2초, 트랜잭션 제한은 3초이며 잠금 실패 시 트랜잭션 전체가 롤백된다.
3. 설치 후 `anon`과 `authenticated`에 사진 RPC 실행 권한이 없는지, 기존 가족 합류와 캘린더 삭제 함수가 정상인지 확인한다. 버킷 생성과 Storage 정책 적용은 Storage 관리자 권한이 있는 경로에서 수행한다.
4. 비활성 상태로 먼저 검증할 때는 `KOKO_PHOTOS_ENABLED`, `NEXT_PUBLIC_KOKO_PHOTOS`를 설정하지 않고 배포해 사진 전용 메뉴가 보이지 않고 `/api/photos`의 `GET`, `HEAD`, `PUT`, `PATCH`, `DELETE`가 비어 있는 404와 `Cache-Control: private, no-store` 계열 응답을 반환하는지 확인한다.

운영 앱에서 회귀가 확인되면 플래그를 끄거나 기존 배포로 먼저 되돌린다. 테이블과 데이터 삭제는 별도의 검토 대상이다. 설치 트랜잭션 안에서 오류가 발생하면 부분 설치 상태가 남지 않는다.

## 활성화 및 운영 확인

- 비공개 STANDARD 버킷(`koko-photos-v1`)을 Storage API로 생성하고 JPEG 전용, 81,920바이트 제한, 버전 관리 `DISABLED`를 확인한다. 버킷 등록은 실제 DB의 `storage.buckets.created_at`을 사용한다. 다른 프로젝트 또는 다시 생성한 버킷을 기존 등록으로 승인하면 안 된다. [전용 Storage 정책](../supabase/activation/private_photo_storage_policy.sql)을 Storage 정책 관리 권한이 있는 경로에서 적용한다. 앱은 `storage.objects`의 RLS와 정책 정의를 확인한 뒤에만 버킷을 사용한다.
- 사진 업로드는 예약된 개별 경로로 기록하고, 같은 경로에서 바이트를 다시 읽어 길이와 SHA-256을 확인한 뒤 새 사진을 표시한다. 기존 사진은 DB에 정리 대상으로 남긴다. 가족 이동과 캘린더 삭제 역시 기존 사진의 접근을 없애고 정리 대상으로 옮긴다.
- 은퇴한 사진 정리는 `vercel.json`에 등록된 `/api/cron/photo-cleanup` (`0 4 * * *`, `src/lib/photo-cleanup.ts`)이 수행한다. 운영 환경에 `KOKO_PHOTO_LOG_READ_TOKEN`(Supabase 관리 로그 조회 토큰)이 설정되어 있어야 하며, 크론은 Storage 삭제 요청 뒤 관리 로그에서 동일 객체의 `ObjectRemoved:Delete` 라이프사이클 이벤트와 `COMPLETED` 웹훅 이벤트를 모두 재확인했을 때만 `photo_v3_mark_purged`로 정리 완료를 기록한다.
- 통합 테스트 계정으로 업로드, 교체, 공개/철회, 가족 이동, 캘린더 구성원 제거 및 로그아웃을 확인한다. 브라우저는 페이지 이탈 시 사진을 숨기며, 화면에 남은 사진을 갱신할 때 서버 권한을 재확인한다.
