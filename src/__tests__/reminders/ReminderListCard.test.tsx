import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ReminderListCard } from '@/components/reminders/ReminderListCard'
import type { ReminderList, ItemPreview } from '@/lib/reminder-lists'

const mockOnOpen = jest.fn()
const mockPointerDown = jest.fn()
const mockTouchStart = jest.fn()

jest.mock('@dnd-kit/sortable', () => ({
  useSortable: () => ({
    attributes: {},
    listeners: { onPointerDown: mockPointerDown, onTouchStart: mockTouchStart },
    setNodeRef: jest.fn(),
    transform: null,
    transition: undefined,
    isDragging: false,
  }),
}))

jest.mock('@dnd-kit/utilities', () => ({
  CSS: { Transform: { toString: () => '' } },
}))

const mockList: ReminderList = {
  id: 'list-1',
  family_id: 'fam-1',
  created_by: 'user-1',
  name: '이마트',
  reminder_group_id: null,
  type: 'strikethrough',
  sort_order: 0,
  created_at: '2026-01-01T00:00:00Z',
}

const mockPreviewItems: ItemPreview[] = [
  { id: 'item-1', name: '우유', is_checked: false, sort_order: 0 },
  { id: 'item-2', name: '계란', is_checked: true, sort_order: 1 },
  { id: 'item-3', name: '식빵', is_checked: false, sort_order: 2 },
  { id: 'item-4', name: '버터', is_checked: false, sort_order: 3 },
]

function openActions() {
  fireEvent.click(screen.getByRole('button', { name: '이마트 더보기' }))
}

function selectRename() {
  openActions()
  fireEvent.click(screen.getByRole('button', { name: '이름 수정' }))
}

function selectDelete() {
  openActions()
  fireEvent.click(screen.getByRole('button', { name: '목록 삭제' }))
}

describe('ReminderListCard', () => {
  beforeEach(() => {
    mockOnOpen.mockClear()
    mockPointerDown.mockClear()
    mockTouchStart.mockClear()
  })

  it('터치 시 포인터 센서 대신 길게 누르기 센서로 드래그를 처리한다', async () => {
    const user = userEvent.setup()
    render(<ReminderListCard list={mockList} onDelete={jest.fn()} onRename={jest.fn()} onOpen={mockOnOpen} />)
    const target = screen.getByRole('button', { name: '이마트 리마인더 열기' })
    await user.pointer({ target, keys: '[TouchA]' })
    fireEvent.touchStart(target)
    expect(mockPointerDown).not.toHaveBeenCalled()
    expect(mockTouchStart).toHaveBeenCalledTimes(1)
    await user.pointer({ target, keys: '[MouseLeft]' })
    expect(mockPointerDown).toHaveBeenCalledTimes(1)
  })

  it('삭제 버튼 클릭 시 다이얼로그가 나타난다', () => {
    render(<ReminderListCard list={mockList} onDelete={jest.fn()} onRename={jest.fn()} onOpen={mockOnOpen} />)

    selectDelete()

    expect(screen.getByText('리마인더 삭제')).toBeInTheDocument()
    expect(screen.getByLabelText('삭제 확인')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '취소' })).toBeInTheDocument()
  })

  it('다이얼로그에서 삭제 클릭 시 onDelete가 호출된다', () => {
    const onDelete = jest.fn()
    render(<ReminderListCard list={mockList} onDelete={onDelete} onRename={jest.fn()} onOpen={mockOnOpen} />)

    selectDelete()
    fireEvent.click(screen.getByLabelText('삭제 확인'))

    expect(onDelete).toHaveBeenCalledWith('list-1')
  })

  it('다이얼로그에서 취소 클릭 시 onDelete가 호출되지 않고 다이얼로그가 닫힌다', () => {
    const onDelete = jest.fn()
    render(<ReminderListCard list={mockList} onDelete={onDelete} onRename={jest.fn()} onOpen={mockOnOpen} />)

    selectDelete()
    fireEvent.click(screen.getByRole('button', { name: '취소' }))

    expect(onDelete).not.toHaveBeenCalled()
    expect(screen.queryByText('리마인더 삭제')).not.toBeInTheDocument()
  })

  it('목록 이름이 렌더링된다', () => {
    render(<ReminderListCard list={mockList} onDelete={jest.fn()} onRename={jest.fn()} onOpen={mockOnOpen} />)
    expect(screen.getByText('이마트')).toBeInTheDocument()
  })

  it('그룹이 있으면 그룹 이름을 표시한다', () => {
    render(
      <ReminderListCard
        list={mockList}
        group={{
          id: 'group-1',
          family_id: 'fam-1',
          created_by: 'user-1',
          name: '집',
          color: '#3b82f6',
          sort_order: 0,
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        }}
        onDelete={jest.fn()}
        onRename={jest.fn()}
        onOpen={mockOnOpen}
      />
    )

    expect(screen.getByText('집')).toBeInTheDocument()
  })

  it('더보기에서 이름 수정을 선택하면 인라인 편집 입력창이 나타난다', () => {
    render(<ReminderListCard list={mockList} onDelete={jest.fn()} onRename={jest.fn()} onOpen={mockOnOpen} />)
    selectRename()
    expect(screen.getByLabelText('목록 이름 수정')).toBeInTheDocument()
  })

  it('이름 수정 후 Enter 키로 onRename이 호출된다', () => {
    const onRename = jest.fn()
    render(<ReminderListCard list={mockList} onDelete={jest.fn()} onRename={onRename} onOpen={mockOnOpen} />)
    selectRename()
    const input = screen.getByLabelText('목록 이름 수정')
    fireEvent.change(input, { target: { value: '코스트코' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onRename).toHaveBeenCalledWith('list-1', '코스트코')
  })

  it('Escape 키 입력 시 편집이 취소된다', () => {
    const onRename = jest.fn()
    render(<ReminderListCard list={mockList} onDelete={jest.fn()} onRename={onRename} onOpen={mockOnOpen} />)
    selectRename()
    const input = screen.getByLabelText('목록 이름 수정')
    fireEvent.change(input, { target: { value: '코스트코' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onRename).not.toHaveBeenCalled()
    expect(screen.getByText('이마트')).toBeInTheDocument()
  })

  it('previewItems가 없으면 빈 상태 텍스트가 렌더링된다', () => {
    render(<ReminderListCard list={mockList} onDelete={jest.fn()} onRename={jest.fn()} onOpen={mockOnOpen} />)
    expect(screen.getByText('아이템 없음')).toBeInTheDocument()
    expect(screen.queryByText('우유')).not.toBeInTheDocument()
  })

  it('previewItems 3개까지 렌더링된다', () => {
    render(
      <ReminderListCard
        list={mockList}
        previewItems={mockPreviewItems}
        onDelete={jest.fn()}
        onRename={jest.fn()}
        onOpen={mockOnOpen}
      />
    )
    expect(screen.getByText('우유')).toBeInTheDocument()
    expect(screen.getByText('계란')).toBeInTheDocument()
    expect(screen.getByText('식빵')).toBeInTheDocument()
    expect(screen.queryByText('버터')).not.toBeInTheDocument()
    expect(screen.getByText('+1개 더')).toBeInTheDocument()
  })

  it('3개 이하의 previewItems는 더보기 텍스트가 없다', () => {
    render(
      <ReminderListCard
        list={mockList}
        previewItems={mockPreviewItems.slice(0, 2)}
        onDelete={jest.fn()}
        onRename={jest.fn()}
        onOpen={mockOnOpen}
      />
    )
    expect(screen.getByText('우유')).toBeInTheDocument()
    expect(screen.getByText('계란')).toBeInTheDocument()
    expect(screen.queryByText(/개 더/)).not.toBeInTheDocument()
  })

  it('제목과 미리보기가 같은 버튼으로 목록을 열며 더보기와 중첩되지 않는다', async () => {
    const user = userEvent.setup()
    render(<ReminderListCard list={mockList} previewItems={mockPreviewItems} onDelete={jest.fn()} onRename={jest.fn()} onOpen={mockOnOpen} />)
    const card = screen.getByRole('button', { name: '이마트 리마인더 열기' })
    expect(card).not.toContainElement(screen.getByRole('button', { name: '이마트 더보기' }))
    await user.click(screen.getByText('이마트'))
    await user.click(screen.getByText('우유'))
    expect(mockOnOpen).toHaveBeenCalledTimes(2)
    expect(mockOnOpen).toHaveBeenCalledWith('list-1')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('키보드로 카드를 열고 더보기에서 Escape로 돌아온다', async () => {
    const user = userEvent.setup()
    render(<ReminderListCard list={mockList} onDelete={jest.fn()} onRename={jest.fn()} onOpen={mockOnOpen} />)
    await user.tab()
    await user.keyboard('{Enter}')
    expect(mockOnOpen).toHaveBeenCalledWith('list-1')
    await user.tab()
    const actions = screen.getByRole('button', { name: '이마트 더보기' })
    expect(actions).toHaveFocus()
    await user.keyboard(' ')
    expect(actions).toHaveAttribute('aria-expanded', 'true')
    await user.tab()
    expect(screen.getByRole('button', { name: '이름 수정' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(actions).toHaveFocus()
    expect(actions).toHaveAttribute('aria-expanded', 'false')
    expect(mockOnOpen).toHaveBeenCalledTimes(1)
  })

  it('바깥을 누르면 더보기가 닫히며 삭제 시에는 확인 후에만 처리한다', async () => {
    const user = userEvent.setup()
    const onDelete = jest.fn()
    render(<ReminderListCard list={mockList} onDelete={onDelete} onRename={jest.fn()} onOpen={mockOnOpen} />)
    openActions()
    await user.click(document.body)
    expect(screen.queryByText('목록 삭제')).not.toBeInTheDocument()
    selectDelete()
    expect(screen.getByRole('button', { name: '취소' })).toHaveFocus()
    const trigger = screen.getByLabelText('이마트 더보기')
    jest.spyOn(trigger, 'getClientRects').mockReturnValue([new DOMRect(0, 0, 44, 44)] as unknown as DOMRectList)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(onDelete).not.toHaveBeenCalled()
    expect(mockOnOpen).not.toHaveBeenCalled()
  })

  it('한글 조합 중 Enter는 저장하지 않고 포커스 이동 시 한 번만 저장한다', () => {
    const onRename = jest.fn()
    render(<ReminderListCard list={mockList} onDelete={jest.fn()} onRename={onRename} onOpen={mockOnOpen} />)
    selectRename()
    const input = screen.getByLabelText('목록 이름 수정')
    fireEvent.change(input, { target: { value: '  과일가게  ' } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(onRename).not.toHaveBeenCalled()
    fireEvent.blur(input)
    expect(onRename).toHaveBeenCalledWith('list-1', '과일가게')
    expect(onRename).toHaveBeenCalledTimes(1)
  })

  it('삭제 모달이 role="dialog"와 aria-modal 속성을 가진다', () => {
    render(<ReminderListCard list={mockList} onDelete={jest.fn()} onRename={jest.fn()} onOpen={mockOnOpen} />)
    selectDelete()
    const dialog = screen.getByRole('dialog')
    expect(dialog).toBeInTheDocument()
    expect(dialog).toHaveAttribute('aria-modal', 'true')
  })

  it('모달에서 Escape 키 입력 시 모달이 닫힌다', () => {
    render(<ReminderListCard list={mockList} onDelete={jest.fn()} onRename={jest.fn()} onOpen={mockOnOpen} />)
    selectDelete()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('편집 모드 input은 text-base 클래스를 가진다 (iOS Safari zoom 방지)', () => {
    render(<ReminderListCard list={mockList} onDelete={jest.fn()} onRename={jest.fn()} onOpen={mockOnOpen} />)
    selectRename()
    const input = screen.getByLabelText('목록 이름 수정')
    expect(input).toHaveClass('text-base')
    expect(input).not.toHaveClass('text-sm')
  })

  it('미확인 저장이 입력값을 닫거나 다시 보내지 않는다', async () => {
    let settle!: (result: boolean) => void
    const onRename = jest.fn(() => new Promise<boolean>((resolve) => { settle = resolve }))
    render(<ReminderListCard list={mockList} onDelete={jest.fn()} onRename={onRename} onOpen={mockOnOpen} />)
    selectRename()
    const input = screen.getByLabelText('목록 이름 수정')
    fireEvent.change(input, { target: { value: '  보존할 이름  ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.blur(input)
    expect(onRename).toHaveBeenCalledTimes(1)
    expect(input).toHaveValue('  보존할 이름  ')
    await act(async () => settle(false))
    expect(screen.getByRole('status')).toHaveTextContent('저장 여부를 확인할 수 없어요')
    expect(input).toHaveValue('  보존할 이름  ')
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.blur(input)
    expect(onRename).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '편집 닫기' }))
    expect(screen.queryByLabelText('목록 이름 수정')).not.toBeInTheDocument()
  })

  it('동일한 대상에 대한 확인 응답 이후에만 편집을 닫는다', async () => {
    let settle!: (result: boolean) => void
    const onRename = jest.fn(() => new Promise<boolean>((resolve) => { settle = resolve }))
    render(<ReminderListCard list={mockList} onDelete={jest.fn()} onRename={onRename} onOpen={mockOnOpen} />)
    selectRename()
    const input = screen.getByLabelText('목록 이름 수정')
    fireEvent.change(input, { target: { value: '다른 이름' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(input).toHaveAttribute('aria-busy', 'true')
    await act(async () => settle(true))
    expect(screen.queryByLabelText('목록 이름 수정')).not.toBeInTheDocument()
  })

})
