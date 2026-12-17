import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ReminderGroupListSheet } from '@/components/reminders/ReminderGroupListSheet'
import type { ReminderGroup, ReminderGroupMember, ReminderGroupListSummary } from '@/lib/reminder-lists'
import type { FamilyMember } from '@/lib/calendar'

const mockGetReminderGroupMembers = jest.fn()
const mockGetReminderGroupMembersForGroups = jest.fn()

jest.mock('@/lib/reminder-lists', () => ({
  getReminderGroupMembers: (...args: unknown[]) => mockGetReminderGroupMembers(...args),
  getReminderGroupMembersForGroups: (...args: unknown[]) => mockGetReminderGroupMembersForGroups(...args),
  REMINDER_GROUP_COLORS: ['#3b82f6', '#22c55e'],
  REMINDER_GROUP_COLOR_NAMES: {
    '#3b82f6': '파란색',
    '#22c55e': '초록색',
  },
}))

const groups: ReminderGroup[] = [
  {
    id: 'group-1',
    family_id: 'fam-1',
    created_by: 'user-1',
    name: '집',
    color: '#3b82f6',
    sort_order: 0,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
]

const familyMembers: FamilyMember[] = [
  {
    id: 'member-1',
    family_id: 'fam-1',
    user_id: 'user-1',
    display_name: '나',
    role: 'admin',
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'member-2',
    family_id: 'fam-1',
    user_id: 'user-2',
    display_name: '엄마',
    role: 'member',
    created_at: '2026-01-01T00:00:00Z',
  },
]

const groupMembers: ReminderGroupMember[] = [
  {
    reminder_group_id: 'group-1',
    user_id: 'user-1',
    role: 'owner',
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    reminder_group_id: 'group-1',
    user_id: 'user-2',
    role: 'member',
    created_at: '2026-01-01T00:00:00Z',
  },
]

const defaultProps = {
  groups,
  familyMembers,
  currentUserId: 'user-1',
  listRefreshVersion: 0,
  onReadGroupLists: jest.fn(),
  onViewGroupLists: jest.fn(),
  onClose: jest.fn(),
  onCreate: jest.fn().mockResolvedValue(undefined),
  onSave: jest.fn().mockResolvedValue({ status: 'success' }),
  onDelete: jest.fn(),
}

describe('ReminderGroupListSheet', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockGetReminderGroupMembers.mockReset().mockResolvedValue(groupMembers)
    mockGetReminderGroupMembersForGroups.mockResolvedValue(groupMembers)
    defaultProps.onCreate.mockResolvedValue(undefined)
    defaultProps.onSave.mockReset().mockResolvedValue({ status: 'success' })
    defaultProps.onReadGroupLists.mockReset().mockResolvedValue([])
    defaultProps.onDelete.mockReset().mockResolvedValue('deleted')
  })

  it('그룹 목록을 렌더링한다', async () => {
    render(<ReminderGroupListSheet {...defaultProps} />)

    expect(screen.getByText('리마인더 그룹')).toBeInTheDocument()
    expect(screen.getByText('집')).toBeInTheDocument()
    expect(await screen.findByText('엄')).toBeInTheDocument()
  })

  it('새로운 그룹 만들기에서 그룹을 생성한다', async () => {
    const user = userEvent.setup()
    render(<ReminderGroupListSheet {...defaultProps} />)

    await user.click(screen.getByText('새로운 그룹 만들기'))
    await user.type(screen.getByPlaceholderText('그룹 이름'), '회사')
    await user.click(screen.getByRole('button', { name: '저장' }))

    await waitFor(() => {
      expect(defaultProps.onCreate).toHaveBeenCalledWith('회사', '#22c55e', ['user-2'])
    })
  })

  it('새 그룹에서 멤버가 늦게 로드되면 기본 선택을 가족 전체로 갱신한다', async () => {
    const user = userEvent.setup()
    const { rerender } = render(
      <ReminderGroupListSheet
        {...defaultProps}
        groups={[]}
        familyMembers={[]}
      />
    )

    await user.click(screen.getByText('새로운 그룹 만들기'))

    rerender(
      <ReminderGroupListSheet
        {...defaultProps}
        groups={[]}
        familyMembers={familyMembers}
      />
    )

    await user.type(screen.getByPlaceholderText('그룹 이름'), '회사')
    await user.click(screen.getByRole('button', { name: '저장' }))

    await waitFor(() => {
      expect(defaultProps.onCreate).toHaveBeenCalledWith('회사', '#22c55e', ['user-2'])
    })
  })

  it('새 그룹에서 사용자가 멤버 선택을 바꾼 뒤에는 기본 선택을 덮어쓰지 않는다', async () => {
    const user = userEvent.setup()
    const { rerender } = render(
      <ReminderGroupListSheet
        {...defaultProps}
        groups={[]}
        familyMembers={familyMembers}
      />
    )

    await user.click(screen.getByText('새로운 그룹 만들기'))
    await user.click(screen.getByRole('checkbox', { name: '엄마' }))

    rerender(
      <ReminderGroupListSheet
        {...defaultProps}
        groups={[]}
        familyMembers={familyMembers}
      />
    )

    await user.type(screen.getByPlaceholderText('그룹 이름'), '회사')
    await user.click(screen.getByRole('button', { name: '저장' }))

    await waitFor(() => {
      expect(defaultProps.onCreate).toHaveBeenCalledWith('회사', '#22c55e', [])
    })
  })

  it('이름만 저장하면 다른 기기에서 변경된 멤버의 이전 스냅샷을 전송하지 않는다', async () => {
    const user = userEvent.setup()
    render(<ReminderGroupListSheet {...defaultProps} />)

    await user.click(screen.getByText('집'))
    const input = await screen.findByDisplayValue('집')
    await user.clear(input)
    await user.type(input, '개인')
    mockGetReminderGroupMembers.mockResolvedValueOnce(groupMembers.slice(0, 1))
    await user.click(screen.getByRole('button', { name: '저장' }))

    await waitFor(() => {
      expect(defaultProps.onSave).toHaveBeenCalledWith('group-1', '개인', '#3b82f6', null)
      expect(mockGetReminderGroupMembers).toHaveBeenCalledTimes(1)
    })
  })

  it('실제 멤버 선택이 바뀌면 최신 멤버 확인 후에만 교체한다', async () => {
    const user = userEvent.setup()
    render(<ReminderGroupListSheet {...defaultProps} />)
    await user.click(screen.getByText('집'))
    const member = await screen.findByRole('checkbox', { name: '엄마' })
    expect(member).toBeChecked()
    await user.click(member)
    await user.click(screen.getByRole('button', { name: '저장' }))
    expect(mockGetReminderGroupMembers).toHaveBeenCalledTimes(2)
    expect(defaultProps.onSave).toHaveBeenCalledWith('group-1', '집', '#3b82f6', [])
  })

  it('저장 전 다른 기기에서 멤버가 바뀌었으면 덮어쓰지 않고 이름 초안을 유지한다', async () => {
    const user = userEvent.setup()
    const other = { id: 'member-3', user_id: 'user-3', family_id: 'fam-1', display_name: '테스트 멤버',
      role: 'member', created_at: '2026-01-01T00:00:00Z' }
    const remote = { ...groupMembers[1], user_id: 'user-3' }
    render(<ReminderGroupListSheet {...defaultProps} familyMembers={[...familyMembers, other]} />)
    await user.click(screen.getByText('집'))
    await user.click(await screen.findByRole('checkbox', { name: '엄마' }))
    const input = screen.getByDisplayValue('집')
    await user.clear(input)
    await user.type(input, '남겨야 할 초안')
    mockGetReminderGroupMembers.mockResolvedValueOnce([...groupMembers, remote])
    await user.click(screen.getByRole('button', { name: '저장' }))
    await screen.findByText('저장에 실패했습니다. 다시 시도해주세요.')
    expect(defaultProps.onSave).not.toHaveBeenCalled()
    expect(screen.getByRole('checkbox', { name: '테스트 멤버' })).toBeChecked()
    expect(input).toHaveValue('남겨야 할 초안')
  })

  it.each(['save', 'delete'])('이전 상세의 늦은 %s 완료가 다음 그룹의 입력을 지우지 않는다', async (operation) => {
    const user = userEvent.setup()
    const another = { ...groups[0], id: 'group-2', name: '다른 집' }
    let settle!: (result?: unknown) => void
    const pending = new Promise(resolve => { settle = resolve })
    if (operation === 'save') defaultProps.onSave.mockReturnValueOnce(pending)
    else defaultProps.onDelete.mockReturnValueOnce(pending)
    const { rerender } = render(<ReminderGroupListSheet {...defaultProps} groups={[...groups, another]} />)
    await user.click(await screen.findByRole('button', { name: /^집.*목록 0개/ }))
    if (operation === 'save') {
      await user.click(screen.getByRole('button', { name: '저장' }))
    } else {
      await user.click(screen.getByRole('button', { name: '그룹 삭제' }))
      await user.click(screen.getByRole('button', { name: '삭제 확인' }))
    }
    expect(screen.getByRole('button', { name: '뒤로' })).toBeDisabled()
    expect(screen.getByDisplayValue('집')).toBeDisabled()
    // A scope refresh may still remove the detail while the request is in flight.
    rerender(<ReminderGroupListSheet {...defaultProps} groups={[another]} listRefreshVersion={1} />)
    await user.click(await screen.findByRole('button', { name: /다른 집.*목록 0개/ }))
    await user.type(screen.getByDisplayValue('다른 집'), ' 초안')
    await act(async () => { settle(operation === 'delete' ? 'deleted' : undefined) })
    expect(screen.getByDisplayValue('다른 집 초안')).toBeInTheDocument()
  })

  it('빈 그룹은 재조회와 명시적 확인 뒤 삭제한다', async () => {
    const user = userEvent.setup()
    render(<ReminderGroupListSheet {...defaultProps} />)
    await user.click(await screen.findByRole('button', { name: /집.*목록 0개/ }))
    await user.click(screen.getByRole('button', { name: '그룹 삭제' }))
    expect(screen.getByText('‘집’ 그룹을 삭제할까요?')).toBeInTheDocument()
    expect(defaultProps.onDelete).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '삭제 확인' }))
    await waitFor(() => expect(defaultProps.onDelete).toHaveBeenCalledWith('group-1'))
    expect(defaultProps.onReadGroupLists).toHaveBeenCalledTimes(2)
  })

  const groupList = { id: 'list-1', reminder_group_id: 'group-1', name: '장보기' }
  const otherList = { id: 'list-2', reminder_group_id: 'never-visible', name: '다른 그룹 내용' }

  it('보이는 그룹의 목록만 표시하고 해당 그룹의 필터를 요청한다', async () => {
    defaultProps.onReadGroupLists.mockResolvedValue([groupList, otherList])
    const user = userEvent.setup()
    render(<ReminderGroupListSheet {...defaultProps} />)
    await user.click(await screen.findByRole('button', { name: /집.*목록 1개/ }))
    expect(screen.getByText('목록이 남아 있어 삭제할 수 없어요')).toBeInTheDocument()
    expect(screen.getByText('목록 1개 · 장보기')).toBeInTheDocument()
    expect(screen.queryByText(/다른 그룹 내용/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '그룹 삭제' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '이 그룹의 목록 보기' }))
    expect(defaultProps.onViewGroupLists).toHaveBeenCalledWith('group-1')
    expect(defaultProps.onDelete).not.toHaveBeenCalled()
  })

  it('일반 그룹 멤버에게는 삭제 버튼을 표시하지 않는다', async () => {
    const user = userEvent.setup()
    render(<ReminderGroupListSheet {...defaultProps} currentUserId="user-2" />)
    await user.click(await screen.findByRole('button', { name: /집.*목록 0개/ }))
    await screen.findByRole('checkbox')
    expect(screen.queryByRole('button', { name: '그룹 삭제' })).not.toBeInTheDocument()
  })

  it('삭제 직전 목록이 발견되면 삭제 요청을 보내지 않는다', async () => {
    defaultProps.onReadGroupLists.mockResolvedValueOnce([]).mockResolvedValueOnce([groupList])
    const user = userEvent.setup()
    render(<ReminderGroupListSheet {...defaultProps} />)
    await user.click(await screen.findByRole('button', { name: /집.*목록 0개/ }))
    await user.click(screen.getByRole('button', { name: '그룹 삭제' }))
    await user.click(screen.getByRole('button', { name: '삭제 확인' }))
    expect(await screen.findByText('목록 1개 · 장보기')).toBeInTheDocument()
    expect(defaultProps.onDelete).not.toHaveBeenCalled()
  })

  it.each(['in-use', 'unavailable'])('실제 삭제가 실패하면 내용을 추정하지 않고 상세를 유지한다 (%s)', async (status) => {
    defaultProps.onDelete.mockResolvedValue(status)
    const user = userEvent.setup()
    render(<ReminderGroupListSheet {...defaultProps} />)
    await user.click(await screen.findByRole('button', { name: /집.*목록 0개/ }))
    await user.click(screen.getByRole('button', { name: '그룹 삭제' }))
    await user.click(screen.getByRole('button', { name: '삭제 확인' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('그룹 상태를 다시 확인해 주세요')
    expect(screen.queryByText('목록이 남아 있어 삭제할 수 없어요')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '집' })).toBeInTheDocument()
  })

  it('재조회 때 이전 제목을 숨기고 늦은 조회 응답을 사용하지 않는다', async () => {
    let finish!: (lists: ReminderGroupListSummary[]) => void
    const pending = new Promise<ReminderGroupListSummary[]>((resolve) => { finish = resolve })
    defaultProps.onReadGroupLists
      .mockResolvedValueOnce([groupList])
      .mockReturnValueOnce(pending)
      .mockRejectedValueOnce(new Error('read failed'))
    const user = userEvent.setup()
    const { rerender } = render(<ReminderGroupListSheet {...defaultProps} />)
    await user.click(await screen.findByRole('button', { name: /집.*목록 1개/ }))
    expect(screen.getByText('목록 1개 · 장보기')).toBeInTheDocument()
    rerender(<ReminderGroupListSheet {...defaultProps} listRefreshVersion={1} />)
    expect(screen.queryByText(/장보기/)).not.toBeInTheDocument()
    rerender(<ReminderGroupListSheet {...defaultProps} listRefreshVersion={2} />)
    await screen.findByText('목록 수를 확인하지 못했어요. 다시 확인')
    await act(async () => { finish([groupList]) })
    expect(screen.queryByText(/장보기|목록 0개/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '그룹 삭제' })).not.toBeInTheDocument()
  })
})
