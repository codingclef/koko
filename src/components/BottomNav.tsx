'use client'

import { CalendarDays, ListChecks, Settings } from 'lucide-react'
import type { Tab } from '@/types/tabs'

const navItems: { id: Tab; icon: typeof CalendarDays; label: string }[] = [
  { id: 'calendar', icon: CalendarDays, label: '캘린더' },
  { id: 'reminders', icon: ListChecks, label: '리마인더' },
  { id: 'settings', icon: Settings, label: '설정' },
]

interface Props {
  activeTab: Tab
  onTabChange: (tab: Tab) => void
}

export function BottomNav({ activeTab, onTabChange }: Props) {
  return (
    <nav aria-label="주 메뉴" className="shrink-0 bg-white dark:bg-stone-950 border-t border-stone-100 dark:border-stone-800">
      <div className="max-w-lg mx-auto flex">
        {navItems.map(({ id, icon: Icon, label }) => {
          const active = activeTab === id
          return (
            <button
              key={id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => onTabChange(id)}
              className={`flex-1 flex flex-col items-center gap-1 py-2.5 text-xs font-medium transition-colors ${
                active
                  ? 'font-semibold text-accent-700 dark:text-accent-300'
                  : 'text-stone-600 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'
              }`}
            >
              <Icon size={22} strokeWidth={active ? 2.5 : 1.8} />
              {label}
            </button>
          )
        })}
      </div>
    </nav>
  )
}
