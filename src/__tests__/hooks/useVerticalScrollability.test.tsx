import { useRef } from 'react'
import { act, render, screen } from '@testing-library/react'
import { useVerticalScrollability } from '@/hooks/useVerticalScrollability'

function ScrollRegionHarness({ active = true, version = 0 }: { active?: boolean; version?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  useVerticalScrollability(ref, active, [version])

  return (
    <div ref={ref} data-testid="scroll-region">
      <div data-testid="scroll-content">content</div>
    </div>
  )
}

function setHeights(element: HTMLElement, { clientHeight, scrollHeight }: { clientHeight: number; scrollHeight: number }) {
  Object.defineProperty(element, 'clientHeight', { configurable: true, value: clientHeight })
  Object.defineProperty(element, 'scrollHeight', { configurable: true, value: scrollHeight })
}

describe('useVerticalScrollability', () => {
  const originalResizeObserver = global.ResizeObserver

  afterEach(() => {
    global.ResizeObserver = originalResizeObserver
  })

  it('오버플로우가 없으면 data-scrollable-y를 false로 설정한다', () => {
    const callbacks: ResizeObserverCallback[] = []
    global.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver

    render(<ScrollRegionHarness />)
    const region = screen.getByTestId('scroll-region')
    setHeights(region, { clientHeight: 600, scrollHeight: 600 })

    act(() => {
      callbacks.forEach((cb) => cb([], {} as ResizeObserver))
    })

    expect(region.getAttribute('data-scrollable-y')).toBe('false')
  })

  it('콘텐츠가 세로로 넘치면 data-scrollable-y를 true로 전환한다', () => {
    const callbacks: ResizeObserverCallback[] = []
    global.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver

    render(<ScrollRegionHarness />)
    const region = screen.getByTestId('scroll-region')
    setHeights(region, { clientHeight: 600, scrollHeight: 601 })

    act(() => {
      callbacks.forEach((cb) => cb([], {} as ResizeObserver))
    })
    expect(region.getAttribute('data-scrollable-y')).toBe('false')

    setHeights(region, { clientHeight: 600, scrollHeight: 680 })
    act(() => {
      callbacks.forEach((cb) => cb([], {} as ResizeObserver))
    })
    expect(region.getAttribute('data-scrollable-y')).toBe('true')
  })

  it('비활성 탭이 활성화되면 다시 측정한다', () => {
    const { rerender } = render(<ScrollRegionHarness active={false} />)
    const region = screen.getByTestId('scroll-region')
    expect(region.getAttribute('data-scrollable-y')).toBeNull()

    setHeights(region, { clientHeight: 500, scrollHeight: 500 })
    rerender(<ScrollRegionHarness active={true} />)
    expect(region.getAttribute('data-scrollable-y')).toBe('false')

    setHeights(region, { clientHeight: 500, scrollHeight: 720 })
    rerender(<ScrollRegionHarness active={true} version={1} />)
    expect(region.getAttribute('data-scrollable-y')).toBe('true')
  })

  it('초기 마운트 지연 후 shellReady가 true가 되면 data-scrollable-y를 설정한다', () => {
    function DelayedMountHarness({ ready }: { ready: boolean }) {
      const ref = useRef<HTMLDivElement>(null)
      useVerticalScrollability(ref, ready)
      if (!ready) return <div data-testid="splash">loading</div>
      return <div ref={ref} data-testid="delayed-scroll-region">content</div>
    }

    const { rerender } = render(<DelayedMountHarness ready={false} />)
    expect(screen.getByTestId('splash')).toBeInTheDocument()

    rerender(<DelayedMountHarness ready={true} />)
    const region = screen.getByTestId('delayed-scroll-region')
    expect(region.getAttribute('data-scrollable-y')).toBe('false')
  })
})
