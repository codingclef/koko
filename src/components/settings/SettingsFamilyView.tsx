'use client'

import { useState } from 'react'
import { Share2, Check, Pencil, X, UserPlus } from 'lucide-react'
import type { User } from '@supabase/supabase-js'
import { updateFamilyName } from '@/lib/family'
import { postJsonWithAuth } from '@/lib/api-client'
import type { FamilyInviteMode } from '@/lib/family-invite-code'
import { FamilyInvitePanel } from '@/components/tabs/FamilyInvitePanel'
import styles from '@/components/tabs/SettingsTab.module.css'
import {
  Avatar,
  EDIT_INPUT,
  EDIT_SAVE,
  GroupTitle,
  LinkRow,
  type FamilyMembersState,
} from './SettingsPrimitives'

interface Props {
  user: User | null
  familyId: string | null
  familyName: string | null
  inviteCode: string | null
  members: FamilyMembersState | null
  membersCount: string
  appRole: 'admin' | 'member'
  familyInviteMode: FamilyInviteMode
  onFamilyNameSaved: (name: string) => void
  onReloadMembers: () => void
  onNavigateJoin: () => void
}

export function SettingsFamilyView({
  user,
  familyId,
  familyName,
  inviteCode,
  members,
  membersCount,
  appRole,
  familyInviteMode,
  onFamilyNameSaved,
  onReloadMembers,
  onNavigateJoin,
}: Props) {
  const [editingFamilyName, setEditingFamilyName] = useState(false)
  const [familyNameInput, setFamilyNameInput] = useState('')
  const [savingFamilyName, setSavingFamilyName] = useState(false)
  const [familyNameError, setFamilyNameError] = useState(false)

  const [copied, setCopied] = useState(false)
  const [inviteError, setInviteError] = useState<'family' | 'admin' | null>(null)

  const [appInviteCode, setAppInviteCode] = useState<string | null>(null)
  const [appInviteExpiry, setAppInviteExpiry] = useState<string | null>(null)
  const [appInviteCopied, setAppInviteCopied] = useState(false)
  const [creatingAppInvite, setCreatingAppInvite] = useState(false)

  const handleStartEditFamilyName = () => {
    setFamilyNameError(false)
    setFamilyNameInput(familyName ?? '')
    setEditingFamilyName(true)
  }

  const handleSaveFamilyName = async () => {
    if (!familyId || !familyNameInput.trim()) return
    setFamilyNameError(false)
    setSavingFamilyName(true)
    try {
      await updateFamilyName(familyId, familyNameInput.trim())
      onFamilyNameSaved(familyNameInput.trim())
      setEditingFamilyName(false)
    } catch (e) {
      console.error('[SettingsTab] updateFamilyName failed:', e)
      setFamilyNameError(true)
    } finally {
      setSavingFamilyName(false)
    }
  }

  const handleCreateAppInvite = async () => {
    setInviteError(null)
    setCreatingAppInvite(true)
    try {
      const { invite } = await postJsonWithAuth<{ invite: { code: string; expires_at: string } }>(
        '/api/app-invite'
      )
      setAppInviteCode(invite.code)
      setAppInviteExpiry(invite.expires_at)
    } catch (e) {
      console.error('[SettingsTab] createAppInvite failed:', e)
      setInviteError('admin')
    } finally {
      setCreatingAppInvite(false)
    }
  }

  const handleShareInvite = async (type: 'family' | 'admin') => {
    const isAdmin = type === 'admin'
    const code = isAdmin ? appInviteCode : inviteCode
    if (!code) return
    const url = new URL(isAdmin ? '/join-app' : '/join', window.location.origin)
    url.searchParams.set('code', code)
    const shareData = {
      title: isAdmin ? 'Koko 앱 초대' : 'Koko 가족 초대',
      text: isAdmin ? 'Koko 앱에 초대합니다. 링크를 눌러 시작하세요!' : 'Koko 앱에서 우리 가족에 합류하세요!',
      url: url.href,
    }
    setInviteError(null)
    try {
      if (navigator.share) {
        await navigator.share(shareData)
      } else {
        await navigator.clipboard.writeText(url.href)
        const setFeedback = isAdmin ? setAppInviteCopied : setCopied
        setFeedback(true)
        setTimeout(() => setFeedback(false), 2000)
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      setInviteError(type)
    }
  }

  return (
    <>
      <div className={styles.card}>
        {editingFamilyName ? (
          <form className={styles.row} onSubmit={(event) => { event.preventDefault(); void handleSaveFamilyName() }}>
            <input
              aria-label="가족 이름" autoFocus value={familyNameInput}
              onChange={(event) => setFamilyNameInput(event.target.value)}
              placeholder="가족 이름 입력" maxLength={30} className={`${EDIT_INPUT} flex-1`}
            />
            <button className={EDIT_SAVE} disabled={savingFamilyName || !familyNameInput.trim()}>저장</button>
            <button type="button" aria-label="가족 이름 편집 취소" onClick={() => { setFamilyNameError(false); setEditingFamilyName(false) }} className="grid min-h-11 min-w-11 place-items-center rounded-xl"><X size={17} aria-hidden="true" /></button>
          </form>
        ) : (
          <button type="button" className={styles.row} onClick={handleStartEditFamilyName}>
            <span className={styles.label}>가족 이름</span>
            <span className={`${styles.value} max-w-1/2 truncate`}>{familyName ?? '—'}</span>
            <Pencil size={16} className={`${styles.accent} shrink-0`} aria-hidden="true" />
          </button>
        )}
      </div>
      {familyNameError && <p className={`${styles.note} ${styles.warning}`} role="alert">가족 이름을 저장하지 못했어요.</p>}
      <section className="mt-7" data-testid="family-members-section" aria-labelledby="family-members-title">
        <GroupTitle id="family-members-title">
          <span>가족 구성원</span>{membersCount && <span>{membersCount}</span>}
        </GroupTitle>
        <div className={styles.card}>
          {(!members || members.status === 'idle' || members.status === 'loading') && (
            <p className={styles.row} role="status">가족 구성원을 불러오는 중이에요</p>
          )}
          {members?.status === 'error' && (
            <div className={styles.row} role="status">
              <p className={`${styles.label} text-sm`}>구성원을 불러오지 못했어요</p>
              <button type="button" onClick={onReloadMembers} className={`${styles.accent} min-h-11 shrink-0 rounded-lg px-2 text-sm font-semibold`}>다시 시도</button>
            </div>
          )}
          {members?.status === 'ready' && (members.members.length ? (
            <ul>
              {members.members.map((member) => {
                const name = member.display_name.trim() || '이름 없음'
                return (
                  <li key={member.id} className={styles.row}>
                    <Avatar name={name} id={member.user_id} small />
                    <span className={`${styles.label} truncate`}>{name}</span>
                    {member.user_id === user?.id && <span className={styles.value}>나</span>}
                  </li>
                )
              })}
            </ul>
          ) : <p className={styles.row}>표시할 구성원이 없어요</p>)}
        </div>
      </section>

      {familyInviteMode !== 'hidden' && (
        <FamilyInvitePanel
          key={`${user?.id ?? ''}:${familyId ?? ''}:${familyInviteMode}`}
          canIssue={familyInviteMode === 'issue'}
        />
      )}

      <section className="mt-7" aria-labelledby="family-invite-title">
        <GroupTitle id="family-invite-title">{familyInviteMode === 'hidden' ? '우리 가족에 초대' : '기존 가족 초대'}</GroupTitle>
        <div className={styles.card}>
          <button type="button" className={styles.row} disabled={!inviteCode} onClick={() => void handleShareInvite('family')}>
            <span className={`${styles.label} min-w-0 break-all font-mono text-sm tracking-widest`}>{inviteCode ?? '—'}</span>
            <span className={`${styles.accent} flex shrink-0 items-center gap-1.5 font-semibold`}>
              {copied ? <Check size={18} aria-hidden="true" /> : <Share2 size={18} aria-hidden="true" />}
              {copied ? '복사됨' : '초대하기'}
            </span>
          </button>
        </div>
        <p className={styles.note}>초대 코드를 받은 사람은 이 가족에 합류할 수 있어요.</p>
        {inviteError === 'family' && <p className={`${styles.note} ${styles.warning}`} role="alert">초대 링크를 공유하지 못했어요.</p>}
      </section>

      {appRole === 'admin' && (
        <section className="mt-7" aria-labelledby="app-invite-title">
          <GroupTitle id="app-invite-title">앱 초대 <span>관리자</span></GroupTitle>
          <div className={styles.card}>
            {appInviteCode ? (
              <>
                <button type="button" className={styles.row} onClick={() => void handleShareInvite('admin')}>
                  <span className="min-w-0 flex-1 break-all font-mono text-sm font-semibold tracking-widest">{appInviteCode}</span>
                  <span className={`${styles.accent} shrink-0 font-semibold`}>{appInviteCopied ? '복사됨' : '공유'}</span>
                </button>
                <button type="button" className={`${styles.row} ${styles.flush} ${styles.accent} font-semibold`} onClick={() => { setAppInviteCode(null); setAppInviteExpiry(null); setInviteError(null) }}>새 초대 코드 만들기</button>
              </>
            ) : (
              <button type="button" className={`${styles.row} ${styles.accent} font-semibold`} onClick={handleCreateAppInvite} disabled={creatingAppInvite}>
                <UserPlus size={18} aria-hidden="true" />{creatingAppInvite ? '생성 중...' : '초대 코드 만들기'}
              </button>
            )}
          </div>
          <p className={styles.note}>새 가족을 만들어 앱을 시작하도록 초대합니다. 링크는 1회용이며 7일간 유효합니다.</p>
          {appInviteExpiry && <p className={styles.note}>만료: {new Date(appInviteExpiry).toLocaleDateString('ko-KR')}</p>}
          {inviteError === 'admin' && <p className={`${styles.note} ${styles.warning}`} role="alert">앱 초대 링크를 준비하지 못했어요.</p>}
        </section>
      )}

      <div className={`${styles.card} mt-6`}>
        <LinkRow target="join" label="다른 가족에 합류" icon={<UserPlus size={19} aria-hidden="true" />} onClick={onNavigateJoin} />
      </div>
      <p className={styles.note}>합류하면 현재 가족에서 나가게 돼요.</p>
    </>
  )
}
