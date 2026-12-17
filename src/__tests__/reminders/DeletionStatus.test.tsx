import { createRef } from 'react'
import { act, render, screen } from '@testing-library/react'
import { DeletionStatus, type DeletionStatusHandle } from '@/components/reminders/DeletionStatus'

it('같은 문구가 연속으로 와도 빈 라이브 영역 갱신을 사이에 둔다', () => {
  jest.useFakeTimers()
  try {
    const ref = createRef<DeletionStatusHandle>()
    render(<DeletionStatus ref={ref} position="tab" />)
    const region = screen.getByRole('status')
    act(() => {
      ref.current?.announce('목록을 삭제했어요')
      ref.current?.announce('목록을 삭제했어요')
    })
    expect(region).toHaveTextContent('목록을 삭제했어요')
    act(() => { jest.advanceTimersByTime(2200) })
    expect(region).toBeEmptyDOMElement()
    act(() => { jest.advanceTimersByTime(120) })
    expect(region).toHaveTextContent('목록을 삭제했어요')
  } finally {
    jest.useRealTimers()
  }
})
