'use client'

import { useEffect, useState } from 'react'
import { ChevronRight, Share2, UserPlus } from 'lucide-react'
import { deleteWithAuth, getJsonWithAuth, postJsonWithAuth } from '@/lib/api-client'
import styles from './SettingsTab.module.css'

type FamilyInvite = {
  id: string
  created_at: string
  expires_at: string
  used_at: string | null
  revoked_at: string | null
}
type CreatedInvite = Pick<FamilyInvite, 'id' | 'expires_at'> & { code: string }

function getStatus(invite: FamilyInvite) {
  if (invite.used_at) return '사용 완료'
  if (invite.revoked_at) return '회수됨'
  return new Date(invite.expires_at).getTime() <= Date.now() ? '만료됨' : '사용 가능'
}

function expiryLabel(value: string) {
  return new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

export function FamilyInvitePanel({ canIssue }: { canIssue: boolean }) {
  const [created, setCreated] = useState<CreatedInvite | null>(null)
  const [list, setList] = useState<{ revision: number; invites: FamilyInvite[] | null } | null>(null)
  const [managing, setManaging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [notice, setNotice] = useState('')
  const [failure, setFailure] = useState('')

  // Pending or older responses must never be shown as the result of this read.
  const currentList = list?.revision === revision ? list : null
  const loading = managing && !currentList
  const invites = currentList?.invites ?? []
  const visibleFailure = failure || (managing && currentList?.invites === null
    ? '초대 목록을 불러오지 못했어요. 닫았다 다시 열면 재시도할 수 있어요.' : '')

  useEffect(() => {
    if (!managing) return
    const controller = new AbortController()
    getJsonWithAuth<{ invites: FamilyInvite[] }>('/api/family/invites', { signal: controller.signal })
      .then(({ invites }) => {
        if (!controller.signal.aborted) setList({ revision, invites })
      })
      .catch(() => {
        if (!controller.signal.aborted) setList({ revision, invites: null })
      })
    return () => controller.abort()
  }, [managing, revision])

  const createInvite = async () => {
    if (busy || !canIssue) return
    setBusy(true)
    setFailure('')
    setNotice('')
    try {
      const { invite } = await postJsonWithAuth<{ invite: CreatedInvite }>('/api/family/invites')
      setCreated(invite)
      setRevision((value) => value + 1)
    } catch {
      setFailure('초대 링크를 만들지 못했어요. 다시 시도해 주세요.')
    } finally {
      setBusy(false)
    }
  }

  const shareInvite = async () => {
    if (!created) return
    const url = new URL('/join', window.location.origin)
    url.hash = new URLSearchParams({ invite: created.code }).toString()
    setNotice('')
    setFailure('')
    try {
      if (navigator.share) {
        await navigator.share({ title: 'KoKo 가족 초대', url: url.href })
      } else {
        await navigator.clipboard.writeText(url.href)
        setNotice('링크를 복사했어요.')
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setFailure('초대 링크를 공유하지 못했어요.')
    }
  }

  const revokeInvite = async (id: string) => {
    if (busy) return
    setBusy(true)
    setFailure('')
    setNotice('')
    try {
      await deleteWithAuth(`/api/family/invites?id=${encodeURIComponent(id)}`)
      if (created?.id === id) setCreated(null)
      setNotice('이 초대 링크를 회수했어요.')
      setRevision((value) => value + 1)
    } catch {
      setFailure('초대 링크를 회수하지 못했어요. 다시 시도해 주세요.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mt-7" aria-labelledby="new-family-invite-title">
      <h2 id="new-family-invite-title" className={styles.groupTitle}>우리 가족에 초대</h2>
      <div className={styles.card}>
        {canIssue && (
          <>
            <div className="px-4 pt-4 pb-1">
              <p className="font-semibold">새 초대 링크</p>
              <p className={styles.note}>만든 뒤 7일 동안 한 번 사용할 수 있어요.<br />이미 합류한 가족은 영향을 받지 않아요.</p>
            </div>
            <button type="button" className={`${styles.row} ${styles.accent} font-semibold`} onClick={() => void createInvite()} disabled={busy}>
              <UserPlus size={18} aria-hidden="true" />{busy ? '처리 중…' : '초대 링크 만들기'}
            </button>
          </>
        )}
        {created && (
          <>
            <button type="button" className={`${styles.row} ${styles.accent} font-semibold`} onClick={() => void shareInvite()}>
              <Share2 size={18} aria-hidden="true" />새 링크 공유
            </button>
            <p className={styles.note}>만료: {expiryLabel(created.expires_at)}</p>
          </>
        )}
        <button type="button" className={`${styles.row} ${styles.flush} ${styles.accent} font-semibold`} aria-expanded={managing} onClick={() => {
          setFailure('')
          if (!managing) setRevision((value) => value + 1)
          setManaging(!managing)
        }}>
          <ChevronRight size={18} aria-hidden="true" />내가 만든 초대 관리
        </button>
        {managing && (loading ? <p className={styles.note} role="status">불러오는 중…</p> : (
          invites.length > 0 ? (
            <ul>
              {invites.map((invite) => (
                <li key={invite.id} className={styles.row}>
                  <span className="flex-1 text-sm">{getStatus(invite)} <span className={styles.summary}>{expiryLabel(invite.expires_at)}</span></span>
                  {getStatus(invite) === '사용 가능' &&
                    <button type="button" className={`${styles.accent} min-h-11 shrink-0 px-2 font-semibold`} disabled={busy} onClick={() => void revokeInvite(invite.id)}>회수</button>}
                </li>
              ))}
            </ul>
          ) : !visibleFailure && <p className={styles.note}>만든 초대가 없어요.</p>
        ))}
      </div>
      {notice && <p className={styles.note} role="status">{notice}</p>}
      {visibleFailure && <p className={`${styles.note} ${styles.warning}`} role="alert">{visibleFailure}</p>}
    </section>
  )
}
