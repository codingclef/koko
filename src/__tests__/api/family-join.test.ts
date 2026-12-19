/**
 * @jest-environment node
 */
import { POST } from '@/app/api/family/join/route'
import { NextRequest } from 'next/server'

const mockRpc = jest.fn()
const mockGetAuthenticatedUserId = jest.fn()
const mockGetAuthenticatedSessionUser = jest.fn()

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ rpc: (...args: unknown[]) => mockRpc(...args) }),
}))

jest.mock('@/lib/api-auth', () => ({
  getAuthenticatedUserId: (...args: unknown[]) => mockGetAuthenticatedUserId(...args),
  getAuthenticatedSessionUser: (...args: unknown[]) => mockGetAuthenticatedSessionUser(...args),
}))

function makeRequest(body: object = {}) {
  return new NextRequest('http://localhost/api/family/join', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer synthetic-session' },
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  mockGetAuthenticatedUserId.mockResolvedValue('user-1')
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'
  delete process.env.KOKO_FAMILY_INVITE_SCHEMA_READY
  delete process.env.KOKO_FAMILY_INVITE_ISSUANCE_ENABLED
})

describe('POST /api/family/join', () => {
  it('인증 사용자가 없으면 401을 반환한다', async () => {
    mockGetAuthenticatedUserId.mockResolvedValue(null)
    const res = await POST(makeRequest({ inviteCode: 'ABC123' }))
    expect(res.status).toBe(401)
  })

  it('ignores a request without a bearer before reading the body', async () => {
    const req = new NextRequest('http://localhost/api/family/join', { method: 'POST', body: '{}' })
    expect((await POST(req)).status).toBe(401)
    expect(req.bodyUsed).toBe(false)
    expect(mockGetAuthenticatedUserId).not.toHaveBeenCalled()
    expect(mockGetAuthenticatedSessionUser).not.toHaveBeenCalled()
  })

  it('bounds JSON even when no body length is declared', async () => {
    const req = makeRequest({ inviteCode: 'ABC123', displayName: 'x'.repeat(4097) })
    expect(req.headers.has('content-length')).toBe(false)
    expect((await POST(req)).status).toBe(413)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('inviteCode가 없으면 400을 반환한다', async () => {
    const res = await POST(makeRequest({}))
    expect(res.status).toBe(400)
  })

  it('잘못된 inviteCode이면 404를 반환한다', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null })
    const res = await POST(makeRequest({ inviteCode: 'INVALID' }))
    expect(res.status).toBe(404)
    const body = await res.json()
    expect(body.error).toBe('Invalid invite code')
  })

  it('RPC 성공 시 familyId를 반환한다', async () => {
    mockRpc.mockResolvedValue({ data: 'fam-2', error: null })
    const res = await POST(makeRequest({ inviteCode: 'XYZ999' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.familyId).toBe('fam-2')
    expect(mockRpc).toHaveBeenCalledWith('join_family_by_invite_code', {
      p_user_id: 'user-1',
      p_invite_code: 'XYZ999',
      p_display_name: null,
    })
  })

  it('RPC 에러 발생 시 500을 반환한다', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'rpc error' } })
    const res = await POST(makeRequest({ inviteCode: 'ABC123' }))
    expect(res.status).toBe(500)
  })

  it('displayName이 제공되면 해당 이름으로 합류한다', async () => {
    mockRpc.mockResolvedValue({ data: 'fam-1', error: null })
    const res = await POST(makeRequest({ inviteCode: 'ABC123', displayName: '엄마' }))
    expect(res.status).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith('join_family_by_invite_code', {
      p_user_id: 'user-1',
      p_invite_code: 'ABC123',
      p_display_name: '엄마',
    })
  })

  it('빈 displayName은 null로 정규화한다', async () => {
    mockRpc.mockResolvedValue({ data: 'fam-1', error: null })
    const res = await POST(makeRequest({ inviteCode: 'ABC123', displayName: '   ' }))
    expect(res.status).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith('join_family_by_invite_code', {
      p_user_id: 'user-1',
      p_invite_code: 'ABC123',
      p_display_name: null,
    })
  })
})

it('파일럿 초대는 사전 승인된 일반 앱 회원이 가족에 합류한다', async () => {
  process.env.KOKO_FAMILY_INVITE_SCHEMA_READY = 'true'
  mockGetAuthenticatedSessionUser.mockResolvedValue({ id: 'preapproved-user', appRole: 'member', familyId: null })
  mockRpc.mockResolvedValueOnce({ data: 'koko-family-invites-v2-one-admin-existing-app-access-20261219', error: null })
  mockRpc.mockResolvedValueOnce({ data: 'fam-2', error: null })
  const code = 'K2' + 'ABCDEF'.repeat(4)
  const res = await POST(makeRequest({ inviteCode: code, displayName: 'はな' }))
  expect(res.status).toBe(200)
  expect(mockRpc).toHaveBeenCalledWith('accept_family_invite_v2', {
    p_actor: 'preapproved-user', p_code: code, p_display_name: 'はな',
  })
  expect(mockGetAuthenticatedUserId).not.toHaveBeenCalled()
})

it('스키마 준비 전 신규 방식이 요청돼도 Supabase를 호출하지 않는다', async () => {
  process.env.KOKO_FAMILY_INVITE_ISSUANCE_ENABLED = 'true'
  const res = await POST(makeRequest({ inviteCode: 'K2' + 'ABCDEF'.repeat(4) }))
  expect(res.status).toBe(503)
  expect(mockGetAuthenticatedSessionUser).not.toHaveBeenCalled()
  expect(mockRpc).not.toHaveBeenCalled()
})
