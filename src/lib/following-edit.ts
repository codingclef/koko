import type { Database } from '@/types/database'

// Only the following-scope editor uses this contract; old single/all payloads stay unchanged.
export interface FollowingEditIntent {
  startDateChanged: boolean
  clockChanged: boolean
  durationChanged: boolean
}
export const FOLLOWING_CONFLICT_MESSAGE =
  '이 일정이 다른 곳에서 바뀌었거나 개별 수정 내용을 안전하게 옮길 수 없어요. 입력한 내용은 남아 있어요. 일정을 다시 열어 확인해 주세요.'
export function followingCalendarPart(instant: string, part: 'date' | 'time'): string {
  const text = new Date(new Date(instant).getTime() + 9 * 3_600_000).toISOString()
  return part === 'date' ? text.slice(0, 10) : text.slice(11, 16)
}
export function followingInstant(date: string, time: string): string {
  return new Date(`${date}T${time}:00+09:00`).toISOString()
}

export type FollowingRuleSnapshot = Omit<Database['public']['Tables']['recurrence_rules']['Row'], 'created_at'>
