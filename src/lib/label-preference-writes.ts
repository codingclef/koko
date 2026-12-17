import { supabase } from '@/lib/supabase'

const writes = new Map<string, Promise<void>>()
let owner: { id: string | null } | undefined

export function queueLabelPreferenceWrite(
  userId: string,
  calendarId: string | null,
  save: () => Promise<unknown>,
): Promise<void> {
  // The singleton client and this queue have the document's lifetime, not the tab component's.
  if (!owner) {
    owner = { id: userId }
    supabase.auth.onAuthStateChange((_event, session) => {
      const id = session?.user.id ?? null
      if (owner?.id !== id) owner = { id }
    })
  }

  const generation = owner
  if (generation.id !== userId) return Promise.resolve()

  const key = JSON.stringify([userId, calendarId])
  const previous = writes.get(key) ?? Promise.resolve()
  const write = previous.catch(() => {}).then(async () => {
    if (owner !== generation) return
    const { data: { session }, error } = await supabase.auth.getSession()
    if (error) throw error
    // Recheck after the await. The mutation still supplies the captured user ID
    // and is authorized by the existing RLS policy, not by this client check.
    if (owner === generation && session?.user.id === userId) await save()
  }).finally(() => {
    if (writes.get(key) === write) writes.delete(key)
  })

  writes.set(key, write)
  return write
}
