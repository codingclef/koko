export const FAMILY_INVITE_CODE_MAX_LENGTH = 26

export type FamilyInviteMode = 'hidden' | 'manage' | 'issue'
export const FAMILY_INVITE_OAUTH_NEXT = '/join?invite=pending'
export const FAMILY_INVITE_MISSING_NEXT = '/join?invite=missing'
const TAB_HANDOFF_KEY = 'koko_new_family_invite_handoff'
const TAB_HANDOFF_MS = 30 * 60 * 1000
let expiryTimer: ReturnType<typeof setTimeout> | undefined
let handoffRevision = 0
let observedHandoff: { raw: string; identity: object } | undefined
let naturallyExpired: object | undefined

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

function readHandoffRaw() {
  try { return sessionStorage.getItem(TAB_HANDOFF_KEY) } catch { return undefined }
}

function identityFor(raw: string) {
  if (observedHandoff?.raw !== raw) {
    observedHandoff = { raw, identity: {} }
    naturallyExpired = undefined
  }
  return observedHandoff.identity
}

function expireHandoff(raw: string, revision: number, identity: object) {
  if (handoffRevision !== revision || observedHandoff?.identity !== identity) return
  if (readHandoffRaw() !== raw) {
    observedHandoff = undefined
    return
  }
  try { sessionStorage.removeItem(TAB_HANDOFF_KEY) } catch { return }
  // Keep only an opaque receipt. The expired code is not retained by the helper.
  observedHandoff = undefined
  naturallyExpired = identity
}

function scheduleExpiry(expiresAt: number, raw: string) {
  if (expiryTimer) clearTimeout(expiryTimer)
  const revision = handoffRevision
  const identity = identityFor(raw)
  const timer = setTimeout(() => {
    if (expiryTimer !== timer) return
    expiryTimer = undefined
    expireHandoff(raw, revision, identity)
  }, Math.max(0, expiresAt - Date.now()))
  expiryTimer = timer
}

export function saveFamilyInviteHandoff(code: string) {
  if (!isNewFamilyInviteCode(code)) return
  try {
    const expiresAt = Date.now() + TAB_HANDOFF_MS
    const raw = JSON.stringify({ code: code.toUpperCase(), expiresAt })
    sessionStorage.setItem(TAB_HANDOFF_KEY, raw)
    handoffRevision += 1
    observedHandoff = undefined
    naturallyExpired = undefined
    scheduleExpiry(expiresAt, raw)
  } catch {
    // This tab cannot carry the invite across sign-in. Never fall back to a URL.
  }
}

export function clearFamilyInviteHandoff() {
  handoffRevision += 1
  observedHandoff = undefined
  naturallyExpired = undefined
  if (expiryTimer) clearTimeout(expiryTimer)
  expiryTimer = undefined
  try { sessionStorage.removeItem(TAB_HANDOFF_KEY) } catch { /* unavailable */ }
}

export function readFamilyInviteHandoff(): string | null {
  try {
    const raw = sessionStorage.getItem(TAB_HANDOFF_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { code?: unknown; expiresAt?: unknown }
    if (isNewFamilyInviteCode(parsed?.code) && typeof parsed?.expiresAt === 'number') {
      if (parsed.expiresAt > Date.now()) {
        scheduleExpiry(parsed.expiresAt, raw)
        return parsed.code.toUpperCase()
      }
      if (expiryTimer) clearTimeout(expiryTimer)
      expiryTimer = undefined
      expireHandoff(raw, handoffRevision, identityFor(raw))
      return null
    }
  } catch {
    // A malformed or unavailable tab handoff must never reach the join request.
  }
  clearFamilyInviteHandoff()
  return null
}

/** Observes ownership without reading through the expiry/cleanup path. */
export function captureFamilyInviteHandoff() {
  const revision = handoffRevision
  const expected = readHandoffRaw()
  const identity = expected === null || expected === undefined ? undefined : identityFor(expected)
  const isCurrent = () => {
    if (handoffRevision !== revision) return false
    const raw = readHandoffRaw()
    if (raw === expected) return !identity || observedHandoff?.identity === identity
    return raw === null && Boolean(identity && naturallyExpired === identity)
  }
  return {
    isCurrent,
    clearIfOwned(code: string) {
      if (!isCurrent() || !expected || readHandoffRaw() !== expected || !isNewFamilyInviteCode(code)) return
      let saved: unknown
      try { saved = JSON.parse(expected)?.code } catch { return }
      if (isNewFamilyInviteCode(saved) && saved.toUpperCase() === code.toUpperCase()) clearFamilyInviteHandoff()
    },
  }
}
