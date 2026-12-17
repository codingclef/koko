import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { useModalFocus } from '@/hooks/useModalFocus'

function Sheet({ name, onClose, children }: { name: string; onClose: () => void; children?: React.ReactNode }) {
  const ref = useModalFocus(onClose)
  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label={name} tabIndex={-1}>
      <button data-autofocus onClick={onClose}>닫기</button>
      {children}
    </div>
  )
}

function StackedSheets() {
  const [outer, setOuter] = useState(false)
  const [inner, setInner] = useState(false)
  return (
    <>
      <button onClick={() => setOuter(true)}>하루 일정</button>
      <div data-testid="unrelated" inert>기존 비활성 영역</div>
      {outer && (
        <Sheet name="하루 일정" onClose={() => setOuter(false)}>
          <button onClick={() => setInner(true)}>일정 상세</button>
          {inner && <Sheet name="일정 상세" onClose={() => setInner(false)} />}
        </Sheet>
      )}
    </>
  )
}

it('isolates stacked dialogs and restores the exact trigger on each Escape', () => {
  render(<StackedSheets />)
  const open = screen.getByRole('button', { name: '하루 일정' })
  open.focus()
  fireEvent.click(open)
  const outer = screen.getByRole('dialog', { name: '하루 일정' })
  expect(outer).toContainElement(document.activeElement as HTMLElement)
  expect(open).toHaveAttribute('inert')

  const details = screen.getByRole('button', { name: '일정 상세' })
  details.focus()
  fireEvent.click(details)
  const inner = screen.getByRole('dialog', { name: '일정 상세' })
  expect(inner).toContainElement(document.activeElement as HTMLElement)
  expect(details).toHaveAttribute('inert')

  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(inner).not.toBeInTheDocument()
  expect(details).toHaveFocus()
  expect(details).not.toHaveAttribute('inert')
  expect(open).toHaveAttribute('inert')

  fireEvent.keyDown(details, { key: 'Escape', isComposing: true })
  expect(outer).toBeInTheDocument()
  fireEvent.keyDown(details, { key: 'Escape' })
  expect(outer).not.toBeInTheDocument()
  expect(open).toHaveFocus()
  expect(open).not.toHaveAttribute('inert')
  expect(screen.getByTestId('unrelated')).toHaveAttribute('inert')
})
