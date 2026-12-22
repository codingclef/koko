import type { ReminderItem as ReminderItemType } from '@/lib/reminder-lists'

export type DetailStatus = 'loading' | 'ready' | 'not-found' | 'fetch-error'
export type DetailItem = ReminderItemType & { pending?: true }
export type ReminderPreviewRead = { items: Promise<ReminderItemType[]>; order: number }
export type AddSession =
  | null
  | { mode: 'bottom' }
  | { mode: 'inline'; anchorItemId: string; token: symbol; completedAnchorId?: string }

export const compareItems = (a: ReminderItemType, b: ReminderItemType) =>
  a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at)

export const withInsertedReminderItem = (
  currentItems: DetailItem[],
  itemToInsert: DetailItem,
  afterItemId?: string
): DetailItem[] => {
  const orderedItems = [...currentItems].sort(compareItems)
  const anchorIndex = afterItemId
    ? orderedItems.findIndex((item) => item.id === afterItemId)
    : -1
  const insertIndex = anchorIndex >= 0 ? anchorIndex + 1 : orderedItems.length
  const nextItems = [
    ...orderedItems.slice(0, insertIndex),
    itemToInsert,
    ...orderedItems.slice(insertIndex),
  ]

  return nextItems.map((item, index) => ({ ...item, sort_order: index }))
}

export function restoreRemovedItems(current: DetailItem[], removed: DetailItem[]): DetailItem[] {
  const currentIds = new Set(current.map((item) => item.id))
  return [...current, ...removed.filter((item) => !currentIds.has(item.id))].sort(compareItems)
}
