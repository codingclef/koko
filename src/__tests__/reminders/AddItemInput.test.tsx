import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AddItemInput } from '@/components/reminders/AddItemInput'

describe('AddItemInput', () => {
  it('입력창과 추가 버튼이 렌더링된다', () => {
    render(<AddItemInput onAdd={jest.fn()} />)
    expect(screen.getByPlaceholderText('아이템 추가...')).toBeInTheDocument()
    expect(screen.getByLabelText('추가')).toBeInTheDocument()
  })

  it('입력창은 text-base 클래스를 가진다 (iOS Safari zoom 방지)', () => {
    render(<AddItemInput onAdd={jest.fn()} />)
    const input = screen.getByPlaceholderText('아이템 추가...')
    expect(input).toHaveClass('text-base')
    expect(input).not.toHaveClass('text-sm')
  })

  it('빈 값으로는 onAdd가 호출되지 않는다', async () => {
    const onAdd = jest.fn()
    render(<AddItemInput onAdd={onAdd} />)
    fireEvent.click(screen.getByLabelText('추가'))
    expect(onAdd).not.toHaveBeenCalled()
  })

  it('값 입력 후 제출하면 onAdd가 호출되고 입력창이 초기화된다', async () => {
    const onAdd = jest.fn().mockResolvedValue(true)
    const user = userEvent.setup()
    render(<AddItemInput onAdd={onAdd} />)

    const input = screen.getByPlaceholderText('아이템 추가...')
    await user.type(input, '우유')
    await user.click(screen.getByLabelText('추가'))

    await waitFor(() => {
      expect(onAdd).toHaveBeenCalledWith('우유')
      expect(input).toHaveValue('')
      expect(input).toHaveFocus()
    })
  })

  it('저장 응답 전에도 입력값을 즉시 비우고 중복 제출을 막는다', async () => {
    let resolveAdd: ((created: boolean) => void) | null = null
    const addPromise = new Promise<boolean>((resolve) => {
      resolveAdd = resolve
    })
    const onAdd = jest.fn().mockReturnValue(addPromise)
    const user = userEvent.setup()
    render(<AddItemInput onAdd={onAdd} />)

    const input = screen.getByPlaceholderText('아이템 추가...')
    await user.type(input, '우유')
    await user.keyboard('{Enter}')

    expect(onAdd).toHaveBeenCalledWith('우유')
    expect(input).toHaveValue('')
    expect(input).toHaveAttribute('aria-busy', 'true')
    expect(input).not.toHaveAttribute('readonly')

    await user.keyboard('{Enter}')
    expect(onAdd).toHaveBeenCalledTimes(1)
    expect(input).toHaveFocus()

    await act(async () => {
      resolveAdd?.(true)
      await addPromise
    })

    expect(input).not.toHaveAttribute('readonly')
    expect(input).toHaveFocus()
  })

  it('onAdd 실패 시 입력값을 유지하고 다시 제출 가능하다', async () => {
    const onAdd = jest.fn().mockResolvedValueOnce(false)
    const user = userEvent.setup()
    render(<AddItemInput onAdd={onAdd} />)

    await user.type(screen.getByPlaceholderText('아이템 추가...'), '우유')
    await user.click(screen.getByLabelText('추가'))

    await waitFor(() => {
      expect(screen.getByPlaceholderText('아이템 추가...')).toHaveValue('우유')
      expect(screen.getByLabelText('추가')).not.toBeDisabled()
    })
  })

  it('inline 입력창이 비어 있는 상태로 blur되면 취소 콜백을 호출한다', async () => {
    const onCancelEmpty = jest.fn()
    const user = userEvent.setup()
    render(<AddItemInput onAdd={jest.fn()} onCancelEmpty={onCancelEmpty} inline />)

    const input = screen.getByPlaceholderText('아이템 추가...')
    await user.click(input)
    await user.tab()

    expect(onCancelEmpty).toHaveBeenCalledTimes(1)
  })

  it('inline 입력창에 값이 있으면 blur되어도 취소하지 않는다', async () => {
    const onCancelEmpty = jest.fn()
    const user = userEvent.setup()
    render(<AddItemInput onAdd={jest.fn()} onCancelEmpty={onCancelEmpty} inline />)

    const input = screen.getByPlaceholderText('아이템 추가...')
    await user.type(input, '우유')
    await user.tab()

    expect(onCancelEmpty).not.toHaveBeenCalled()
  })

  it('일반 입력창도 비어 있는 상태로 blur되면 취소 콜백을 호출한다', async () => {
    const onCancelEmpty = jest.fn()
    const user = userEvent.setup()
    render(
      <div>
        <AddItemInput onAdd={jest.fn()} onCancelEmpty={onCancelEmpty} />
        <button type="button">바깥</button>
      </div>
    )

    const input = screen.getByPlaceholderText('아이템 추가...')
    await user.click(input)
    await user.click(screen.getByText('바깥'))

    expect(onCancelEmpty).toHaveBeenCalledTimes(1)
  })

  it('저장 중에 새 초안을 쓰고 Enter를 반복해도 자동으로 저장하지 않는다', async () => {
    let finish!: (created: boolean) => void
    const onAdd = jest.fn().mockReturnValueOnce(new Promise<boolean>((resolve) => { finish = resolve })).mockResolvedValue(true)
    const user = userEvent.setup()
    render(<AddItemInput onAdd={onAdd} inline />)
    const input = screen.getByPlaceholderText('아이템 추가...')
    await user.type(input, '버터{Enter}')
    await user.type(input, '치즈{Enter}{Enter}')
    expect(input).toHaveValue('치즈')
    expect(onAdd).toHaveBeenCalledTimes(1)

    await act(async () => { finish(true) })
    expect(onAdd).toHaveBeenCalledTimes(1)
    expect(input).toHaveValue('치즈')
    expect(input).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onAdd.mock.calls).toEqual([['버터'], ['치즈']])
  })

  it('두 번째 초안이 있으면 실패한 첫 항목만 재시도하고, 재실패 시에도 둘 다 보존한다', async () => {
    let reject!: (error: Error) => void
    const onAdd = jest.fn()
      .mockReturnValueOnce(new Promise<boolean>((_, fail) => { reject = fail }))
      .mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const user = userEvent.setup()
    render(<AddItemInput onAdd={onAdd} inline />)
    const input = screen.getByPlaceholderText('아이템 추가...')
    await user.type(input, '버터{Enter}')
    await user.type(input, '치즈')
    await act(async () => { reject(new Error('fixture save failed')) })

    expect(input).toHaveValue('치즈')
    const retry = screen.getByRole('button', { name: '버터 다시 시도' })
    await user.click(retry)
    expect(retry).toBeInTheDocument()
    expect(input).toHaveValue('치즈')
    await user.click(retry)
    expect(retry).not.toBeInTheDocument()
    expect(input).toHaveValue('치즈')
    expect(onAdd.mock.calls).toEqual([['버터'], ['버터'], ['버터']])
  })

  it('초안이 비어 있으면 앞뒤 공백까지 원문을 복구하고 포커스를 가져오지 않는다', async () => {
    let finish!: (created: boolean) => void
    const onAdd = jest.fn().mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve }))
    const user = userEvent.setup()
    render(<><AddItemInput onAdd={onAdd} inline /><button>바깥</button></>)
    const input = screen.getByPlaceholderText('아이템 추가...')
    await user.type(input, '  버터 {Enter}')
    await user.tab()
    expect(screen.getByText('바깥')).toHaveFocus()
    await act(async () => { finish(false) })
    expect(input).toHaveValue('  버터 ')
    expect(screen.getByText('바깥')).toHaveFocus()
    expect(onAdd).toHaveBeenCalledWith('버터')
  })

  it('조합 중 Enter와 Safari의 229 Enter는 신규 항목을 저장하지 않는다', async () => {
    const onAdd = jest.fn().mockResolvedValue(true)
    const user = userEvent.setup()
    render(<AddItemInput onAdd={onAdd} inline testId="add-form" />)
    const input = screen.getByPlaceholderText('아이템 추가...')
    const form = screen.getByTestId('add-form')
    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: '치즈' } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    fireEvent.submit(form)
    expect(onAdd).not.toHaveBeenCalled()
    fireEvent.compositionEnd(input)
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })
    fireEvent.submit(form)
    expect(onAdd).not.toHaveBeenCalled()
    await user.click(input)
    await user.keyboard('{Enter}')
    expect(onAdd).toHaveBeenCalledWith('치즈')
  })
})
