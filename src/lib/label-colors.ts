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

type LabelPair = readonly [fill: string, ink: string]

type EventLabel = {
  name: string
  solid: LabelPair
  darkSolid?: LabelPair
  lightTimed: LabelPair
  darkTimed: LabelPair
  lightSwatchInk?: string
}

// Storage IDs stay as-is. These opaque pairs resolve the month tint in advance,
// so the form picker and grid paint the same color over different surfaces.
const EVENT_LABEL_PALETTE = {
  '#f97316': { name: '살구색', solid: ['#ed9c6c', '#59260c'], lightTimed: ['#fbe9df', '#5f3e2b'], darkTimed: ['#473023', '#f8d7c4'] },
  '#3b82f6': { name: '연한 파랑', solid: ['#739aee', '#102b5c'], lightTimed: ['#e0e9fb', '#2e3e5f'], darkTimed: ['#272f45', '#c7d7f8'] },
  '#22c55e': { name: '연두색', solid: ['#9fc65e', '#2c4304'], lightTimed: ['#eaf2dc', '#404f26'], darkTimed: ['#323b1f', '#d9e8bf'] },
  '#a855f7': { name: '라벤더', solid: ['#b68ee5', '#462263'], lightTimed: ['#efe6f9', '#49395c'], darkTimed: ['#382c42', '#e2d2f5'] },
  '#ec4899': { name: '장밋빛 분홍', solid: ['#ef87ae', '#5a1c35'], lightTimed: ['#fbe5ed', '#603646'], darkTimed: ['#472b34', '#f9cfdf'] },
  '#14b8a6': { name: '연한 청록', solid: ['#44aab6', '#00313a'], lightTimed: ['#d6ecef', '#1b4449'], darkTimed: ['#1b3436', '#b4dde2'] },
  '#ef4444': { name: '산호색', solid: ['#f17263', '#501912'], lightTimed: ['#fce0dd', '#602e28'], darkTimed: ['#482520', '#f9c7c1'] },
  '#eab308': { name: '레몬색', solid: ['#f0d15d', '#5a4100'], lightTimed: ['#fcf5db', '#605425'], darkTimed: ['#473e1f', '#f9edbe'] },
  '#10b981': { name: '비취색', solid: ['#3db888', '#053525'], lightTimed: ['#d4efe5', '#184a36'], darkTimed: ['#19372a', '#b1e3cf'] },
  '#06b6d4': { name: '연한 하늘색', solid: ['#72c8f3', '#144263'], lightTimed: ['#e0f3fc', '#2e5061'], darkTimed: ['#273b46', '#c7e9fa'] },
  '#f59e0b': { name: '꿀색', solid: ['#d69825', '#4c2902'], lightTimed: ['#f6e8cf', '#563d0f'], darkTimed: ['#412f10', '#efd6a8'] },
  '#6b7280': { name: '연한 회청색', solid: ['#939cab', '#232c3d'], lightTimed: ['#e7e9ed', '#3b3e44'], darkTimed: ['#2f3033', '#d4d7dd'] },
} satisfies Record<string, EventLabel>

const VIVID_EVENT_LABELS = {
  '#ffb786': { name: '오렌지', solid: ['#ff7518', '#5a1a00'], darkSolid: ['#ff861f', '#481a06'], lightTimed: ['#ff7d26', '#5a1a00'], darkTimed: ['#e77a1d', '#481a06'], lightSwatchInk: '#3d1600' },
  '#ffda67': { name: '골드', solid: ['#ffbf18', '#674900'], darkSolid: ['#ffc62b', '#4e3500'], lightTimed: ['#ffc326', '#674900'], darkTimed: ['#e7b328', '#4e3500'], lightSwatchInk: '#473000' },
  '#8fe7b5': { name: '그린', solid: ['#1dba5f', '#003f1b'], darkSolid: ['#007648', '#bcffdf'], lightTimed: ['#2bbe69', '#003f1b'], darkTimed: ['#016b42', '#bcffdf'], lightSwatchInk: '#062f19' },
  '#a4c7ff': { name: '코발트', solid: ['#2050d4', '#e8f1ff'], darkSolid: ['#184ed1', '#cfe6ff'], lightTimed: ['#2d5bd7', '#e8f1ff'], darkTimed: ['#1747bd', '#cfe6ff'] },
  '#dab3ff': { name: '바이올렛', solid: ['#7f25d8', '#f7ebff'], darkSolid: ['#742abc', '#eed8ff'], lightTimed: ['#8732da', '#f7ebff'], darkTimed: ['#6a27aa', '#eed8ff'] },
  '#ffaccf': { name: '핫핑크', solid: ['#f64a96', '#4d0027'], darkSolid: ['#aa1a5b', '#ffd4e6'], lightTimed: ['#f7559c', '#4d0027'], darkTimed: ['#9a1853', '#ffd4e6'], lightSwatchInk: '#350b23' },
} satisfies Record<string, EventLabel>

const EVENT_LABELS: Record<string, EventLabel> = { ...EVENT_LABEL_PALETTE, ...VIVID_EVENT_LABELS }
export const VIVID_LABEL_COLORS = Object.keys(VIVID_EVENT_LABELS)
export const ALLOWED_LABEL_COLORS = new Set([...LABEL_COLORS, ...VIVID_LABEL_COLORS])

export const LABEL_COLOR_NAMES: Record<string, string> = Object.fromEntries(
  Object.entries(EVENT_LABELS).map(([id, { name }]) => [id, name])
)

function getEventLabel(color: string | null): EventLabel | undefined {
  return color && Object.hasOwn(EVENT_LABELS, color) ? EVENT_LABELS[color] : undefined
}

export function getEventLabelStyle(color: string | null, kind: 'timed' | 'solid'): CSSProperties | undefined {
  const label = getEventLabel(color)
  if (!label) return undefined
  const [lightFill, lightInk] = kind === 'timed' ? label.lightTimed : label.solid
  const [darkFill, darkInk] = kind === 'timed' ? label.darkTimed : label.darkSolid ?? label.solid
  return {
    '--event-label-light-fill': lightFill,
    '--event-label-light-ink': lightInk,
    '--event-label-dark-fill': darkFill,
    '--event-label-dark-ink': darkInk,
    // Keep the existing vivid swatch rim when only the light check/text ink changed.
    '--event-label-light-swatch-ink': label.lightSwatchInk ?? lightInk,
    backgroundColor: 'var(--event-label-fill)',
    color: 'var(--event-label-ink)',
  } as CSSProperties
}

export function toEventLabelDisplayColor(color: string): string {
  return getEventLabel(color)?.solid[0] ?? color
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
