import '@/test-utils/browser-storage'
import 'fake-indexeddb/auto'
import {
  clearPhotoCache, deleteCachedPhotos, photoCacheKey, photoCachePrefix, prunePhotoCache, readCachedPhoto, writeCachedPhoto,
} from '@/lib/photo-cache'

const validator = 'a'.repeat(64)
const jpeg = () => new Blob([new Uint8Array([255, 216, 1, 2, 255, 217])], { type: 'image/jpeg' })
const mine = photoCacheKey('user-a', 'family-a', 'cover', 'calendar-1', false)
const other = photoCacheKey('user-b', 'family-a', 'cover', 'calendar-1', false)

afterEach(async () => { await clearPhotoCache() })

it('계정·가족·대상별로 저장하고 다시 읽는다', async () => {
  await writeCachedPhoto(mine, { validator, revision: null, shared: false }, jpeg())
  const cached = await readCachedPhoto(mine)
  expect(cached?.validator).toBe(validator)
  expect(cached?.bytes.byteLength).toBe(6)
  expect(await readCachedPhoto(other)).toBeNull()
})

it('잘못된 사진 정보는 저장하지 않는다', async () => {
  await writeCachedPhoto(mine, { validator: 'not-a-validator', revision: null, shared: false }, jpeg())
  await writeCachedPhoto(other, { validator, revision: null, shared: false }, new Blob([new Uint8Array(81921)]))
  expect(await readCachedPhoto(mine)).toBeNull()
  expect(await readCachedPhoto(other)).toBeNull()
})

it('현재 계정·가족이 아닌 사진을 정리한다', async () => {
  await writeCachedPhoto(mine, { validator, revision: null, shared: false }, jpeg())
  await writeCachedPhoto(other, { validator, revision: null, shared: false }, jpeg())
  await prunePhotoCache(photoCachePrefix('user-a', 'family-a'))
  expect(await readCachedPhoto(mine)).not.toBeNull()
  expect(await readCachedPhoto(other)).toBeNull()
})

it('삭제 뒤 늦게 끝난 저장이 사진을 되살리지 않는다', async () => {
  const late = writeCachedPhoto(mine, { validator, revision: null, shared: false }, jpeg())
  await deleteCachedPhotos([mine])
  await late
  expect(await readCachedPhoto(mine)).toBeNull()
})

it('로그아웃 정리는 저장된 사진을 모두 지운다', async () => {
  await writeCachedPhoto(mine, { validator, revision: null, shared: false }, jpeg())
  await clearPhotoCache()
  expect(await readCachedPhoto(mine)).toBeNull()
})

it('브라우저가 유휴 연결을 닫아도(onclose) 이후 삭제와 정리가 정상 동작한다', async () => {
  await writeCachedPhoto(mine, { validator, revision: null, shared: false }, jpeg())
  const originalOpen = indexedDB.open.bind(indexedDB)
  let openedDb: IDBDatabase | undefined
  const spy = jest.spyOn(indexedDB, 'open').mockImplementation((...args) => {
    const req = originalOpen(...args)
    req.addEventListener('success', () => { openedDb = req.result })
    return req
  })
  try {
    await clearPhotoCache()
    await writeCachedPhoto(mine, { validator, revision: null, shared: false }, jpeg())
    expect(openedDb).toBeDefined()
    openedDb!.close()
    openedDb!.onclose?.(new Event('close'))
    await deleteCachedPhotos([mine])
    expect(await readCachedPhoto(mine)).toBeNull()
  } finally {
    spy.mockRestore()
  }
})
