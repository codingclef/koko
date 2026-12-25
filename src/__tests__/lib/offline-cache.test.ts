import '@/test-utils/browser-storage'
import 'fake-indexeddb/auto'
import {
  clearOfflineCache,
  isAccessRevokedError,
  OFFLINE_CACHE_TTL_MS,
  pruneOfflineCache,
  readOfflineBootstrap,
  readOfflineEventsRange,
  readOfflineReminderDetail,
  readOfflineReminderLists,
  saveOfflineBootstrapAndPrune,
  writeOfflineBootstrap,
  writeOfflineEventsRange,
  writeOfflineReminderDetail,
  writeOfflineReminderLists,
} from '@/lib/offline-cache'
import { setDeviceLogoutPending } from '@/lib/device-logout-state'
import type { Calendar, CalendarEvent } from '@/lib/calendar'
import type { ReminderItem, ReminderList, ReminderListWithPreview } from '@/lib/reminder-lists'

const sampleCalendar: Calendar = {
  id: 'cal-1',
  family_id: 'fam-1',
  created_by: 'user-1',
  name: '가족',
  color: '#f97316',
  created_at: '',
  updated_at: '',
}

const sampleEvent: CalendarEvent = {
  id: 'evt-1',
  family_id: 'fam-1',
  calendar_id: 'cal-1',
  created_by: 'user-1',
  title: '소아과',
  description: null,
  start_at: '2026-12-24T05:00:00.000Z',
  end_at: '2026-12-24T06:00:00.000Z',
  is_all_day: false,
  is_cancelled: false,
  label_color: null,
  series_id: null,
  series_occurrence_date: null,
  created_at: '',
  updated_at: '',
}

const sampleList: ReminderList = {
  id: 'list-1',
  family_id: 'fam-1',
  created_by: 'user-1',
  name: '장보기',
  type: 'strikethrough',
  reminder_group_id: null,
  sort_order: 0,
  created_at: '',
}

const sampleListWithPreview: ReminderListWithPreview = {
  ...sampleList,
  previewItems: [{ id: 'item-1', name: '우유', is_checked: false, sort_order: 0 }],
}

const sampleItem: ReminderItem = {
  id: 'item-1',
  list_id: 'list-1',
  name: '우유',
  is_checked: false,
  checked_at: null,
  checked_by: null,
  created_by: 'user-1',
  sort_order: 0,
  created_at: '',
}

describe('offline-cache', () => {
  beforeEach(async () => {
    setDeviceLogoutPending(false)
    await clearOfflineCache()
  })

  afterEach(async () => {
    setDeviceLogoutPending(false)
    await clearOfflineCache()
  })

  it('부트스트랩·월 일정·리마인더 목록 및 상세 스냅샷을 저장하고 복원한다', async () => {
    const now = 1_700_000_000_000
    await writeOfflineBootstrap('user-1', { familyId: 'fam-1', appRole: 'admin', calendars: [sampleCalendar] }, now)
    await writeOfflineEventsRange('user-1', 'fam-1', 'fam-1:2026-12', [sampleEvent], now)
    await writeOfflineReminderLists('user-1', 'fam-1', { lists: [sampleListWithPreview], groups: [] }, now)
    await writeOfflineReminderDetail('user-1', 'fam-1', 'list-1', { list: sampleList, items: [sampleItem] }, now)

    expect(await readOfflineBootstrap('user-1', now + 1000)).toEqual({
      familyId: 'fam-1',
      appRole: 'admin',
      calendars: [sampleCalendar],
      savedAt: now,
    })
    expect(await readOfflineEventsRange('user-1', 'fam-1', 'fam-1:2026-12', now + 1000)).toEqual({
      events: [sampleEvent],
      savedAt: now,
    })
    expect(await readOfflineReminderLists('user-1', 'fam-1', now + 1000)).toEqual({
      lists: [sampleListWithPreview],
      groups: [],
      savedAt: now,
    })
    expect(await readOfflineReminderDetail('user-1', 'fam-1', 'list-1', now + 1000)).toEqual({
      list: sampleList,
      items: [sampleItem],
      savedAt: now,
    })
  })

  it('7일 TTL을 초과한 스냅샷은 만료 처리하고 null을 반환한다', async () => {
    const now = 1_700_000_000_000
    await writeOfflineBootstrap('user-1', { familyId: 'fam-1', appRole: 'member', calendars: [sampleCalendar] }, now)

    const expiredAt = now + OFFLINE_CACHE_TTL_MS + 1
    expect(await readOfflineBootstrap('user-1', expiredAt)).toBeNull()
  })

  it('월 일정 캐시는 최대 12개월을 초과하면 가장 오래된 항목부터 정리한다', async () => {
    const base = 1_700_000_000_000
    for (let i = 0; i < 14; i += 1) {
      await writeOfflineEventsRange('user-1', 'fam-1', `range-${i}`, [sampleEvent], base + i * 1000)
    }

    expect(await readOfflineEventsRange('user-1', 'fam-1', 'range-0', base + 20_000)).toBeNull()
    expect(await readOfflineEventsRange('user-1', 'fam-1', 'range-1', base + 20_000)).toBeNull()
    expect(await readOfflineEventsRange('user-1', 'fam-1', 'range-2', base + 20_000)).not.toBeNull()
    expect(await readOfflineEventsRange('user-1', 'fam-1', 'range-13', base + 20_000)).not.toBeNull()
  })

  it('pruneOfflineCache는 다른 계정·다른 가족의 캐시를 모두 제거한다', async () => {
    const now = 1_700_000_000_000
    await writeOfflineBootstrap('user-1', { familyId: 'fam-1', appRole: 'member', calendars: [] }, now)
    await writeOfflineBootstrap('user-2', { familyId: 'fam-2', appRole: 'member', calendars: [] }, now)
    await writeOfflineEventsRange('user-1', 'fam-1', 'r1', [sampleEvent], now)
    await writeOfflineEventsRange('user-1', 'fam-old', 'r1', [sampleEvent], now)

    await pruneOfflineCache('user-1', 'fam-1')

    expect(await readOfflineBootstrap('user-1', now)).not.toBeNull()
    expect(await readOfflineBootstrap('user-2', now)).toBeNull()
    expect(await readOfflineEventsRange('user-1', 'fam-1', 'r1', now)).not.toBeNull()
    expect(await readOfflineEventsRange('user-1', 'fam-old', 'r1', now)).toBeNull()
  })

  it('로그아웃 진행 중에는 캐시를 읽거나 쓰지 않고, clearOfflineCache로 전체 삭제된다', async () => {
    const now = 1_700_000_000_000
    await writeOfflineBootstrap('user-1', { familyId: 'fam-1', appRole: 'member', calendars: [] }, now)

    setDeviceLogoutPending(true)
    expect(await readOfflineBootstrap('user-1', now)).toBeNull()
    await writeOfflineBootstrap('user-2', { familyId: 'fam-2', appRole: 'member', calendars: [] }, now)

    setDeviceLogoutPending(false)
    expect(await readOfflineBootstrap('user-2', now)).toBeNull()

    await clearOfflineCache()
    expect(await readOfflineBootstrap('user-1', now)).toBeNull()
  })

  it('saveOfflineBootstrapAndPrune는 이전 계정/가족을 정리한 뒤 최신 부트스트랩을 누락 없이 저장한다', async () => {
    const now = 1_700_000_000_000
    await writeOfflineBootstrap('user-old', { familyId: 'fam-old', appRole: 'member', calendars: [] }, now)
    await saveOfflineBootstrapAndPrune('user-1', { familyId: 'fam-1', appRole: 'admin', calendars: [sampleCalendar] }, now)

    expect(await readOfflineBootstrap('user-old', now)).toBeNull()
    expect(await readOfflineBootstrap('user-1', now)).toEqual({
      familyId: 'fam-1',
      appRole: 'admin',
      calendars: [sampleCalendar],
      savedAt: now,
    })
  })

  it('리마인더 상세 캐시는 최대 20개를 초과하면 가장 오래된 항목부터 정리한다', async () => {
    const base = 1_700_000_000_000
    for (let i = 0; i < 22; i += 1) {
      await writeOfflineReminderDetail('user-1', 'fam-1', `list-${i}`, { list: { ...sampleList, id: `list-${i}` }, items: [sampleItem] }, base + i * 1000)
    }

    expect(await readOfflineReminderDetail('user-1', 'fam-1', 'list-0', base + 30_000)).toBeNull()
    expect(await readOfflineReminderDetail('user-1', 'fam-1', 'list-1', base + 30_000)).toBeNull()
    expect(await readOfflineReminderDetail('user-1', 'fam-1', 'list-2', base + 30_000)).not.toBeNull()
    expect(await readOfflineReminderDetail('user-1', 'fam-1', 'list-21', base + 30_000)).not.toBeNull()
  })

  it('isAccessRevokedError는 401/403, PostgREST 권한 코드, No active session을 구분한다', () => {
    expect(isAccessRevokedError(Object.assign(new Error('Unauthorized'), { status: 401 }))).toBe(true)
    expect(isAccessRevokedError(Object.assign(new Error('Forbidden'), { status: 403 }))).toBe(true)
    expect(isAccessRevokedError(Object.assign(new Error('Server error'), { status: 500 }))).toBe(false)
    expect(isAccessRevokedError(new Error('No active session'))).toBe(true)
    expect(isAccessRevokedError({ code: '42501' })).toBe(true)
    expect(isAccessRevokedError({ code: 'PGRST301' })).toBe(true)
    expect(isAccessRevokedError(new TypeError('Failed to fetch'))).toBe(false)
  })
})
