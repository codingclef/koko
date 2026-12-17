<h1><img src="public/logo.webp" alt="Koko 로고" width="40" /> Koko · 패밀리 허브</h1>

**한국어** | [日本語](README.ja.md) | [English](README.md)

Koko는 가족의 일정과 체크리스트를 한곳에서 보는 앱입니다. 소스 코드는 공개되어 있지만, 앱은 접근이 허용된 Google 계정으로만 이용할 수 있습니다.

## 할 수 있는 일

- 가족과 캘린더를 공유하고, 반복 일정을 만들거나 색상 라벨로 일정을 구분해요.
- 리마인더 목록을 그룹으로 정리하고, 체크리스트를 가족과 함께 써요.
- Web Push를 지원하는 기기에서 일정 알림과 하루 일정 요약을 받아요.
- 지원하는 브라우저에서 홈 화면에 Koko를 설치할 수 있어요.

## 로컬에서 실행하기

Node.js 20(`.nvmrc`)과 이 저장소의 스키마가 적용된 개발용 Supabase 프로젝트가 필요합니다. 개발 프로젝트에 Google 로그인을 설정하고, 로컬 앱의 콜백 URL과 테스트 계정의 접근을 허용하세요.

푸시 알림을 켜지 않아도 일정을 저장하는 경로에서 VAPID 키 쌍을 읽습니다. 의존성을 설치하고 개발용 키를 만듭니다.

```bash
npm ci
npx --no-install web-push generate-vapid-keys --json
```

Git에 올리지 않는 `.env.local`에 아래 값을 설정합니다.

```dotenv
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
NEXT_PUBLIC_VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
```

개발용 Supabase 프로젝트의 값을 사용하세요. 명령이 출력한 `publicKey`와 `privateKey`를 각 VAPID 변수에 넣으세요. 서비스 역할 키와 VAPID 비공개 키는 Git에 올리지 않고 서버에서만 사용합니다.

```bash
npm run dev
```

[localhost:3000](http://localhost:3000)을 열면 됩니다.

| 기능 | 추가 설정 |
| --- | --- |
| Web Push | 알림을 받으려면 지원하는 브라우저나 설치된 앱에서 알림을 허용합니다. |
| 예약 알림 작업 | `CRON_SECRET`으로 작업 엔드포인트를 보호합니다. 서버에서만 사용합니다. |
| 한국 공휴일 공공데이터 | `KASI_HOLIDAY_API_KEY`, 선택 사항인 `KASI_HOLIDAY_API_KEY_EXPIRES_AT`(`YYYY-MM-DD`). 제공처에 연결할 수 없으면 앱에 내장된 공휴일 규칙을 사용합니다. |

## 프로젝트 문서

- [프로젝트 지도](docs/PROJECT_MAP.md): 앱 구조, 데이터베이스, 주요 동작.
- [개발 패턴](docs/PATTERNS.md)과 [주의할 점](docs/CHALLENGES.md).
- [릴리스](https://github.com/codingclef/koko/releases).

변경 사항은 `npm run lint`, `npx tsc --noEmit`, `npm test`로 확인합니다.
