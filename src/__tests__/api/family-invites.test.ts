/**
 * @jest-environment node
 */
import { DELETE, GET, POST } from '@/app/api/family/invites/route'
import { NextRequest } from 'next/server'

const mockRpc = jest.fn()
const mockUser = jest.fn()
const contract = 'koko-family-invites-v2-20261217'
const fixtureInviteId = '00000000-0000-4000-8101-000000000007'

jest.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: { rpc: (...args: unknown[]) => mockRpc(...args) },
}))
jest.mock('@/lib/api-auth', () => ({
  getAuthenticatedUserId: (...args: unknown[]) => mockUser(...args),
}))

const req = () => new NextRequest('http://localhost/api/family/invites?id=' + fixtureInviteId)

beforeEach(() => {
  jest.resetAllMocks()
  mockUser.mockResolvedValue('fixture-member')
  delete process.env.KOKO_FAMILY_INVITE_SCHEMA_READY
  delete process.env.KOKO_FAMILY_INVITE_ISSUANCE_ENABLED
})

it('준비 전에는 개별 발급 설정과 무관하게 인증이나 신규 RPC에 접근하지 않는다', async () => {
  process.env.KOKO_FAMILY_INVITE_ISSUANCE_ENABLED = 'true'
  for (const handler of [GET, POST, DELETE]) expect((await handler(req())).status).toBe(503)
  expect(mockUser).not.toHaveBeenCalled()
  expect(mockRpc).not.toHaveBeenCalled()
})

it('준비 후 발급만 OFF여도 목록과 회수가 유지된다', async () => {
  process.env.KOKO_FAMILY_INVITE_SCHEMA_READY = 'true'
  expect((await POST(req())).status).toBe(503)
  expect(mockRpc).not.toHaveBeenCalled()
  mockRpc.mockResolvedValueOnce({ data: contract, error: null }).mockResolvedValueOnce({ data: [], error: null })
  const list = await GET(req())
  expect(list.status).toBe(200)
  expect(list.headers.get('cache-control')).toBe('private, no-store')
  mockRpc.mockResolvedValueOnce({ data: contract, error: null }).mockResolvedValueOnce({ data: true, error: null })
  expect((await DELETE(req())).status).toBe(204)
  expect(mockRpc).toHaveBeenCalledWith('revoke_family_invite_v2', { p_actor: 'fixture-member', p_invite_id: fixtureInviteId })
  expect(mockRpc.mock.calls.every(([method]) => method !== 'issue_family_invite_v2')).toBe(true)
})

it('두 설정이 켜져도 정확한 SQL 계약 버전이 아니면 발급을 하지 않는다', async () => {
  process.env.KOKO_FAMILY_INVITE_SCHEMA_READY = 'true'
  process.env.KOKO_FAMILY_INVITE_ISSUANCE_ENABLED = 'true'
  mockRpc.mockResolvedValueOnce({ data: 'stale-contract', error: null })
  expect((await POST(req())).status).toBe(503)
  expect(mockRpc.mock.calls).toEqual([['family_invite_v2_contract']])
})

it('두 설정과 SQL 계약이 맞으면 실제 저장 함수만 호출한다', async () => {
  process.env.KOKO_FAMILY_INVITE_SCHEMA_READY = 'true'
  process.env.KOKO_FAMILY_INVITE_ISSUANCE_ENABLED = 'true'
  mockRpc.mockResolvedValueOnce({ data: contract, error: null })
    .mockResolvedValueOnce({ data: { id: fixtureInviteId }, error: null })
  expect((await POST(req())).status).toBe(201)
  expect(mockRpc.mock.calls).toEqual([
    ['family_invite_v2_contract'],
    ['issue_family_invite_v2', { p_actor: 'fixture-member' }],
  ])
})
