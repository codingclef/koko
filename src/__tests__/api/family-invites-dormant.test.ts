/** @jest-environment node */
import { NextRequest } from 'next/server'

const schema = 'KOKO_FAMILY_INVITE_SCHEMA_READY'
const issuance = 'KOKO_FAMILY_INVITE_ISSUANCE_ENABLED'
const originalSchema = process.env[schema]
const originalIssuance = process.env[issuance]
const authLoaded = jest.fn()
const adminLoaded = jest.fn()
const user = jest.fn()
const rpc = jest.fn()

beforeEach(() => {
  jest.resetModules()
  jest.resetAllMocks()
  delete process.env[schema]
  delete process.env[issuance]
  jest.doMock('@/lib/api-auth', () => {
    authLoaded()
    return { getAuthenticatedSessionUser: user }
  })
  jest.doMock('@/lib/supabase-admin', () => {
    adminLoaded()
    return { supabaseAdmin: { rpc } }
  })
})

afterEach(() => {
  if (originalSchema === undefined) delete process.env[schema]
  else process.env[schema] = originalSchema
  if (originalIssuance === undefined) delete process.env[issuance]
  else process.env[issuance] = originalIssuance
})

it('기본 OFF에서는 가용성 확인과 세 핸들러가 인증·관리 모듈을 초기화하지 않는다', async () => {
  const { getFamilyInviteMode, hasFamilyInviteContract } = await import('@/lib/family-invite-availability')
  expect(getFamilyInviteMode()).toBe('hidden')
  expect(await hasFamilyInviteContract()).toBe(false)
  const { GET, POST, DELETE } = await import('@/app/api/family/invites/route')
  for (const [method, handler] of [['GET', GET], ['POST', POST], ['DELETE', DELETE]] as const) {
    const response = await handler(new NextRequest('http://localhost/api/family/invites', { method }))
    expect(response.status).toBe(503)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  }
  expect(authLoaded).not.toHaveBeenCalled()
  expect(adminLoaded).not.toHaveBeenCalled()
  expect(user).not.toHaveBeenCalled()
  expect(rpc).not.toHaveBeenCalled()
})

it('발급만 OFF인 상태에서도 발급 요청은 인증·관리 모듈을 초기화하지 않는다', async () => {
  process.env[schema] = 'true'
  const { POST } = await import('@/app/api/family/invites/route')
  const response = await POST(new NextRequest('http://localhost/api/family/invites', { method: 'POST' }))
  expect(response.status).toBe(503)
  expect(authLoaded).not.toHaveBeenCalled()
  expect(adminLoaded).not.toHaveBeenCalled()
})

it('발급 ON이면 인증을 먼저 확인하고, 미인증 요청은 계약 확인 및 발급 없이 401로 끝난다', async () => {
  process.env[schema] = 'true'
  process.env[issuance] = 'true'
  user.mockResolvedValue(null)
  const { POST } = await import('@/app/api/family/invites/route')
  const req = new NextRequest('http://localhost/api/family/invites', { method: 'POST' })
  expect((await POST(req)).status).toBe(401)
  expect(user).toHaveBeenCalledWith(req)
  expect(rpc).not.toHaveBeenCalled()
})
