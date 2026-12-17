// One budget for all digest input queries. Never send/claim a truncated input set.
export const DIGEST_FILTER_BATCH = 64
const PAGE_SIZE = 256
const MAX_READ_PAGES = 1500
const MAX_READ_ROWS = 100_000

export class DigestReadBudget {
  private pages = 0
  private rows = 0

  requestPage() {
    if (++this.pages > MAX_READ_PAGES) throw new Error('Digest input page limit')
  }

  acceptRows(count: number) {
    this.rows += count
    if (this.rows > MAX_READ_ROWS) throw new Error('Digest input row limit')
  }
}

export function digestChunks<T>(values: readonly T[]): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < values.length; i += DIGEST_FILTER_BATCH) {
    chunks.push(values.slice(i, i + DIGEST_FILTER_BATCH))
  }
  return chunks
}

export type DigestKey = readonly [string, ...string[]]
type PageResponse<Row> = { data: Row[] | null; error: unknown }

function forward(before: DigestKey, next: DigestKey): boolean {
  if (before.length !== next.length) return false
  for (let i = 0; i < before.length; i++) {
    if (before[i] !== next[i]) return before[i] < next[i]
  }
  return false
}

// Read through an empty page. A shorter-than-requested page can be a Data API
// row cap rather than the end. A query's ORDER BY and its seek key must match.
export async function readDigestPages<Row>(
  budget: DigestReadBudget,
  load: (after: DigestKey | undefined, limit: number) => PromiseLike<PageResponse<Row>>,
  key: (row: Row) => DigestKey
): Promise<Row[]> {
  const rows: Row[] = []
  let after: DigestKey | undefined
  for (;;) {
    budget.requestPage()
    const { data, error } = await load(after, PAGE_SIZE)
    if (error || !Array.isArray(data) || data.length > PAGE_SIZE) throw new Error('Digest input query failed')
    if (data.length === 0) return rows
    budget.acceptRows(data.length)
    for (const row of data) {
      const next = key(row)
      if (next.some((part) => typeof part !== 'string' || !part) || (after && !forward(after, next))) {
        throw new Error('Digest input cursor did not advance')
      }
      after = next
      rows.push(row)
    }
  }
}
