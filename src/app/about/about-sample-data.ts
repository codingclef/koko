import type { AboutLocale } from './about-copy'

export type SampleCalendarScope = 'family' | 'personal'
export type SampleCalendarFilter = 'all' | SampleCalendarScope
export type SampleEventTone = 'orange' | 'teal' | 'sky' | 'rose'

export interface SampleCalendarEvent {
  id: string
  day: number
  scope: SampleCalendarScope
  tone: SampleEventTone
  time: string
  recurring?: 'weeklySat' | 'weeklyWed'
  title: Record<AboutLocale, string>
}

export interface SampleCalendarDay {
  day: number
  dowIndex: number // 0 Sun .. 6 Sat
  isSunday?: boolean
  isSaturday?: boolean
  lunar?: string
  holiday?: Record<AboutLocale, string>
}

export const SAMPLE_DAYS: readonly SampleCalendarDay[] = [
  { day: 3, dowIndex: 0, isSunday: true, lunar: '3.17' },
  { day: 4, dowIndex: 1 },
  {
    day: 5,
    dowIndex: 2,
    isSunday: true,
    holiday: { ko: '어린이날', ja: 'こどもの日' },
  },
  { day: 6, dowIndex: 3 },
  { day: 7, dowIndex: 4 },
  { day: 8, dowIndex: 5 },
  { day: 9, dowIndex: 6, isSaturday: true, lunar: '3.23' },
]

export const DEFAULT_SELECTED_DAY = 9

export const INITIAL_CALENDAR_EVENTS: readonly SampleCalendarEvent[] = [
  {
    id: 'outing',
    day: 5,
    scope: 'family',
    tone: 'rose',
    time: '11:00',
    title: { ko: '가족 나들이', ja: '家族でお出かけ' },
  },
  {
    id: 'recycle-base',
    day: 6,
    scope: 'family',
    tone: 'teal',
    time: '08:00',
    recurring: 'weeklyWed',
    title: { ko: '분리수거', ja: '資源ごみ' },
  },
  {
    id: 'clinic',
    day: 8,
    scope: 'personal',
    tone: 'sky',
    time: '15:30',
    title: { ko: '소아과 검진', ja: '小児科の健診' },
  },
  {
    id: 'grocery',
    day: 9,
    scope: 'family',
    tone: 'orange',
    time: '10:30',
    title: { ko: '주말 장보기', ja: '週末の買い出し' },
  },
  {
    id: 'swim',
    day: 9,
    scope: 'personal',
    tone: 'teal',
    time: '14:00',
    recurring: 'weeklySat',
    title: { ko: '수영 강습', ja: 'スイミング教室' },
  },
]

export const QUICK_ADD_DINNER_EVENT: SampleCalendarEvent = {
  id: 'quick-dinner',
  day: 9,
  scope: 'family',
  tone: 'orange',
  time: '18:30',
  title: { ko: '저녁 외식', ja: '家族で外食' },
}

export const QUICK_ADD_RECYCLE_EVENT: SampleCalendarEvent = {
  id: 'quick-recycle',
  day: 6,
  scope: 'family',
  tone: 'teal',
  time: '08:30',
  recurring: 'weeklyWed',
  title: { ko: '매주 수요일 분리수거', ja: '資源ごみの日' },
}

export type SampleReminderGroup = 'all' | 'life' | 'grocery'
export type SampleReminderMode = 'delete' | 'strikethrough'

export interface SampleReminderItem {
  id: string
  checked: boolean
  label: Record<AboutLocale, string>
}

export interface SampleReminderList {
  id: 'grocery' | 'travel'
  group: Exclude<SampleReminderGroup, 'all'>
  mode: SampleReminderMode
  title: Record<AboutLocale, string>
  items: readonly SampleReminderItem[]
  extraItem: SampleReminderItem
}

export const INITIAL_REMINDER_LISTS: readonly SampleReminderList[] = [
  {
    id: 'grocery',
    group: 'grocery',
    mode: 'delete',
    title: { ko: '이번 주 장보기', ja: '今週の買い物' },
    items: [
      { id: 'milk', checked: false, label: { ko: '우유 1L', ja: '牛乳 1L' } },
      { id: 'eggs', checked: false, label: { ko: '달걀 1판', ja: 'たまご 1パック' } },
      { id: 'tomato', checked: false, label: { ko: '방울토마토', ja: 'ミニトマト' } },
    ],
    extraItem: { id: 'bread', checked: false, label: { ko: '식빵', ja: '食パン' } },
  },
  {
    id: 'travel',
    group: 'life',
    mode: 'strikethrough',
    title: { ko: '주말 여행 준비물', ja: '週末旅行の持ち物' },
    items: [
      { id: 'battery', checked: true, label: { ko: '보조배터리', ja: 'モバイルバッテリー' } },
      { id: 'clothes', checked: false, label: { ko: '아이 여벌옷', ja: '子どもの着替え' } },
      { id: 'medicine', checked: false, label: { ko: '상비약 파우치', ja: '常備薬ポーチ' } },
    ],
    extraItem: { id: 'sunscreen', checked: false, label: { ko: '선크림', ja: '日焼け止め' } },
  },
]

export interface SampleThemeOption {
  id: string
  name: Record<AboutLocale, string>
  swatch: string
  softBg: string
  softBorder: string
  softText: string
  darkSoftBg: string
  darkSoftText: string
}

export const KOKO_THEMES: readonly SampleThemeOption[] = [
  {
    id: 'tangerine',
    name: { ko: '탠저린', ja: 'タンジェリン' },
    swatch: '#f97316',
    softBg: '#fff7ed',
    softBorder: '#fdba74',
    softText: '#c2410c',
    darkSoftBg: 'rgba(249, 115, 22, 0.16)',
    darkSoftText: '#fdba74',
  },
  {
    id: 'sage',
    name: { ko: '세이지', ja: 'セージ' },
    swatch: '#14b8a6',
    softBg: '#f0fdfa',
    softBorder: '#5eead4',
    softText: '#0f766e',
    darkSoftBg: 'rgba(20, 184, 166, 0.16)',
    darkSoftText: '#5eead4',
  },
  {
    id: 'ocean',
    name: { ko: '오션', ja: 'オーシャン' },
    swatch: '#0ea5e9',
    softBg: '#f0f9ff',
    softBorder: '#7dd3fc',
    softText: '#0369a1',
    darkSoftBg: 'rgba(14, 165, 233, 0.16)',
    darkSoftText: '#7dd3fc',
  },
  {
    id: 'rose',
    name: { ko: '로즈', ja: 'ローズ' },
    swatch: '#f43f5e',
    softBg: '#fff1f2',
    softBorder: '#fda4af',
    softText: '#be123c',
    darkSoftBg: 'rgba(244, 63, 94, 0.16)',
    darkSoftText: '#fda4af',
  },
  {
    id: 'violet',
    name: { ko: '바이올렛', ja: 'バイオレット' },
    swatch: '#8b5cf6',
    softBg: '#f5f3ff',
    softBorder: '#c4b5fd',
    softText: '#6d28d9',
    darkSoftBg: 'rgba(139, 92, 246, 0.16)',
    darkSoftText: '#c4b5fd',
  },
  {
    id: 'denim',
    name: { ko: '데님', ja: 'デニム' },
    swatch: '#6366f1',
    softBg: '#eef2ff',
    softBorder: '#a5b4fc',
    softText: '#4338ca',
    darkSoftBg: 'rgba(99, 102, 241, 0.16)',
    darkSoftText: '#a5b4fc',
  },
  {
    id: 'mulberry',
    name: { ko: '멀베리', ja: 'マルベリー' },
    swatch: '#ba6793',
    softBg: '#fff1f7',
    softBorder: '#e7afce',
    softText: '#833a65',
    darkSoftBg: 'rgba(186, 103, 147, 0.2)',
    darkSoftText: '#f2c2db',
  },
  {
    id: 'celadon',
    name: { ko: '셀라돈', ja: 'セラドン' },
    swatch: '#4ca28a',
    softBg: '#edf7f2',
    softBorder: '#9fd4c2',
    softText: '#206350',
    darkSoftBg: 'rgba(76, 162, 138, 0.2)',
    darkSoftText: '#9fd4c2',
  },
]
