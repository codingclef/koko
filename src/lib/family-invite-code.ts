export const FAMILY_INVITE_CODE_MAX_LENGTH = 26

export type FamilyInviteMode = 'hidden' | 'manage' | 'issue'
export const FAMILY_INVITE_OAUTH_NEXT = '/join?invite=pending'
export const FAMILY_INVITE_MISSING_NEXT = '/join?invite=missing'
const TAB_HANDOFF_KEY = 'koko_new_family_invite_handoff'
const TAB_HANDOFF_MS = 30 * 60 * 1000
let expiryTimer: ReturnType<typeof setTimeout> | undefined

export function isNewFamilyInviteCode(code: unknown): code is `${'K2' | 'k2'}${string}` {
  return typeof code === 'string' && /^K2[0-9A-F]{24}$/i.test(code)
}

const LOCAL_INVITE_ORIGIN = 'https://example.invalid'

function relativeInviteUrl(path: string) {
  if (!path.startsWith('/') || path.startsWith('//')) return null
  try {
    const url = new URL(path, LOCAL_INVITE_ORIGIN)
    return url.origin === LOCAL_INVITE_ORIGIN ? url : null
  } catch {
    return null
  }
}

const NEW_INVITE_TEXT = /K2[0-9a-f]{24}/i

function containsNewInviteText(text: string) {
  if (NEW_INVITE_TEXT.test(text)) return true
  try { return NEW_INVITE_TEXT.test(decodeURIComponent(text)) } catch { return false }
}

function inviteOutsideFragment(url: URL) {
  return containsNewInviteText(url.pathname + url.search)
    || [...url.searchParams.values()].some(containsNewInviteText)
}

// Only the direct same-origin join fragment may carry an issued code in a link.
export function newFamilyInviteInPath(path: string) {
  const url = relativeInviteUrl(path)
  if (!url || url.pathname !== '/join' || inviteOutsideFragment(url)) return null
  const code = new URLSearchParams(url.hash.slice(1)).get('invite')
  return isNewFamilyInviteCode(code) ? { pathname: url.pathname, code: code.toUpperCase() } : null
}

// An OAuth next value has already crossed a URL boundary. Do not store or
// forward any new invite code found there, even inside an escaped fragment.
export function safeFamilyInviteOAuthNext(path: string) {
  const url = relativeInviteUrl(path)
  if (!url) return '/calendar'
  if (inviteOutsideFragment(url) || containsNewInviteText(url.hash)) {
    return url.pathname === '/join' ? FAMILY_INVITE_MISSING_NEXT : '/calendar'
  }
  return path
}

function scheduleExpiry(expiresAt: number) {
  if (expiryTimer) clearTimeout(expiryTimer)
  expiryTimer = setTimeout(clearFamilyInviteHandoff, Math.max(0, expiresAt - Date.now()))
}

export function saveFamilyInviteHandoff(code: string) {
  if (!isNewFamilyInviteCode(code)) return
  try {
    const expiresAt = Date.now() + TAB_HANDOFF_MS
    sessionStorage.setItem(TAB_HANDOFF_KEY, JSON.stringify({ code: code.toUpperCase(), expiresAt }))
    scheduleExpiry(expiresAt)
  } catch {
    // This tab cannot carry the invite across sign-in. Never fall back to a URL.
  }
}

export function clearFamilyInviteHandoff() {
  if (expiryTimer) clearTimeout(expiryTimer)
  expiryTimer = undefined
  try { sessionStorage.removeItem(TAB_HANDOFF_KEY) } catch { /* unavailable */ }
}

export function readFamilyInviteHandoff(): string | null {
  try {
    const raw = sessionStorage.getItem(TAB_HANDOFF_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { code?: unknown; expiresAt?: unknown }
    if (isNewFamilyInviteCode(parsed?.code) && typeof parsed?.expiresAt === 'number' && parsed.expiresAt > Date.now()) {
      scheduleExpiry(parsed.expiresAt)
      return parsed.code.toUpperCase()
    }
  } catch {
    // A malformed or unavailable tab handoff must never reach the join request.
  }
  clearFamilyInviteHandoff()
  return null
}
