import { render, screen, act, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { User } from '@supabase/supabase-js'
import { ReminderDetailView } from '@/components/reminders/ReminderDetailView'
import {
  addReminderItem,
  checkReminderItem,
  deleteReminderItem,
  deleteReminderItemWithResult,
  clearReminderItems,
  getReminderItems,
  getReminderList,
  renameReminderItem,
  reorderReminderItems,
  updateReminderListGroup,
} from '@/lib/reminder-lists'

const mockBroadcast = jest.fn()
const mockUseRealtimeSync = jest.fn((...args: unknown[]) => {
  void args
  return mockBroadcast
})
const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

jest.mock('@/hooks/useRealtimeSync', () => ({
  useRealtimeSync: (channelName: unknown, refresh: unknown, options: unknown) =>
    mockUseRealtimeSync(channelName, refresh, options),
}))

jest.mock('@/lib/reminder-lists', () => ({
  getReminderList: jest.fn(),
  getReminderItems: jest.fn(),
  addReminderItem: jest.fn(),
  checkReminderItem: jest.fn(),
  deleteReminderItem: jest.fn(),
  deleteReminderItemWithResult: jest.fn(),
  clearReminderItems: jest.fn(),
  renameReminderItem: jest.fn(),
  reorderReminderItems: jest.fn(),
  updateReminderListGroup: jest.fn(),
}))

jest.mock('@dnd-kit/core', () => ({
  DndContext: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PointerSensor: class {},
  TouchSensor: class {},
  useSensor: jest.fn(),
  useSensors: jest.fn(() => []),
}))

jest.mock('@dnd-kit/sortable', () => ({
  SortableContext: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  arrayMove: jest.fn((items: unknown[]) => items),
  verticalListSortingStrategy: {},
  useSortable: () => ({
    attributes: {},
    listeners: {},
    setNodeRef: jest.fn(),
    transform: null,
    transition: undefined,
    isDragging: false,
  }),
}))

jest.mock('@dnd-kit/utilities', () => ({
  CSS: { Transform: { toString: () => '' } },
}))

const mockGetReminderList = getReminderList as jest.MockedFunction<typeof getReminderList>
const mockGetReminderItems = getReminderItems as jest.MockedFunction<typeof getReminderItems>
const mockAddReminderItem = addReminderItem as jest.MockedFunction<typeof addReminderItem>
const mockCheckReminderItem = checkReminderItem as jest.MockedFunction<typeof checkReminderItem>
const mockDeleteReminderItem = deleteReminderItem as jest.MockedFunction<typeof deleteReminderItem>
const mockDeleteReminderItemWithResult = jest.mocked(deleteReminderItemWithResult)
const mockClearReminderItems = clearReminderItems as jest.MockedFunction<typeof clearReminderItems>
const mockRenameReminderItem = renameReminderItem as jest.MockedFunction<typeof renameReminderItem>
const mockReorderReminderItems = reorderReminderItems as jest.MockedFunction<typeof reorderReminderItems>
const mockUpdateReminderListGroup = updateReminderListGroup as jest.MockedFunction<typeof updateReminderListGroup>

describe('ReminderDetailView 삭제형 체크 실행 취소(Undo) 스낵바', () => {
  const mockUser = { id: 'user-1' } as User
  const onClose = jest.fn()
  const onPreviewItemsChange = jest.fn()

  const makeList = (type: 'delete' | 'strikethrough') => ({
    id: 'list-1',
    family_id: 'fam-1',
    created_by: 'user-1',
    name: '장보기',
    reminder_group_id: null,
    type,
    sort_order: 0,
    created_at: '2026-01-01T00:00:00Z',
  })

  const makeItem = (id: string, name: string, sortOrder: number) => ({
    id,
    list_id: 'list-1',
    created_by: 'user-1',
    name,
    is_checked: false,
    checked_by: null,
    checked_at: null,
    sort_order: sortOrder,
    created_at: '2026-01-01T00:00:00Z',
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockGetReminderList.mockResolvedValue(makeList('delete') as never)
    mockGetReminderItems.mockResolvedValue([
      makeItem('item-1', '우유', 0),
      makeItem('item-2', '달걀', 1),
    ] as never)
    mockDeleteReminderItem.mockResolvedValue(undefined as never)
    mockCheckReminderItem.mockResolvedValue(undefined as never)
    mockDeleteReminderItemWithResult.mockResolvedValue(true)
    mockClearReminderItems.mockResolvedValue(undefined as never)
    mockRenameReminderItem.mockResolvedValue(undefined as never)
    mockReorderReminderItems.mockResolvedValue(undefined as never)
    mockUpdateReminderListGroup.mockResolvedValue(makeList('delete') as never)
    mockAddReminderItem.mockResolvedValue({
      ...makeItem('restored-item', '우유', 0),
    } as never)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(() => {
    consoleErrorSpy.mockRestore()
  })

  it('삭제형 목록에서 아이템 체크 시 스낵바와 되돌리기 버튼을 표시한다', async () => {
    const user = userEvent.setup()

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await screen.findByText('우유')
    await user.click(screen.getAllByRole('button', { name: '체크' })[0])

    expect(screen.queryByText('우유')).not.toBeInTheDocument()
    expect(mockDeleteReminderItem).toHaveBeenCalledWith('item-1')

    const snackbar = screen.getByTestId('reminder-undo-snackbar')
    expect(snackbar).toHaveAttribute('role', 'status')
    expect(snackbar).toHaveAttribute('aria-live', 'polite')
    expect(within(snackbar).getByText('"우유" 완료됨')).toBeInTheDocument()
    const undoButton = within(snackbar).getByRole('button', { name: '되돌리기' })
    expect(undoButton).toHaveClass('min-h-11')
  })

  it('취소선 목록에서 아이템 체크 시 실행 취소 스낵바를 표시하지 않는다', async () => {
    const user = userEvent.setup()
    mockGetReminderList.mockResolvedValueOnce(makeList('strikethrough') as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await screen.findByText('우유')
    await user.click(screen.getAllByRole('button', { name: '체크' })[0])

    expect(mockCheckReminderItem).toHaveBeenCalledWith('item-1', 'user-1', true)
    expect(screen.queryByTestId('reminder-undo-snackbar')).not.toBeInTheDocument()
  })

  it('되돌리기 클릭 시 이전 위치에 아이템을 복원하고 스낵바를 닫는다', async () => {
    const user = userEvent.setup()
    mockAddReminderItem.mockResolvedValueOnce({
      ...makeItem('restored-egg', '달걀', 1),
    } as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await screen.findByText('달걀')
    await user.click(screen.getAllByRole('button', { name: '체크' })[1])

    expect(screen.queryByText('달걀')).not.toBeInTheDocument()
    const snackbar = screen.getByTestId('reminder-undo-snackbar')
    expect(within(snackbar).getByText('"달걀" 완료됨')).toBeInTheDocument()

    await user.click(within(snackbar).getByRole('button', { name: '되돌리기' }))

    expect(screen.queryByTestId('reminder-undo-snackbar')).not.toBeInTheDocument()
    expect(mockAddReminderItem).toHaveBeenCalledWith('list-1', 'user-1', '달걀', 'item-1')
    expect(await screen.findByText('달걀')).toBeInTheDocument()
    await waitFor(() => {
      expect(mockBroadcast).toHaveBeenCalledTimes(2)
    })
  })

  it('4초 후 실행 취소 스낵바가 자동으로 사라진다', async () => {
    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await screen.findByText('우유')

    jest.useFakeTimers()
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    await user.click(screen.getAllByRole('button', { name: '체크' })[0])

    expect(screen.getByTestId('reminder-undo-snackbar')).toBeInTheDocument()

    act(() => {
      jest.advanceTimersByTime(3999)
    })
    expect(screen.getByTestId('reminder-undo-snackbar')).toBeInTheDocument()

    act(() => {
      jest.advanceTimersByTime(1)
    })
    expect(screen.queryByTestId('reminder-undo-snackbar')).not.toBeInTheDocument()
  })

  it('다른 아이템을 연속 체크하면 스낵바가 새 아이템으로 갱신되고 타이머가 초기화된다', async () => {
    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await screen.findByText('우유')

    jest.useFakeTimers()
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    await user.click(screen.getAllByRole('button', { name: '체크' })[0])
    expect(screen.getByText('"우유" 완료됨')).toBeInTheDocument()

    act(() => {
      jest.advanceTimersByTime(3000)
    })

    await user.click(screen.getByRole('button', { name: '체크' }))
    expect(screen.getByText('"달걀" 완료됨')).toBeInTheDocument()

    act(() => {
      jest.advanceTimersByTime(2000)
    })
    expect(screen.getByText('"달걀" 완료됨')).toBeInTheDocument()

    act(() => {
      jest.advanceTimersByTime(2000)
    })
    expect(screen.queryByTestId('reminder-undo-snackbar')).not.toBeInTheDocument()
  })
})
