import {
  getReminderGroups,
  createReminderGroup,
  updateReminderGroup,
  deleteReminderGroup,
  getReminderGroupListSummaries,
  getReminderGroupMembers,
  getReminderGroupMembersForGroups,
  createReminderList,
  deleteReminderList,
  getReminderList,
  getReminderListsWithPreviews,
  getReminderItems,
  addReminderItem,
  checkReminderItem,
  deleteReminderItem,
  deleteReminderItemWithResult,
  clearReminderItems,
  renameReminderList,
  updateReminderListGroup,
  renameReminderItem,
  reorderReminderLists,
  reorderReminderItems,
} from '@/lib/reminder-lists'

// Supabase 체이닝 쿼리 빌더 목업 팩토리
function makeChain(result: { data: unknown; error: unknown; status?: number }) {
  const p = Promise.resolve(result)
  const chain: Record<string, unknown> = {}
  ;['select', 'insert', 'update', 'delete', 'eq', 'neq', 'in', 'ilike', 'order', 'not', 'range'].forEach((m) => {
    chain[m] = jest.fn().mockReturnValue(chain)
  })
  chain.single = jest.fn().mockReturnValue(p)
  chain.maybeSingle = jest.fn().mockReturnValue(p)
  ;(chain as { then: unknown }).then = p.then.bind(p)
  ;(chain as { catch: unknown }).catch = p.catch.bind(p)
  ;(chain as { finally: unknown }).finally = p.finally.bind(p)
  return chain
}

const mockFrom = jest.fn()
const mockRpc = jest.fn()

jest.mock('@/lib/supabase', () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}))

beforeEach(() => {
  jest.clearAllMocks()
  mockFrom.mockImplementation(() => makeChain({ data: null, error: null }))
  mockRpc.mockResolvedValue({ data: null, error: null })
})

describe('getReminderGroups', () => {
  it('정렬된 리마인더 그룹을 반환한다', async () => {
    const mockData = [{ id: 'group-1', name: '집', sort_order: 0 }]
    mockFrom.mockReturnValue(makeChain({ data: mockData, error: null }))
    const result = await getReminderGroups('fam-1')
    expect(result).toEqual(mockData)
    expect(mockFrom).toHaveBeenCalledWith('reminder_groups')
  })

  it('data가 null이면 빈 배열을 반환한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: null }))
    const result = await getReminderGroups('fam-1')
    expect(result).toEqual([])
  })

  it('error가 있으면 throw한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'group fetch error' } }))
    await expect(getReminderGroups('fam-1')).rejects.toEqual({ message: 'group fetch error' })
  })
})

describe('createReminderGroup', () => {
  it('그룹과 멤버를 원자적으로 생성한다', async () => {
    const mockGroup = { id: 'group-1', name: '집', color: '#3b82f6' }
    mockRpc.mockResolvedValueOnce({ data: mockGroup, error: null })

    const result = await createReminderGroup(
      'fam-1',
      'user-1',
      '집',
      '#3b82f6',
      ['user-1', 'user-2']
    )

    expect(result).toEqual(mockGroup)
    expect(mockRpc).toHaveBeenCalledWith('create_reminder_group_with_members_authorized', {
      p_actor_user_id: 'user-1',
      p_family_id: 'fam-1',
      p_name: '집',
      p_color: '#3b82f6',
      p_member_user_ids: ['user-1', 'user-2'],
    })
  })

  it('RPC 실패 시 throw한다', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'owner error' } })

    await expect(createReminderGroup('fam-1', 'user-1', '집', '#3b82f6')).rejects.toEqual({
      message: 'owner error',
    })
  })
})

describe('updateReminderGroup', () => {
  it('그룹 정보와 멤버를 원자적으로 수정한다', async () => {
    await expect(
      updateReminderGroup('group-1', 'user-1', { name: '회사', color: '#22c55e' }, ['user-2'])
    ).resolves.toBeUndefined()
    expect(mockRpc).toHaveBeenCalledWith('update_reminder_group_with_members_authorized', {
      p_actor_user_id: 'user-1',
      p_reminder_group_id: 'group-1',
      p_name: '회사',
      p_color: '#22c55e',
      p_member_user_ids: ['user-2'],
    })
  })
})

describe('getReminderGroupListSummaries', () => {
  it('현재 가족의 그룹 연결 목록만 집계용으로 모두 페이지 조회한다', async () => {
    const fixture = Array.from({ length: 501 }, (_, i) => ({
      id: `list-${i}`, name: `목록 ${i}`, reminder_group_id: 'group-1',
    }))
    const first = makeChain({ data: fixture.slice(0, 500), error: null })
    const last = makeChain({ data: fixture.slice(500), error: null })
    mockFrom.mockReturnValueOnce(first).mockReturnValueOnce(last)
    await expect(getReminderGroupListSummaries('fam-1')).resolves.toEqual(fixture)
    expect(first.select).toHaveBeenCalledWith('id, name, reminder_group_id')
    expect(first.eq).toHaveBeenCalledWith('family_id', 'fam-1')
    expect(first.not).toHaveBeenCalledWith('reminder_group_id', 'is', null)
    expect(first.range).toHaveBeenCalledWith(0, 499)
    expect(last.range).toHaveBeenCalledWith(500, 999)
  })

  it('조회 실패를 0개로 취급하지 않는다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'read failed' } }))
    await expect(getReminderGroupListSummaries('fam-1')).rejects.toEqual({ message: 'read failed' })
  })
})

describe('deleteReminderGroup', () => {
  it('현재 가족과 그룹을 지정해 반환된 삭제 행을 확인한다', async () => {
    const chain = makeChain({ data: { id: 'group-1' }, error: null })
    mockFrom.mockReturnValue(chain)
    await expect(deleteReminderGroup('fam-1', 'group-1')).resolves.toBe('deleted')
    expect(chain.eq).toHaveBeenCalledWith('family_id', 'fam-1')
    expect(chain.eq).toHaveBeenCalledWith('id', 'group-1')
    expect(chain.select).toHaveBeenCalledWith('id')
  })

  it('RLS로 삭제된 행이 없으면 성공이 아니다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: null }))
    await expect(deleteReminderGroup('fam-1', 'group-1')).resolves.toBe('unavailable')
  })

  it('리마인더 그룹 외래 키만 목록 충돌로 해석한다', async () => {
    const conflict = { code: '23503', message: 'violates reminder_lists_reminder_group_family_fkey' }
    const legacyConflict = { code: '23503', message: 'violates shopping_lists_reminder_group_family_fkey' }
    const unrelated = { code: '23503', message: 'different relation' }
    mockFrom
      .mockReturnValueOnce(makeChain({ data: null, error: conflict }))
      .mockReturnValueOnce(makeChain({ data: null, error: legacyConflict }))
      .mockReturnValueOnce(makeChain({ data: null, error: unrelated }))
    await expect(deleteReminderGroup('fam-1', 'group-1')).resolves.toBe('in-use')
    await expect(deleteReminderGroup('fam-1', 'group-1')).resolves.toBe('in-use')
    await expect(deleteReminderGroup('fam-1', 'group-1')).rejects.toEqual(unrelated)
  })
})

describe('getReminderGroupMembers', () => {
  it('리마인더 그룹 멤버를 반환한다', async () => {
    const mockData = [{ reminder_group_id: 'group-1', user_id: 'user-1', role: 'owner' }]
    mockFrom.mockReturnValue(makeChain({ data: mockData, error: null }))
    const result = await getReminderGroupMembers('group-1')
    expect(result).toEqual(mockData)
    expect(mockFrom).toHaveBeenCalledWith('reminder_group_members')
  })
})

describe('getReminderGroupMembersForGroups', () => {
  it('그룹 id가 없으면 조회하지 않고 빈 배열을 반환한다', async () => {
    const result = await getReminderGroupMembersForGroups([])
    expect(result).toEqual([])
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('여러 그룹의 멤버를 조회한다', async () => {
    const mockData = [{ reminder_group_id: 'group-1', user_id: 'user-1', role: 'owner' }]
    mockFrom.mockReturnValue(makeChain({ data: mockData, error: null }))
    const result = await getReminderGroupMembersForGroups(['group-1'])
    expect(result).toEqual(mockData)
    expect(mockFrom).toHaveBeenCalledWith('reminder_group_members')
  })
})

describe('createReminderList', () => {
  it('생성된 리스트를 반환한다', async () => {
    const mockList = { id: 'list-1', name: '이마트', type: 'strikethrough' }
    mockRpc.mockResolvedValueOnce({ data: mockList, error: null })
    const result = await createReminderList('fam-1', 'user-1', '이마트', 'strikethrough')
    expect(result).toEqual(mockList)
    expect(mockRpc).toHaveBeenCalledWith('create_reminder_list_authorized', {
      p_actor_user_id: 'user-1',
      p_family_id: 'fam-1',
      p_name: '이마트',
      p_type: 'strikethrough',
      p_reminder_group_id: null,
    })
  })

  it('리마인더 그룹 id를 함께 저장할 수 있다', async () => {
    const mockList = {
      id: 'list-1',
      name: '이마트',
      type: 'strikethrough',
      reminder_group_id: 'group-1',
    }
    mockRpc.mockResolvedValueOnce({ data: mockList, error: null })

    const result = await createReminderList(
      'fam-1',
      'user-1',
      '이마트',
      'strikethrough',
      'group-1'
    )

    expect(result).toEqual(mockList)
    expect(mockRpc).toHaveBeenCalledWith('create_reminder_list_authorized', {
      p_actor_user_id: 'user-1',
      p_family_id: 'fam-1',
      p_name: '이마트',
      p_type: 'strikethrough',
      p_reminder_group_id: 'group-1',
    })
  })

  it('error가 있으면 throw한다', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'insert error' } })
    await expect(createReminderList('fam-1', 'user-1', '이마트', 'strikethrough')).rejects.toEqual({ message: 'insert error' })
  })
})

describe('updateReminderListGroup', () => {
  it('리마인더 그룹 변경 RPC를 호출하고 변경된 리스트를 반환한다', async () => {
    const mockList = {
      id: 'list-1',
      name: '이마트',
      reminder_group_id: 'group-1',
    }
    mockRpc.mockResolvedValueOnce({ data: mockList, error: null })

    const result = await updateReminderListGroup('list-1', 'user-1', 'group-1')

    expect(result).toEqual(mockList)
    expect(mockRpc).toHaveBeenCalledWith('update_reminder_list_group_authorized', {
      p_actor_user_id: 'user-1',
      p_list_id: 'list-1',
      p_reminder_group_id: 'group-1',
    })
  })

  it('가족 전체로 변경할 때 null을 전달한다', async () => {
    const mockList = {
      id: 'list-1',
      name: '이마트',
      reminder_group_id: null,
    }
    mockRpc.mockResolvedValueOnce({ data: mockList, error: null })

    await expect(updateReminderListGroup('list-1', 'user-1', null)).resolves.toEqual(mockList)

    expect(mockRpc).toHaveBeenCalledWith('update_reminder_list_group_authorized', {
      p_actor_user_id: 'user-1',
      p_list_id: 'list-1',
      p_reminder_group_id: null,
    })
  })

  it('error가 있으면 throw한다', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'group update error' } })

    await expect(updateReminderListGroup('list-1', 'user-1', 'group-1')).rejects.toEqual({
      message: 'group update error',
    })
  })
})

describe('deleteReminderList', () => {
  it('가족 범위에서 요청한 id가 반환된 경우에만 삭제 결과를 확인한다', async () => {
    const chain = makeChain({ data: { id: 'list-1' }, error: null })
    mockFrom.mockReturnValue(chain)
    await expect(deleteReminderList('fam-1', 'list-1')).resolves.toBe(true)
    expect(chain.eq).toHaveBeenCalledWith('family_id', 'fam-1')
    expect(chain.eq).toHaveBeenCalledWith('id', 'list-1')
    expect(chain.select).toHaveBeenCalledWith('id')
  })

  it('2xx로 반환된 0행은 삭제가 아니다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: null }))
    await expect(deleteReminderList('fam-1', 'list-1')).resolves.toBe(false)
  })

  it('error가 있으면 throw한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'delete error' } }))
    await expect(deleteReminderList('fam-1', 'list-1')).rejects.toEqual({ message: 'delete error' })
  })
})

describe('getReminderListsWithPreviews', () => {
  it.each([401, 403])('HTTP %i 바깥 상태를 응답 본문 오류 코드가 없어도 보존한다', async (status) => {
    mockFrom.mockReturnValueOnce(makeChain({ data: null, error: { message: 'fixture denied' }, status }))
    await expect(getReminderListsWithPreviews('family-1')).rejects.toMatchObject({ status })
  })

  it('일반 연결 오류는 권한 거절로 바꾸지 않는다', async () => {
    const error = { message: 'fixture offline' }
    mockFrom.mockReturnValueOnce(makeChain({ data: null, error, status: 0 }))
    await expect(getReminderListsWithPreviews('family-1')).rejects.toBe(error)
  })
})

describe('getReminderList', () => {
  it('단일 리마인더를 반환한다', async () => {
    const mockData = { id: 'list-1', name: '이마트', type: 'strikethrough' }
    mockFrom.mockReturnValue(makeChain({ data: mockData, error: null }))
    const result = await getReminderList('list-1')
    expect(result).toEqual(mockData)
    expect(mockFrom).toHaveBeenCalledWith('reminder_lists')
  })

  it('data가 null이면 null을 반환한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: null }))
    const result = await getReminderList('list-1')
    expect(result).toBeNull()
  })

  it('error가 있으면 throw한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'fetch error' } }))
    await expect(getReminderList('list-1')).rejects.toEqual({ message: 'fetch error' })
  })
})

describe('renameReminderList', () => {
  it('같은 가족·목록의 저장된 이름을 확인했을 때만 성공을 반환한다', async () => {
    const chain = makeChain({ data: { family_id: 'family-1', id: 'list-1', name: '코스트코' }, error: null })
    mockFrom.mockReturnValue(chain)
    await expect(renameReminderList('family-1', 'list-1', '코스트코')).resolves.toBe(true)
    expect(mockFrom).toHaveBeenCalledWith('reminder_lists')
    expect(chain.update).toHaveBeenCalledWith({ name: '코스트코' })
    expect(chain.eq).toHaveBeenNthCalledWith(1, 'id', 'list-1')
    expect(chain.eq).toHaveBeenNthCalledWith(2, 'family_id', 'family-1')
    expect(chain.select).toHaveBeenCalledWith('id,family_id,name')
    expect(chain.maybeSingle).toHaveBeenCalledTimes(1)
  })

  it.each([null, { family_id: 'family-2', id: 'list-1', name: '코스트코' }, { family_id: 'family-1', id: 'list-2', name: '코스트코' }, { family_id: 'family-1', id: 'list-1', name: '다른 이름' }])(
    '저장 결과가 대상과 맞지 않으면 성공으로 보지 않는다 (%j)',
    async (data) => {
      mockFrom.mockReturnValue(makeChain({ data, error: null }))
      await expect(renameReminderList('family-1', 'list-1', '코스트코')).resolves.toBe(false)
    }
  )

  it('error가 있으면 성공으로 간주하지 않는다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'update error' } }))
    await expect(renameReminderList('family-1', 'list-1', '코스트코')).rejects.toEqual({ message: 'update error' })
  })
})

describe('reorderReminderLists', () => {
  it('각 항목에 대해 update를 호출한다', async () => {
    mockFrom.mockImplementation(() => makeChain({ data: null, error: null }))
    await reorderReminderLists([
      { id: 'list-1', sort_order: 0 },
      { id: 'list-2', sort_order: 1 },
    ])
    expect(mockFrom).toHaveBeenCalledTimes(2)
    expect(mockFrom).toHaveBeenCalledWith('reminder_lists')
  })

  it('빈 배열이면 아무것도 호출하지 않는다', async () => {
    await reorderReminderLists([])
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('update 중 하나라도 error가 있으면 throw한다', async () => {
    mockFrom
      .mockReturnValueOnce(makeChain({ data: null, error: null }))
      .mockReturnValueOnce(makeChain({ data: null, error: { message: 'reorder error' } }))

    await expect(
      reorderReminderLists([
        { id: 'list-1', sort_order: 0 },
        { id: 'list-2', sort_order: 1 },
      ])
    ).rejects.toEqual({ message: 'reorder error' })
  })
})

describe('getReminderItems', () => {
  it('정렬된 아이템 목록을 반환한다', async () => {
    const mockData = [{ id: 'item-1', name: '우유', is_checked: false }]
    mockFrom.mockReturnValue(makeChain({ data: mockData, error: null }))
    const result = await getReminderItems('list-1')
    expect(result).toEqual(mockData)
    expect(mockFrom).toHaveBeenCalledWith('reminder_items')
  })

  it('data가 null이면 빈 배열을 반환한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: null }))
    const result = await getReminderItems('list-1')
    expect(result).toEqual([])
  })

  it('error가 있으면 throw한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'fetch error' } }))
    await expect(getReminderItems('list-1')).rejects.toEqual({ message: 'fetch error' })
  })
})

describe('addReminderItem', () => {
  it('생성된 아이템을 반환한다', async () => {
    const mockItem = { id: 'item-1', name: '우유', is_checked: false }
    mockRpc.mockResolvedValue({ data: mockItem, error: null })
    const result = await addReminderItem('list-1', 'user-1', '우유', 'item-0')
    expect(result).toEqual(mockItem)
    expect(mockRpc).toHaveBeenCalledWith('add_reminder_item_authorized', {
      p_actor_user_id: 'user-1',
      p_list_id: 'list-1',
      p_name: '우유',
      p_after_item_id: 'item-0',
    })
  })

  it('error가 있으면 throw한다', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'insert error' } })
    await expect(addReminderItem('list-1', 'user-1', '우유')).rejects.toEqual({ message: 'insert error' })
  })
})

describe('checkReminderItem', () => {
  it('체크 상태를 업데이트한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: null }))
    await expect(checkReminderItem('item-1', 'user-1', true)).resolves.toBeUndefined()
  })

  it('error가 있으면 throw한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'update error' } }))
    await expect(checkReminderItem('item-1', 'user-1', true)).rejects.toEqual({ message: 'update error' })
  })
})

describe('deleteReminderItem', () => {
  it('에러 없이 완료된다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: null }))
    await expect(deleteReminderItem('item-1')).resolves.toBeUndefined()
  })

  it('error가 있으면 throw한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'delete error' } }))
    await expect(deleteReminderItem('item-1')).rejects.toEqual({ message: 'delete error' })
  })
})

describe('deleteReminderItemWithResult', () => {
  it('그 목록에서 요청한 id가 반환된 경우에만 개별 삭제 결과를 확인한다', async () => {
    const chain = makeChain({ data: { id: 'item-1' }, error: null })
    mockFrom.mockReturnValue(chain)
    await expect(deleteReminderItemWithResult('list-1', 'item-1')).resolves.toBe(true)
    expect(chain.eq).toHaveBeenCalledWith('list_id', 'list-1')
    expect(chain.eq).toHaveBeenCalledWith('id', 'item-1')
    expect(chain.select).toHaveBeenCalledWith('id')
    mockFrom.mockReturnValue(makeChain({ data: null, error: null }))
    await expect(deleteReminderItemWithResult('list-1', 'item-1')).resolves.toBe(false)
  })
})

describe('clearReminderItems', () => {
  it('list_id 기준으로 아이템을 모두 삭제한다', async () => {
    const chain = makeChain({ data: null, error: null })
    mockFrom.mockReturnValue(chain)

    await expect(clearReminderItems('list-1')).resolves.toBeUndefined()

    expect(mockFrom).toHaveBeenCalledWith('reminder_items')
    expect(chain.delete).toHaveBeenCalled()
    expect(chain.eq).toHaveBeenCalledWith('list_id', 'list-1')
  })

  it('error가 있으면 throw한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'clear error' } }))
    await expect(clearReminderItems('list-1')).rejects.toEqual({ message: 'clear error' })
  })
})

describe('renameReminderItem', () => {
  it('에러 없이 완료된다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: null }))
    await expect(renameReminderItem('item-1', '두유')).resolves.toBeUndefined()
  })

  it('error가 있으면 throw한다', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'update error' } }))
    await expect(renameReminderItem('item-1', '두유')).rejects.toEqual({ message: 'update error' })
  })
})

describe('reorderReminderItems', () => {
  it('각 아이템에 대해 update를 호출한다', async () => {
    mockFrom.mockImplementation(() => makeChain({ data: null, error: null }))
    await reorderReminderItems([
      { id: 'item-1', sort_order: 0 },
      { id: 'item-2', sort_order: 1 },
      { id: 'item-3', sort_order: 2 },
    ])
    expect(mockFrom).toHaveBeenCalledTimes(3)
    expect(mockFrom).toHaveBeenCalledWith('reminder_items')
  })

  it('빈 배열이면 아무것도 호출하지 않는다', async () => {
    await reorderReminderItems([])
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('update 중 하나라도 error가 있으면 throw한다', async () => {
    mockFrom
      .mockReturnValueOnce(makeChain({ data: null, error: null }))
      .mockReturnValueOnce(makeChain({ data: null, error: { message: 'reorder error' } }))

    await expect(
      reorderReminderItems([
        { id: 'item-1', sort_order: 0 },
        { id: 'item-2', sort_order: 1 },
      ])
    ).rejects.toEqual({ message: 'reorder error' })
  })
})
