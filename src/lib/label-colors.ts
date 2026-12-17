export const ALLOWED_LABEL_COLORS = new Set([
  '#f97316', '#3b82f6', '#22c55e', '#a855f7', '#ec4899', '#14b8a6',
  '#ef4444', '#eab308', '#10b981', '#06b6d4', '#f59e0b', '#6b7280',
])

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
const EVENT_LABEL_PALETTE: Record<string, { name: string; color: string }> = {
  '#f97316': { name: '살구색', color: '#e79f75' },
  '#3b82f6': { name: '연한 파랑', color: '#789be5' },
  '#22c55e': { name: '연두색', color: '#a2c46b' },
  '#a855f7': { name: '라벤더', color: '#b491de' },
  '#ec4899': { name: '장밋빛 분홍', color: '#e88cae' },
  '#14b8a6': { name: '연한 청록', color: '#53a8b3' },
  '#ef4444': { name: '산호색', color: '#e9796b' },
  '#eab308': { name: '레몬색', color: '#edd26f' },
  '#10b981': { name: '비취색', color: '#50b58b' },
  '#06b6d4': { name: '연한 하늘색', color: '#7dc7ed' },
  '#f59e0b': { name: '꿀색', color: '#d19a3f' },
  '#6b7280': { name: '연한 회청색', color: '#949ca9' },
}

export const LABEL_COLOR_NAMES: Record<string, string> = Object.fromEntries(
  Object.entries(EVENT_LABEL_PALETTE).map(([key, { name }]) => [key, name])
)

export function toEventLabelDisplayColor(color: string): string {
  return EVENT_LABEL_PALETTE[color]?.color ?? color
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
