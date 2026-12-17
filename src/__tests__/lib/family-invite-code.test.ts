import {
  clearFamilyInviteHandoff, FAMILY_INVITE_MISSING_NEXT, FAMILY_INVITE_OAUTH_NEXT,
  newFamilyInviteInPath, readFamilyInviteHandoff, safeFamilyInviteOAuthNext, saveFamilyInviteHandoff,
} from '@/lib/family-invite-code'

const code = 'K2' + 'ABCDEF'.repeat(4)

afterEach(() => {
  clearFamilyInviteHandoff()
  jest.useRealTimers()
})

it('새 코드는 fragment에서만 꺼내도 동작하며 단기 탭 저장이 만료된다', () => {
  jest.useFakeTimers()
  expect(newFamilyInviteInPath('/join#invite=' + code)).toEqual({ pathname: '/join', code })
  expect(newFamilyInviteInPath('/join?code=ABC123')).toBeNull()
  saveFamilyInviteHandoff(code)
  expect(readFamilyInviteHandoff()).toBe(code)
  jest.advanceTimersByTime(30 * 60 * 1000)
  expect(readFamilyInviteHandoff()).toBeNull()
})

it('만료 시간이 지난 외부 OAuth 이동 후에는 코드를 사용하지 않는다', () => {
  jest.useFakeTimers()
  saveFamilyInviteHandoff(code)
  // A timer may have been suspended by a browser navigation.
  jest.setSystemTime(Date.now() + 31 * 60 * 1000)
  expect(readFamilyInviteHandoff()).toBeNull()
})

it('does not carry a new code found outside the direct join fragment into OAuth', () => {
  expect(newFamilyInviteInPath('/join?code=' + code)).toBeNull()
  expect(newFamilyInviteInPath('/join-app#invite=' + code)).toBeNull()
  expect(safeFamilyInviteOAuthNext('/join?code=' + code)).toBe(FAMILY_INVITE_MISSING_NEXT)
  expect(safeFamilyInviteOAuthNext('/join#invite=' + code)).toBe(FAMILY_INVITE_MISSING_NEXT)
  expect(safeFamilyInviteOAuthNext('/join-app?code=' + code)).toBe('/calendar')
  expect(safeFamilyInviteOAuthNext('/join?state=' + encodeURIComponent('/join?code=' + code))).toBe(FAMILY_INVITE_MISSING_NEXT)
  expect(safeFamilyInviteOAuthNext('/calendar/' + code)).toBe('/calendar')
  expect(safeFamilyInviteOAuthNext(FAMILY_INVITE_OAUTH_NEXT)).toBe(FAMILY_INVITE_OAUTH_NEXT)
  expect(safeFamilyInviteOAuthNext('/join?code=ABC123')).toBe('/join?code=ABC123')
})
