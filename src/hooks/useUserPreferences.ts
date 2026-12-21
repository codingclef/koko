import { useEffect, useRef } from 'react'
import type { User } from '@supabase/supabase-js'
import { getUserPreferences, upsertUserPreferences, persistTheme, type AppTheme, type UserPreferences } from '@/lib/preferences'
import { useAsyncData } from '@/hooks/useAsyncData'
import { queueLabelPreferenceWrite } from '@/lib/label-preference-writes'

export function useUserPreferences(user: User | null) {
  const ownerId = user?.id
  const activeOwner = useRef<{ id: string } | null>(null)
  useEffect(() => {
    activeOwner.current = ownerId ? { id: ownerId } : null
    return () => { activeOwner.current = null }
  }, [ownerId])

  const {
    value: preferences,
    setValue: setPreferences,
    loading,
  } = useAsyncData<UserPreferences | null>({
    enabled: Boolean(user),
    initialValue: null,
    reloadKey: user?.id,
    load: () => getUserPreferences(user!.id),
    onSuccess: (data) => {
      if (data?.app_theme) persistTheme(data.app_theme as AppTheme)
    },
  })

  async function updatePreferences(
    updates: Partial<Omit<UserPreferences, 'user_id' | 'created_at' | 'updated_at'>>
  ) {
    if (!ownerId) return
    const generation = activeOwner.current
    if (!generation || generation.id !== ownerId) return

    const labelOnly = 'last_label_color' in updates && Object.keys(updates).length === 1
    const save = async () => {
      const updated = await upsertUserPreferences(ownerId, updates)
      if (activeOwner.current !== generation) return
      // A delayed label response may predate a theme/settings change.
      if (labelOnly) {
        setPreferences((current) => current?.user_id === ownerId
          ? { ...current, last_label_color: updated.last_label_color }
          : updated)
        return
      }
      setPreferences(updated)
      if (updated.app_theme) persistTheme(updated.app_theme as AppTheme)
    }

    if (labelOnly) await queueLabelPreferenceWrite(ownerId, null, save)
    else await save()
  }

  return { preferences: preferences?.user_id === ownerId ? preferences : null, loading, updatePreferences }
}
