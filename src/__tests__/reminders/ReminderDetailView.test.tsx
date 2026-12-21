import { render, screen, waitFor, act, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { User } from '@supabase/supabase-js'
import { ReminderDetailView } from '@/components/reminders/ReminderDetailView'
import {
  addReminderItem,
  checkReminderItem,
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
const mockDeleteReminderItemWithResult = jest.mocked(deleteReminderItemWithResult)
const mockClearReminderItems = clearReminderItems as jest.MockedFunction<typeof clearReminderItems>
const mockRenameReminderItem = renameReminderItem as jest.MockedFunction<typeof renameReminderItem>
const mockReorderReminderItems = reorderReminderItems as jest.MockedFunction<typeof reorderReminderItems>
const mockUpdateReminderListGroup = updateReminderListGroup as jest.MockedFunction<typeof updateReminderListGroup>

describe('ReminderDetailView', () => {
  const mockUser = { id: 'user-1' } as User
  const onClose = jest.fn()
  const onPreviewItemsChange = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    mockGetReminderList.mockResolvedValue({
      id: 'list-1',
      family_id: 'fam-1',
      created_by: 'user-1',
      name: '이마트',
      reminder_group_id: null,
      type: 'strikethrough',
      sort_order: 0,
      created_at: '2026-01-01T00:00:00Z',
    } as never)
    mockGetReminderItems.mockResolvedValue([] as never)
    mockAddReminderItem.mockResolvedValue({
      id: 'created-item',
      list_id: 'list-1',
      created_by: 'user-1',
      name: '새 항목',
      is_checked: false,
      checked_by: null,
      checked_at: null,
      sort_order: 0,
      created_at: '2026-01-01T00:00:00Z',
    } as never)
    mockRenameReminderItem.mockResolvedValue(undefined as never)
    mockCheckReminderItem.mockResolvedValue(undefined as never)
    mockDeleteReminderItemWithResult.mockReset().mockResolvedValue(true)
    mockClearReminderItems.mockResolvedValue(undefined as never)
    mockReorderReminderItems.mockResolvedValue(undefined as never)
    mockUpdateReminderListGroup.mockResolvedValue({
      id: 'list-1',
      family_id: 'fam-1',
      created_by: 'user-1',
      name: '이마트',
      reminder_group_id: 'group-1',
      type: 'strikethrough',
      sort_order: 0,
      created_at: '2026-01-01T00:00:00Z',
    } as never)
  })

  afterAll(() => {
    consoleErrorSpy.mockRestore()
  })

  it('refreshOnSubscribed: false를 전달하지 않는다', async () => {
    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )
    await act(async () => {})
    const calls = mockUseRealtimeSync.mock.calls as unknown as Array<[unknown, unknown, { refreshOnSubscribed?: boolean } | undefined]>
    const options = calls[0]?.[2]
    expect(options?.refreshOnSubscribed).not.toBe(false)
  })

  it('정상 로드 시 상세 헤더를 렌더링한다', async () => {
    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    expect(await screen.findByText('이마트')).toBeInTheDocument()
    expect(screen.getByText('오른쪽 아래에서 추가해보세요')).toBeInTheDocument()
    expect(screen.getByTestId('floating-add-item-button')).toBeInTheDocument()
  })

  it('목록이 없으면 not found 상태를 보여준다', async () => {
    mockGetReminderList.mockResolvedValueOnce(null)

    render(
      <ReminderDetailView
        listId="missing-list"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    expect(
      await screen.findByText('삭제되었거나 접근할 수 없는 리마인더예요.')
    ).toBeInTheDocument()
    expect(screen.getByText('삭제되었거나 접근할 수 없는 리마인더예요.')).toBeInTheDocument()
  })

  it('로드 실패 시 fetch error 상태와 재시도 버튼을 보여준다', async () => {
    mockGetReminderList.mockRejectedValueOnce(new Error('load failed'))

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    expect(await screen.findByText('잠시 후 다시 시도해주세요.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeInTheDocument()
  })

  it('닫기 버튼 클릭 시 onClose를 호출한다', async () => {
    const user = userEvent.setup()

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByLabelText('목록으로 돌아가기'))

    expect(onClose).toHaveBeenCalled()
  })

  it('아이템 로드 결과를 preview 동기화에 반영한다', async () => {
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await waitFor(() => {
      expect(onPreviewItemsChange).toHaveBeenCalledWith(
        'list-1',
        expect.arrayContaining([expect.objectContaining({ id: 'item-1', name: '우유' })])
      )
    })
  })

  it('리마인더 그룹을 변경하고 부모 목록 상태에 반영한다', async () => {
    const user = userEvent.setup()
    const onListGroupChange = jest.fn()

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        groups={[
          {
            id: 'group-1',
            family_id: 'fam-1',
            created_by: 'user-1',
            name: '개인',
            color: '#3b82f6',
            sort_order: 0,
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          },
        ]}
        onClose={onClose}
        onListGroupChange={onListGroupChange}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.selectOptions(await screen.findByLabelText('그룹'), 'group-1')

    expect(mockUpdateReminderListGroup).toHaveBeenCalledWith('list-1', 'user-1', 'group-1')
    await waitFor(() => {
      expect(onListGroupChange).toHaveBeenCalledWith('list-1', 'group-1')
    })
  })

  it('아이템 이름 수정 후 Enter를 누르면 아이템 바로 아래에 새 입력창을 연다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'item-2',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '달걀',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 1,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByText('우유'))
    const firstInput = screen.getByLabelText('아이템 이름 수정')
    await user.clear(firstInput)
    await user.type(firstInput, '두유')
    await user.keyboard('{Enter}')

    const inlineAddInput = await screen.findByTestId('inline-add-item-input')
    await waitFor(() => {
      expect(within(inlineAddInput).getByPlaceholderText('아이템 추가...')).toHaveFocus()
    })
    expect(screen.queryByLabelText('아이템 이름 수정')).not.toBeInTheDocument()
    expect(mockRenameReminderItem).toHaveBeenCalledWith('item-1', '두유')
  })

  it('마지막 아이템 이름 수정 후 Enter를 눌러도 아이템 바로 아래에 새 입력창을 연다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByText('우유'))
    const editInput = screen.getByLabelText('아이템 이름 수정')
    await user.clear(editInput)
    await user.type(editInput, '두유')
    await user.keyboard('{Enter}')

    const inlineAddInput = await screen.findByTestId('inline-add-item-input')
    await waitFor(() => {
      expect(within(inlineAddInput).getByPlaceholderText('아이템 추가...')).toHaveFocus()
    })
    expect(mockRenameReminderItem).toHaveBeenCalledWith('item-1', '두유')
  })

  it('인라인 입력창에서 추가한 아이템을 편집한 아이템 바로 아래에 저장한다', async () => {
    const user = userEvent.setup()
    let resolveFirstAdd: ((item: Awaited<ReturnType<typeof addReminderItem>>) => void) | null = null
    const firstAddPromise = new Promise<Awaited<ReturnType<typeof addReminderItem>>>((resolve) => {
      resolveFirstAdd = resolve
    })
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'item-2',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '달걀',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 1,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)
    const firstCreatedItem = {
      id: 'item-new',
      list_id: 'list-1',
      created_by: 'user-1',
      name: '버터',
      is_checked: false,
      checked_by: null,
      checked_at: null,
      sort_order: 1,
      created_at: '2026-01-01T00:00:01Z',
    } as Awaited<ReturnType<typeof addReminderItem>>
    mockAddReminderItem.mockReturnValueOnce(firstAddPromise)
    mockAddReminderItem.mockResolvedValueOnce({
      id: 'item-new-2',
      list_id: 'list-1',
      created_by: 'user-1',
      name: '치즈',
      is_checked: false,
      checked_by: null,
      checked_at: null,
      sort_order: 2,
      created_at: '2026-01-01T00:00:02Z',
    } as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByText('우유'))
    const editInput = screen.getByLabelText('아이템 이름 수정')
    await user.clear(editInput)
    await user.type(editInput, '두유')
    await user.keyboard('{Enter}')

    const inlineAddInput = await screen.findByTestId('inline-add-item-input')
    const focusedInput = within(inlineAddInput).getByPlaceholderText('아이템 추가...')
    await user.type(focusedInput, '버터')
    await user.keyboard('{Enter}')

    expect(mockAddReminderItem).toHaveBeenCalledWith('list-1', 'user-1', '버터', 'item-1')
    expect(screen.getByText('버터')).toBeInTheDocument()
    expect(within(screen.getByTestId('inline-add-item-input')).getByPlaceholderText('아이템 추가...')).toBe(focusedInput)
    expect(focusedInput).toHaveFocus()
    expect(focusedInput).not.toHaveAttribute('readonly')
    await act(async () => {
      resolveFirstAdd?.(firstCreatedItem)
      await firstAddPromise
    })
    await waitFor(() => {
      expect(within(screen.getByTestId('inline-add-item-input')).getByPlaceholderText('아이템 추가...')).toBe(focusedInput)
      expect(focusedInput).toHaveFocus()
    })
    expect(screen.getByText('버터').compareDocumentPosition(focusedInput) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await user.type(within(screen.getByTestId('inline-add-item-input')).getByPlaceholderText('아이템 추가...'), '치즈')
    await user.keyboard('{Enter}')

    expect(mockAddReminderItem).toHaveBeenNthCalledWith(2, 'list-1', 'user-1', '치즈', 'item-new')
    expect(mockReorderReminderItems).not.toHaveBeenCalled()
    expect(onPreviewItemsChange).toHaveBeenLastCalledWith(
      'list-1',
      expect.arrayContaining([
        expect.objectContaining({ id: 'item-1', sort_order: 0 }),
        expect.objectContaining({ id: 'item-new', name: '버터', sort_order: 1 }),
        expect.objectContaining({ id: 'item-new-2', name: '치즈', sort_order: 2 }),
        expect.objectContaining({ id: 'item-2', sort_order: 3 }),
      ])
    )
  })

  it('인라인 입력 기준 아이템을 삭제하면 인라인 입력창을 닫는다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'item-2',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '달걀',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 1,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByText('우유'))
    await user.keyboard('{Enter}')
    expect(await screen.findByTestId('inline-add-item-input')).toBeInTheDocument()

    await user.click(screen.getAllByLabelText('삭제')[0])
    await user.click(screen.getByLabelText('삭제 확인'))

    expect(mockDeleteReminderItemWithResult).toHaveBeenCalledWith('list-1', 'item-1')
    await waitFor(() => {
      expect(screen.queryByTestId('inline-add-item-input')).not.toBeInTheDocument()
    })
  })

  it('완료 아이템 삭제 확인 다이얼로그를 상세 화면 최상위 레이어에 렌더링한다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '완료된 항목',
        is_checked: true,
        checked_by: 'user-1',
        checked_at: '2026-01-01T00:00:00Z',
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByLabelText('삭제'))

    const dialog = screen.getByRole('dialog', { name: '아이템 삭제' })
    expect(dialog).toHaveClass('fixed', 'z-[60]')
    expect(screen.getByTestId('reminder-detail-shell')).toContainElement(dialog)
    expect(screen.getByText(/완료된 항목.*삭제할까요/)).toBeInTheDocument()

    await user.click(screen.getByLabelText('삭제 확인'))
    expect(mockDeleteReminderItemWithResult).toHaveBeenCalledWith('list-1', 'item-1')
  })

  it.each([true,false])('개별 삭제 응답 전/0행일 때 성공 알림이 없다 (%s)', async (matched) => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([{
      id: 'item-1', list_id: 'list-1', name: '우유', is_checked: false, sort_order: 0,
      created_by: 'user-1', checked_by: null, checked_at: null, created_at: '2026-01-01T00:00:00Z',
    }])
    let respond!: (matched: boolean) => void
    mockDeleteReminderItemWithResult.mockReturnValueOnce(new Promise(resolve => { respond = resolve }))
    render(<ReminderDetailView listId="list-1" user={mockUser} onClose={onClose} onPreviewItemsChange={onPreviewItemsChange} />)
    await user.click(await screen.findByLabelText('삭제'))
    const dialog = screen.getByRole('dialog', { name: '아이템 삭제' })
    expect(within(dialog).getByRole('button', { name: '취소' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(mockDeleteReminderItemWithResult).not.toHaveBeenCalled()
    await user.click(screen.getByLabelText('삭제'))
    await user.click(screen.getByLabelText('삭제 확인'))
    expect(screen.queryByText('항목을 삭제했어요')).not.toBeInTheDocument()
    await act(async () => { respond(matched) })
    if (matched) expect(screen.getByRole('status')).toHaveTextContent('항목을 삭제했어요')
    else expect(screen.queryByText('항목을 삭제했어요')).not.toBeInTheDocument()
    expect(mockDeleteReminderItemWithResult).toHaveBeenCalledTimes(1)
  })

  it('아이템 비우기 확인 후 현재 리마인더 아이템을 모두 삭제한다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'item-2',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '달걀',
        is_checked: true,
        checked_by: 'user-1',
        checked_at: '2026-01-01T00:00:00Z',
        sort_order: 1,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    const clearButton = await screen.findByLabelText('아이템 비우기')
    expect(clearButton).toHaveTextContent('비우기')

    await user.click(clearButton)

    expect(screen.getByRole('dialog', { name: '아이템 비우기' })).toBeInTheDocument()
    expect(screen.getByText('이 리마인더의 아이템 2개를 모두 삭제할까요?')).toBeInTheDocument()

    await user.click(screen.getByLabelText('아이템 비우기 확인'))

    expect(mockClearReminderItems).toHaveBeenCalledWith('list-1')
    await waitFor(() => {
      expect(screen.queryByText('우유')).not.toBeInTheDocument()
    })
    expect(screen.getByText('아직 아이템이 없어요')).toBeInTheDocument()
    expect(onPreviewItemsChange).toHaveBeenCalledWith('list-1', [])
    expect(mockBroadcast).toHaveBeenCalled()
  })

  it('아이템 비우기에 실패하면 이전 아이템을 복원한다', async () => {
    const user = userEvent.setup()
    mockClearReminderItems.mockRejectedValueOnce(new Error('clear failed'))
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByLabelText('아이템 비우기'))
    await user.click(screen.getByLabelText('아이템 비우기 확인'))

    await waitFor(() => {
      expect(screen.getByText('아이템을 비우지 못했어요')).toBeInTheDocument()
    })
    expect(screen.getByText('우유')).toBeInTheDocument()
  })

  it('인라인 입력 기준 아이템을 완료 처리하면 인라인 입력창을 닫는다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByText('우유'))
    await user.keyboard('{Enter}')
    expect(await screen.findByTestId('inline-add-item-input')).toBeInTheDocument()

    await user.click(screen.getByLabelText('체크'))

    expect(mockCheckReminderItem).toHaveBeenCalledWith('item-1', 'user-1', true)
    await waitFor(() => {
      expect(screen.queryByTestId('inline-add-item-input')).not.toBeInTheDocument()
    })
  })

  it('빈 인라인 입력창이 포커스를 잃으면 입력창을 닫는다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'item-2',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '달걀',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 1,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByText('우유'))
    await user.keyboard('{Enter}')
    expect(await screen.findByTestId('inline-add-item-input')).toBeInTheDocument()

    await user.click(screen.getByText('달걀'))

    await waitFor(() => {
      expect(screen.queryByTestId('inline-add-item-input')).not.toBeInTheDocument()
    })
  })

  it('floating 추가 버튼으로 목록 맨 아래에 입력창을 연다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByTestId('floating-add-item-button'))

    const bottomAddInput = await screen.findByTestId('bottom-add-item-input')
    expect(screen.queryByTestId('floating-add-item-button')).not.toBeInTheDocument()
    await waitFor(() => {
      expect(within(bottomAddInput).getByPlaceholderText('아이템 추가...')).toHaveFocus()
    })
  })

  it('floating 추가 입력창에서 저장하면 목록 마지막에 추가하고 입력창을 유지한다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)
    mockAddReminderItem.mockResolvedValueOnce({
      id: 'item-new',
      list_id: 'list-1',
      created_by: 'user-1',
      name: '버터',
      is_checked: false,
      checked_by: null,
      checked_at: null,
      sort_order: 1,
      created_at: '2026-01-01T00:00:01Z',
    } as never)
    mockAddReminderItem.mockResolvedValueOnce({
      id: 'item-new-2',
      list_id: 'list-1',
      created_by: 'user-1',
      name: '치즈',
      is_checked: false,
      checked_by: null,
      checked_at: null,
      sort_order: 2,
      created_at: '2026-01-01T00:00:02Z',
    } as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByTestId('floating-add-item-button'))
    const bottomAddInput = await screen.findByTestId('bottom-add-item-input')
    await user.type(within(bottomAddInput).getByPlaceholderText('아이템 추가...'), '버터')
    await user.keyboard('{Enter}')

    expect(mockAddReminderItem).toHaveBeenCalledWith('list-1', 'user-1', '버터', null)
    await waitFor(() => {
      expect(screen.getByTestId('bottom-add-item-input')).toBeInTheDocument()
      expect(within(screen.getByTestId('bottom-add-item-input')).getByPlaceholderText('아이템 추가...')).toHaveFocus()
    })
    await user.type(within(screen.getByTestId('bottom-add-item-input')).getByPlaceholderText('아이템 추가...'), '치즈')
    await user.keyboard('{Enter}')

    expect(mockAddReminderItem).toHaveBeenNthCalledWith(2, 'list-1', 'user-1', '치즈', null)
    expect(screen.queryByTestId('floating-add-item-button')).not.toBeInTheDocument()
    expect(onPreviewItemsChange).toHaveBeenLastCalledWith(
      'list-1',
      expect.arrayContaining([
        expect.objectContaining({ id: 'item-1', sort_order: 0 }),
        expect.objectContaining({ id: 'item-new', name: '버터', sort_order: 1 }),
        expect.objectContaining({ id: 'item-new-2', name: '치즈', sort_order: 2 }),
      ])
    )
  })

  it('floating 추가는 저장 응답 전에 낙관적 항목을 표시하고 입력값을 비운다', async () => {
    let resolveAdd: ((item: Awaited<ReturnType<typeof addReminderItem>>) => void) | null = null
    const addPromise = new Promise<Awaited<ReturnType<typeof addReminderItem>>>((resolve) => {
      resolveAdd = resolve
    })
    mockAddReminderItem.mockReturnValueOnce(addPromise)
    const user = userEvent.setup()

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByTestId('floating-add-item-button'))
    const input = within(await screen.findByTestId('bottom-add-item-input'))
      .getByPlaceholderText('아이템 추가...')
    await user.type(input, '버터')
    await user.keyboard('{Enter}')

    expect(screen.getByText('버터')).toBeInTheDocument()
    expect(input).toHaveValue('')
    expect(input).not.toHaveAttribute('readonly')
    expect(mockBroadcast).not.toHaveBeenCalled()
    const pendingCheck = screen.getByRole('button', { name: '체크' })
    expect(pendingCheck).toBeDisabled()
    await user.click(pendingCheck)
    expect(mockCheckReminderItem).not.toHaveBeenCalled()

    await user.click(screen.getByTestId('reminder-detail-scroll'))
    expect(screen.getByTestId('bottom-add-item-input')).toBeInTheDocument()

    await act(async () => {
      resolveAdd?.({
        id: 'item-new',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '버터',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:01Z',
      })
      await addPromise
    })

    expect(screen.getByText('버터')).toBeInTheDocument()
    expect(input).not.toHaveAttribute('readonly')
    expect(mockBroadcast).toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '체크' }))
    expect(mockCheckReminderItem).toHaveBeenCalledWith('item-new', 'user-1', true)
  })

  it('추가 실패 롤백은 저장 중 수신한 다른 항목을 보존하고 입력 원문을 복원한다', async () => {
    const existingItem = {
      id: 'item-1',
      list_id: 'list-1',
      created_by: 'user-1',
      name: '우유',
      is_checked: false,
      checked_by: null,
      checked_at: null,
      sort_order: 0,
      created_at: '2026-01-01T00:00:00Z',
    }
    const remoteItem = {
      ...existingItem,
      id: 'item-remote',
      name: '가족이 추가한 항목',
      sort_order: 1,
      created_at: '2026-01-01T00:00:01Z',
    }
    let rejectAdd: ((error: Error) => void) | null = null
    const addPromise = new Promise<Awaited<ReturnType<typeof addReminderItem>>>((_, reject) => {
      rejectAdd = reject
    })
    mockGetReminderItems.mockResolvedValueOnce([existingItem] as never)
    mockAddReminderItem.mockReturnValueOnce(addPromise)
    const user = userEvent.setup()

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByTestId('floating-add-item-button'))
    const input = within(await screen.findByTestId('bottom-add-item-input'))
      .getByPlaceholderText('아이템 추가...')
    await user.type(input, '버터')
    await user.keyboard('{Enter}')
    expect(screen.getByText('버터')).toBeInTheDocument()

    mockGetReminderItems.mockResolvedValueOnce([existingItem, remoteItem] as never)
    const refreshItems = mockUseRealtimeSync.mock.calls.find(
      ([channelName]) => channelName === 'list_items_list-1'
    )?.[1] as (() => void) | undefined
    act(() => refreshItems?.())
    expect(screen.queryByText('가족이 추가한 항목')).not.toBeInTheDocument()
    expect(screen.getByText('버터')).toBeInTheDocument()

    await act(async () => {
      rejectAdd?.(new Error('save failed'))
      await addPromise.catch(() => {})
    })

    expect(screen.queryByText('버터')).not.toBeInTheDocument()
    expect(screen.getByText('우유')).toBeInTheDocument()
    expect(screen.getByText('가족이 추가한 항목')).toBeInTheDocument()
    expect(input).toHaveValue('버터')
    expect(input).not.toHaveAttribute('readonly')
    expect(screen.getByText('아이템을 저장하지 못했어요')).toBeInTheDocument()
  })

  it('체크가 실패해도 그 사이에 갱신된 다른 항목을 보존한다', async () => {
    const item = {
      id: 'item-1', list_id: 'list-1', created_by: 'user-1',
      name: '우유', is_checked: false, checked_by: null, checked_at: null,
      sort_order: 0, created_at: '2026-01-01T00:00:00Z',
    }
    const updatedItems = [item, { ...item, id: 'item-2', name: '가족이 추가한 달걀', sort_order: 1 }]
    mockGetReminderItems.mockResolvedValueOnce([item]).mockResolvedValue(updatedItems)
    let rejectCheck!: (error: Error) => void
    mockCheckReminderItem.mockReturnValueOnce(new Promise((_, reject) => { rejectCheck = reject }))
    const user = userEvent.setup()

    render(<ReminderDetailView listId="list-1" user={mockUser} onClose={onClose} onPreviewItemsChange={onPreviewItemsChange} />)
    await user.click(await screen.findByRole('button', { name: '체크' }))
    expect(screen.getByRole('button', { name: '아이템 비우기' })).toBeDisabled()
    const refreshItems = mockUseRealtimeSync.mock.calls.find(([topic]) => topic === 'list_items_list-1')?.[1] as () => void
    await act(async () => { refreshItems() })
    expect(screen.queryByText('가족이 추가한 달걀')).not.toBeInTheDocument()

    await act(async () => { rejectCheck(new Error('check failed')) })
    expect(screen.getByText('체크 상태를 저장하지 못했어요')).toBeInTheDocument()
    expect(screen.getByText('가족이 추가한 달걀')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '체크 해제' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '아이템 비우기' })).toBeEnabled()
  })

  it('floating 추가 입력창 바깥 빈 공간을 누르면 연속 추가를 종료한다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByTestId('floating-add-item-button'))
    expect(await screen.findByTestId('bottom-add-item-input')).toBeInTheDocument()

    await user.click(screen.getByTestId('reminder-detail-shell'))

    await waitFor(() => {
      expect(screen.queryByTestId('bottom-add-item-input')).not.toBeInTheDocument()
    })
    expect(screen.getByTestId('floating-add-item-button')).toBeInTheDocument()
  })

  it('floating 추가 입력창에 작성 중인 값이 있으면 바깥 빈 공간을 눌러도 draft를 유지한다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByTestId('floating-add-item-button'))
    const bottomAddInput = await screen.findByTestId('bottom-add-item-input')
    const input = within(bottomAddInput).getByPlaceholderText('아이템 추가...')
    await user.type(input, '치즈')

    await user.click(screen.getByTestId('reminder-detail-shell'))

    expect(screen.getByTestId('bottom-add-item-input')).toBeInTheDocument()
    expect(within(screen.getByTestId('bottom-add-item-input')).getByPlaceholderText('아이템 추가...')).toHaveValue('치즈')
    expect(screen.queryByTestId('floating-add-item-button')).not.toBeInTheDocument()
  })

  it('인라인 추가 입력창에 작성 중인 값이 있으면 바깥 빈 공간을 눌러도 draft를 유지한다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByText('우유'))
    await user.keyboard('{Enter}')
    const inlineAddInput = await screen.findByTestId('inline-add-item-input')
    const input = within(inlineAddInput).getByPlaceholderText('아이템 추가...')
    await user.type(input, '치즈')

    await user.click(screen.getByTestId('reminder-detail-shell'))

    expect(screen.getByTestId('inline-add-item-input')).toBeInTheDocument()
    expect(within(screen.getByTestId('inline-add-item-input')).getByPlaceholderText('아이템 추가...')).toHaveValue('치즈')
  })

  it('작성 중인 추가 draft가 있어도 체크를 시작하면 추가 세션을 닫는다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByTestId('floating-add-item-button'))
    const bottomAddInput = await screen.findByTestId('bottom-add-item-input')
    await user.type(within(bottomAddInput).getByPlaceholderText('아이템 추가...'), '치즈')

    await user.click(screen.getByLabelText('체크'))

    expect(mockCheckReminderItem).toHaveBeenCalledWith('item-1', 'user-1', true)
    await waitFor(() => {
      expect(screen.queryByTestId('bottom-add-item-input')).not.toBeInTheDocument()
    })
  })

  it('작성 중인 추가 draft가 있어도 삭제를 시작하면 추가 세션을 닫고 삭제 확인을 표시한다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByTestId('floating-add-item-button'))
    const bottomAddInput = await screen.findByTestId('bottom-add-item-input')
    await user.type(within(bottomAddInput).getByPlaceholderText('아이템 추가...'), '치즈')

    await user.click(screen.getByLabelText('삭제'))

    expect(screen.queryByTestId('bottom-add-item-input')).not.toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: '아이템 삭제' })).toBeInTheDocument()
  })

  it('작성 중인 추가 draft가 있어도 편집을 시작하면 추가 세션을 닫는다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByTestId('floating-add-item-button'))
    const bottomAddInput = await screen.findByTestId('bottom-add-item-input')
    await user.type(within(bottomAddInput).getByPlaceholderText('아이템 추가...'), '치즈')

    await user.click(screen.getByText('우유'))

    expect(screen.queryByTestId('bottom-add-item-input')).not.toBeInTheDocument()
    expect(screen.getByLabelText('아이템 이름 수정')).toHaveValue('우유')
  })

  it('완료 아이템이 있어도 floating 추가 입력창은 완료 섹션 위에 열린다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'item-2',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '완료된 항목',
        is_checked: true,
        checked_by: 'user-1',
        checked_at: '2026-01-01T00:00:00Z',
        sort_order: 1,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByTestId('floating-add-item-button'))

    const scroll = screen.getByTestId('reminder-detail-scroll')
    const bottomAddInput = await screen.findByTestId('bottom-add-item-input')
    const completedHeading = screen.getByText('완료 (1)')

    expect(
      Array.from(scroll.children).indexOf(bottomAddInput)
    ).toBeLessThan(Array.from(scroll.children).indexOf(completedHeading.parentElement!))
  })

  it('수정 중에는 floating 추가 버튼을 숨긴다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    expect(await screen.findByTestId('floating-add-item-button')).toBeInTheDocument()
    await user.click(screen.getByText('우유'))

    expect(screen.queryByTestId('floating-add-item-button')).not.toBeInTheDocument()
  })

  it('이전 아이템 blur 저장이 늦게 완료되어도 새 편집 세션을 닫지 않는다', async () => {
    const user = userEvent.setup()
    let resolveRename: () => void = () => {}
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'item-2',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '달걀',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 1,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)
    mockRenameReminderItem.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveRename = resolve
        }) as never
    )

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByText('우유'))
    const firstInput = screen.getByLabelText('아이템 이름 수정')
    await user.clear(firstInput)
    await user.type(firstInput, '두유')
    await user.click(screen.getByText('달걀'))

    const secondInput = screen.getByLabelText('아이템 이름 수정')
    expect(secondInput).toHaveValue('달걀')

    await act(async () => {
      resolveRename()
    })

    await waitFor(() => {
      const currentInput = screen.getByLabelText('아이템 이름 수정')
      expect(currentInput).toHaveValue('달걀')
      expect(currentInput).toHaveFocus()
    })
  })

  it('이전 아이템 Enter 저장이 늦게 완료되어도 새 편집 세션을 닫지 않는다', async () => {
    const user = userEvent.setup()
    let resolveRename: () => void = () => {}
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'item-2',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '달걀',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 1,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)
    mockRenameReminderItem.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveRename = resolve
        }) as never
    )

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByText('우유'))
    const firstInput = screen.getByLabelText('아이템 이름 수정')
    await user.clear(firstInput)
    await user.type(firstInput, '두유')
    await user.keyboard('{Enter}')
    await user.click(screen.getByText('달걀'))

    expect(screen.getByLabelText('아이템 이름 수정')).toHaveValue('달걀')

    await act(async () => {
      resolveRename()
    })

    await waitFor(() => {
      const currentInput = screen.getByLabelText('아이템 이름 수정')
      expect(currentInput).toHaveValue('달걀')
      expect(currentInput).toHaveFocus()
    })
    expect(screen.queryByTestId('inline-add-item-input')).not.toBeInTheDocument()
  })

  it('아이템 이름 저장 실패 시 다음 입력으로 이동하지 않고 현재 편집을 유지한다', async () => {
    const user = userEvent.setup()
    mockGetReminderItems.mockResolvedValueOnce([
      {
        id: 'item-1',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '우유',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'item-2',
        list_id: 'list-1',
        created_by: 'user-1',
        name: '달걀',
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: 1,
        created_at: '2026-01-01T00:00:00Z',
      },
    ] as never)
    mockRenameReminderItem.mockRejectedValueOnce(new Error('rename failed'))

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    await user.click(await screen.findByText('우유'))
    const firstInput = screen.getByLabelText('아이템 이름 수정')
    await user.clear(firstInput)
    await user.type(firstInput, '두유')
    await user.keyboard('{Enter}')

    expect(await screen.findByText('아이템 이름을 저장하지 못했어요')).toBeInTheDocument()
    expect(screen.getByLabelText('아이템 이름 수정')).toHaveValue('두유')
    expect(screen.getByLabelText('아이템 이름 수정')).toHaveFocus()
  })

  it('리마인더 그룹 변경 실패 시 이전 그룹으로 되돌리고 에러를 표시한다', async () => {
    const user = userEvent.setup()
    const onListGroupChange = jest.fn()
    mockUpdateReminderListGroup.mockRejectedValueOnce(new Error('update failed'))

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        groups={[
          {
            id: 'group-1',
            family_id: 'fam-1',
            created_by: 'user-1',
            name: '개인',
            color: '#3b82f6',
            sort_order: 0,
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          },
        ]}
        onClose={onClose}
        onListGroupChange={onListGroupChange}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    const select = await screen.findByLabelText('그룹')
    await user.selectOptions(select, 'group-1')

    expect(await screen.findByText('그룹을 변경하지 못했어요')).toBeInTheDocument()
    expect(select).toHaveValue('')
    expect(onListGroupChange).toHaveBeenLastCalledWith('list-1', null)
  })

  it('가족 목록 refresh에서 접근할 수 없으면 not found 상태로 전환하고 preview를 비운다', async () => {
    const { rerender } = render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        listRefreshVersion={0}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    expect(await screen.findByText('이마트')).toBeInTheDocument()

    expect(mockUseRealtimeSync.mock.calls.map(([topic]) => topic)).not.toContain('family_lists_fam-1')

    mockGetReminderList.mockResolvedValueOnce(null)
    rerender(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        listRefreshVersion={1}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    expect(await screen.findByText('삭제되었거나 접근할 수 없는 리마인더예요.')).toBeInTheDocument()
    expect(onPreviewItemsChange).toHaveBeenLastCalledWith('list-1', [])
  })

  it('아이템이 많아도 목록만 스크롤되고 floating 추가 버튼은 화면 안에 유지된다', async () => {
    mockGetReminderItems.mockResolvedValueOnce(
      Array.from({ length: 40 }, (_, index) => ({
        id: `item-${index + 1}`,
        list_id: 'list-1',
        created_by: 'user-1',
        name: `아이템 ${index + 1}`,
        is_checked: false,
        checked_by: null,
        checked_at: null,
        sort_order: index,
        created_at: '2026-01-01T00:00:00Z',
      })) as never
    )

    render(
      <ReminderDetailView
        listId="list-1"
        user={mockUser}
        onClose={onClose}
        onPreviewItemsChange={onPreviewItemsChange}
      />
    )

    expect(await screen.findByText('아이템 40')).toBeInTheDocument()
    const overlay = screen.getByTestId('reminder-detail-overlay')
    expect(overlay).toHaveClass('overflow-hidden')
    expect(overlay).toHaveStyle({
      paddingTop: 'env(safe-area-inset-top, 0px)',
      paddingBottom: 'env(safe-area-inset-bottom, 0px)',
    })
    expect(screen.getByTestId('reminder-detail-shell')).toHaveClass('h-full', 'min-h-0', 'flex', 'flex-col')
    const scroll = screen.getByTestId('reminder-detail-scroll')
    expect(scroll).toHaveClass('flex-1', 'min-h-0', 'overflow-y-auto', 'pt-2')
    expect(scroll).toHaveStyle({ paddingBottom: '6rem' })

    expect(screen.queryByTestId('reminder-detail-footer')).not.toBeInTheDocument()
    expect(screen.getByTestId('floating-add-item-button')).toHaveClass('absolute')
    expect(screen.getByRole('button', { name: '목록으로 돌아가기' })).toHaveClass('h-11', 'w-11')
  })
  it('완료된 행에서 추가해도 후속 초안과 같은 입력창을 유지하고, 실패한 항목만 같은 위치에 재시도한다', async () => {
    const user = userEvent.setup()
    const checkedItem = {
      id: 'item-done', list_id: 'list-1', created_by: 'user-1', name: '달걀',
      is_checked: true, checked_by: 'user-1', checked_at: '2026-01-01T00:00:00Z',
      sort_order: 0, created_at: '2026-01-01T00:00:00Z',
    }
    const createdItem = { ...checkedItem, id: 'item-new', name: '버터', sort_order: 1, is_checked: false, checked_at: null, checked_by: null }
    let reject!: (error: Error) => void
    const firstSave = new Promise<never>((_, fail) => { reject = fail })
    mockGetReminderItems.mockResolvedValueOnce([checkedItem])
    mockAddReminderItem.mockReturnValueOnce(firstSave).mockResolvedValueOnce(createdItem).mockResolvedValueOnce({ ...createdItem, id: 'item-next', name: '치즈' })

    render(<ReminderDetailView listId="list-1" user={mockUser} onClose={onClose} onPreviewItemsChange={onPreviewItemsChange} />)
    await user.click(await screen.findByText('달걀'))
    await user.keyboard('{Enter}')
    const input = within(await screen.findByTestId('inline-add-item-input')).getByPlaceholderText('아이템 추가...')
    await user.type(input, '버터{Enter}')
    expect(input).toHaveFocus()
    expect(input).toHaveValue('')
    await user.keyboard('치즈{Enter}')
    expect(input).toHaveValue('치즈')
    expect(mockAddReminderItem).toHaveBeenCalledTimes(1)

    await act(async () => { reject(new Error('fixture save failed')) })
    expect(screen.getByPlaceholderText('아이템 추가...')).toBe(input)
    expect(input).toHaveValue('치즈')
    expect(input).toHaveFocus()
    await user.click(screen.getByRole('button', { name: '버터 다시 시도' }))
    expect(mockAddReminderItem).toHaveBeenNthCalledWith(2, 'list-1', 'user-1', '버터', 'item-done')
    expect(input).toHaveValue('치즈')
    await user.click(input)
    await user.keyboard('{Enter}')
    expect(mockAddReminderItem).toHaveBeenNthCalledWith(3, 'list-1', 'user-1', '치즈', 'item-new')
  })
})

describe('저장과 가족 기기의 실시간 갱신', () => {
  const milk = {
    id: 'milk', list_id: 'list-1', created_by: 'tester',
    name: 'Milk', is_checked: false, checked_by: null, checked_at: null,
    sort_order: 0, created_at: '2026-01-01T00:00:00Z',
  }
  const renderDetail = (onPreviewItemsChange = jest.fn(), onItemsSettledAfterClose = jest.fn()) =>
    render(<ReminderDetailView listId="list-1" user={{ id: 'tester' } as User}
      onClose={jest.fn()} onPreviewItemsChange={onPreviewItemsChange}
      onItemsSettledAfterClose={onItemsSettledAfterClose} />)
  const refresh = () => {
    const callback = mockUseRealtimeSync.mock.calls.find(([topic]) => topic === 'list_items_list-1')?.[1] as () => void
    callback()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockGetReminderList.mockResolvedValue({
      id: 'list-1', family_id: 'fam-1', name: 'Groceries', reminder_group_id: null, type: 'strikethrough',
    } as never)
    mockGetReminderItems.mockResolvedValue([milk])
  })

  it('keeps saved row drag controls in place while a new row saves', async () => {
    mockAddReminderItem.mockReturnValueOnce(new Promise(() => {}))
    const user = userEvent.setup()
    renderDetail()
    const savedRow = (await screen.findByText('Milk')).parentElement!
    expect(within(savedRow).getByLabelText('드래그 핸들')).toBeInTheDocument()
    await user.click(screen.getByTestId('floating-add-item-button'))
    await user.type(screen.getByPlaceholderText('아이템 추가...'), 'Butter{Enter}')
    expect(screen.getByText('Butter')).toBeInTheDocument()
    expect(within(savedRow).getByLabelText('드래그 핸들')).toBeDisabled()
  })

  it('does not lose a family member update whose read returns after a local add acknowledgement', async () => {
    const butter = { ...milk, id: 'butter', name: 'Butter', sort_order: 1 }
    const renamed = { ...milk, name: 'Oat milk' }
    let finishAdd!: (item: typeof milk) => void
    let finishRead!: (items: Array<typeof milk>) => void
    mockAddReminderItem.mockReturnValueOnce(new Promise(resolve => { finishAdd = resolve }))
    const user = userEvent.setup()
    renderDetail()
    await user.click(await screen.findByTestId('floating-add-item-button'))
    await user.type(screen.getByPlaceholderText('아이템 추가...'), 'Butter{Enter}')
    mockGetReminderItems.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve }))
    act(refresh)
    await act(async () => { finishAdd(butter) })
    await act(async () => { finishRead([renamed, butter]) })
    expect(screen.queryByText('Oat milk')).toBeInTheDocument()
    expect(screen.getAllByText('Butter')).toHaveLength(1)
  })

  it('applies the successful peer refresh even if a later request failed', async () => {
    renderDetail()
    await screen.findByText('Milk')
    let finishEarlierRead!: (items: Array<typeof milk>) => void
    mockGetReminderItems
      .mockReturnValueOnce(new Promise(resolve => { finishEarlierRead = resolve }))
      .mockRejectedValueOnce(new Error('offline'))
    act(refresh)
    await act(async () => { refresh() })
    await act(async () => { finishEarlierRead([{ ...milk, name: 'Oat milk' }]) })
    expect(screen.getByText('Oat milk')).toBeInTheDocument()
  })

  it('restores the checkbox when both its save and the overlapping reads fail', async () => {
    let rejectCheck!: (error: Error) => void
    mockCheckReminderItem.mockReturnValueOnce(new Promise((_, reject) => { rejectCheck = reject }))
    const user = userEvent.setup()
    renderDetail()
    await user.click(await screen.findByRole('button', { name: '체크' }))
    expect(screen.getByRole('button', { name: '체크 해제' })).toBeInTheDocument()
    mockGetReminderItems.mockRejectedValue(new Error('offline'))
    await act(async () => { refresh() })
    await act(async () => { rejectCheck(new Error('offline')) })
    expect(screen.getByText('체크 상태를 저장하지 못했어요')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '체크' })).toBeInTheDocument()
  })

  it('keeps the last saved card preview when a pending check fails after closing', async () => {
    let rejectCheck!: (error: Error) => void
    mockCheckReminderItem.mockReturnValueOnce(new Promise((_, reject) => { rejectCheck = reject }))
    const onPreview = jest.fn()
    const onSettledAfterClose = jest.fn()
    const user = userEvent.setup()
    const { unmount } = renderDetail(onPreview, onSettledAfterClose)

    await user.click(await screen.findByRole('button', { name: '체크' }))
    expect(screen.getByRole('button', { name: '체크 해제' })).toBeInTheDocument()
    expect(onPreview).toHaveBeenLastCalledWith('list-1', [milk])

    unmount()
    await act(async () => { rejectCheck(new Error('offline')) })
    expect(onSettledAfterClose).toHaveBeenCalledWith('list-1')
    expect(onPreview).toHaveBeenLastCalledWith('list-1', [milk])
  })
})

it('shows a newly saved item once even when read beats write acknowledgement', async () => {
  jest.clearAllMocks()
  mockGetReminderList.mockResolvedValue({
    id: 'list-1', family_id: 'fam-1', name: 'Groceries', reminder_group_id: null, type: 'strikethrough',
  } as never)
  mockGetReminderItems.mockResolvedValue([])
  let finishAdd!: (item: Awaited<ReturnType<typeof addReminderItem>>) => void
  mockAddReminderItem.mockReturnValueOnce(new Promise(resolve => { finishAdd = resolve }))
  const user = userEvent.setup()
  render(<ReminderDetailView listId="list-1" user={{ id: 'tester' } as User}
    onClose={jest.fn()} onPreviewItemsChange={jest.fn()} />)
  await user.click(await screen.findByTestId('floating-add-item-button'))
  await user.type(screen.getByPlaceholderText('아이템 추가...'), 'Butter{Enter}')
  const butter = {
    id: 'butter', list_id: 'list-1', created_by: 'tester', name: 'Butter', is_checked: false,
    checked_by: null, checked_at: null, sort_order: 0, created_at: '2026-01-01T00:00:00Z',
  }
  mockGetReminderItems.mockResolvedValueOnce([butter])
  const callback = mockUseRealtimeSync.mock.calls.find(([topic]) => topic === 'list_items_list-1')?.[1] as () => void
  await act(async () => { callback() })
  const countWhileWaiting = screen.getAllByText('Butter').length
  await act(async () => { finishAdd(butter) })
  expect(screen.getAllByText('Butter')).toHaveLength(1)
  expect(countWhileWaiting).toBe(1)
})

it('hands the active detail read over to the tab when closing', async () => {
  jest.clearAllMocks()
  mockGetReminderList.mockResolvedValue({
    id: 'list-1', family_id: 'fam-1', name: 'Groceries', reminder_group_id: null, type: 'strikethrough',
  } as never)
  mockGetReminderItems.mockResolvedValue([])
  const handOff = jest.fn()
  const view = render(<ReminderDetailView listId="list-1" user={{ id: 'tester' } as User}
    onClose={jest.fn()} onPreviewItemsChange={jest.fn()}
    nextPreviewReadOrder={() => 7} onItemsSettledAfterClose={handOff} />)
  await screen.findByText('Groceries')
  type Item = Awaited<ReturnType<typeof addReminderItem>>
  let finishRead!: (items: Item[]) => void
  const read = new Promise<Item[]>(resolve => { finishRead = resolve })
  mockGetReminderItems.mockReturnValueOnce(read)
  const callback = mockUseRealtimeSync.mock.calls.find(([topic]) => topic === 'list_items_list-1')?.[1] as () => void
  act(() => { callback() })
  view.unmount()
  const peerItem = {
    id: 'pear', list_id: 'list-1', name: 'Pear', created_by: 'peer', is_checked: false,
    checked_by: null, checked_at: null, sort_order: 0, created_at: '2026-01-01T00:00:00Z',
  }
  await act(async () => { finishRead([peerItem]) })
  expect(handOff).toHaveBeenCalledWith('list-1', { items: read, order: 7 })

})
