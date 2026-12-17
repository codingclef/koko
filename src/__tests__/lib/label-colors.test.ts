import {
  ALLOWED_LABEL_COLORS, LABEL_COLORS, LABEL_COLOR_NAMES, getEventLabelSolidInk, getSolidLabelInk, getVividEventLabelStyle, VIVID_LABEL_COLORS,
  resolveEventDisplayColor, toDisplayColor, toEventLabelDisplayColor,
} from '@/lib/label-colors'

const VIVID = [
  ['#ffb786', '오렌지', '#792b09', '#5c2a14', '#ffdfc4'],
  ['#ffda67', '골드', '#604500', '#503904', '#fff2b5'],
  ['#8fe7b5', '그린', '#144e36', '#12472f', '#bcffdf'],
  ['#a4c7ff', '코발트', '#123e82', '#193664', '#cfe6ff'],
  ['#dab3ff', '바이올렛', '#55268b', '#412461', '#eed8ff'],
  ['#ffaccf', '핫핑크', '#7e194a', '#542138', '#ffd4e6'],
]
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
    const vividIds = VIVID.map(([id]) => id)
    expect(VIVID_LABEL_COLORS).toEqual(vividIds)
    expect([...ALLOWED_LABEL_COLORS]).toEqual([...ids, ...vividIds])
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

  it.each(VIVID)('keeps approved light/dark vivid styling for %s', (id, name, lightInk, darkFill, darkInk) => {
    expect(LABEL_COLOR_NAMES[id]).toBe(name)
    expect(toEventLabelDisplayColor(id)).toBe(id)
    expect(toDisplayColor(id)).toBe(id)
    expect(getVividEventLabelStyle(id)).toEqual({
      '--event-label-light-fill': id,
      '--event-label-light-ink': lightInk,
      '--event-label-dark-fill': darkFill,
      '--event-label-dark-ink': darkInk,
      backgroundColor: 'var(--event-label-fill)',
      color: 'var(--event-label-ink)',
    })
    expect(getVividEventLabelStyle(id, true)?.backgroundColor)
      .toBe('color-mix(in srgb, var(--event-label-fill) 55%, transparent)')
  })

  it('uses tone-matched ink only for explicit old solid event labels', () => {
    expect(PAIRS.map(([id, , fill]) => getEventLabelSolidInk(id, fill))).toEqual([
      '#59260c', '#102b5c', '#2c4304', '#462263', '#5a1c35', '#00313a',
      '#501912', '#5a4100', '#053525', '#144263', '#4c2902', '#232c3d',
    ])
    expect(getVividEventLabelStyle('#ec4899')).toBeUndefined()
    expect(getVividEventLabelStyle('#06b6d4')).toBeUndefined()
    expect(getVividEventLabelStyle(null)).toBeUndefined()
    expect(getEventLabelSolidInk(null, '#e79f75')).toBe('#000000')
    expect(getEventLabelSolidInk('#112233', '#112233')).toBe('#ffffff')
  })

  it('leaves fallbacks untouched', () => {
    expect(resolveEventDisplayColor(null, null)).toBeUndefined()
    expect(resolveEventDisplayColor(null, '#112233')).toBe('#112233')
    expect(resolveEventDisplayColor('#112233', '#f97316')).toBe('#112233')
  })
})
