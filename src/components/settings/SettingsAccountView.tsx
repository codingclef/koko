'use client'

import { useState, type RefObject } from 'react'
import { LogOut, Pencil, X } from 'lucide-react'
import type { User } from '@supabase/supabase-js'
import { PhotoEditor } from '@/components/photos/Photo'
import { updateMyDisplayName } from '@/lib/family'
import styles from '@/components/tabs/SettingsTab.module.css'
import { EDIT_INPUT, EDIT_SAVE, GroupTitle } from './SettingsPrimitives'

interface Props {
  user: User | null
  profileName: string
  myDisplayName: string | null
  logoutButtonRef: RefObject<HTMLButtonElement | null>
  onDisplayNameSaved: (name: string) => void
  onRequestLogout: () => void
}

export function SettingsAccountView({
  user,
  profileName,
  myDisplayName,
  logoutButtonRef,
  onDisplayNameSaved,
  onRequestLogout,
}: Props) {
  const [editingName, setEditingName] = useState(false)
  const [nameInput, setNameInput] = useState('')
  const [savingName, setSavingName] = useState(false)
  const [nameError, setNameError] = useState(false)

  const handleStartEditName = () => {
    setNameError(false)
    setNameInput(myDisplayName ?? '')
    setEditingName(true)
  }

  const handleSaveName = async () => {
    if (!user || !nameInput.trim()) return
    setNameError(false)
    setSavingName(true)
    try {
      await updateMyDisplayName(user.id, nameInput.trim())
      onDisplayNameSaved(nameInput.trim())
      setEditingName(false)
    } catch (e) {
      console.error('[SettingsTab] updateMyDisplayName failed:', e)
      setNameError(true)
    } finally {
      setSavingName(false)
    }
  }

  return (
    <>
      {user && <PhotoEditor tab="settings" kind="profile" id={user.id} fallback={Array.from(profileName)[0]?.toUpperCase()} />}
      <GroupTitle>내 정보</GroupTitle>
      <div className={styles.card}>
        {myDisplayName !== null && (editingName ? (
          <form className={styles.row} onSubmit={(event) => { event.preventDefault(); void handleSaveName() }}>
            <input
              aria-label="이름" autoFocus value={nameInput}
              onChange={(event) => setNameInput(event.target.value)}
              placeholder="이름 입력" maxLength={20} className={`${EDIT_INPUT} flex-1`}
            />
            <button className={EDIT_SAVE} disabled={savingName || !nameInput.trim()}>저장</button>
            <button type="button" aria-label="이름 편집 취소" onClick={() => { setNameError(false); setEditingName(false) }} className="grid min-h-11 min-w-11 place-items-center rounded-xl"><X size={17} aria-hidden="true" /></button>
          </form>
        ) : (
          <button type="button" className={styles.row} onClick={handleStartEditName}>
            <span className={styles.label}>이름</span>
            <span className={`${styles.value} max-w-1/2 truncate`}>{myDisplayName}</span>
            <Pencil size={16} className={`${styles.accent} shrink-0`} aria-hidden="true" />
          </button>
        ))}
        <div className={`${styles.row} ${styles.flush}`}>
          <span className={styles.label}>이메일</span>
          <span className={`${styles.value} min-w-0 max-w-[72%] [overflow-wrap:anywhere] text-right`}>{user?.email}</span>
        </div>
      </div>
      {nameError && <p className={`${styles.note} ${styles.warning}`} role="alert">이름을 저장하지 못했어요.</p>}
      <div className={`${styles.card} mt-6`}>
        <button type="button" ref={logoutButtonRef} className={`${styles.row} ${styles.warning} font-semibold`} onClick={onRequestLogout}>
          <LogOut size={19} aria-hidden="true" />로그아웃
        </button>
      </div>
    </>
  )
}
