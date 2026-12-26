import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { SettingsTab } from '@/components/tabs/SettingsTab'
import { RELEASE_NOTES } from '@/lib/release-notes'
import packageInfo from '../../../package.json'
import { DEFAULT_THEME, type UserPreferences } from '@/lib/preferences'
import { useTheme } from 'next-themes'
import type { User } from '@supabase/supabase-js'

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { signOut: jest.fn() } },
}))

jest.mock('@/lib/family', () => ({
  getFamilyInfo: jest.fn().mockResolvedValue({ name: '우리 가족', invite_code: 'FAM123' }),
  getFamilyMembers: jest.fn().mockResolvedValue([]),
  getMyFamilyMember: jest.fn().mockResolvedValue({ display_name: '민수' }),
  updateMyDisplayName: jest.fn(),
  updateFamilyName: jest.fn(),
}))

jest.mock('@/lib/api-client', () => ({
  postJsonWithAuth: jest.fn(),
  getJsonWithAuth: jest.fn().mockResolvedValue({ invites: [] }),
  deleteWithAuth: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('@/lib/push', () => ({
  registerPushSubscription: jest.fn().mockResolvedValue('connected'),
  repairPushSubscription: jest.fn().mockResolvedValue('connected'),
  syncPushSubscriptionIfGranted: jest.fn().mockResolvedValue('connected'),
}))

jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: jest.fn() }) }))
jest.mock('next-themes', () => ({ useTheme: jest.fn() }))

const mockUseTheme = useTheme as jest.MockedFunction<typeof useTheme>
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
    setTheme: jest.fn(),
    themes: ['system', 'light', 'dark'],
  })
  Object.defineProperty(window, 'Notification', {
    value: { permission: 'granted' },
    configurable: true,
  })
})

describe('RELEASE_NOTES 데이터 정합성', () => {
  it('최신 업데이트 내역 버전은 package.json 버전과 일치한다', () => {
    expect(RELEASE_NOTES.length).toBeGreaterThan(0)
    expect(RELEASE_NOTES[0].version).toBe(packageInfo.version)
  })

  it('모든 버전 항목은 중복 없이 하나 이상의 안내 문구를 가진다', () => {
    const versions = RELEASE_NOTES.map((note) => note.version)
    expect(new Set(versions).size).toBe(versions.length)
    for (const note of RELEASE_NOTES) {
      expect(note.items.length).toBeGreaterThan(0)
      for (const item of note.items) {
        expect(item.trim().length).toBeGreaterThan(0)
      }
    }
  })
})

describe('SettingsTab 업데이트 내역 시트', () => {
  it('설정 메인에서 업데이트 내역을 열고 닫기·배경 클릭·Escape로 닫을 수 있다', async () => {
    await act(async () => { render(<SettingsTab {...defaultProps} />) })

    const trigger = screen.getByRole('button', { name: new RegExp(`업데이트 내역.*v${packageInfo.version}`) })
    expect(trigger).toBeInTheDocument()

    // 열기
    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: '업데이트 내역' })
    expect(dialog).toBeInTheDocument()
    expect(within(dialog).getByRole('heading', { name: `v${RELEASE_NOTES[0].version}` })).toBeInTheDocument()
    expect(within(dialog).getByText(RELEASE_NOTES[0].items[0])).toBeInTheDocument()
    expect(within(dialog).getByRole('heading', { name: 'v0.12.0' })).toBeInTheDocument()

    // 닫기 버튼으로 닫기
    fireEvent.click(within(dialog).getByRole('button', { name: '닫기' }))
    expect(screen.queryByRole('dialog', { name: '업데이트 내역' })).not.toBeInTheDocument()

    // 다시 열고 배경 클릭으로 닫기
    fireEvent.click(trigger)
    expect(screen.getByRole('dialog', { name: '업데이트 내역' })).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('release-notes-backdrop'))
    expect(screen.queryByRole('dialog', { name: '업데이트 내역' })).not.toBeInTheDocument()

    // 다시 열고 Escape 키로 닫기
    fireEvent.click(trigger)
    expect(screen.getByRole('dialog', { name: '업데이트 내역' })).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '업데이트 내역' })).not.toBeInTheDocument()
  })
})
