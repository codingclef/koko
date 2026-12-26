'use client'

import { useEffect, useState } from 'react'
import { Bell, BellOff, Check, RefreshCw, Send } from 'lucide-react'
import type { User } from '@supabase/supabase-js'
import { postJsonWithAuth } from '@/lib/api-client'
import {
  registerPushSubscription,
  repairPushSubscription,
  syncPushSubscriptionIfGranted,
  type PushConnectionStatus,
} from '@/lib/push'
import styles from '@/components/tabs/SettingsTab.module.css'
import { GroupTitle, PreferencesErrorAlert } from './SettingsPrimitives'

type NotificationConnectionState = PushConnectionStatus | 'checking' | 'error'
type TestNotificationStatus = 'idle' | 'sending' | 'sent' | 'error'

interface Props {
  user: User | null
  notifPermission: NotificationPermission | 'unsupported'
  permissionLabel: string
  onPermissionChange: (permission: NotificationPermission | 'unsupported') => void
  notifyEventChanges?: boolean
  notifyDailyDigest?: boolean
  savingPreferences?: boolean
  preferencesError?: boolean
  onSaveNotificationPreferences?: (updates: {
    notify_event_changes?: boolean
    notify_daily_digest?: boolean
  }) => void
}

export function SettingsNotificationView({
  user,
  notifPermission,
  permissionLabel,
  onPermissionChange,
  notifyEventChanges = true,
  notifyDailyDigest = true,
  savingPreferences = false,
  preferencesError = false,
  onSaveNotificationPreferences,
}: Props) {
  const [enablingNotif, setEnablingNotif] = useState(false)
  const [repairingNotif, setRepairingNotif] = useState(false)
  const [testStatus, setTestStatus] = useState<TestNotificationStatus>('idle')
  const [notifConnection, setNotifConnection] = useState<NotificationConnectionState>(
    notifPermission === 'unsupported' ? 'unsupported' : 'checking'
  )

  useEffect(() => {
    if (notifPermission !== 'granted') return

    let cancelled = false
    setNotifConnection('checking')
    syncPushSubscriptionIfGranted()
      .then((status) => {
        if (!cancelled) setNotifConnection(status)
      })
      .catch((error) => {
        if (cancelled) return
        console.error('[SettingsTab] push subscription sync failed:', error)
        setNotifConnection('error')
      })

    return () => {
      cancelled = true
    }
  }, [notifPermission])

  const handleEnableNotifications = async () => {
    if (!user) return
    setEnablingNotif(true)
    try {
      const status = await registerPushSubscription(user.id)
      onPermissionChange(Notification.permission)
      setNotifConnection(status)
    } catch (error) {
      console.error('[SettingsTab] registerPushSubscription failed:', error)
      setNotifConnection('error')
    } finally {
      setEnablingNotif(false)
    }
  }

  const handleRepairNotifications = async () => {
    if (!user) return
    setRepairingNotif(true)
    setNotifConnection('checking')
    try {
      const status = await repairPushSubscription(user.id)
      setNotifConnection(status)
    } catch (error) {
      console.error('[SettingsTab] repairPushSubscription failed:', error)
      setNotifConnection('error')
    } finally {
      setRepairingNotif(false)
    }
  }

  const handleSendTestNotification = async () => {
    if (!user || testStatus === 'sending') return
    setTestStatus('sending')
    try {
      const result = await postJsonWithAuth<{ sent: number; removed: number; failed: number }>('/api/push/test')
      setTestStatus(result.sent > 0 ? 'sent' : 'error')
    } catch (error) {
      console.error('[SettingsTab] send test notification failed:', error)
      setTestStatus('error')
    }
  }

  const connectionLabel = {
    connected: '연결됨',
    checking: '확인 중',
    error: '확인 실패',
    'permission-required': '연결 필요',
    blocked: '연결 필요',
    unsupported: '연결 필요',
  }[notifConnection]

  return (
    <>
      <GroupTitle>이 기기</GroupTitle>
      <div className={styles.card}>
        <div className={styles.row}>
          {notifPermission === 'denied' || notifPermission === 'unsupported' ? <BellOff size={19} className={styles.accent} aria-hidden="true" /> : <Bell size={19} className={styles.accent} aria-hidden="true" />}
          <span className={styles.label}>알림 권한</span>
          <span className={styles.value}>{permissionLabel}</span>
        </div>
        {notifPermission === 'granted' && (
          <div className={styles.row}>
            {notifConnection === 'connected' ? <Check size={19} className={styles.accent} aria-hidden="true" /> : <BellOff size={19} className={styles.accent} aria-hidden="true" />}
            <span className={styles.label}>알림 연결</span>
            <span className={styles.value} role="status">{connectionLabel}</span>
          </div>
        )}
      </div>
      {notifPermission === 'denied' && <p className={styles.note}>알림이 차단되어 있어요. 기기 또는 브라우저 설정에서 알림 권한을 변경해 주세요.</p>}
      {notifPermission === 'unsupported' && <p className={styles.note}>현재 환경에서는 알림을 지원하지 않아요.</p>}
      {notifPermission === 'granted' && (
        <>
          <section className="mt-7" aria-labelledby="settings-notification-types">
            <GroupTitle id="settings-notification-types">받을 알림</GroupTitle>
            <div className={styles.card}>
              <button
                type="button"
                className={`${styles.row} ${styles.flush}`}
                role="switch"
                aria-checked={notifyEventChanges}
                aria-disabled={savingPreferences}
                onClick={() => {
                  if (!savingPreferences) {
                    onSaveNotificationPreferences?.({ notify_event_changes: !notifyEventChanges })
                  }
                }}
              >
                <span className={styles.label}>일정 변경 알림</span>
                <span className={styles.toggle} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`${styles.row} ${styles.flush}`}
                role="switch"
                aria-checked={notifyDailyDigest}
                aria-disabled={savingPreferences}
                onClick={() => {
                  if (!savingPreferences) {
                    onSaveNotificationPreferences?.({ notify_daily_digest: !notifyDailyDigest })
                  }
                }}
              >
                <span className={styles.label}>매일 아침 오늘 일정 요약</span>
                <span className={styles.toggle} aria-hidden="true" />
              </button>
            </div>
            <p className={styles.note}>설정한 일정 개별 알람은 위 설정과 무관하게 울려요.</p>
            <PreferencesErrorAlert show={preferencesError} />
          </section>
          <div className={`${styles.card} mt-6`}>
            <button
              type="button"
              className={`${styles.row} ${styles.accent} font-semibold`}
              onClick={() => void handleSendTestNotification()}
              disabled={testStatus === 'sending' || repairingNotif || notifConnection === 'checking'}
            >
              <Send size={19} aria-hidden="true" />
              <span className={styles.label}>테스트 알림 보내기</span>
              {testStatus === 'sending' && <span className={styles.value} role="status">전송 중…</span>}
              {testStatus === 'sent' && <span className={styles.value} role="status">전송됨</span>}
            </button>
            <button type="button" className={`${styles.row} ${styles.accent} font-semibold`} onClick={() => void handleRepairNotifications()} disabled={repairingNotif || notifConnection === 'checking'}>
              <RefreshCw size={19} aria-hidden="true" />{repairingNotif ? '다시 연결 중...' : '알림 다시 연결'}
            </button>
          </div>
          {testStatus === 'error' && <p className={`${styles.note} ${styles.warning}`} role="alert">테스트 알림을 보내지 못했어요.</p>}
          <p className={styles.note}>알림이 오지 않는다면 이 기기의 연결을 다시 설정해 보세요.</p>
        </>
      )}
      {notifPermission === 'default' && (
        <div className={`${styles.card} mt-6`}>
          <button type="button" className={`${styles.row} ${styles.accent} font-semibold`} onClick={handleEnableNotifications} disabled={enablingNotif}>
            <Bell size={19} aria-hidden="true" />{enablingNotif ? '설정 중...' : '알림 허용하기'}
          </button>
        </div>
      )}
      {notifConnection === 'error' && <p className={`${styles.note} ${styles.warning}`} role="alert">알림 연결을 확인하지 못했어요.</p>}
    </>
  )
}
