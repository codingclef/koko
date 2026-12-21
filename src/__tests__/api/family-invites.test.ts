/**
 * @jest-environment node
 */
import { DELETE, GET, POST } from '@/app/api/family/invites/route'
import { NextRequest } from 'next/server'
import { POST as familyMe } from '@/app/api/family/me/route'

const mockRpc = jest.fn()
const mockSessionUser = jest.fn()
const familyId = '00000000-0000-4000-8101-000000000014'
const contract = 'koko-family-invites-v2-one-admin-existing-app-access-20261219'
const fixtureInviteId = '00000000-0000-4000-8101-000000000007'

jest.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: { rpc: (...args: unknown[]) => mockRpc(...args) },
}))
jest.mock('@/lib/api-auth', () => ({
  getAuthenticatedSessionUser: (...args: unknown[]) => mockSessionUser(...args),
}))

const req = () => new NextRequest('http://localhost/api/family/invites?id=' + fixtureInviteId)

beforeEach(() => {
  jest.resetAllMocks()
  mockSessionUser.mockResolvedValue({ id: 'fixture-member', familyId, appRole: 'member' })
  delete process.env.KOKO_FAMILY_INVITE_SCHEMA_READY
  delete process.env.KOKO_FAMILY_INVITE_ISSUANCE_ENABLED
})

it('준비 전에는 개별 발급 설정과 무관하게 인증이나 신규 RPC에 접근하지 않는다', async () => {
  process.env.KOKO_FAMILY_INVITE_ISSUANCE_ENABLED = 'true'
  for (const handler of [GET, POST, DELETE]) expect((await handler(req())).status).toBe(503)
  expect(mockSessionUser).not.toHaveBeenCalled()
  expect(mockRpc).not.toHaveBeenCalled()
})

it('준비 후 발급만 OFF여도 목록과 회수가 유지된다', async () => {
  process.env.KOKO_FAMILY_INVITE_SCHEMA_READY = 'true'
  expect((await POST(req())).status).toBe(503)
  expect(mockRpc).not.toHaveBeenCalled()
  mockRpc.mockResolvedValueOnce({ data: { contract, family_id: familyId, mode: 'issue' }, error: null }).mockResolvedValueOnce({ data: [], error: null })
  const list = await GET(req())
  expect(list.status).toBe(200)
  expect(list.headers.get('cache-control')).toBe('private, no-store')
  mockRpc.mockResolvedValueOnce({ data: { contract, family_id: familyId, mode: 'issue' }, error: null }).mockResolvedValueOnce({ data: true, error: null })
  expect((await DELETE(req())).status).toBe(204)
  expect(mockRpc).toHaveBeenCalledWith('revoke_family_invite_v2', { p_actor: 'fixture-member', p_invite_id: fixtureInviteId })
  expect(mockRpc.mock.calls.every(([method]) => method !== 'issue_family_invite_v2')).toBe(true)
})

it('두 설정이 켜져도 정확한 SQL 계약 버전이 아니면 발급을 하지 않는다', async () => {
  process.env.KOKO_FAMILY_INVITE_SCHEMA_READY = 'true'
  process.env.KOKO_FAMILY_INVITE_ISSUANCE_ENABLED = 'true'
  mockRpc.mockResolvedValueOnce({ data: { contract: 'koko-family-invites-v2-20261217', family_id: familyId, mode: 'issue' }, error: null })
  expect((await POST(req())).status).toBe(503)
  expect(mockRpc.mock.calls).toEqual([['family_invite_v2_capability', { p_actor: 'fixture-member' }]])
})

it('두 설정과 SQL 계약이 맞으면 실제 저장 함수만 호출한다', async () => {
  process.env.KOKO_FAMILY_INVITE_SCHEMA_READY = 'true'
  process.env.KOKO_FAMILY_INVITE_ISSUANCE_ENABLED = 'true'
  mockRpc.mockResolvedValueOnce({ data: { contract, family_id: familyId, mode: 'issue' }, error: null })
    .mockResolvedValueOnce({ data: { id: fixtureInviteId }, error: null })
  expect((await POST(req())).status).toBe(201)
  expect(mockRpc.mock.calls).toEqual([
    ['family_invite_v2_capability', { p_actor: 'fixture-member' }],
    ['issue_family_invite_v2', { p_actor: 'fixture-member' }],
  ])
})

it('No new panel or management when the ordinary actor is outside the pilot', async () => {
  process.env.KOKO_FAMILY_INVITE_SCHEMA_READY = 'true'
  process.env.KOKO_FAMILY_INVITE_ISSUANCE_ENABLED = 'true'
  mockRpc.mockResolvedValue({ data: null, error: null })
  const bootstrap = await familyMe(req())
  expect(await bootstrap.json()).toEqual({ familyId, appRole: 'member' })
  for (const handler of [GET, POST, DELETE]) expect((await handler(req())).status).toBe(503)
  expect(mockRpc.mock.calls).toEqual(Array.from({ length: 4 }, () =>
    ['family_invite_v2_capability', { p_actor: 'fixture-member' }]))
})

describe('family bootstrap advertises only independently confirmed invite controls', () => {
  function allowSession(family: string | null = familyId) {
    mockSessionUser.mockResolvedValue({ id: 'fixture-member', familyId: family, appRole: 'member' })
  }

  it('keeps the prior bootstrap shape when OFF without reading capability', async () => {
    allowSession()
    process.env.KOKO_FAMILY_INVITE_ISSUANCE_ENABLED = 'true'
    const response = await familyMe(req())
    expect(await response.json()).toEqual({ familyId, appRole: 'member' })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('does not look up a capability until the current session has a family', async () => {
    allowSession(null)
    process.env.KOKO_FAMILY_INVITE_SCHEMA_READY = 'true'
    const response = await familyMe(req())
    expect(await response.json()).toEqual({ familyId: null, appRole: 'member' })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it.each([
    { reason: 'ineligible member', capability: { data: null, error: null } },
    { reason: 'schema not ready', capability: { data: null, error: { code: 'PGRST202' } } },
    { reason: 'stale contract', capability: { data: { contract: 'older', family_id: familyId, mode: 'issue' }, error: null } },
    { reason: 'different family', capability: { data: { contract, family_id: fixtureInviteId, mode: 'issue' }, error: null } },
    { reason: 'unrecognized mode', capability: { data: { contract, family_id: familyId, mode: 'unknown' }, error: null } },
  ])('omits controls for $reason', async ({ capability }) => {
    allowSession()
    process.env.KOKO_FAMILY_INVITE_SCHEMA_READY = 'true'
    process.env.KOKO_FAMILY_INVITE_ISSUANCE_ENABLED = 'true'
    mockRpc.mockResolvedValueOnce(capability)
    const response = await familyMe(req())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ familyId, appRole: 'member' })
    expect(mockRpc.mock.calls).toEqual([['family_invite_v2_capability', { p_actor: 'fixture-member' }]])
  })

  it('ignores optional RPC rejection without failing legacy bootstrap', async () => {
    allowSession()
    process.env.KOKO_FAMILY_INVITE_SCHEMA_READY = 'true'
    mockRpc.mockRejectedValueOnce(new Error('synthetic unavailable capability'))
    const response = await familyMe(req())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ familyId, appRole: 'member' })
  })

  it.each([
    ['issue', 'true', 'issue'],
    ['issue', 'false', 'manage'],
    ['manage', 'true', 'manage'],
    ['manage', 'false', 'manage'],
  ])('combines database %s and env %s as %s', async (database, issuance, expected) => {
    allowSession()
    process.env.KOKO_FAMILY_INVITE_SCHEMA_READY = 'true'
    process.env.KOKO_FAMILY_INVITE_ISSUANCE_ENABLED = issuance
    mockRpc.mockResolvedValueOnce({ data: { contract, family_id: familyId, mode: database }, error: null })
    const response = await familyMe(req())
    expect(await response.json()).toEqual({ familyId, appRole: 'member', familyInviteMode: expected })
  })
})
