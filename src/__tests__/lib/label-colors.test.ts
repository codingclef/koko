import {
  ALLOWED_LABEL_COLORS, LABEL_COLORS, LABEL_COLOR_NAMES, getSolidLabelInk,
  resolveEventDisplayColor, toDisplayColor, toEventLabelDisplayColor,
} from '@/lib/label-colors'

const PAIRS = [
  ['#f97316', '#e89454', '#e79f75', '살구색'],
  ['#3b82f6', '#6ba5f0', '#789be5', '연한 파랑'],
  ['#22c55e', '#4db87c', '#a2c46b', '연두색'],
  ['#a855f7', '#b47de0', '#b491de', '라벤더'],
  ['#ec4899', '#e46daa', '#e88cae', '장밋빛 분홍'],
  ['#14b8a6', '#2eb5a8', '#53a8b3', '연한 청록'],
  ['#ef4444', '#e06464', '#e9796b', '산호색'],
  ['#eab308', '#c8a028', '#edd26f', '레몬색'],
  ['#10b981', '#30b87c', '#50b58b', '비취색'],
  ['#06b6d4', '#28b6d2', '#7dc7ed', '연한 하늘색'],
  ['#f59e0b', '#c89028', '#d19a3f', '꿀색'],
  ['#6b7280', '#848a96', '#949ca9', '연한 회청색'],
]

describe('event label display palette', () => {
  it('retains the old palette IDs and the complete API allowlist', () => {
    const ids = PAIRS.map(([id]) => id)
    expect(LABEL_COLORS).toEqual(ids)
    expect([...ALLOWED_LABEL_COLORS]).toEqual(ids)
  })

  it.each(PAIRS)('maps explicit %s labels only', (id, existing, updated, name) => {
    expect(toDisplayColor(id)).toBe(existing)
    expect(resolveEventDisplayColor(null, id)).toBe(existing)
    expect(toEventLabelDisplayColor(id)).toBe(updated)
    expect(resolveEventDisplayColor(id, '#f97316')).toBe(updated)
    expect(getSolidLabelInk(updated)).toBe('#000000')
    expect(LABEL_COLOR_NAMES[id]).toBe(name)
    expect(ALLOWED_LABEL_COLORS.has(updated)).toBe(false)
  })

  it('leaves fallbacks untouched', () => {
    expect(resolveEventDisplayColor(null, null)).toBeUndefined()
    expect(resolveEventDisplayColor(null, '#112233')).toBe('#112233')
    expect(resolveEventDisplayColor('#112233', '#f97316')).toBe('#112233')
  })
})
