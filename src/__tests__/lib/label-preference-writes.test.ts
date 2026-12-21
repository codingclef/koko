import { queueLabelPreferenceWrite } from '@/lib/label-preference-writes'

let mockUserId: string | null = 'first'
const mockAuth = jest.fn()
const mockSession = jest.fn(async () => ({
  data: { session: mockUserId ? { user: { id: mockUserId } } : null },
  error: null,
}))

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      onAuthStateChange: (...args: unknown[]) => mockAuth(...args),
      getSession: () => mockSession(),
    },
  },
}))

function authChange(id: string | null) {
  mockUserId = id
  mockAuth.mock.calls[0][0]('SIGNED_IN', id ? { user: { id } } : null)
}

it('serializes a preference across callers, but skips a queued intent from an old user generation', async () => {
  const sent: string[] = []
  let release!: () => void
  const hold = new Promise<void>((resolve) => { release = resolve })
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => { markStarted = resolve })
  const old = queueLabelPreferenceWrite('first', null, async () => {
    sent.push('in flight')
    markStarted()
    await hold
  })
  await started
  expect(sent).toEqual(['in flight'])

  const abandoned = jest.fn()
  const skipped = queueLabelPreferenceWrite('first', null, abandoned)
  await queueLabelPreferenceWrite('first', 'calendar-1', async () => {
    sent.push('independent calendar')
  })
  authChange('second')
  await queueLabelPreferenceWrite('second', null, async () => {
    sent.push('independent user')
  })
  authChange('first')
  const newest = queueLabelPreferenceWrite('first', null, async () => {
    sent.push('new generation')
  })
  expect(sent).toEqual(['in flight', 'independent calendar', 'independent user'])

  release()
  await Promise.all([old, skipped, newest])
  expect(abandoned).not.toHaveBeenCalled()
  expect(sent).toEqual(['in flight', 'independent calendar', 'independent user', 'new generation'])
})

it('skips a pending write if the fresh session no longer matches its captured owner', async () => {
  mockUserId = 'second'
  const save = jest.fn()
  await queueLabelPreferenceWrite('first', null, save)
  expect(save).not.toHaveBeenCalled()
})
