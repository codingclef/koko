import {
  compareItems,
  restoreRemovedItems,
  withInsertedReminderItem,
  type DetailItem,
} from '@/components/reminders/reminder-detail-utils'

const makeItem = (overrides: Partial<DetailItem> & { id: string }): DetailItem => ({
  list_id: 'list-1',
  created_by: 'user-1',
  name: `Item ${overrides.id}`,
  is_checked: false,
  checked_by: null,
  checked_at: null,
  sort_order: 0,
  created_at: '2026-01-01T00:00:00.000Z',
  ...overrides,
})

describe('reminder-detail-utils', () => {
  describe('compareItems', () => {
    it('sorts by sort_order ascending first', () => {
      const a = makeItem({ id: 'a', sort_order: 1, created_at: '2026-01-02T00:00:00.000Z' })
      const b = makeItem({ id: 'b', sort_order: 2, created_at: '2026-01-01T00:00:00.000Z' })

      expect(compareItems(a, b)).toBeLessThan(0)
      expect(compareItems(b, a)).toBeGreaterThan(0)
    })

    it('breaks sort_order ties by created_at ascending', () => {
      const earlier = makeItem({ id: 'a', sort_order: 1, created_at: '2026-01-01T00:00:00.000Z' })
      const later = makeItem({ id: 'b', sort_order: 1, created_at: '2026-01-01T00:01:00.000Z' })

      expect(compareItems(earlier, later)).toBeLessThan(0)
      expect(compareItems(later, earlier)).toBeGreaterThan(0)
      expect(compareItems(earlier, earlier)).toBe(0)
    })
  })

  describe('withInsertedReminderItem', () => {
    it('appends to the end and reindexes sort_order when afterItemId is omitted', () => {
      const current = [
        makeItem({ id: 'b', sort_order: 5 }),
        makeItem({ id: 'a', sort_order: 2 }),
      ]
      const inserted = makeItem({ id: 'c', sort_order: 0, pending: true })

      const result = withInsertedReminderItem(current, inserted)

      expect(result.map((item) => [item.id, item.sort_order])).toEqual([
        ['a', 0],
        ['b', 1],
        ['c', 2],
      ])
    })

    it('inserts immediately after the matching anchor item and reindexes sort_order', () => {
      const current = [
        makeItem({ id: 'a', sort_order: 0 }),
        makeItem({ id: 'b', sort_order: 1 }),
        makeItem({ id: 'c', sort_order: 2 }),
      ]
      const inserted = makeItem({ id: 'new', sort_order: 99 })

      const result = withInsertedReminderItem(current, inserted, 'a')

      expect(result.map((item) => [item.id, item.sort_order])).toEqual([
        ['a', 0],
        ['new', 1],
        ['b', 2],
        ['c', 3],
      ])
    })

    it('appends to the end when afterItemId is not found', () => {
      const current = [
        makeItem({ id: 'a', sort_order: 0 }),
        makeItem({ id: 'b', sort_order: 1 }),
      ]
      const inserted = makeItem({ id: 'new', sort_order: 0 })

      const result = withInsertedReminderItem(current, inserted, 'missing-id')

      expect(result.map((item) => [item.id, item.sort_order])).toEqual([
        ['a', 0],
        ['b', 1],
        ['new', 2],
      ])
    })
  })

  describe('restoreRemovedItems', () => {
    it('restores removed items in sorted order without duplicating existing items', () => {
      const existing = [
        makeItem({ id: 'a', sort_order: 0 }),
        makeItem({ id: 'c', sort_order: 2 }),
      ]
      const removed = [
        makeItem({ id: 'b', sort_order: 1 }),
        makeItem({ id: 'c', sort_order: 2, name: 'stale duplicate' }),
      ]

      const result = restoreRemovedItems(existing, removed)

      expect(result.map((item) => item.id)).toEqual(['a', 'b', 'c'])
      expect(result.find((item) => item.id === 'c')?.name).toBe('Item c')
    })
  })
})
