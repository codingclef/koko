/** @jest-environment node */
import {
  extractSupabaseProjectRef,
  hasVerifiedStorageDeletion,
  type StorageLogRow,
} from '@/lib/photo-cleanup'

const PROJECT_REF = 'urdxsjcdpkfivpknhlmi'
const OBJECT_ID = 'ffca2a82-748a-480a-acc7-fd4f17d2c932'
const OBJECT_NAME = `v1/${OBJECT_ID}.jpg`
const OBJECT_PATH = `${PROJECT_REF}/koko-photos-v1/${OBJECT_NAME}`
const REQ_ID = '01a29455-f18c-7189-a558-b6d1f4d7cd83'

function makeLifecycleRow(sbReqId = REQ_ID): StorageLogRow {
  return {
    source: 'storage_logs',
    event_message: `[Lifecycle]: ObjectRemoved:Delete ${OBJECT_PATH}`,
    log_attributes: {
      event: 'ObjectRemoved:Delete',
      objectPath: OBJECT_PATH,
      sbReqId,
    },
  }
}

function makeCompletedRow(overrides?: {
  sbReqId?: string
  type?: string
  bucketId?: string
  name?: string
}): StorageLogRow {
  return {
    source: 'storage_logs',
    event_message: `[Webhook]: ObjectRemoved:Delete ${OBJECT_PATH} - COMPLETED`,
    log_attributes: {
      event: 'Webhook',
      objectPath: OBJECT_PATH,
      payload: JSON.stringify({
        event: {
          type: overrides?.type ?? 'ObjectRemoved:Delete',
          payload: {
            bucketId: overrides?.bucketId ?? 'koko-photos-v1',
            name: overrides?.name ?? OBJECT_NAME,
            sbReqId: overrides?.sbReqId ?? REQ_ID,
          },
        },
      }),
    },
  }
}

describe('extractSupabaseProjectRef', () => {
  it('extracts project ref from hosted Supabase URL', () => {
    expect(extractSupabaseProjectRef('https://urdxsjcdpkfivpknhlmi.supabase.co')).toBe(PROJECT_REF)
  })

  it('returns null for invalid or non-Supabase URLs', () => {
    expect(extractSupabaseProjectRef(undefined)).toBeNull()
    expect(extractSupabaseProjectRef('http://localhost:54321')).toBeNull()
    expect(extractSupabaseProjectRef('not-a-url')).toBeNull()
  })
})

describe('hasVerifiedStorageDeletion', () => {
  it('returns true only when matching Lifecycle delete and COMPLETED webhook events both exist', () => {
    expect(hasVerifiedStorageDeletion([makeLifecycleRow(), makeCompletedRow()], PROJECT_REF, OBJECT_ID)).toBe(true)
  })

  it('returns false when COMPLETED event is missing', () => {
    expect(hasVerifiedStorageDeletion([makeLifecycleRow()], PROJECT_REF, OBJECT_ID)).toBe(false)
  })

  it('returns false when Lifecycle delete event is missing', () => {
    expect(hasVerifiedStorageDeletion([makeCompletedRow()], PROJECT_REF, OBJECT_ID)).toBe(false)
  })

  it('returns false when sbReqId does not match between delete request and completion', () => {
    expect(
      hasVerifiedStorageDeletion(
        [makeLifecycleRow('req-a'), makeCompletedRow({ sbReqId: 'req-b' })],
        PROJECT_REF,
        OBJECT_ID,
      ),
    ).toBe(false)
  })

  it('returns false when completion payload has wrong event type or bucket', () => {
    expect(
      hasVerifiedStorageDeletion(
        [makeLifecycleRow(), makeCompletedRow({ type: 'ObjectCreated:Post' })],
        PROJECT_REF,
        OBJECT_ID,
      ),
    ).toBe(false)
    expect(
      hasVerifiedStorageDeletion(
        [makeLifecycleRow(), makeCompletedRow({ bucketId: 'other-bucket' })],
        PROJECT_REF,
        OBJECT_ID,
      ),
    ).toBe(false)
  })
})
