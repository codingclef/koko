import { DigestReadBudget, digestChunks, readDigestPages } from '@/lib/daily-digest-pagination'

describe('daily digest keyset reads', () => {
  it('does not stop at a short capped page and discovers rows after the first thousand', async () => {
    const rows = Array.from({ length: 1_053 }, (_, i) => ({ id: String(i).padStart(5, '0') }))
    const load = jest.fn(async (after: readonly string[] | undefined) => ({
      data: rows.filter((row) => !after || row.id > after[0]).slice(0, 47), error: null,
    }))
    expect(await readDigestPages(new DigestReadBudget(), load, (row) => [row.id])).toEqual(rows)
    expect(load).toHaveBeenLastCalledWith([rows[rows.length - 1].id], 256)
  })

  it('keeps two fields in the stable cursor even when a member spans pages', async () => {
    const a = { user: 'u1', calendar: 'c1' }
    const b = { user: 'u1', calendar: 'c2' }
    const c = { user: 'u2', calendar: 'c1' }
    const load = jest.fn().mockResolvedValueOnce({ data: [a, b], error: null })
      .mockResolvedValueOnce({ data: [c], error: null }).mockResolvedValueOnce({ data: [], error: null })
    expect(await readDigestPages<typeof a>(new DigestReadBudget(), load, (row) => [row.user, row.calendar])).toEqual([a, b, c])
    expect(load.mock.calls).toEqual([[undefined, 256], [['u1', 'c2'], 256], [['u2', 'c1'], 256]])
  })

  it.each([
    { data: null, error: { message: 'second-page-private' } },
    { data: null, error: null },
    { data: [{ id: '1' }], error: null },
    { data: [{ id: '0' }], error: null },
  ])('rejects instead of returning partial on malformed or stalled continuation (%s)', async (continuation) => {
    const load = jest.fn().mockResolvedValueOnce({ data: [{ id: '1' }], error: null })
      .mockResolvedValueOnce(continuation)
    await expect(readDigestPages<{id:string}>(new DigestReadBudget(), load, (row) => [row.id]))
      .rejects.toThrow(/^Digest input /)
  })

  it('shares a budget and keeps every IN list bounded', () => {
    const budget = new DigestReadBudget()
    budget.acceptRows(100_000)
    expect(() => budget.acceptRows(1)).toThrow('Digest input row limit')
    for (let n = 0; n < 1500; n++) budget.requestPage()
    expect(() => budget.requestPage()).toThrow('Digest input page limit')
    const chunks = digestChunks(Array.from({ length: 129 }, (_, i) => i))
    expect(chunks.map((batch) => batch.length)).toEqual([64, 64, 1])
    expect(chunks.flat()).toEqual(Array.from({ length: 129 }, (_, i) => i))
  })
})
