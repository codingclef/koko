import { fireEvent, render, screen } from '@testing-library/react'
import { RecurrenceScopeSheet } from '@/components/calendar/RecurrenceScopeSheet'

describe('RecurrenceScopeSheet cutoff notice', () => {
  it('exposes the selected cutoff as the accessible description of the following edit option', () => {
    const onSelect = jest.fn().mockResolvedValue(undefined)
    render(<RecurrenceScopeSheet mode="edit" anchorOccurrenceDate="2026-12-17" onSelect={onSelect} onClose={jest.fn()} />)

    const following = screen.getByRole('button', { name: '이후 모든 일정' })
    expect(following).toHaveAccessibleDescription('12월 17일 일정부터 변경')
    expect(screen.getByRole('button', { name: '이 일정만' })).not.toHaveAccessibleDescription()
    expect(screen.getByRole('button', { name: '모든 반복 일정' })).not.toHaveAccessibleDescription()
    fireEvent.click(following)
    expect(onSelect).toHaveBeenCalledWith('following')
  })

  it('leaves the delete options unchanged', () => {
    render(<RecurrenceScopeSheet mode="delete" anchorOccurrenceDate="2026-12-17" onSelect={jest.fn()} onClose={jest.fn()} />)
    expect(screen.getByRole('dialog', { name: '반복 일정 삭제' })).toBeVisible()
    expect(screen.getByRole('button', { name: '이후 모든 일정' })).not.toHaveAccessibleDescription()
    expect(screen.queryByText('일정부터 변경', { exact: false })).not.toBeInTheDocument()
  })
})
