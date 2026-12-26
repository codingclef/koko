import { render, screen } from '@testing-library/react'
import LoginPage from '@/app/login/page'

const mockReplace = jest.fn()
let mockAuthLoading = false
let mockAuthUser: { id: string } | null = null
let mockErrorParam: string | null = null
let mockNextParam: string | null = null

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace }),
  useSearchParams: () => ({
    get: (key: string) => {
      if (key === 'next') return mockNextParam
      if (key === 'error') return mockErrorParam
      return null
    },
  }),
}))

jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: mockAuthUser, loading: mockAuthLoading }),
}))

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      signInWithOAuth: jest.fn(),
    },
  },
}))

jest.mock('@/components/AppSplash', () => ({
  AppSplash: () => <div data-testid="app-splash" />,
}))

describe('LoginPage', () => {
  beforeEach(() => {
    mockReplace.mockClear()
    mockAuthLoading = false
    mockAuthUser = null
    mockErrorParam = null
    mockNextParam = null
  })

  it('인증 확인 중에는 스피너 대신 AppSplash를 표시한다', () => {
    mockAuthLoading = true

    render(<LoginPage />)

    expect(screen.getByTestId('app-splash')).toBeInTheDocument()
    expect(screen.queryByText('Google로 로그인')).not.toBeInTheDocument()
  })

  it('callback 실패 에러는 표시만 하고 자동 재시도하지 않는다', () => {
    mockErrorParam = 'auth_callback_failed'

    render(<LoginPage />)

    expect(screen.getByText('로그인 처리 중 문제가 발생했어요. 다시 시도해주세요.')).toBeInTheDocument()
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('인증된 사용자는 위험한 next 경로 대신 캘린더로 이동한다', () => {
    mockAuthUser = { id: 'user-1' }
    mockNextParam = 'javascript:alert(1)'

    render(<LoginPage />)

    expect(mockReplace).toHaveBeenCalledWith('/calendar')
  })

  it('첫 로그인 화면에 브랜드 헤드라인, Google 로그인 버튼, 비공개 안내와 약관 링크를 표시한다', () => {
    render(<LoginPage />)

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('우리 가족의 하루를한곳에 담아두세요')
    expect(screen.getByRole('button', { name: 'Google로 로그인' })).toBeInTheDocument()
    expect(screen.getByText('초대받은 가족만 사용할 수 있는 비공개 공간이에요.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Koko 소개 보기' })).toHaveAttribute('href', '/about')
    expect(screen.getByRole('link', { name: '개인정보처리방침' })).toHaveAttribute('href', '/privacy')
    expect(screen.getByRole('link', { name: '이용약관' })).toHaveAttribute('href', '/terms')
  })

  it('unauthorized 에러 시 초대 전용 안내 배너를 표시한다', () => {
    mockErrorParam = 'unauthorized'

    render(<LoginPage />)

    expect(screen.getByRole('alert')).toHaveTextContent('이 서비스는 초대된 가족만 이용할 수 있어요')
  })
})
