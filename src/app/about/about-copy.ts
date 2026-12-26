export type AboutLocale = 'ko' | 'ja'

export const aboutCopy = {
  ko: {
    title: 'Koko · 가족의 일정과 할 일을 한곳에서',
    description:
      '공유 캘린더와 체크리스트를 가족 단위로 묶고, 일정 알림과 매일 아침 요약까지 한 번에 받아보는 가족 전용 웹 앱입니다.',
    skip: '본문으로 건너뛰기',
    languageLabel: '표시 언어',
    navThemes: '테마 · 알림',
    navArchitecture: '설계 · 기능',
    loginLink: '가족 로그인',
    githubLink: 'GitHub 소스 보기',
    privacyLink: '개인정보처리방침',
    termsLink: '이용약관',
    betaBadge: '초대제 가족 허브 PWA · 실시간 공유',
    hero: ['가족의 일정과 할 일을,', '한곳에서 함께 챙겨요.'],
    intro:
      '공유 캘린더와 체크리스트를 가족 단위로 묶고, 일정 알림과 매일 아침 요약까지 한 번에 받아보는 가족 전용 웹 앱이에요.',
    tryCalendar: '캘린더 체험하기',
    tryReminders: '리마인더 보기',
    reminderGlanceTitle: '리마인더 탭 전환 시 미리보기 (2가지 완료 방식)',
    reminderGlanceGroups: '그룹: 전체 · 생활 · 장보기',
    demoTitle: '앱 미리보기',
    demoSampleNote: '예시 데이터 · 저장 안 됨',
    tabs: {
      calendar: '캘린더',
      reminders: '리마인더',
    },
    calendarFilters: {
      all: '전체',
      family: '가족 공유',
      personal: '내 일정',
    },
    calendarMonthLabel: '2026년 5월',
    weekdays: ['일', '월', '화', '수', '목', '금', '토'] as const,
    dayHint: '날짜를 눌러 전환',
    dayEventsHeading: (day: number, dow: string, count: number) =>
      `5월 ${day}일 (${dow}) 일정 · ${count}건`,
    noDayEvents: '선택한 날짜에 등록된 예시 일정이 없어요.',
    quickAddDinner: '+ 저녁 외식 추가',
    quickAddDinnerDone: '저녁 외식 추가됨',
    quickAddRecycle: '+ 매주 수요일 분리수거',
    quickAddRecycleDone: '반복 일정 추가됨',
    resetDemo: '초기화',
    scopeLabels: {
      family: '가족 공유',
      personal: '내 일정',
    },
    recurringBadge: {
      weeklySat: '매주 토 반복',
      weeklyWed: '매주 수 반복',
    },
    reminderGroups: {
      all: '전체',
      life: '생활',
      grocery: '장보기',
    },
    reminderModes: {
      delete: '완료 시 삭제',
      strikethrough: '취소선',
    },
    reminderHint: '항목을 눌러 두 가지 완료 방식을 비교해 보세요',
    reminderQuickAdd: {
      grocery: '+ 식빵 추가',
      travel: '+ 선크림 추가',
    },
    reminderEmpty: '모든 항목을 완료했어요!',
    personalizationKicker: '가족 맞춤 설정',
    personalizationHeading: ['우리 가족 색으로 고르고,', '알림까지 한 번에 챙겨요.'],
    personalizationIntro:
      '8가지 액센트 테마와 라이트·다크 모드를 취향대로 고르고, 한국·일본 공휴일과 음력 표시, 일정 알림·매일 아침 요약 푸시까지 한 화면에서 설정할 수 있어요.',
    themePreviewNote: '이 영역만 미리 바뀌며 브라우저 설정은 건드리지 않아요',
    lightLabel: '라이트',
    darkLabel: '다크',
    holidayToggle: '공휴일 KR/JP',
    lunarToggle: '음력',
    previewCalendarBadge: '미리보기',
    previewSampleHoliday: '5월 5일 어린이날 · こどもの日',
    previewSampleLunar: '음력 3.19',
    pushCards: [
      {
        title: '일정 변경 · 예약 알림 (Web Push)',
        body: '가족이 일정을 추가하거나 수정하면 바로 알려주고, 시작 전 리마인더 알림도 제때 도착해요.',
      },
      {
        title: '매일 아침 하루 일정 요약',
        body: '아침에 오늘 가족 일정을 한 번에 정리해 받아보고, 누르면 해당 일정으로 바로 열려요.',
      },
    ],
    archKicker: '보이지 않는 설계',
    archHeading: '가족만 안전하게 쓰고, 기기끼리 바로 맞물리게',
    flowSteps: [
      {
        step: 'STEP 1 · ACCESS',
        title: 'Google OAuth · 초대 허용목록',
        body: '허용된 이메일과 1회용 초대 코드로 접근 제어',
      },
      {
        step: 'STEP 2 · DATA',
        title: 'API Route · 원자 RPC · RLS',
        body: '일정+알림 동시 저장, 가족·캘린더 권한 분리',
      },
      {
        step: 'STEP 3 · SYNC',
        title: 'Realtime Broadcast · Web Push',
        body: '변경 즉시 가족 기기 동기화 및 푸시 알림 발송',
      },
    ],
    archCards: [
      {
        title: '초대제 가족 격리',
        body: '앱 초대와 가족 초대를 분리하고, DB RLS와 서버 권한 검증으로 가족 데이터를 격리해요.',
      },
      {
        title: '실시간 동기화',
        body: 'Supabase Realtime Broadcast로 캘린더·리마인더 변경을 다른 기기에 바로 반영해요.',
      },
      {
        title: '원자 저장 · 반복 일정',
        body: '일정과 알림을 한 트랜잭션으로 저장하고, 단일 일정을 반복 일정으로 안전하게 전환해요.',
      },
      {
        title: '설치형 PWA',
        body: '홈 화면에 설치해 앱처럼 쓰고, 탭 상태를 유지한 채 캘린더·리마인더·설정을 오가요.',
      },
    ],
    engineeringNotes: [
      {
        title: '기술 설계 노트 1 · keep-alive 단일 탭 셸과 모바일 PWA 뷰포트 대응',
        body: '캘린더(/calendar)를 단일 진입점으로 두고 TabsShell이 리마인더·설정 탭을 idle 시점에 순차 마운트해 keep-alive로 유지합니다. 셸 내부 전환은 History API로 URL 쿼리만 갱신해 탭 전환 스피너를 없앴고, 설치형 iOS/Android PWA에서는 100lvh와 safe-area를 분리해 6주 달력 높이와 하단 네비게이션 겹침을 방지합니다.',
      },
      {
        title: '기술 설계 노트 2 · SUBSCRIBED 가드 Broadcast와 Optimistic UI 치환',
        body: 'Supabase Realtime은 postgres_changes 대신 Broadcast 채널(family_events_*, family_lists_*)을 사용하며, 채널이 SUBSCRIBED 상태에 도달한 뒤에만 refresh 이벤트를 전송합니다. 리마인더 생성 시에는 optimistic UUID로 즉시 화면을 갱신한 뒤 서버 응답을 받자마자 실제 DB row로 치환해 수정·삭제·정렬 시 데이터 부활을 막습니다.',
      },
      {
        title: '기술 설계 노트 3 · 원자 RPC 저장, 초대 코드 소비, 정지 계정 즉시 차단',
        body: '일정 생성·수정과 알림 저장은 create_event_with_reminders / update_event_with_reminders RPC로 한 트랜잭션에 묶고, 1회용 앱 초대와 가족 합류도 각각 consume_app_invite, join_family_by_invite_code RPC로 동시성 레이스를 차단합니다. API 인증은 getClaims() 서명 검증 후 get_app_access로 현재 allowlist·계정 상태를 매 요청 확인해 정지·삭제 계정을 즉시 차단합니다.',
      },
    ],
    footerTitle: 'Koko는 초대된 가족만 사용하는 비공개 앱입니다.',
    footerBody: '소스 코드는 공개되어 있으며, 허용된 Google 계정으로 로그인해 사용할 수 있어요.',
    footerBrandNote: 'Koko · Family Hub',
  },
  ja: {
    title: 'Koko · 家族の予定とリストをひとつに',
    description:
      '共有カレンダーとチェックリストを家族ごとにまとめて、予定のリマインドや毎朝のまとめ通知まで受け取れる家族向けWebアプリです。',
    skip: '本文へ移動',
    languageLabel: '表示言語',
    navThemes: 'テーマ・通知',
    navArchitecture: '設計・機能',
    loginLink: '家族ログイン',
    githubLink: 'GitHubを見る',
    privacyLink: 'プライバシーポリシー',
    termsLink: '利用規約',
    betaBadge: '招待制ファミリーハブ PWA・リアルタイム同期',
    hero: ['家族の予定も買い物メモも、', 'まとめてみんなで管理。'],
    intro:
      '共有カレンダーとチェックリストを家族ごとにまとめて、予定のリマインドや毎朝のまとめ通知まで受け取れる家族向けWebアプリです。',
    tryCalendar: 'カレンダーを試す',
    tryReminders: 'リマインダーを見る',
    reminderGlanceTitle: 'リマインダータブのプレビュー（2つの完了スタイル）',
    reminderGlanceGroups: 'グループ：すべて・くらし・買い物',
    demoTitle: 'アプリプレビュー',
    demoSampleNote: 'サンプル表示・保存されません',
    tabs: {
      calendar: 'カレンダー',
      reminders: 'リマインダー',
    },
    calendarFilters: {
      all: 'すべて',
      family: '家族の予定',
      personal: '自分の予定',
    },
    calendarMonthLabel: '2026年5月',
    weekdays: ['日', '月', '火', '水', '木', '金', '土'] as const,
    dayHint: '日付をタップして切り替え',
    dayEventsHeading: (day: number, dow: string, count: number) =>
      `5月${day}日（${dow}）の予定・${count}件`,
    noDayEvents: 'この日に登録されたサンプル予定はありません。',
    quickAddDinner: '+ 外食の予定を追加',
    quickAddDinnerDone: '外食を追加しました',
    quickAddRecycle: '+ 毎週水曜 資源ごみ',
    quickAddRecycleDone: '繰り返し予定を追加しました',
    resetDemo: 'リセット',
    scopeLabels: {
      family: '家族の予定',
      personal: '自分の予定',
    },
    recurringBadge: {
      weeklySat: '毎週土曜',
      weeklyWed: '毎週水曜',
    },
    reminderGroups: {
      all: 'すべて',
      life: 'くらし',
      grocery: '買い物',
    },
    reminderModes: {
      delete: 'チェックで消える',
      strikethrough: '取り消し線',
    },
    reminderHint: '項目をタップして2つの完了スタイルを試せます',
    reminderQuickAdd: {
      grocery: '+ 食パンを追加',
      travel: '+ 日焼け止めを追加',
    },
    reminderEmpty: 'すべてチェックしました！',
    personalizationKicker: '家族好みにカスタマイズ',
    personalizationHeading: ['好きな色を選んで、', '通知までまとめて管理。'],
    personalizationIntro:
      '8つのアクセントカラーとライト・ダーク表示を好みに合わせて切り替え。韓国・日本の祝日や旧暦表示、予定の変更通知・毎朝のまとめ通知までそろっています。',
    themePreviewNote: 'この枠内だけ切り替わり、ブラウザー設定は変わりません',
    lightLabel: 'ライト',
    darkLabel: 'ダーク',
    holidayToggle: '祝日 KR/JP',
    lunarToggle: '旧暦',
    previewCalendarBadge: 'プレビュー',
    previewSampleHoliday: '5月5日 こどもの日・어린이날',
    previewSampleLunar: '旧暦 3.19',
    pushCards: [
      {
        title: '予定の変更・リマインド通知 (Web Push)',
        body: '家族が予定を追加・編集するとすぐ届き、開始前のリマインドも忘れず受け取れます。',
      },
      {
        title: '毎朝の予定まとめ通知',
        body: '朝にその日の家族の予定をまとめてお知らせ。タップするとそのまま予定を開けます。',
      },
    ],
    archKicker: '見えないところの設計',
    archHeading: '家族だけで安心して使えて、端末どうしがすぐ同期。',
    flowSteps: [
      {
        step: 'STEP 1 · ACCESS',
        title: 'Googleログイン・招待許可リスト',
        body: '許可されたメールと使い切り招待コードでアクセス管理',
      },
      {
        step: 'STEP 2 · DATA',
        title: 'API Route・アトミックRPC・RLS',
        body: '予定とリマインドをまとめて保存し、家族・カレンダーごとに権限を分離',
      },
      {
        step: 'STEP 3 · SYNC',
        title: 'Realtime Broadcast・Web Push',
        body: '変更した瞬間に家族の端末へ反映し、プッシュ通知を送信',
      },
    ],
    archCards: [
      {
        title: '招待制の家族分離',
        body: 'アプリ招待と家族招待を分け、DBのRLSとサーバー側の権限チェックで家族データを守ります。',
      },
      {
        title: 'リアルタイム同期',
        body: 'Supabase Realtime Broadcastで、カレンダーやリストの変更がほかの端末にもすぐ反映されます。',
      },
      {
        title: 'アトミック保存・繰り返し予定',
        body: '予定と通知を1つのトランザクションで保存し、単発の予定から繰り返し予定への切り替えも安全です。',
      },
      {
        title: 'インストールできるPWA',
        body: 'ホーム画面に追加してアプリ感覚で使え、タブの状態を保ったままカレンダー・リマインダー・設定を行き来できます。',
      },
    ],
    engineeringNotes: [
      {
        title: '技術設計ノート 1 · keep-alive単一タブシェルとモバイルPWAビューポート対応',
        body: 'カレンダー（/calendar）を単一エントリーポイントとし、TabsShellがリマインダーと設定タブをidle時に順次マウントしてkeep-aliveで保持します。タブ切り替えはHistory APIでクエリのみ更新してローディングの再表示を防ぎ、ホーム画面PWAでは100lvhとsafe-areaを分離して6週カレンダーの表示領域を守っています。',
      },
      {
        title: '技術設計ノート 2 · SUBSCRIBEDガード付きBroadcastとOptimistic UIの置換',
        body: 'Supabase Realtimeはpostgres_changesではなくBroadcastチャンネル（family_events_*、family_lists_*）を使い、SUBSCRIBED到達後にのみrefreshイベントを送信します。リマインダー作成時は仮IDで即座に表示し、サーバー応答を受け取った直後に実レコードへ差し替えることで削除や並び替え後の再出現を防ぎます。',
      },
      {
        title: '技術設計ノート 3 · アトミックRPC保存・招待コード消費・停止アカウントの即時遮断',
        body: '予定とリマインドはcreate_event_with_reminders / update_event_with_reminders RPCで一括保存し、使い切りアプリ招待と家族参加もconsume_app_invite・join_family_by_invite_code RPCで同時実行の競合を防ぎます。API認証はgetClaims()で署名検証後にget_app_accessで現在の許可状態を確認し、停止・削除アカウントを即時に拒否します。',
      },
    ],
    footerTitle: 'Kokoは招待された家族だけが使える非公開アプリです。',
    footerBody: 'ソースコードは公開しており、許可されたGoogleアカウントでログインして利用できます。',
    footerBrandNote: 'Koko · Family Hub',
  },
} as const

export type AboutCopy = (typeof aboutCopy)[AboutLocale]
