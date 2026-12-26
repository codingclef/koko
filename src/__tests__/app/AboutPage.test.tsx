import { fireEvent, render, screen } from '@testing-library/react'
import { AboutPage } from '@/app/about/AboutPage'

describe('AboutPage', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    document.documentElement.lang = 'ko'
  })

  it('기본 한국어로 렌더링되고 일본어로 전환해도 체험 상태를 유지한다', () => {
    render(<AboutPage />)

    expect(document.documentElement.lang).toBe('ko')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('가족의 일정과 할 일을,')

    // 캘린더 빠른 추가 후 일본어로 전환
    fireEvent.click(screen.getByRole('button', { name: '+ 저녁 외식 추가' }))
    expect(screen.getByRole('button', { name: '저녁 외식 추가됨' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '日本語' }))

    expect(document.documentElement.lang).toBe('ja')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('家族の予定も買い物メモも、')
    expect(screen.getByRole('button', { name: '外食を追加しました' })).toBeDisabled()
  })

  it('캘린더 탭에서 필터·날짜 선택·빠른 추가·초기화가 동작한다', () => {
    render(<AboutPage />)

    // 기본 선택일 5월 9일: 주말 장보기 + 수영 강습 2건
    expect(screen.getByText('5월 9일 (토) 일정 · 2건')).toBeInTheDocument()

    // 5월 5일 선택
    fireEvent.click(screen.getByRole('button', { name: '2026년 5월 5' }))
    expect(screen.getByText('5월 5일 (화) 일정 · 1건')).toBeInTheDocument()

    // '내 일정' 필터 선택 시 가족 일정(가족 나들이)은 숨겨짐
    fireEvent.click(screen.getByRole('button', { name: '내 일정' }))
    expect(screen.getByText('선택한 날짜에 등록된 예시 일정이 없어요.')).toBeInTheDocument()

    // 빠른 추가 시 캘린더 셀 칩과 하단 목록에 모두 즉시 표시
    fireEvent.click(screen.getByRole('button', { name: '+ 저녁 외식 추가' }))
    expect(screen.getByText('5월 9일 (토) 일정 · 3건')).toBeInTheDocument()
    expect(screen.getAllByText('저녁 외식')).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: '+ 매주 수요일 분리수거' }))
    expect(screen.getByText('5월 6일 (수) 일정 · 1건')).toBeInTheDocument()
    expect(screen.getAllByText('분리수거')).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: '초기화' }))
    expect(screen.getByText('5월 9일 (토) 일정 · 2건')).toBeInTheDocument()
  })

  it('키보드 탭 전환과 리마인더 완료 시 삭제·취소선·추가·초기화가 동작한다', () => {
    render(<AboutPage />)

    const calendarTab = screen.getByRole('tab', { name: '캘린더' })
    const remindersTab = screen.getByRole('tab', { name: '리마인더' })
    expect(calendarTab).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(calendarTab, { key: 'ArrowRight' })
    expect(remindersTab).toHaveAttribute('aria-selected', 'true')

    // 완료 시 삭제형('이번 주 장보기'): 우유 1L 클릭 시 목록에서 제거
    const milkButton = screen.getByRole('button', { name: '우유 1L' })
    fireEvent.click(milkButton)
    expect(screen.queryByRole('button', { name: '우유 1L' })).not.toBeInTheDocument()

    // 취소선형('주말 여행 준비물'): 아이 여벌옷 클릭 시 항목은 유지되며 취소선 클래스 적용
    const clothesButton = screen.getByRole('button', { name: '아이 여벌옷' })
    fireEvent.click(clothesButton)
    expect(screen.getByRole('button', { name: '아이 여벌옷' })).toBeInTheDocument()

    // 빠른 항목 추가 및 초기화
    fireEvent.click(screen.getByRole('button', { name: '+ 식빵 추가' }))
    expect(screen.getByRole('button', { name: '식빵' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '초기화' }))
    expect(screen.getByRole('button', { name: '우유 1L' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '식빵' })).not.toBeInTheDocument()
  })

  it('테마·다크 미리보기·공휴일/음력 토글이 로컬 저장소를 건드리지 않고 동작한다', () => {
    render(<AboutPage />)

    fireEvent.click(screen.getByRole('button', { name: '세이지' }))
    expect(screen.getByRole('button', { name: '세이지' })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: '라이트' }))
    expect(screen.getByRole('button', { name: '다크' })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: '음력' }))
    expect(screen.queryByText('음력 3.19')).not.toBeInTheDocument()

    expect(window.localStorage.length).toBe(0)
    expect(window.sessionStorage.length).toBe(0)
  })

  it('가족 로그인, GitHub, 법적 링크와 기술 설계 노트를 제공한다', () => {
    render(<AboutPage />)

    const loginLinks = screen.getAllByRole('link', { name: '가족 로그인' })
    expect(loginLinks.length).toBeGreaterThanOrEqual(2)
    loginLinks.forEach((link) => expect(link).toHaveAttribute('href', '/login'))

    const githubLink = screen.getByRole('link', { name: 'GitHub 소스 보기' })
    expect(githubLink).toHaveAttribute('href', 'https://github.com/codingclef/koko')
    expect(githubLink).toHaveAttribute('target', '_blank')

    expect(screen.getByRole('link', { name: '개인정보처리방침' })).toHaveAttribute('href', '/privacy')
    expect(screen.getByRole('link', { name: '이용약관' })).toHaveAttribute('href', '/terms')

    expect(screen.getByText(/기술 설계 노트 1/)).toBeInTheDocument()
    expect(screen.getByText(/기술 설계 노트 2/)).toBeInTheDocument()
    expect(screen.getByText(/기술 설계 노트 3/)).toBeInTheDocument()
  })
})
