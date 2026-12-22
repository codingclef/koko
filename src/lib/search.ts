import { supabase } from '@/lib/supabase'
import { getTodayInReminderTimeZone } from '@/lib/reminders'
import type { Database } from '@/types/database'

type RawEventSearchRow = Pick<
  Database['public']['Tables']['events']['Row'],
  | 'id'
  | 'title'
  | 'description'
  | 'calendar_id'
  | 'start_at'
  | 'end_at'
  | 'is_all_day'
  | 'label_color'
  | 'series_id'
>

type RawReminderListRow = Pick<
  Database['public']['Tables']['reminder_lists']['Row'],
  'id' | 'name' | 'type'
>

type RawReminderItemRow = {
  id: string
  name: string
  list_id: string
  reminder_lists: RawReminderListRow | RawReminderListRow[] | null
}

export interface EventSearchResult extends RawEventSearchRow {
  isRecurring: boolean
}

export interface ReminderSearchResult {
  listId: string
  listName: string
  listType: 'strikethrough' | 'delete'
  matchedListName: boolean
  matchedItems: string[]
}

export interface UnifiedSearchResults {
  events: EventSearchResult[]
  reminders: ReminderSearchResult[]
}

const MAX_EVENT_RESULTS = 30
const MAX_REMINDER_RESULTS = 30

export function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&')
}

function isUpcomingEvent(
  row: Pick<RawEventSearchRow, 'start_at' | 'is_all_day'>,
  nowMs: number,
  todayStartMs: number
): boolean {
  const startMs = Date.parse(row.start_at)
  return row.is_all_day ? startMs >= todayStartMs : startMs >= nowMs
}

/**
 * 제목/메모 검색 결과를 병합하고, 같은 반복 시리즈는 대표 1건
 * (가장 가까운 예정 일정, 모두 지났다면 가장 최근 일정)으로 묶어 정렬한다.
 */
export function dedupeAndSortEventResults(
  rows: readonly RawEventSearchRow[],
  nowMs: number = Date.now()
): EventSearchResult[] {
  const todayStartMs = Date.parse(`${getTodayInReminderTimeZone(new Date(nowMs))}T00:00:00+09:00`)
  const byId = new Map<string, RawEventSearchRow>()
  for (const row of rows) {
    if (!byId.has(row.id)) byId.set(row.id, row)
  }

  const singles: EventSearchResult[] = []
  const bySeries = new Map<string, RawEventSearchRow[]>()

  for (const row of byId.values()) {
    if (row.series_id) {
      const list = bySeries.get(row.series_id) ?? []
      list.push(row)
      bySeries.set(row.series_id, list)
    } else {
      singles.push({ ...row, isRecurring: false })
    }
  }

  const seriesReps: EventSearchResult[] = []
  for (const group of bySeries.values()) {
    const sorted = [...group].sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at))
    const nextUpcoming = sorted.find((row) => isUpcomingEvent(row, nowMs, todayStartMs))
    const representative = nextUpcoming ?? sorted[sorted.length - 1]
    seriesReps.push({ ...representative, isRecurring: true })
  }

  return [...singles, ...seriesReps]
    .sort((a, b) => {
      const aMs = Date.parse(a.start_at)
      const bMs = Date.parse(b.start_at)
      const aUpcoming = isUpcomingEvent(a, nowMs, todayStartMs)
      const bUpcoming = isUpcomingEvent(b, nowMs, todayStartMs)
      if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1
      if (aUpcoming) {
        if (aMs !== bMs) return aMs - bMs
      } else {
        if (aMs !== bMs) return bMs - aMs
      }
      return a.id.localeCompare(b.id)
    })
    .slice(0, MAX_EVENT_RESULTS)
}

function normalizeListType(type: string): 'strikethrough' | 'delete' {
  return type === 'delete' ? 'delete' : 'strikethrough'
}

export function mergeReminderSearchResults(
  matchedLists: readonly RawReminderListRow[],
  matchedItems: readonly RawReminderItemRow[]
): ReminderSearchResult[] {
  const map = new Map<string, ReminderSearchResult>()

  for (const list of matchedLists) {
    map.set(list.id, {
      listId: list.id,
      listName: list.name,
      listType: normalizeListType(list.type),
      matchedListName: true,
      matchedItems: [],
    })
  }

  for (const item of matchedItems) {
    const parent = Array.isArray(item.reminder_lists)
      ? item.reminder_lists[0] ?? null
      : item.reminder_lists
    if (!parent) continue

    const existing = map.get(parent.id)
    if (existing) {
      if (!existing.matchedItems.includes(item.name)) {
        existing.matchedItems.push(item.name)
      }
    } else {
      map.set(parent.id, {
        listId: parent.id,
        listName: parent.name,
        listType: normalizeListType(parent.type),
        matchedListName: false,
        matchedItems: [item.name],
      })
    }
  }

  return [...map.values()].slice(0, MAX_REMINDER_RESULTS)
}

export async function searchFamilyContent(
  familyId: string,
  rawQuery: string
): Promise<UnifiedSearchResults> {
  const trimmed = rawQuery.trim()
  if (!trimmed) {
    return { events: [], reminders: [] }
  }

  const nowMs = Date.now()
  const todayStartIso = `${getTodayInReminderTimeZone(new Date(nowMs))}T00:00:00+09:00`
  const pattern = `%${escapeLikePattern(trimmed)}%`
  const eventSelect = 'id,title,description,calendar_id,start_at,end_at,is_all_day,label_color,series_id'

  const [
    upcomingTitleEventsRes,
    pastTitleEventsRes,
    upcomingDescEventsRes,
    pastDescEventsRes,
    listsRes,
    itemsRes,
  ] = await Promise.all([
    supabase
      .from('events')
      .select(eventSelect)
      .eq('family_id', familyId)
      .eq('is_cancelled', false)
      .ilike('title', pattern)
      .gte('start_at', todayStartIso)
      .order('start_at', { ascending: true })
      .limit(150),
    supabase
      .from('events')
      .select(eventSelect)
      .eq('family_id', familyId)
      .eq('is_cancelled', false)
      .ilike('title', pattern)
      .lt('start_at', todayStartIso)
      .order('start_at', { ascending: false })
      .limit(150),
    supabase
      .from('events')
      .select(eventSelect)
      .eq('family_id', familyId)
      .eq('is_cancelled', false)
      .ilike('description', pattern)
      .gte('start_at', todayStartIso)
      .order('start_at', { ascending: true })
      .limit(150),
    supabase
      .from('events')
      .select(eventSelect)
      .eq('family_id', familyId)
      .eq('is_cancelled', false)
      .ilike('description', pattern)
      .lt('start_at', todayStartIso)
      .order('start_at', { ascending: false })
      .limit(150),
    supabase
      .from('reminder_lists')
      .select('id,name,type')
      .eq('family_id', familyId)
      .ilike('name', pattern)
      .order('sort_order', { ascending: true })
      .limit(30),
    supabase
      .from('reminder_items')
      .select('id,name,list_id,reminder_lists!inner(id,name,type,family_id)')
      .eq('reminder_lists.family_id', familyId)
      .ilike('name', pattern)
      .order('sort_order', { ascending: true })
      .limit(60),
  ])

  if (upcomingTitleEventsRes.error) throw upcomingTitleEventsRes.error
  if (pastTitleEventsRes.error) throw pastTitleEventsRes.error
  if (upcomingDescEventsRes.error) throw upcomingDescEventsRes.error
  if (pastDescEventsRes.error) throw pastDescEventsRes.error
  if (listsRes.error) throw listsRes.error
  if (itemsRes.error) throw itemsRes.error

  const events = dedupeAndSortEventResults(
    [
      ...(upcomingTitleEventsRes.data ?? []),
      ...(pastTitleEventsRes.data ?? []),
      ...(upcomingDescEventsRes.data ?? []),
      ...(pastDescEventsRes.data ?? []),
    ],
    nowMs
  )

  const reminders = mergeReminderSearchResults(
    listsRes.data ?? [],
    (itemsRes.data ?? []) as unknown as RawReminderItemRow[]
  )

  return { events, reminders }
}
