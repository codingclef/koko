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
      if (!media.matches) setCursor(null)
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
  }, [open, recurrence])

  useLayoutEffect(() => {
    if (cursor) popup.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus()
  }, [cursor])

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
          className={`absolute inset-0 h-full w-full opacity-0 ${disabled ? 'cursor-default' : 'cursor-pointer'}`}
        />
      </label>
    )
  }

  function close() {
    setCursor(null)
    trigger.current?.focus({ preventScroll: true })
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

  return (
    <>
      <button
        ref={trigger} type="button" data-testid={testId} aria-label={name} disabled={disabled}
        aria-haspopup="dialog" aria-expanded={open} onClick={() => setCursor(open ? null : new Date(initialKey + 'T00:00:00'))}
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
              close()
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
            <strong aria-live="polite" className="mr-auto ml-1.5 text-xl">{year}년 {month + 1}월</strong>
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
        </div>, document.body
      )}
    </>
  )
}
