'use client'

import { useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { ApiClientError, postJsonWithAuth } from '@/lib/api-client'
import { FAMILY_INVITE_CODE_MAX_LENGTH, isNewFamilyInviteCode } from '@/lib/family-invite-code'
import styles from '@/components/tabs/SettingsTab.module.css'
import { EDIT_INPUT, EDIT_SAVE, GroupTitle } from './SettingsPrimitives'

interface Props {
  user: User | null
  onFamilyJoined: (familyId: string) => void
}

export function SettingsJoinView({ user, onFamilyJoined }: Props) {
  const [joinCode, setJoinCode] = useState('')
  const [joinDisplayName, setJoinDisplayName] = useState('')
  const [joining, setJoining] = useState(false)
  const [joinError, setJoinError] = useState<string | null>(null)

  const handleJoin = async () => {
    if (!joinCode.trim() || !user) return
    setJoining(true)
    setJoinError(null)
    try {
      const { familyId } = await postJsonWithAuth<{ familyId: string }>('/api/family/join', {
        inviteCode: joinCode.trim(),
        displayName: joinDisplayName.trim() || undefined,
      })
      onFamilyJoined(familyId)
    } catch (e) {
      setJoinError(
        e instanceof ApiClientError && e.message === 'Invalid invite code'
          ? (isNewFamilyInviteCode(joinCode.trim()) ? '이 초대 링크는 더 이상 사용할 수 없어요. 새 링크를 받아 주세요.' : '올바르지 않은 초대 코드예요')
          : e instanceof ApiClientError && e.message === 'Already in a family'
            ? '이미 가입한 가족은 이 링크로 바뀌지 않아요.'
            : '오류가 발생했어요'
      )
    } finally {
      setJoining(false)
    }
  }

  return (
    <>
      <GroupTitle>초대 정보</GroupTitle>
      <form className={styles.card} onSubmit={(event) => { event.preventDefault(); void handleJoin() }}>
        <label className={styles.row}>
          <span className="shrink-0 text-sm font-medium">초대 코드</span>
          <input value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())} aria-label="초대 코드" placeholder="코드를 입력하세요" maxLength={FAMILY_INVITE_CODE_MAX_LENGTH} autoCapitalize="characters" autoComplete="off" spellCheck={false} className={`${EDIT_INPUT} flex-1 font-mono`} />
        </label>
        <label className={`${styles.row} ${styles.flush}`}>
          <span className="shrink-0 text-sm font-medium">내 이름</span>
          <input value={joinDisplayName} onChange={(e) => setJoinDisplayName(e.target.value)} aria-label="내 이름" placeholder="이름을 입력하세요" maxLength={20} className={`${EDIT_INPUT} flex-1`} />
        </label>
        <div className={`${styles.row} ${styles.flush} justify-end`}>
          <button className={EDIT_SAVE} disabled={joining || joinCode.trim().length < 6}>{joining ? '합류 중...' : '합류'}</button>
        </div>
      </form>
      <p className={styles.note}>합류하면 현재 가족에서 나가게 돼요.</p>
      {joinError && <p className={`${styles.note} ${styles.warning}`} role="alert">{joinError}</p>}
    </>
  )
}
