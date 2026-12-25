'use client'

import { Photo } from '@/components/photos/Photo'

import { useEffect, useRef, useState } from 'react'
import { Calendar as CalendarIcon, Loader2, Plus, Share, X } from 'lucide-react'
import {
  getCalendarEventsForExport,
  getCalendarMembers,
  getCalendarMembersForCalendars,
  type Calendar,
  type CalendarMember,
  type FamilyMember,
} from '@/lib/calendar'
import { exportCalendarIcs } from '@/lib/ics'
import { CalendarDetailScreen } from '@/components/calendar/CalendarDetailScreen'

const FAMILY_CALENDAR_NAME = '가족 전체 일정'

function formatCalendarExportLabel(calendarName: string): string {
  const trimmed = calendarName.trim()
  return trimmed.endsWith('일정') ? trimmed : `${trimmed} 일정`
}

interface Props {
  familyId?: string | null
  calendars: Calendar[]
  familyMembers: FamilyMember[]
  currentUserId: string
  onClose: () => void
  onAdd: () => void
  onSave: (calendarId: string, name: string, color: string, memberIds: string[] | null) => Promise<void>
  onDelete: (calendarId: string) => Promise<void>
}

type View = 'list' | 'detail'
type MemberMap = Record<string, CalendarMember[]>
type ExportNotice = { tone: 'info' | 'error'; message: string }

export function CalendarListSheet({
  familyId,
  calendars,
  familyMembers,
  currentUserId,
  onClose,
  onAdd,
  onSave,
  onDelete,
}: Props) {
  // ── 리스트 뷰 ──────────────────────────────────────────────
  const [memberMap, setMemberMap] = useState<MemberMap>({})
  const [exportingKey, setExportingKey] = useState<string | null>(null)
  const [exportNotice, setExportNotice] = useState<ExportNotice | null>(null)
  const resolvedFamilyId = familyId ?? calendars[0]?.family_id ?? null
  const mountedRef = useRef(true)
  const exportingRef = useRef(false)
  const exportSessionRef = useRef(0)
  const familyIdRef = useRef(resolvedFamilyId)
  familyIdRef.current = resolvedFamilyId

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      exportSessionRef.current += 1
    }
  }, [])

  useEffect(() => {
    if (calendars.length === 0) return
    getCalendarMembersForCalendars(calendars.map((c) => c.id))
      .then((members) => {
        const map: MemberMap = {}
        for (const m of members) {
          if (!map[m.calendar_id]) map[m.calendar_id] = []
          map[m.calendar_id].push(m)
        }
        setMemberMap(map)
      })
      .catch((e) => console.error('[CalendarListSheet] load members failed:', e))
  }, [calendars])

  const getMemberName = (userId: string) =>
    familyMembers.find((m) => m.user_id === userId)?.display_name ?? '?'

  const getInitial = (userId: string) => getMemberName(userId).charAt(0).toUpperCase()

  // ── 상세 뷰 ────────────────────────────────────────────────
  const [view, setView] = useState<View>('list')
  const [selectedCalendar, setSelectedCalendar] = useState<Calendar | null>(null)
  const [memberIds, setMemberIds] = useState<string[] | null>(null)
  const [memberLoadError, setMemberLoadError] = useState(false)
  // 빠른 선택 전환 시 이전 요청의 응답이 뒤늦게 도착하는 것을 방지
  const memberLoadSeqRef = useRef(0)

  const handleSelectCalendar = (cal: Calendar) => {
    exportSessionRef.current += 1
    setExportNotice(null)
    setSelectedCalendar(cal)
    setMemberIds(null)
    setMemberLoadError(false)
    setView('detail')

    const seq = ++memberLoadSeqRef.current
    getCalendarMembers(cal.id)
      .then((members) => {
        if (seq !== memberLoadSeqRef.current) return
        setMemberIds(members.map((m) => m.user_id))
      })
      .catch((e) => {
        if (seq !== memberLoadSeqRef.current) return
        console.error('[CalendarListSheet] getCalendarMembers failed:', e)
        setMemberLoadError(true)
      })
  }

  const handleBack = () => {
    setView('list')
    setSelectedCalendar(null)
    setMemberIds(null)
    setMemberLoadError(false)
  }

  const handleExport = async (calendarId: string | null, calendarName: string) => {
    if (exportingRef.current || !resolvedFamilyId) return
    const key = calendarId ?? 'family'
    const session = exportSessionRef.current
    const targetFamilyId = resolvedFamilyId
    exportingRef.current = true
    setExportingKey(key)
    setExportNotice(null)
    try {
      const events = await getCalendarEventsForExport(targetFamilyId, calendarId)
      if (!mountedRef.current || exportSessionRef.current !== session || familyIdRef.current !== targetFamilyId) {
        return
      }
      if (events.length === 0) {
        setExportNotice({ tone: 'info', message: `${calendarName}에 내보낼 일정이 없어요.` })
        return
      }
      const result = await exportCalendarIcs(calendarName, events)
      if (!mountedRef.current || exportSessionRef.current !== session) {
        return
      }
      const label = formatCalendarExportLabel(calendarName)
      if (result === 'downloaded') {
        setExportNotice({ tone: 'info', message: `${label} ${events.length}건을 .ics 파일로 저장했어요.` })
      } else if (result === 'shared') {
        setExportNotice({ tone: 'info', message: `${label} ${events.length}건을 내보냈어요.` })
      }
    } catch (e) {
      if (!mountedRef.current || exportSessionRef.current !== session) return
      console.error('[CalendarListSheet] export failed:', e)
      setExportNotice({ tone: 'error', message: '일정을 내보내지 못했어요. 다시 시도해주세요.' })
    } finally {
      exportingRef.current = false
      if (mountedRef.current) {
        setExportingKey(null)
      }
    }
  }

  return (
    <div className="fixed inset-0 z-[70] bg-white dark:bg-stone-950 overflow-hidden">
      {/* 리스트 뷰 */}
      {view === 'list' && (
        <div className="flex flex-col h-full">
          {/* 헤더 */}
          <div className="flex items-center justify-between px-4 shrink-0 koko-fullscreen-list-header">
            <h1 className="text-xl font-bold text-stone-800 dark:text-stone-100">캘린더 리스트</h1>
            <button
              onClick={onClose}
              aria-label="닫기"
              className="flex items-center justify-center min-h-[44px] min-w-[44px] rounded-xl text-stone-400 hover:text-stone-600 dark:hover:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
            >
              <X size={22} />
            </button>
          </div>

          {exportNotice && (
            <div className="px-4 pb-2 shrink-0">
              <p
                role={exportNotice.tone === 'error' ? 'alert' : 'status'}
                className={`rounded-xl px-3.5 py-2.5 text-sm ${
                  exportNotice.tone === 'error'
                    ? 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                    : 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-200'
                }`}
              >
                {exportNotice.message}
              </p>
            </div>
          )}

          {/* 목록 */}
          <div className="flex-1 overflow-y-auto px-4 pb-safe space-y-2">
            {/* 기본 캘린더 (가족 전체 일정) */}
            <div>
              <p className="text-xs text-stone-400 dark:text-stone-500 mb-2">
                기본 캘린더
              </p>
              <div className="w-full flex items-center gap-4 p-3 rounded-2xl bg-stone-50/70 dark:bg-stone-900/60">
                <div className="w-16 h-16 rounded-2xl shrink-0 bg-accent-500 flex items-center justify-center text-white">
                  <CalendarIcon size={26} aria-hidden="true" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-stone-800 dark:text-stone-100 truncate">
                    {FAMILY_CALENDAR_NAME}
                  </p>
                  <p className="text-xs text-stone-500 dark:text-stone-400 mt-1 truncate">
                    가족 모두가 함께 보는 기본 캘린더
                  </p>
                </div>
                {resolvedFamilyId && (
                  <button
                    type="button"
                    onClick={() => void handleExport(null, FAMILY_CALENDAR_NAME)}
                    disabled={exportingKey !== null}
                    aria-busy={exportingKey === 'family'}
                    aria-label={`${FAMILY_CALENDAR_NAME} 내보내기 (.ics)`}
                    title="외부 캘린더로 내보내기 (.ics)"
                    className="flex items-center justify-center min-h-[44px] min-w-[44px] rounded-xl text-stone-500 hover:text-stone-800 hover:bg-stone-200/70 dark:text-stone-400 dark:hover:text-stone-100 dark:hover:bg-stone-800 transition-colors shrink-0 disabled:opacity-50"
                  >
                    {exportingKey === 'family' ? (
                      <Loader2 size={19} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Share size={19} aria-hidden="true" />
                    )}
                  </button>
                )}
              </div>
            </div>

            <p className="text-xs text-stone-400 dark:text-stone-500 pt-2 mb-2">
              캘린더 ({calendars.length})
            </p>

            {calendars.map((cal) => {
              const members = memberMap[cal.id] ?? []
              const visibleMembers = members.slice(0, 3)
              const overflow = members.length - visibleMembers.length

              return (
                <div
                  key={cal.id}
                  className="w-full flex items-center gap-1 rounded-2xl hover:bg-stone-50 dark:hover:bg-stone-900 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => handleSelectCalendar(cal)}
                    className="flex-1 min-w-0 flex items-center gap-4 p-3 text-left"
                  >
                    {/* 캘린더 색상 썸네일 */}
                    <div
                      className="w-16 h-16 rounded-2xl shrink-0 overflow-hidden"
                      style={{ backgroundColor: cal.color }}
                    >
                      <Photo tab="calendar" kind="cover" id={cal.id} />
                    </div>

                    {/* 이름 + 멤버 아바타 */}
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-stone-800 dark:text-stone-100 truncate">
                        {cal.name}
                      </p>
                      {members.length > 0 && (
                        <div className="flex items-center gap-1 mt-1.5">
                          <div className="flex -space-x-1.5">
                            {visibleMembers.map((m) => (
                              <div
                                key={m.user_id}
                                className="w-6 h-6 rounded-full overflow-hidden flex items-center justify-center text-[10px] font-bold text-white ring-2 ring-white dark:ring-stone-950"
                                style={{ backgroundColor: cal.color }}
                                title={getMemberName(m.user_id)}
                              >
                                <Photo tab="calendar" kind="profile" id={m.user_id}>{getInitial(m.user_id)}</Photo>
                              </div>
                            ))}
                            {overflow > 0 && (
                              <div className="w-6 h-6 rounded-full bg-stone-300 dark:bg-stone-600 flex items-center justify-center text-[10px] font-bold text-stone-600 dark:text-stone-300 ring-2 ring-white dark:ring-stone-950">
                                +{overflow}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </button>

                  {resolvedFamilyId && (
                    <button
                      type="button"
                      onClick={() => void handleExport(cal.id, cal.name)}
                      disabled={exportingKey !== null}
                      aria-busy={exportingKey === cal.id}
                      aria-label={`${cal.name} 내보내기 (.ics)`}
                      title="외부 캘린더로 내보내기 (.ics)"
                      className="flex items-center justify-center min-h-[44px] min-w-[44px] rounded-xl text-stone-500 hover:text-stone-800 hover:bg-stone-100 dark:text-stone-400 dark:hover:text-stone-100 dark:hover:bg-stone-800 transition-colors shrink-0 disabled:opacity-50"
                    >
                      {exportingKey === cal.id ? (
                        <Loader2 size={19} className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Share size={19} aria-hidden="true" />
                      )}
                    </button>
                  )}

                  <span
                    aria-hidden="true"
                    className="pr-3 py-3 text-stone-300 dark:text-stone-600 text-lg select-none pointer-events-none shrink-0"
                  >
                    ›
                  </span>
                </div>
              )
            })}

            {/* 새 캘린더 만들기 */}
            <button
              onClick={onAdd}
              className="w-full flex items-center gap-4 p-3 rounded-2xl hover:bg-stone-50 dark:hover:bg-stone-900 transition-colors text-left"
            >
              <div className="w-16 h-16 rounded-2xl bg-stone-100 dark:bg-stone-800 flex items-center justify-center shrink-0">
                <Plus size={28} className="text-stone-400 dark:text-stone-500" />
              </div>
              <p className="text-stone-400 dark:text-stone-500 font-medium">새로운 캘린더 만들기</p>
            </button>
          </div>
        </div>
      )}

      {/* 상세 뷰 — 리스트 위에 absolute로 덮어씌움 */}
      {view === 'detail' && selectedCalendar && (
        <CalendarDetailScreen
          calendar={selectedCalendar}
          memberIds={memberIds}
          memberLoadError={memberLoadError}
          familyMembers={familyMembers}
          currentUserId={currentUserId}
          onBack={handleBack}
          onSave={onSave}
          onDelete={onDelete}
        />
      )}
    </div>
  )
}
