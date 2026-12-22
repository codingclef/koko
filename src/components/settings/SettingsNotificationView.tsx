'use client'

import { useEffect, useState } from 'react'
import { Bell, BellOff, Check, RefreshCw } from 'lucide-react'
import type { User } from '@supabase/supabase-js'
import {
  registerPushSubscription,
  repairPushSubscription,
  syncPushSubscriptionIfGranted,
  type PushConnectionStatus,
} from '@/lib/push'
import styles from '@/components/tabs/SettingsTab.module.css'
import { GroupTitle } from './SettingsPrimitives'

type NotificationConnectionState = PushConnectionStatus | 'checking' | 'error'

interface Props {
  user: User | null
  notifPermission: NotificationPermission | 'unsupported'
  permissionLabel: string
  onPermissionChange: (permission: NotificationPermission | 'unsupported') => void
}

export function SettingsNotificationView({
  user,
  notifPermission,
  permissionLabel,
  onPermissionChange,
}: Props) {
  const [enablingNotif, setEnablingNotif] = useState(false)
  const [repairingNotif, setRepairingNotif] = useState(false)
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
          <div className={`${styles.card} mt-6`}>
            <button type="button" className={`${styles.row} ${styles.accent} font-semibold`} onClick={() => void handleRepairNotifications()} disabled={repairingNotif || notifConnection === 'checking'}>
              <RefreshCw size={19} aria-hidden="true" />{repairingNotif ? '다시 연결 중...' : '알림 다시 연결'}
            </button>
          </div>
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
