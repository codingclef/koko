import { render, screen, act } from '@testing-library/react'
import { OfflineModeProvider, useOfflineMode, formatOfflineSyncTime } from '@/hooks/useOfflineMode'
import { OfflineBanner } from '@/components/OfflineBanner'

function OfflineTrigger() {
  const { enterOfflineFallback, markSynced } = useOfflineMode()
  return (
    <>
      <button onClick={() => enterOfflineFallback(new Date(2026, 11, 25, 11, 40).getTime())}>
        fallback
      </button>
      <button onClick={() => markSynced(new Date(2026, 11, 25, 12, 0).getTime())}>
        synced
      </button>
    </>
  )
}

describe('OfflineBanner & OfflineModeProvider', () => {
  const originalOnLine = navigator.onLine

  afterEach(() => {
    Object.defineProperty(navigator, 'onLine', {
      value: originalOnLine,
      configurable: true,
    })
  })

  it('온라인 상태에서는 배너를 표시하지 않는다', () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
    render(
      <OfflineModeProvider>
        <OfflineBanner />
      </OfflineModeProvider>
    )

    expect(screen.queryByTestId('offline-banner')).not.toBeInTheDocument()
  })

  it('오프라인 이벤트 또는 폴백 진입 시 배너를 표시하고 온라인 복귀 시 숨긴다', () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
    render(
      <OfflineModeProvider>
        <OfflineBanner />
        <OfflineTrigger />
      </OfflineModeProvider>
    )

    act(() => {
      window.dispatchEvent(new Event('offline'))
    })
    expect(screen.getByTestId('offline-banner')).toHaveTextContent('오프라인 · 읽기 전용')

    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    expect(screen.queryByTestId('offline-banner')).not.toBeInTheDocument()
  })

  it('formatOfflineSyncTime은 같은 날이면 HH:MM, 다른 날이면 M/D HH:MM 형식을 반환한다', () => {
    const now = new Date(2026, 11, 25, 14, 0)
    expect(formatOfflineSyncTime(new Date(2026, 11, 25, 9, 5).getTime(), now)).toBe('09:05')
    expect(formatOfflineSyncTime(new Date(2026, 11, 24, 18, 30).getTime(), now)).toBe('12/24 18:30')
    expect(formatOfflineSyncTime(null, now)).toBeNull()
  })
})
