import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { SettingsTab } from '@/components/tabs/SettingsTab'
import { getFamilyInfo, getFamilyMembers, updateMyDisplayName, updateFamilyName } from '@/lib/family'
import {
  registerPushSubscription,
  repairPushSubscription,
  syncPushSubscriptionIfGranted,
} from '@/lib/push'
import { postJsonWithAuth } from '@/lib/api-client'
import { DEFAULT_THEME, type UserPreferences } from '@/lib/preferences'
import { useTheme } from 'next-themes'
import type { User } from '@supabase/supabase-js'
import packageInfo from '../../../package.json'

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { signOut: jest.fn() },
  },
}))
jest.mock('@/lib/family', () => ({
  getFamilyInfo: jest.fn().mockResolvedValue({ name: '우리 가족', invite_code: 'ABC123' }),
  getFamilyMembers: jest.fn().mockResolvedValue([]),
  getMyFamilyMember: jest.fn().mockResolvedValue({ display_name: '테스트' }),
  updateMyDisplayName: jest.fn(),
  updateFamilyName: jest.fn(),
}))
jest.mock('@/lib/push', () => ({
  registerPushSubscription: jest.fn().mockResolvedValue('connected'),
  repairPushSubscription: jest.fn().mockResolvedValue('connected'),
  syncPushSubscriptionIfGranted: jest.fn().mockResolvedValue('connected'),
}))
jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client')
  return {
    ...actual,
    postJsonWithAuth: jest.fn(),
  }
})
jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: jest.fn() }) }))
jest.mock('next-themes', () => ({ useTheme: jest.fn() }))

const mockUseTheme = useTheme as jest.MockedFunction<typeof useTheme>
const mockSetTheme = jest.fn()

const mockUser = { id: 'user-1', email: 'test@example.com' } as User

const defaultProps = {
  onFamilyJoined: jest.fn(),
  preferences: null,
  updatePreferences: jest.fn(),
  user: mockUser,
  familyId: 'family-1',
  appRole: 'member' as const,
  isInitializing: false,
}

beforeEach(() => {
  mockUseTheme.mockReturnValue({
    theme: 'system',
    setTheme: mockSetTheme,
    themes: ['system', 'light', 'dark'],
  })
})

async function navigateToSettingsDetail(name: RegExp) {
  await act(async () => { render(<SettingsTab {...defaultProps} />) })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
}

// 계정 서브뷰로 이동하는 헬퍼
async function navigateToAccount() {
  await act(async () => { render(<SettingsTab {...defaultProps} />) })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /계정/ })) })
}

async function navigateToFamily() {
  await act(async () => { render(<SettingsTab {...defaultProps} />) })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /가족/ })) })
}

describe('SettingsTab 메인 화면', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(getFamilyInfo as jest.Mock).mockResolvedValue({ name: '우리 가족', invite_code: 'ABC123' })
    ;(registerPushSubscription as jest.Mock).mockResolvedValue('connected')
    ;(repairPushSubscription as jest.Mock).mockResolvedValue('connected')
    ;(syncPushSubscriptionIfGranted as jest.Mock).mockResolvedValue('connected')
  })

  it('4개 카테고리 메뉴가 표시된다', async () => {
    await act(async () => { render(<SettingsTab {...defaultProps} />) })
    expect(screen.getByRole('button', { name: /계정/ })).toBeInTheDocument()
    expect(screen.getByText('가족')).toBeInTheDocument()
    expect(screen.getByText('캘린더')).toBeInTheDocument()
    expect(screen.getByText('알림')).toBeInTheDocument()
    expect(screen.getByText('화면 및 테마')).toBeInTheDocument()
  })

  it('상단 사용자 요약에 이메일이 표시된다', async () => {
    await act(async () => { render(<SettingsTab {...defaultProps} />) })
    expect(screen.getByText('test@example.com')).toBeInTheDocument()
  })

  it('가족 메뉴에 가족 이름 서브타이틀이 표시된다', async () => {
    await act(async () => { render(<SettingsTab {...defaultProps} />) })
    await act(async () => {})
    expect(screen.getByText(/^우리 가족/)).toBeInTheDocument()
  })

  it('계정과 환경 설정 메뉴를 명확한 그룹과 아이콘으로 구분한다', async () => {
    await act(async () => { render(<SettingsTab {...defaultProps} />) })

    expect(screen.getByRole('heading', { name: '캘린더' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '앱 환경' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /계정/ }).querySelector('svg')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /공휴일/ }).querySelector('svg')).toBeInTheDocument()
  })

  it('캘린더와 앱 메뉴에 현재 설정 요약을 표시한다', async () => {
    await act(async () => {
      render(
        <SettingsTab
          {...defaultProps}
          preferences={{
            user_id: 'user-1',
            holiday_countries: ['KR', 'JP'],
            show_lunar: true,
            app_theme: DEFAULT_THEME,
            last_label_color: null,
            notify_event_changes: true,
            notify_daily_digest: true,
            created_at: '',
            updated_at: '',
          }}
        />
      )
    })

    expect(screen.getByText('한국 · 일본')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: '음력 표시' })).toBeChecked()
    expect(screen.getByText('시스템 · 탠저린')).toBeInTheDocument()
  })

  it('메인 뷰는 max-w 제약 없이 풀 너비 컨테이너를 사용한다', async () => {
    await act(async () => { render(<SettingsTab {...defaultProps} />) })
    const container = screen.getByTestId('settings-main-container')
    expect(container).toBeInTheDocument()
    expect(container.className).not.toContain('max-w-lg')
  })

  it('메인 뷰는 다른 탭과 같은 압축된 상단 여백을 사용한다', async () => {
    await act(async () => { render(<SettingsTab {...defaultProps} />) })
    const container = screen.getByTestId('settings-main-container')
    expect(container.className).toContain('pt-2')
    expect(container.className).toContain('min-h-full')
    expect(container.className).not.toContain('min-h-screen')
    expect(container.className).not.toContain('py-8')
  })

})

describe('SettingsTab 앱 서브뷰 — 알림', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(getFamilyInfo as jest.Mock).mockResolvedValue({ name: '우리 가족', invite_code: 'ABC123' })
    ;(registerPushSubscription as jest.Mock).mockResolvedValue('connected')
    ;(repairPushSubscription as jest.Mock).mockResolvedValue('connected')
    ;(syncPushSubscriptionIfGranted as jest.Mock).mockResolvedValue('connected')
  })

  it('권한이 default일 때 "알림 허용하기" 버튼이 표시된다', async () => {
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'default', requestPermission: jest.fn().mockResolvedValue('granted') },
      configurable: true,
    })
    await navigateToSettingsDetail(/^알림 /)
    expect(screen.getByText('알림 허용하기')).toBeInTheDocument()
    const container = screen.getByTestId('settings-subview-container')
    expect(container).toBeInTheDocument()
    expect(container.className).toContain('pt-2')
    expect(container.className).not.toContain('py-8')
  })

  it('현재 앱 버전을 표시한다', async () => {
    await act(async () => { render(<SettingsTab {...defaultProps} />) })
    expect(screen.getByText(`Koko ${packageInfo.version}`)).toBeInTheDocument()
  })

  it('화면 테마를 시스템, 밝게, 어둡게 중에서 선택한다', async () => {
    await navigateToSettingsDetail(/^화면 및 테마 /)

    expect(screen.getByRole('button', { name: '시스템' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '밝게' })).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(screen.getByRole('button', { name: '어둡게' }))
    expect(mockSetTheme).toHaveBeenCalledWith('dark')
  })

  it('기존 색상과 청자·오디를 표시하고 변경한 키를 저장한다', async () => {
    await navigateToSettingsDetail(/^화면 및 테마 /)
    const colors = within(screen.getByRole('group', { name: '테마 색상' }))
    expect(colors.getAllByRole('button').map((button) => button.textContent)).toEqual([
      '탠저린', '세이지', '오션', '로즈', '바이올렛', '데님', '청자', '오디',
    ])
    expect(colors.getByRole('button', { pressed: true })).toHaveAccessibleName('탠저린')
    await act(async () => { fireEvent.click(colors.getByRole('button', { name: '세이지', pressed: false })) })
    expect(defaultProps.updatePreferences).toHaveBeenCalledWith({ app_theme: 'sage' })
    await act(async () => { fireEvent.click(colors.getByRole('button', { name: '청자', pressed: false })) })
    expect(defaultProps.updatePreferences).toHaveBeenCalledWith({ app_theme: 'celadon' })
    await act(async () => { fireEvent.click(colors.getByRole('button', { name: '오디', pressed: false })) })
    expect(defaultProps.updatePreferences).toHaveBeenCalledWith({ app_theme: 'mulberry' })
    expect(mockSetTheme).not.toHaveBeenCalled()
  })

  it('권한이 granted일 때 실제 구독을 동기화하고 연결 상태를 표시한다', async () => {
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'granted' },
      configurable: true,
    })
    await navigateToSettingsDetail(/^알림 /)
    expect(await screen.findByText('연결됨')).toBeInTheDocument()
    expect(syncPushSubscriptionIfGranted).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: '알림 다시 연결' })).toBeInTheDocument()
  })

  it('권한이 denied일 때 차단 안내 메시지가 표시된다', async () => {
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'denied' },
      configurable: true,
    })
    await navigateToSettingsDetail(/^알림 /)
    expect(screen.getByText('알림이 차단되어 있어요. 기기 또는 브라우저 설정에서 알림 권한을 변경해 주세요.')).toBeInTheDocument()
  })

  it('"알림 허용하기" 버튼 클릭 시 registerPushSubscription이 호출된다', async () => {
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'default', requestPermission: jest.fn().mockResolvedValue('granted') },
      configurable: true,
    })
    await navigateToSettingsDetail(/^알림 /)
    await act(async () => { fireEvent.click(screen.getByText('알림 허용하기')) })
    expect(registerPushSubscription).toHaveBeenCalled()
  })

  it('"알림 다시 연결" 클릭 시 기존 구독 복구를 실행한다', async () => {
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'granted' },
      configurable: true,
    })
    await navigateToSettingsDetail(/^알림 /)
    await screen.findByText('연결됨')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '알림 다시 연결' }))
    })

    expect(repairPushSubscription).toHaveBeenCalledTimes(1)
    expect(screen.getByText('연결됨')).toBeInTheDocument()
  })

  it('구독 복구 실패 시 연결 오류 상태를 유지한다', async () => {
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'granted' },
      configurable: true,
    })
    ;(repairPushSubscription as jest.Mock).mockRejectedValueOnce(new Error('repair failed'))
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    await navigateToSettingsDetail(/^알림 /)
    await screen.findByText('연결됨')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '알림 다시 연결' }))
    })

    expect(screen.getByText('알림 연결을 확인하지 못했어요.')).toBeInTheDocument()
    expect(error).toHaveBeenCalled()
  })

  it('Notification 미지원 환경에서는 지원 안내를 표시하며 허용 버튼을 노출하지 않는다', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (window as any).Notification
    await navigateToSettingsDetail(/^알림 /)
    expect(screen.getByText('지원 안 됨')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '알림 허용하기' })).not.toBeInTheDocument()
  })

  it('권한이 granted일 때 알림 수신 토글 2개를 표시하고 변경 값을 저장한다', async () => {
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'granted' },
      configurable: true,
    })
    const update = jest.fn().mockResolvedValue(undefined)
    await act(async () => {
      render(
        <SettingsTab
          {...defaultProps}
          preferences={{
            user_id: 'user-1',
            holiday_countries: ['KR'],
            show_lunar: false,
            app_theme: DEFAULT_THEME,
            last_label_color: null,
            notify_event_changes: true,
            notify_daily_digest: true,
            created_at: '',
            updated_at: '',
          }}
          updatePreferences={update}
        />
      )
    })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^알림 / })) })

    expect(screen.getByRole('heading', { name: '받을 알림' })).toBeInTheDocument()
    expect(screen.getByText('설정한 일정 개별 알람은 위 설정과 무관하게 울려요.')).toBeInTheDocument()

    const eventChangesToggle = screen.getByRole('switch', { name: '일정 변경 알림' })
    const dailyDigestToggle = screen.getByRole('switch', { name: '매일 아침 오늘 일정 요약' })
    expect(eventChangesToggle).toBeChecked()
    expect(dailyDigestToggle).toBeChecked()

    await act(async () => { fireEvent.click(eventChangesToggle) })
    expect(update).toHaveBeenCalledWith({ notify_event_changes: false })

    await act(async () => { fireEvent.click(dailyDigestToggle) })
    expect(update).toHaveBeenCalledWith({ notify_daily_digest: false })
  })

  it('알림 수신 설정 저장에 실패하면 경고 메시지를 표시한다', async () => {
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'granted' },
      configurable: true,
    })
    const update = jest.fn().mockRejectedValueOnce(new Error('offline'))
    await act(async () => { render(<SettingsTab {...defaultProps} updatePreferences={update} />) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^알림 / })) })

    await act(async () => { fireEvent.click(screen.getByRole('switch', { name: '일정 변경 알림' })) })
    expect(screen.getByRole('alert')).toHaveTextContent('설정을 저장하지 못했어요. 다시 시도해 주세요.')
  })

  it('"테스트 알림 보내기" 클릭 시 /api/push/test를 호출하고 전송 중·전송됨 상태를 표시한다', async () => {
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'granted' },
      configurable: true,
    })
    let resolveTest!: (value: { sent: number; removed: number; failed: number }) => void
    ;(postJsonWithAuth as jest.Mock).mockReturnValueOnce(
      new Promise((resolve) => { resolveTest = resolve })
    )
    await navigateToSettingsDetail(/^알림 /)
    await screen.findByText('연결됨')

    const testButton = screen.getByRole('button', { name: '테스트 알림 보내기' })
    fireEvent.click(testButton)
    expect(screen.getByText('전송 중…')).toBeInTheDocument()
    expect(testButton).toBeDisabled()

    await act(async () => {
      resolveTest({ sent: 1, removed: 0, failed: 0 })
    })
    expect(postJsonWithAuth).toHaveBeenCalledWith('/api/push/test')
    expect(screen.getByText('전송됨')).toBeInTheDocument()
    expect(testButton).toBeEnabled()
  })

  it('"테스트 알림 보내기" 실패 또는 sent=0 응답 시 오류 안내를 표시한다', async () => {
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'granted' },
      configurable: true,
    })
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    ;(postJsonWithAuth as jest.Mock)
      .mockRejectedValueOnce(new Error('push test failed'))
      .mockResolvedValueOnce({ sent: 0, removed: 0, failed: 1 })
    await navigateToSettingsDetail(/^알림 /)
    await screen.findByText('연결됨')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '테스트 알림 보내기' }))
    })
    expect(screen.getByRole('alert')).toHaveTextContent('테스트 알림을 보내지 못했어요.')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '테스트 알림 보내기' }))
    })
    expect(screen.getByRole('alert')).toHaveTextContent('테스트 알림을 보내지 못했어요.')
    error.mockRestore()
  })
})

describe('SettingsTab 가족 서브뷰 — 구성원', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(getFamilyInfo as jest.Mock).mockResolvedValue({ name: '우리 가족', invite_code: 'ABC123' })
    ;(getFamilyMembers as jest.Mock).mockResolvedValue([
      {
        id: 'member-1',
        family_id: 'family-1',
        user_id: 'user-1',
        display_name: 'Jay',
        role: 'member',
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'member-2',
        family_id: 'family-1',
        user_id: 'user-2',
        display_name: 'JGBB',
        role: 'member',
        created_at: '2026-01-02T00:00:00Z',
      },
    ])
  })

  it('현재 가족의 구성원 수와 이름을 읽기 전용으로 표시한다', async () => {
    await navigateToFamily()

    const section = screen.getByTestId('family-members-section')
    expect(await within(section).findByText('Jay')).toBeInTheDocument()
    expect(within(section).getByText('JGBB')).toBeInTheDocument()
    expect(within(section).getByText('2명')).toBeInTheDocument()
    expect(within(section).getByText('나')).toBeInTheDocument()
    expect(within(section).queryByRole('button')).not.toBeInTheDocument()
  })

  it('24자리 가족 초대 코드를 표시하고 입력할 수 있다', async () => {
    const code = 'ABCDEF0123456789ABCDEF01'
    ;(getFamilyInfo as jest.Mock).mockResolvedValue({ name: '우리 가족', invite_code: code })
    await navigateToFamily()

    expect(screen.getByText(code)).toHaveClass('break-all', 'min-w-0')
    fireEvent.click(screen.getByRole('button', { name: '다른 가족에 합류' }))
    const input = screen.getByRole('textbox', { name: '초대 코드' })
    expect(input).toHaveAttribute('maxlength', '26')
    fireEvent.change(input, { target: { value: code.toLowerCase() } })
    expect(input).toHaveValue(code)
    expect(screen.getByRole('button', { name: '합류' })).toBeEnabled()
  })

  it('구성원 조회 실패 시 가족 화면을 유지하고 해당 영역만 다시 시도한다', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    ;(getFamilyMembers as jest.Mock)
      .mockRejectedValueOnce(new Error('failed'))
      .mockResolvedValueOnce([
        {
          id: 'member-1',
          family_id: 'family-1',
          user_id: 'user-1',
          display_name: 'Jay',
          role: 'member',
          created_at: '2026-01-01T00:00:00Z',
        },
      ])

    await navigateToFamily()

    expect(await screen.findByText('구성원을 불러오지 못했어요')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '가족' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByText('Jay')).toBeInTheDocument()
    expect(error).toHaveBeenCalled()
  })

  it('가족 전환 중 이전 가족의 늦은 응답을 표시하지 않는다', async () => {
    let resolveFirst: ((members: unknown[]) => void) | undefined
    const firstRequest = new Promise<unknown[]>((resolve) => {
      resolveFirst = resolve
    })
    ;(getFamilyMembers as jest.Mock)
      .mockReturnValueOnce(firstRequest)
      .mockResolvedValueOnce([
        {
          id: 'member-2',
          family_id: 'family-2',
          user_id: 'user-2',
          display_name: '새 가족',
          role: 'member',
          created_at: '2026-01-02T00:00:00Z',
        },
      ])

    let renderResult: ReturnType<typeof render>
    await act(async () => {
      renderResult = render(<SettingsTab {...defaultProps} />)
    })
    fireEvent.click(screen.getByRole('button', { name: /가족/ }))
    renderResult!.rerender(<SettingsTab {...defaultProps} familyId="family-2" />)

    expect(await screen.findByText('새 가족')).toBeInTheDocument()

    await act(async () => {
      resolveFirst?.([
        {
          id: 'member-1',
          family_id: 'family-1',
          user_id: 'user-1',
          display_name: '이전 가족',
          role: 'member',
          created_at: '2026-01-01T00:00:00Z',
        },
      ])
      await firstRequest
    })

    expect(screen.queryByText('이전 가족')).not.toBeInTheDocument()
    expect(screen.getByText('새 가족')).toBeInTheDocument()
  })
})

const mockSetDeviceLogoutPending = jest.fn()
jest.mock('@/lib/device-logout-state', () => ({
  setDeviceLogoutPending: (value: boolean) => mockSetDeviceLogoutPending(value),
}))

describe('SettingsTab 계정 서브뷰 — 로그아웃 확인', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'granted' },
      configurable: true,
    })
    ;(getFamilyInfo as jest.Mock).mockResolvedValue({ name: '우리 가족', invite_code: 'ABC123' })
  })

  it('로그아웃 버튼 클릭 시 확인 다이얼로그가 표시된다', async () => {
    await navigateToAccount()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /로그아웃/ })) })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText(/이 기기에서 로그아웃할까요/)).toBeInTheDocument()
  })

  it('취소 버튼 클릭 시 다이얼로그가 닫히고 signOut이 호출되지 않는다', async () => {
    await navigateToAccount()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /로그아웃/ })) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '취소' })) })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(mockSetDeviceLogoutPending).not.toHaveBeenCalled()
  })

  it('Esc와 바깥 영역은 확인 없이 닫는다', async () => {
    await navigateToAccount()
    const open = screen.getByRole('button', { name: '로그아웃' })
    await act(async () => { fireEvent.click(open) })
    const dialog = screen.getByRole('dialog', { name: '로그아웃' })
    expect(within(dialog).getByRole('button', { name: '취소' })).toHaveFocus()
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: 'Escape' }) })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await act(async () => { fireEvent.click(open) })
    await act(async () => { fireEvent.click(screen.getByTestId('confirmation-backdrop')) })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(mockSetDeviceLogoutPending).not.toHaveBeenCalled()
  })

  it('다이얼로그의 로그아웃 버튼 클릭 시 signOut이 호출된다', async () => {
    await navigateToAccount()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /로그아웃/ })) })
    const dialog = screen.getByRole('dialog')
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: '로그아웃' })) })
    expect(mockSetDeviceLogoutPending).toHaveBeenCalledWith(true)
    expect(mockSetDeviceLogoutPending).toHaveBeenCalledTimes(1)
  })
})

describe('SettingsTab 설정 상태와 뒤로 가기', () => {
  const prefs: UserPreferences = {
    user_id: 'user-1', holiday_countries: ['KR', 'JP'], show_lunar: true,
    app_theme: 'ocean', last_label_color: null, notify_event_changes: true, notify_daily_digest: true,
    created_at: '', updated_at: '',
  }

  it('공휴일 선택 후 돌아가면 같은 행에 초점을 돌려주고 선택값을 표시한다', async () => {
    const update = jest.fn().mockResolvedValue(undefined)
    const result = render(<SettingsTab {...defaultProps} preferences={prefs} updatePreferences={update} />)
    fireEvent.click(screen.getByRole('button', { name: /^공휴일/ }))
    expect(screen.getByRole('button', { name: '설정으로 돌아가기' })).toHaveFocus()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '일본', pressed: true })))
    expect(update).toHaveBeenCalledWith({ holiday_countries: ['KR'] })
    result.rerender(<SettingsTab {...defaultProps} preferences={{ ...prefs, holiday_countries: ['KR'] }} updatePreferences={update} />)
    expect(screen.getByRole('button', { name: '일본', pressed: false })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '설정으로 돌아가기' }))
    expect(screen.getByRole('button', { name: '공휴일 한국' })).toHaveFocus()
  })

  it('음력 저장에 실패해도 기존 선택값을 표시하며 재시도할 수 있다', async () => {
    const update = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined)
    await act(async () => { render(<SettingsTab {...defaultProps} preferences={prefs} updatePreferences={update} />) })
    const toggle = screen.getByRole('switch', { name: '음력 표시' })
    await act(async () => fireEvent.click(toggle))
    expect(toggle).toBeChecked()
    expect(screen.getByRole('alert')).toHaveTextContent('설정을 저장하지 못했어요')
    await act(async () => fireEvent.click(toggle))
    expect(update).toHaveBeenLastCalledWith({ show_lunar: false })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('이름 저장 실패 후 입력을 유지하며 저장 성공 시 프로필 이름이 바뀐다', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    ;(updateMyDisplayName as jest.Mock).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined)
    await navigateToAccount()
    fireEvent.click(screen.getByRole('button', { name: /^이름 / }))
    fireEvent.change(screen.getByRole('textbox', { name: '이름' }), { target: { value: ' 새 이름 ' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '저장' })))
    expect(screen.getByRole('textbox', { name: '이름' })).toHaveValue(' 새 이름 ')
    expect(screen.getByRole('alert')).toHaveTextContent('이름을 저장하지 못했어요')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '저장' })))
    expect(updateMyDisplayName).toHaveBeenLastCalledWith('user-1', '새 이름')
    fireEvent.click(screen.getByRole('button', { name: '설정으로 돌아가기' }))
    expect(screen.getByRole('button', { name: '계정, 새 이름' })).toHaveFocus()
    error.mockRestore()
  })

  it('가족 이름 변경과 합류 화면 복귀가 기존 가족 흐름을 유지한다', async () => {
    ;(updateFamilyName as jest.Mock).mockResolvedValueOnce(undefined)
    await navigateToFamily()
    fireEvent.click(screen.getByRole('button', { name: /^가족 이름/ }))
    fireEvent.change(screen.getByRole('textbox', { name: '가족 이름' }), { target: { value: '새 가족 이름' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '저장' })))
    expect(updateFamilyName).toHaveBeenLastCalledWith('family-1', '새 가족 이름')
    fireEvent.click(screen.getByRole('button', { name: '다른 가족에 합류' }))
    fireEvent.click(screen.getByRole('button', { name: '가족으로 돌아가기' }))
    expect(screen.getByRole('button', { name: '다른 가족에 합류' })).toHaveFocus()
    expect(screen.queryByRole('button', { name: '초대 코드 만들기' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '설정으로 돌아가기' }))
    expect(screen.getByRole('button', { name: /^가족 새 가족 이름/ })).toHaveFocus()
  })
})
