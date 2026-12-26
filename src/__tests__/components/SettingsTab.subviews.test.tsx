import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { SettingsTab } from '@/components/tabs/SettingsTab'
import {
  getFamilyInfo,
  getFamilyMembers,
  getMyFamilyMember,
  updateMyDisplayName,
  updateFamilyName,
} from '@/lib/family'
import { ApiClientError, postJsonWithAuth } from '@/lib/api-client'
import {
  registerPushSubscription,
  repairPushSubscription,
  syncPushSubscriptionIfGranted,
} from '@/lib/push'
import { DEFAULT_THEME, type UserPreferences } from '@/lib/preferences'
import { useTheme } from 'next-themes'
import type { User } from '@supabase/supabase-js'

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { signOut: jest.fn() },
  },
}))

jest.mock('@/lib/family', () => ({
  getFamilyInfo: jest.fn(),
  getFamilyMembers: jest.fn(),
  getMyFamilyMember: jest.fn(),
  updateMyDisplayName: jest.fn(),
  updateFamilyName: jest.fn(),
}))

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client')
  return {
    ...actual,
    postJsonWithAuth: jest.fn(),
    getJsonWithAuth: jest.fn().mockResolvedValue({ invites: [] }),
    deleteWithAuth: jest.fn().mockResolvedValue(undefined),
  }
})

jest.mock('@/lib/push', () => ({
  registerPushSubscription: jest.fn().mockResolvedValue('connected'),
  repairPushSubscription: jest.fn().mockResolvedValue('connected'),
  syncPushSubscriptionIfGranted: jest.fn().mockResolvedValue('connected'),
}))

const mockSetDeviceLogoutPending = jest.fn()
jest.mock('@/lib/device-logout-state', () => ({
  setDeviceLogoutPending: (value: boolean) => mockSetDeviceLogoutPending(value),
}))

jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: jest.fn() }) }))
jest.mock('next-themes', () => ({ useTheme: jest.fn() }))

const mockUseTheme = useTheme as jest.MockedFunction<typeof useTheme>
const mockSetTheme = jest.fn()

const mockUser = { id: 'user-1', email: 'test@example.com' } as User

const basePreferences: UserPreferences = {
  user_id: 'user-1',
  holiday_countries: ['KR'],
  show_lunar: false,
  app_theme: DEFAULT_THEME,
  last_label_color: null,
  notify_event_changes: true,
  notify_daily_digest: true,
  created_at: '',
  updated_at: '',
}

const defaultProps = {
  onFamilyJoined: jest.fn(),
  preferences: basePreferences,
  updatePreferences: jest.fn().mockResolvedValue(undefined),
  user: mockUser,
  familyId: 'family-1',
  appRole: 'member' as const,
  isInitializing: false,
}

beforeEach(() => {
  jest.clearAllMocks()
  mockUseTheme.mockReturnValue({
    theme: 'system',
    setTheme: mockSetTheme,
    themes: ['system', 'light', 'dark'],
  })
  Object.defineProperty(window, 'Notification', {
    value: { permission: 'granted' },
    configurable: true,
  })
  ;(getFamilyInfo as jest.Mock).mockResolvedValue({ name: '우리 가족', invite_code: 'FAM123' })
  ;(getFamilyMembers as jest.Mock).mockResolvedValue([
    {
      id: 'm-1',
      family_id: 'family-1',
      user_id: 'user-1',
      display_name: '민수',
      role: 'member',
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'm-2',
      family_id: 'family-1',
      user_id: 'user-2',
      display_name: '   ',
      role: 'member',
      created_at: '2026-01-02T00:00:00Z',
    },
  ])
  ;(getMyFamilyMember as jest.Mock).mockResolvedValue({ display_name: '민수' })
  ;(registerPushSubscription as jest.Mock).mockResolvedValue('connected')
  ;(repairPushSubscription as jest.Mock).mockResolvedValue('connected')
  ;(syncPushSubscriptionIfGranted as jest.Mock).mockResolvedValue('connected')
})

describe('SettingsTab 초기화 및 메인 내비게이션', () => {
  it('초기화 중일 때 스피너를 렌더링하고 설정 메뉴를 숨긴다', async () => {
    await act(async () => { render(<SettingsTab {...defaultProps} isInitializing />) })
    expect(screen.queryByTestId('settings-main-container')).not.toBeInTheDocument()
  })

  it('모든 서브뷰로 이동했다가 뒤로 가기로 돌아오며 스크롤 위치를 복원한다', async () => {
    await act(async () => {
      render(
        <div data-testid="settings-scroll-region">
          <SettingsTab {...defaultProps} />
        </div>
      )
    })

    const scrollRegion = screen.getByTestId('settings-scroll-region')
    scrollRegion.scrollTop = 180

    fireEvent.click(screen.getByRole('button', { name: /^공휴일/ }))
    expect(screen.getByRole('heading', { name: '공휴일' })).toBeInTheDocument()
    expect(scrollRegion.scrollTop).toBe(0)

    fireEvent.click(screen.getByRole('button', { name: '설정으로 돌아가기' }))
    expect(screen.getByRole('heading', { name: '설정' })).toBeInTheDocument()
    expect(scrollRegion.scrollTop).toBe(180)
    expect(screen.getByRole('button', { name: /^공휴일/ })).toHaveFocus()
  })
})

describe('SettingsTab 계정 서브뷰', () => {
  it('이름 편집 취소와 저장 시 메인 프로필과 가족 구성원 목록에 반영된다', async () => {
    ;(updateMyDisplayName as jest.Mock).mockResolvedValue(undefined)
    await act(async () => { render(<SettingsTab {...defaultProps} />) })

    fireEvent.click(screen.getByRole('button', { name: /계정/ }))
    expect(screen.getByText('test@example.com')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^이름 / }))
    const input = screen.getByRole('textbox', { name: '이름' })
    expect(input).toHaveValue('민수')

    // 공백만 입력하면 저장 비활성화
    fireEvent.change(input, { target: { value: '   ' } })
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled()

    // 취소하면 편집 모드 종료
    fireEvent.click(screen.getByRole('button', { name: '이름 편집 취소' }))
    expect(screen.queryByRole('textbox', { name: '이름' })).not.toBeInTheDocument()

    // 다시 편집 후 저장
    fireEvent.click(screen.getByRole('button', { name: /^이름 / }))
    fireEvent.change(screen.getByRole('textbox', { name: '이름' }), { target: { value: '지훈' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '저장' })) })

    expect(updateMyDisplayName).toHaveBeenCalledWith('user-1', '지훈')
    expect(screen.getByRole('button', { name: '이름 지훈' })).toBeInTheDocument()

    // 가족 뷰로 이동해 구성원 목록에도 반영되었는지 확인
    fireEvent.click(screen.getByRole('button', { name: '설정으로 돌아가기' }))
    fireEvent.click(screen.getByRole('button', { name: /^가족/ }))
    expect(within(screen.getByTestId('family-members-section')).getByText('지훈')).toBeInTheDocument()
  })

  it('로그아웃 확인 다이얼로그에서 확인 시 로그아웃 상태를 설정한다', async () => {
    await act(async () => { render(<SettingsTab {...defaultProps} />) })
    fireEvent.click(screen.getByRole('button', { name: /계정/ }))

    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    const dialog = screen.getByRole('dialog', { name: '로그아웃' })
    fireEvent.click(within(dialog).getByRole('button', { name: '로그아웃' }))

    expect(mockSetDeviceLogoutPending).toHaveBeenCalledWith(true)
  })
})

describe('SettingsTab 가족 서브뷰', () => {
  it('가족 이름 편집 취소, 실패 경고, 성공 업데이트를 처리한다', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    ;(updateFamilyName as jest.Mock)
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(undefined)

    await act(async () => { render(<SettingsTab {...defaultProps} />) })
    fireEvent.click(screen.getByRole('button', { name: /^가족/ }))

    fireEvent.click(screen.getByRole('button', { name: /^가족 이름/ }))
    fireEvent.click(screen.getByRole('button', { name: '가족 이름 편집 취소' }))
    expect(screen.queryByRole('textbox', { name: '가족 이름' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^가족 이름/ }))
    fireEvent.change(screen.getByRole('textbox', { name: '가족 이름' }), { target: { value: '행복한 가족' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '저장' })) })
    expect(screen.getByRole('alert')).toHaveTextContent('가족 이름을 저장하지 못했어요.')

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '저장' })) })
    expect(updateFamilyName).toHaveBeenLastCalledWith('family-1', '행복한 가족')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '가족 이름 행복한 가족' })).toBeInTheDocument()
    errorSpy.mockRestore()
  })

  it('구성원 목록에서 빈 이름은 "이름 없음"으로, 빈 목록은 안내 문구로 표시한다', async () => {
    await act(async () => { render(<SettingsTab {...defaultProps} />) })
    fireEvent.click(screen.getByRole('button', { name: /^가족/ }))

    const section = screen.getByTestId('family-members-section')
    expect(within(section).getByText('민수')).toBeInTheDocument()
    expect(within(section).getByText('이름 없음')).toBeInTheDocument()
    expect(within(section).getByText('나')).toBeInTheDocument()

    ;(getFamilyMembers as jest.Mock).mockResolvedValueOnce([])
    await act(async () => { render(<SettingsTab {...defaultProps} familyId="family-empty" />) })
    const emptyButtons = screen.getAllByRole('button', { name: /^가족/ })
    fireEvent.click(emptyButtons[emptyButtons.length - 1])
    expect(await screen.findByText('표시할 구성원이 없어요')).toBeInTheDocument()
  })

  it('가족 초대 공유 시 클립보드 복사와 실패 경고를 처리한다', async () => {
    const writeText = jest.fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('denied'))
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true })
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    await act(async () => { render(<SettingsTab {...defaultProps} />) })
    fireEvent.click(screen.getByRole('button', { name: /^가족/ }))

    const inviteBtn = screen.getByRole('button', { name: /FAM123/ })
    await act(async () => { fireEvent.click(inviteBtn) })
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/join?code=FAM123'))
    expect(screen.getByText('복사됨')).toBeInTheDocument()

    await act(async () => { fireEvent.click(inviteBtn) })
    expect(screen.getByRole('alert')).toHaveTextContent('초대 링크를 공유하지 못했어요.')
  })

  it('관리자는 앱 초대 코드를 생성, 공유, 초기화할 수 있다', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true })
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    ;(postJsonWithAuth as jest.Mock).mockResolvedValueOnce({
      invite: { code: 'APP999', expires_at: '2026-12-31T00:00:00Z' },
    })

    await act(async () => { render(<SettingsTab {...defaultProps} appRole="admin" />) })
    fireEvent.click(screen.getByRole('button', { name: /^가족/ }))

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '초대 코드 만들기' }))
    })
    expect(postJsonWithAuth).toHaveBeenCalledWith('/api/app-invite')
    expect(screen.getByText('APP999')).toBeInTheDocument()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /APP999/ }))
    })
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/join-app?code=APP999'))
    expect(screen.getByText('복사됨')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '새 초대 코드 만들기' }))
    expect(screen.queryByText('APP999')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '초대 코드 만들기' })).toBeInTheDocument()
  })

  it('familyInviteMode가 issue일 때 FamilyInvitePanel과 기존 가족 초대 제목을 표시한다', async () => {
    await act(async () => { render(<SettingsTab {...defaultProps} familyInviteMode="issue" />) })
    fireEvent.click(screen.getByRole('button', { name: /^가족/ }))

    expect(screen.getByRole('heading', { name: '우리 가족에 초대' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '기존 가족 초대' })).toBeInTheDocument()
  })
})

describe('SettingsTab 다른 가족에 합류 서브뷰', () => {
  it('초대 코드와 이름으로 합류에 성공하면 onFamilyJoined를 호출한다', async () => {
    const onFamilyJoined = jest.fn()
    ;(postJsonWithAuth as jest.Mock).mockResolvedValueOnce({ familyId: 'family-new' })

    await act(async () => { render(<SettingsTab {...defaultProps} onFamilyJoined={onFamilyJoined} />) })
    fireEvent.click(screen.getByRole('button', { name: /^가족/ }))
    fireEvent.click(screen.getByRole('button', { name: '다른 가족에 합류' }))

    expect(screen.getByRole('button', { name: '합류' })).toBeDisabled()

    fireEvent.change(screen.getByRole('textbox', { name: '초대 코드' }), { target: { value: 'abc123' } })
    fireEvent.change(screen.getByRole('textbox', { name: '내 이름' }), { target: { value: '영희' } })
    expect(screen.getByRole('button', { name: '합류' })).toBeEnabled()

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '합류' })) })

    expect(postJsonWithAuth).toHaveBeenCalledWith('/api/family/join', {
      inviteCode: 'ABC123',
      displayName: '영희',
    })
    expect(onFamilyJoined).toHaveBeenCalledWith('family-new')
  })

  it('합류 실패 시 오류 유형에 맞는 안내 메시지를 표시한다', async () => {
    ;(postJsonWithAuth as jest.Mock)
      .mockRejectedValueOnce(new ApiClientError('Invalid invite code', 400))
      .mockRejectedValueOnce(new ApiClientError('Already in a family', 409))
      .mockRejectedValueOnce(new Error('unknown'))

    await act(async () => { render(<SettingsTab {...defaultProps} />) })
    fireEvent.click(screen.getByRole('button', { name: /^가족/ }))
    fireEvent.click(screen.getByRole('button', { name: '다른 가족에 합류' }))

    fireEvent.change(screen.getByRole('textbox', { name: '초대 코드' }), { target: { value: 'BAD123' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '합류' })) })
    expect(screen.getByRole('alert')).toHaveTextContent('올바르지 않은 초대 코드예요')

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '합류' })) })
    expect(screen.getByRole('alert')).toHaveTextContent('이미 가입한 가족은 이 링크로 바뀌지 않아요.')

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '합류' })) })
    expect(screen.getByRole('alert')).toHaveTextContent('오류가 발생했어요')
  })
})

describe('SettingsTab 공휴일 및 화면·테마 서브뷰', () => {
  it('공휴일 국가를 추가하고 저장 실패 시 경고를 표시한다', async () => {
    const updatePreferences = jest.fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('failed'))

    await act(async () => { render(<SettingsTab {...defaultProps} updatePreferences={updatePreferences} />) })
    fireEvent.click(screen.getByRole('button', { name: /^공휴일/ }))

    expect(screen.getByRole('button', { name: '한국', pressed: true })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '미국', pressed: false })).toBeInTheDocument()

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '미국' })) })
    expect(updatePreferences).toHaveBeenCalledWith({ holiday_countries: ['KR', 'US'] })

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '일본' })) })
    expect(screen.getByRole('alert')).toHaveTextContent('설정을 저장하지 못했어요. 다시 시도해 주세요.')
  })

  it('화면 모드와 테마 색상을 변경하며 현재 선택된 테마 색상은 중복 저장하지 않는다', async () => {
    const updatePreferences = jest.fn().mockResolvedValue(undefined)

    await act(async () => { render(<SettingsTab {...defaultProps} updatePreferences={updatePreferences} />) })
    fireEvent.click(screen.getByRole('button', { name: /^화면 및 테마/ }))

    fireEvent.click(screen.getByRole('button', { name: '밝게' }))
    expect(mockSetTheme).toHaveBeenCalledWith('light')

    // 이미 선택된 탠저린 클릭 시 updatePreferences 호출 안 함
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '탠저린', pressed: true })) })
    expect(updatePreferences).not.toHaveBeenCalled()

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '오션', pressed: false })) })
    expect(updatePreferences).toHaveBeenCalledWith({ app_theme: 'ocean' })
  })
})
