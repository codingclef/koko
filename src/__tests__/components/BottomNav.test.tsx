import { fireEvent, render, screen } from '@testing-library/react'
import { BottomNav } from '@/components/BottomNav'

describe('BottomNav', () => {
  it('캘린더 높이를 줄이는 별도 하단 패딩을 예약하지 않는다', () => {
    const { container } = render(<BottomNav activeTab="calendar" onTabChange={jest.fn()} />)

    expect((container.querySelector('nav') as HTMLElement).style.paddingBottom).toBe('')
  })

  it('캘린더, 리마인더, 설정 탭 버튼이 렌더링된다', () => {
    render(<BottomNav activeTab="calendar" onTabChange={jest.fn()} />)
    expect(screen.getByRole('button', { name: '캘린더' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '리마인더' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '설정' })).toBeInTheDocument()
  })

  it('activeTab에 해당하는 탭에만 aria-current="page"가 설정된다', () => {
    render(<BottomNav activeTab="reminders" onTabChange={jest.fn()} />)
    expect(screen.getByRole('button', { name: '리마인더' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: '캘린더' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('button', { name: '설정' })).not.toHaveAttribute('aria-current')
  })

  it('탭 버튼을 누르면 해당 탭 id로 onTabChange를 호출한다', () => {
    const onTabChange = jest.fn()
    render(<BottomNav activeTab="calendar" onTabChange={onTabChange} />)

    fireEvent.click(screen.getByRole('button', { name: '리마인더' }))
    expect(onTabChange).toHaveBeenCalledWith('reminders')

    fireEvent.click(screen.getByRole('button', { name: '설정' }))
    expect(onTabChange).toHaveBeenCalledWith('settings')
  })
})
