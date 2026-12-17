import {
  ALLOWED_LABEL_COLORS, LABEL_COLORS, LABEL_COLOR_NAMES, getEventLabelStyle, getSolidLabelInk, VIVID_LABEL_COLORS,
  resolveEventDisplayColor, toDisplayColor, toEventLabelDisplayColor,
} from '@/lib/label-colors'

const VIVID = [
  ['#ffb786', '오렌지', '#ff7518', '#ff7d26', '#5a1a00', '#ff861f', '#e77a1d', '#481a06'],
  ['#ffda67', '골드', '#ffbf18', '#ffc326', '#674900', '#ffc62b', '#e7b328', '#4e3500'],
  ['#8fe7b5', '그린', '#1dba5f', '#2bbe69', '#003f1b', '#007648', '#016b42', '#bcffdf'],
  ['#a4c7ff', '코발트', '#2050d4', '#2d5bd7', '#e8f1ff', '#184ed1', '#1747bd', '#cfe6ff'],
  ['#dab3ff', '바이올렛', '#7f25d8', '#8732da', '#f7ebff', '#742abc', '#6a27aa', '#eed8ff'],
  ['#ffaccf', '핫핑크', '#f64a96', '#f7559c', '#4d0027', '#aa1a5b', '#9a1853', '#ffd4e6'],
]
const PAIRS = [
  ['#f97316', '#e89454', '#ed9c6c', '살구색'],
  ['#3b82f6', '#6ba5f0', '#739aee', '연한 파랑'],
  ['#22c55e', '#4db87c', '#9fc65e', '연두색'],
  ['#a855f7', '#b47de0', '#b68ee5', '라벤더'],
  ['#ec4899', '#e46daa', '#ef87ae', '장밋빛 분홍'],
  ['#14b8a6', '#2eb5a8', '#44aab6', '연한 청록'],
  ['#ef4444', '#e06464', '#f17263', '산호색'],
  ['#eab308', '#c8a028', '#f0d15d', '레몬색'],
  ['#10b981', '#30b87c', '#3db888', '비취색'],
  ['#06b6d4', '#28b6d2', '#72c8f3', '연한 하늘색'],
  ['#f59e0b', '#c89028', '#d69825', '꿀색'],
  ['#6b7280', '#848a96', '#939cab', '연한 회청색'],
]

function luminance(hex: string): number {
  return [1, 3, 5].reduce((sum, offset, channel) => {
    const s = parseInt(hex.slice(offset, offset + 2), 16) / 255
    const linear = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    return sum + linear * [0.2126, 0.7152, 0.0722][channel]
  }, 0)
}

describe('event label display palette', () => {
  it('retains all 18 stored IDs and their groups in the original order', () => {
    const ids = PAIRS.map(([id]) => id)
    expect(LABEL_COLORS).toEqual(ids)
    const vividIds = VIVID.map(([id]) => id)
    expect(VIVID_LABEL_COLORS).toEqual(vividIds)
    expect([...ALLOWED_LABEL_COLORS]).toEqual([...ids, ...vividIds])
  })

  it.each(PAIRS)('changes explicit %s calendar labels, not the calendar or reminder palette', (id, calendar, solid, name) => {
    expect(toDisplayColor(id)).toBe(calendar)
    expect(resolveEventDisplayColor(null, id)).toBe(calendar)
    expect(toEventLabelDisplayColor(id)).toBe(solid)
    expect(resolveEventDisplayColor(id, '#f97316')).toBe(solid)
    expect(LABEL_COLOR_NAMES[id]).toBe(name)
    expect(ALLOWED_LABEL_COLORS.has(solid)).toBe(false)
  })

  it.each(VIVID)('uses the approved light/dark solid and timed pairs for %s', (id, name, lightSolid, lightTimed, lightInk, darkSolid, darkTimed, darkInk) => {
    expect(LABEL_COLOR_NAMES[id]).toBe(name)
    expect(toEventLabelDisplayColor(id)).toBe(lightSolid)
    expect(toDisplayColor(id)).toBe(id)
    for (const [kind, lightFill, darkFill] of [
      ['solid', lightSolid, darkSolid],
      ['timed', lightTimed, darkTimed],
    ] as const) {
      expect(getEventLabelStyle(id, kind)).toMatchObject({
        '--event-label-light-fill': lightFill,
        '--event-label-light-ink': lightInk,
        '--event-label-dark-fill': darkFill,
        '--event-label-dark-ink': darkInk,
        backgroundColor: 'var(--event-label-fill)',
        color: 'var(--event-label-ink)',
      })
    }
  })

  it.each([...LABEL_COLORS, ...VIVID_LABEL_COLORS])('keeps small label text at WCAG AA contrast in all variants for %s', id => {
    for (const kind of ['solid', 'timed'] as const) {
      const style = getEventLabelStyle(id, kind) as Record<string, string>
      for (const theme of ['light', 'dark']) {
        const fill = style[`--event-label-${theme}-fill`]
        const ink = style[`--event-label-${theme}-ink`]
        expect(fill).toMatch(/^#[a-f0-9]{6}$/i)
        expect(ink).toMatch(/^#[a-f0-9]{6}$/i)
        const a = luminance(fill), b = luminance(ink)
        expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('keeps the calendar/default and legacy or unknown color fallbacks unchanged', () => {
    expect(getEventLabelStyle(null, 'timed')).toBeUndefined()
    expect(getEventLabelStyle('#112233', 'solid')).toBeUndefined()
    expect(getEventLabelStyle('toString', 'solid')).toBeUndefined()
    expect(resolveEventDisplayColor(null, null)).toBeUndefined()
    expect(resolveEventDisplayColor(null, '#112233')).toBe('#112233')
    expect(resolveEventDisplayColor('#112233', '#f97316')).toBe('#112233')
    expect(getSolidLabelInk('#e79f75')).toBe('#000000')
    expect(getSolidLabelInk('#112233')).toBe('#ffffff')
  })
})
