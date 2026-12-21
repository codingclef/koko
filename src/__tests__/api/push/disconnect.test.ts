/** @jest-environment node */
import { NextRequest } from 'next/server'
import { POST } from '@/app/api/push/disconnect/route'

const mockUser = jest.fn()
const mockFrom = jest.fn()
jest.mock('@/lib/api-auth', () => ({ getAuthenticatedUserId: () => mockUser() }))
jest.mock('@/lib/supabase-admin', () => ({ supabaseAdmin: { from: () => mockFrom() } }))

const endpoint = 'https://example.invalid/device'
function request(value = endpoint) {
  return new NextRequest('http://localhost/api/push/disconnect', {
    method: 'POST', body: JSON.stringify({ endpoint: value }),
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  mockUser.mockResolvedValue('current-user')
})

it('현재 사용자의 등록만 조회하고 푸시 주소 없이 내부 ID로 삭제한다', async () => {
  const queryEq = jest.fn().mockReturnValue({ order: jest.fn().mockReturnValue({
    limit: jest.fn().mockResolvedValue({ data: [{ id: 'device-record', endpoint }], error: null }),
  }) })
  const deleteOwnerEq = jest.fn().mockResolvedValue({ error: null })
  const deleteIdEq = jest.fn().mockReturnValue({ eq: deleteOwnerEq })
  mockFrom.mockReturnValueOnce({ select: () => ({ eq: queryEq }) })
    .mockReturnValueOnce({ delete: () => ({ eq: deleteIdEq }) })
  const response = await POST(request())
  expect(response.status).toBe(204)
  expect(queryEq.mock.calls).toEqual([['user_id', 'current-user']])
  expect(deleteIdEq.mock.calls).toEqual([['id', 'device-record']])
  expect(deleteOwnerEq.mock.calls).toEqual([['user_id', 'current-user']])
})

it('인증과 본문 크기 검사 실패는 구독을 변경하지 않는다', async () => {
  mockUser.mockResolvedValueOnce(null)
  expect((await POST(request())).status).toBe(401)
  expect((await POST(request('x'.repeat(9000)))).status).toBe(400)
  expect(mockFrom).not.toHaveBeenCalled()
})
