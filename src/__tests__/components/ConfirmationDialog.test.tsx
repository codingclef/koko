import { useRef, useState } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ConfirmationDialog } from '@/components/ConfirmationDialog'

function Example({ onConfirmed }: { onConfirmed: () => void }) {
  const [open, setOpen] = useState(false)
  const [triggerExists, setTriggerExists] = useState(true)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  return (
    <>
      <h2 ref={titleRef} tabIndex={-1}>목록 화면</h2>
      {triggerExists && <button onClick={() => setOpen(true)} ref={triggerRef}>열기</button>}
      {open && (
        <ConfirmationDialog
          title="항목 삭제"
          description="항목을 삭제할까요?"
          layout="detail"
          confirmLabel="삭제"
          onCancel={() => setOpen(false)}
          onConfirm={() => { onConfirmed(); setTriggerExists(false); setOpen(false) }}
          trigger={() => triggerRef.current}
          fallbackFocus={() => titleRef.current}
        />
      )}
    </>
  )
}

beforeEach(() => {
  jest.spyOn(HTMLElement.prototype, 'getClientRects')
    .mockReturnValue([new DOMRect(0, 0, 44, 44)] as unknown as DOMRectList)
})
afterEach(() => jest.restoreAllMocks())

it.each(['escape', 'backdrop', 'cancel'])('기본 취소 초점, 순환, 배경 격리와 열었던 버튼 복귀: %s', async (method) => {
  const confirmed = jest.fn()
  render(<Example onConfirmed={confirmed} />)
  const opener = screen.getByRole('button', { name: '열기' })
  opener.focus()
  fireEvent.click(opener)
  expect(opener).toHaveAttribute('inert')
  const dialog = screen.getByRole('dialog', { name: '항목 삭제', description: '항목을 삭제할까요?' })
  const cancel = within(dialog).getByRole('button', { name: '취소' })
  const confirm = within(dialog).getByRole('button', { name: '삭제' })
  expect(cancel).toHaveFocus()
  fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true })
  expect(confirm).toHaveFocus()
  fireEvent.keyDown(confirm, { key: 'Tab' })
  expect(cancel).toHaveFocus()
  if (method === 'escape') fireEvent.keyDown(cancel, { key: 'Escape' })
  if (method === 'backdrop') fireEvent.click(screen.getByTestId('confirmation-backdrop'))
  if (method === 'cancel') fireEvent.click(cancel)
  expect(dialog).not.toBeInTheDocument()
  expect(opener).not.toHaveAttribute('inert')
  expect(confirmed).not.toHaveBeenCalled()
  await waitFor(() => expect(opener).toHaveFocus())
})

it('확인 후 원래 버튼이 사라지면 남아 있는 제목으로 초점을 돌린다', async () => {
  const confirmed = jest.fn()
  render(<Example onConfirmed={confirmed} />)
  fireEvent.click(screen.getByRole('button', { name: '열기' }))
  fireEvent.click(screen.getByRole('button', { name: '삭제' }))
  expect(confirmed).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('button', { name: '열기' })).not.toBeInTheDocument()
  await waitFor(() => expect(screen.getByRole('heading', { name: '목록 화면' })).toHaveFocus())
})

it('같은 창에서 여러 번 확인을 눌러도 동작을 한 번만 요청한다', () => {
  const confirmed = jest.fn()
  render(<ConfirmationDialog title="목록 삭제" description="삭제할까요?" confirmLabel="삭제" layout="tab" onCancel={jest.fn()} onConfirm={confirmed} />)
  const button = screen.getByRole('button', { name: '삭제' })
  fireEvent.click(button)
  fireEvent.click(button)
  expect(confirmed).toHaveBeenCalledTimes(1)
})
