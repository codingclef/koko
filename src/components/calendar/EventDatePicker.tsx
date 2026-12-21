'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'

const weekdays = ['일', '월', '화', '수', '목', '금', '토']

function dateLabel(date: Date) {
  return `${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일 (${weekdays[date.getDay()]})`
}

function dateKey(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, i) => String(part).padStart(i === 0 ? 4 : 2, '0')).join('-')
}

type Props = {
  field: 'start' | 'end' | 'recurrence-end'
  className: string
  value: string
  min?: string
  max?: string
  disabled?: boolean
  onChange: (date: string) => void
}

export function EventDatePicker({ field, className, value, min, max, disabled = false, onChange }: Props) {
  const [desktop, setDesktop] = useState(false)
  const [cursor, setCursor] = useState<Date | null>(null)
  const [jumpList, setJumpList] = useState<'year' | 'month' | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const selected = new Date(value + 'T00:00:00')
  const recurrence = field === 'recurrence-end'
  const label = { start: '시작 날짜', end: '종료 날짜', 'recurrence-end': '반복 종료일' }[field]
  const content = recurrence ? (
    <>
      <span className="text-sm text-stone-700 dark:text-stone-300">종료일</span>
      <span className="text-sm text-stone-500 dark:text-stone-400">{value}</span>
    </>
  ) : (
    <span className="relative z-10 pointer-events-none whitespace-nowrap">{dateLabel(selected)}</span>
  )
  const name = label + ' ' + dateLabel(selected)
  const testId = field + '-date-button'
  const open = cursor !== null

  useEffect(() => {
    const media = window.matchMedia?.('(min-width: 640px) and (pointer: fine)')
    if (!media) return
    function update() {
      setDesktop(media.matches)
      if (!media.matches) { setCursor(null); setJumpList(null) }
    }
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  useLayoutEffect(() => {
    const panel = popup.current
    const button = trigger.current
    if (!open || !panel || !button) return
    function position() {
      if (!button || !panel) return
      const { left, right, bottom, top } = button.getBoundingClientRect()
      const limit = window.innerHeight - panel.offsetHeight - 8
      const above = top - panel.offsetHeight - 8
      const anchor = recurrence ? right - panel.offsetWidth : left
      panel.style.left = Math.max(8, Math.min(anchor, window.innerWidth - panel.offsetWidth - 8)) + 'px'
      panel.style.top = (bottom + 8 <= limit ? bottom + 8 : above >= 8 ? above : Math.max(8, limit)) + 'px'
    }
    function dismiss(event: Event) {
      const target = event.target as Node
      if (!panel?.contains(target) && !button?.contains(target)) setCursor(null)
    }
    position()
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [open, recurrence, jumpList])

  useLayoutEffect(() => {
    if (cursor && !jumpList) popup.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus()
  }, [cursor, jumpList])

  useLayoutEffect(() => {
    if (jumpList) {
      const target = popup.current?.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]:not(:disabled)')
        ?? popup.current?.querySelector<HTMLButtonElement>('[role="option"]:not(:disabled)')
      target?.focus()
    }
  }, [jumpList])

  function inRange(key: string) {
    return !!key && (!min || key >= min) && (!max || key <= max)
  }

  if (!desktop) {
    return (
      <label data-testid={testId} className={className} onClick={event => {
        const input = event.currentTarget.control as HTMLInputElement
        if (disabled || !input.showPicker) return
        event.preventDefault()
        input.focus({ preventScroll: true })
        input.showPicker()
      }}>
        {content}
        <input
          type="date" value={value} min={min} max={max} disabled={disabled} aria-label={recurrence ? label : name}
          onChange={event => {
            const key = event.target.value
            if (!recurrence || inRange(key)) onChange(key)
          }}
          className={`absolute inset-0 h-full w-full pwa-focus-min opacity-0 ${disabled ? 'cursor-default' : 'cursor-pointer'}`}
        />
      </label>
    )
  }

  function close() {
    setCursor(null)
    setJumpList(null)
    trigger.current?.focus({ preventScroll: true })
  }

  function jumpTo(year: number, month: number) {
    if (!cursor) return
    const lastDay = new Date(year, month + 1, 0).getDate()
    let next = new Date(year, month, Math.min(cursor.getDate(), lastDay))
    if (min && dateKey(next) < min) next = new Date(min + 'T00:00:00')
    if (max && dateKey(next) > max) next = new Date(max + 'T00:00:00')
    setCursor(next)
    setJumpList(null)
  }

  function choose(key: string) {
    onChange(key)
    close()
  }

  // An existing end date can fall outside the range after moving the event.
  const initialKey = min && value < min ? min : max && value > max ? max : value
  const current = cursor ?? selected
  const year = current.getFullYear()
  const month = current.getMonth()
  const offset = new Date(year, month, 1).getDay()
  const today = dateKey(new Date())
  const nav = 'disabled:opacity-30 grid size-11 place-items-center rounded-xl text-accent-700 dark:text-accent-300 hover:bg-stone-100 dark:hover:bg-stone-800'
  const thisYear = new Date().getFullYear()
  const rangeYears = [thisYear - 10, thisYear + 20, selected.getFullYear(), year,
    ...(min ? [Number(min.slice(0, 4))] : []), ...(max ? [Number(max.slice(0, 4))] : [])]
  const firstYear = Math.min(...rangeYears)
  const lastYear = Math.max(...rangeYears)
  const years = Array.from({ length: lastYear - firstYear + 1 }, (_, i) => firstYear + i)
  const yearDisabled = (y: number) =>
    (!!min && y < Number(min.slice(0, 4))) || (!!max && y > Number(max.slice(0, 4)))
  const monthDisabled = (m: number) =>
    (!!min && dateKey(new Date(year, m + 1, 0)) < min) ||
    (!!max && dateKey(new Date(year, m, 1)) > max)

  return (
    <>
      <button
        ref={trigger} type="button" data-testid={testId} aria-label={name} disabled={disabled}
        aria-haspopup="dialog" aria-expanded={open} onClick={() => { setJumpList(null); setCursor(open ? null : new Date(initialKey + 'T00:00:00')) }}
        className={`${className} whitespace-nowrap aria-expanded:ring-2 aria-expanded:ring-accent-700 dark:aria-expanded:ring-accent-300`}
      >
        {content}
      </button>
      {cursor && createPortal(
        <div
          ref={popup} role="dialog" aria-label={label}
          className="fixed z-[100] max-h-[calc(100dvh-16px)] w-[396px] overflow-y-auto rounded-[20px] border border-stone-200 bg-white p-[15px] text-stone-900 shadow-xl dark:border-stone-700 dark:bg-stone-900 dark:text-stone-50"
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              if (jumpList) setJumpList(null)
              else close()
              return
            }
            if (jumpList) {
              const cols = jumpList === 'year' ? 4 : 3
              const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[event.key]
              if (!step) return
              event.preventDefault()
              const options = Array.from(
                popup.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? []
              )
              const index = options.indexOf(document.activeElement as HTMLButtonElement)
              options[Math.max(0, Math.min(options.length - 1, index + step))]?.focus()
              return
            }
            const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]
            if (!step) return
            event.preventDefault()
            const next = new Date(year, month, cursor.getDate() + step)
            if (inRange(dateKey(next))) setCursor(next)
          }}
        >
          <div className="mb-2 flex items-center">
            <span className="mr-auto ml-1.5 flex items-center gap-1 text-xl font-bold">
              <span aria-live="polite" className="sr-only">{year}년 {month + 1}월</span>
              <button type="button" aria-label="연도 선택" aria-haspopup="listbox" aria-expanded={jumpList === 'year'}
                onClick={() => setJumpList(jumpList === 'year' ? null : 'year')}
                className="rounded-lg px-1 hover:bg-stone-100 dark:hover:bg-stone-800">{year}년</button>
              <button type="button" aria-label="월 선택" aria-haspopup="listbox" aria-expanded={jumpList === 'month'}
                onClick={() => setJumpList(jumpList === 'month' ? null : 'month')}
                className="rounded-lg px-1 hover:bg-stone-100 dark:hover:bg-stone-800">{month + 1}월</button>
            </span>
            <button type="button" className={nav} aria-label="이전 달"
              disabled={!!min && dateKey(new Date(year, month, 0)) < min}
              onClick={() => {
                const prev = new Date(year, month - 1, 1)
                setCursor(min && dateKey(prev) < min ? new Date(min + 'T00:00:00') : prev)
              }}><ChevronLeft /></button>
            <button type="button" className={nav} disabled={!inRange(today)} onClick={() => choose(today)}>오늘</button>
            <button type="button" className={nav} aria-label="다음 달"
              disabled={!!max && dateKey(new Date(year, month + 1, 1)) > max}
              onClick={() => setCursor(new Date(year, month + 1, 1))}><ChevronRight /></button>
          </div>
          {jumpList === 'year' ? (
            <div role="listbox" aria-label="연도" className="grid max-h-[320px] grid-cols-4 gap-1 overflow-y-auto">
              {years.map(y => (
                <button key={y} type="button" role="option" aria-selected={y === year} disabled={yearDisabled(y)}
                  onClick={() => jumpTo(y, month)}
                  className={`rounded-xl py-2.5 text-base font-medium tabular-nums disabled:opacity-30 ${y === year
                    ? 'bg-accent-700 text-white dark:bg-accent-300 dark:text-stone-950'
                    : 'hover:bg-stone-100 dark:hover:bg-stone-800'}`}>{y}년</button>
              ))}
            </div>
          ) : jumpList === 'month' ? (
            <div role="listbox" aria-label="월" className="grid grid-cols-3 gap-1">
              {Array.from({ length: 12 }, (_, m) => (
                <button key={m} type="button" role="option" aria-selected={m === month} disabled={monthDisabled(m)}
                  onClick={() => jumpTo(year, m)}
                  className={`rounded-xl py-3 text-base font-medium disabled:opacity-30 ${m === month
                    ? 'bg-accent-700 text-white dark:bg-accent-300 dark:text-stone-950'
                    : 'hover:bg-stone-100 dark:hover:bg-stone-800'}`}>{m + 1}월</button>
              ))}
            </div>
          ) : (
          <div className="grid grid-cols-7 text-center">
            {weekdays.map(day => <span key={day} className="text-[15px] leading-8 text-stone-500 dark:text-stone-400">{day}</span>)}
            {Array.from({ length: 42 }, (_, index) => {
              const day = new Date(year, month, index + 1 - offset)
              const key = dateKey(day)
              return (
                <button
                  type="button" key={key} aria-label={dateLabel(day)} aria-pressed={key === value}
                  tabIndex={key === dateKey(cursor) ? 0 : -1} disabled={!inRange(key)}
                  onClick={() => choose(key)}
                  className={`aspect-square rounded-full text-lg font-medium tabular-nums disabled:opacity-30 ${key === value
                    ? 'bg-accent-700 text-white dark:bg-accent-300 dark:text-stone-950'
                    : 'hover:bg-stone-100 dark:hover:bg-stone-800'} ${day.getMonth() !== month && key !== value ? 'text-stone-500 dark:text-stone-400' : ''}`}
                >
                  {day.getDate()}
                </button>
              )
            })}
          </div>
          )}
        </div>, document.body
      )}
    </>
  )
}
