import type { CSSProperties } from 'react'

export const LABEL_COLORS = [
  '#f97316', // orange
  '#3b82f6', // blue
  '#22c55e', // green
  '#a855f7', // purple
  '#ec4899', // pink
  '#14b8a6', // teal
  '#ef4444', // red
  '#eab308', // yellow
  '#10b981', // emerald
  '#06b6d4', // cyan
  '#f59e0b', // amber
  '#6b7280', // gray
]

// Event-label storage keys stay unchanged. This palette affects only explicit
// labels, not calendars or reminder groups that use some of the same keys.
const EVENT_LABEL_PALETTE: Record<string, { name: string; color: string; solidInk: string }> = {
  '#f97316': { name: '살구색', color: '#e79f75', solidInk: '#59260c' },
  '#3b82f6': { name: '연한 파랑', color: '#789be5', solidInk: '#102b5c' },
  '#22c55e': { name: '연두색', color: '#a2c46b', solidInk: '#2c4304' },
  '#a855f7': { name: '라벤더', color: '#b491de', solidInk: '#462263' },
  '#ec4899': { name: '장밋빛 분홍', color: '#e88cae', solidInk: '#5a1c35' },
  '#14b8a6': { name: '연한 청록', color: '#53a8b3', solidInk: '#00313a' },
  '#ef4444': { name: '산호색', color: '#e9796b', solidInk: '#501912' },
  '#eab308': { name: '레몬색', color: '#edd26f', solidInk: '#5a4100' },
  '#10b981': { name: '비취색', color: '#50b58b', solidInk: '#053525' },
  '#06b6d4': { name: '연한 하늘색', color: '#7dc7ed', solidInk: '#144263' },
  '#f59e0b': { name: '꿀색', color: '#d19a3f', solidInk: '#4c2902' },
  '#6b7280': { name: '연한 회청색', color: '#949ca9', solidInk: '#232c3d' },
}

// The new stored IDs are their approved light fills. Keep both theme
// color pairs here; visual updates must not change a persisted ID.
const VIVID_EVENT_LABELS = {
  '#ffb786': { name: '오렌지', lightFill: '#ffb786', lightInk: '#792b09', darkFill: '#5c2a14', darkInk: '#ffdfc4' },
  '#ffda67': { name: '골드', lightFill: '#ffda67', lightInk: '#604500', darkFill: '#503904', darkInk: '#fff2b5' },
  '#8fe7b5': { name: '그린', lightFill: '#8fe7b5', lightInk: '#144e36', darkFill: '#12472f', darkInk: '#bcffdf' },
  '#a4c7ff': { name: '코발트', lightFill: '#a4c7ff', lightInk: '#123e82', darkFill: '#193664', darkInk: '#cfe6ff' },
  '#dab3ff': { name: '바이올렛', lightFill: '#dab3ff', lightInk: '#55268b', darkFill: '#412461', darkInk: '#eed8ff' },
  '#ffaccf': { name: '핫핑크', lightFill: '#ffaccf', lightInk: '#7e194a', darkFill: '#542138', darkInk: '#ffd4e6' },
} satisfies Record<string, { name: string; lightFill: string; lightInk: string; darkFill: string; darkInk: string }>

export const VIVID_LABEL_COLORS = Object.keys(VIVID_EVENT_LABELS)
export const ALLOWED_LABEL_COLORS = new Set([...LABEL_COLORS, ...VIVID_LABEL_COLORS])

export const LABEL_COLOR_NAMES: Record<string, string> = Object.fromEntries(
  Object.entries({ ...EVENT_LABEL_PALETTE, ...VIVID_EVENT_LABELS }).map(([key, { name }]) => [key, name])
)

export function getVividEventLabelStyle(color: string | null, timed = false): CSSProperties | undefined {
  if (!color || !Object.hasOwn(VIVID_EVENT_LABELS, color)) return undefined
  const { lightFill, lightInk, darkFill, darkInk } = VIVID_EVENT_LABELS[color as keyof typeof VIVID_EVENT_LABELS]
  return {
    '--event-label-light-fill': lightFill,
    '--event-label-light-ink': lightInk,
    '--event-label-dark-fill': darkFill,
    '--event-label-dark-ink': darkInk,
    backgroundColor: timed
      ? 'color-mix(in srgb, var(--event-label-fill) 55%, transparent)'
      : 'var(--event-label-fill)',
    color: 'var(--event-label-ink)',
  } as CSSProperties
}

export function getEventLabelSolidInk(labelColor: string | null, background: string): string {
  return (labelColor && EVENT_LABEL_PALETTE[labelColor]?.solidInk) || getSolidLabelInk(background)
}

export function toEventLabelDisplayColor(color: string): string {
  return EVENT_LABEL_PALETTE[color]?.color
    ?? VIVID_EVENT_LABELS[color as keyof typeof VIVID_EVENT_LABELS]?.lightFill
    ?? color
}

export function resolveEventDisplayColor(
  labelColor: string | null,
  calendarColor?: string | null,
): string | undefined {
  if (labelColor) return toEventLabelDisplayColor(labelColor)
  return calendarColor ? toDisplayColor(calendarColor) : undefined
}

// Stored hex values are identifiers; display uses desaturated variants for calm UI.
const COLOR_DISPLAY_MAP: Record<string, string> = {
  '#f97316': '#e89454', // orange → muted warm orange
  '#3b82f6': '#6ba5f0', // blue → soft blue
  '#22c55e': '#4db87c', // green → sage green
  '#a855f7': '#b47de0', // purple → soft lavender
  '#ec4899': '#e46daa', // pink → soft rose
  '#14b8a6': '#2eb5a8', // teal → muted teal
  '#ef4444': '#e06464', // red → soft red
  '#eab308': '#c8a028', // yellow → muted amber
  '#10b981': '#30b87c', // emerald → muted emerald
  '#06b6d4': '#28b6d2', // cyan → soft cyan
  '#f59e0b': '#c89028', // amber → warm amber
  '#6b7280': '#848a96', // gray → lighter gray
}

export function toDisplayColor(color: string): string {
  return COLOR_DISPLAY_MAP[color] ?? color
}

/** Contrasting ink for the stored hex palette, including legacy custom colors. */
export function getSolidLabelInk(background: string): string {
  if (!/^#[\da-f]{6}$/i.test(background)) return '#000000'
  const linear = [1, 3, 5].map((i) => {
    const channel = parseInt(background.slice(i, i + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  const luminance = linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? '#000000' : '#ffffff'
}
