'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { usePhoto, type PhotoTarget } from '@/hooks/usePhoto'
import { PHOTO_RELEASE_READY } from '@/lib/photo-cleanup-safety.mjs'
import { decodePhoto, MAX_INPUT_SIZE, type Source } from '@/lib/photo-crop'
import { PhotoCrop } from './PhotoCrop'

function Thumb({ src, children }: { src?: string; children?: ReactNode }) {
  if (!src) return children
  // Private in-memory blob only. Do not send through an image proxy.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" className="h-full w-full object-cover" draggable={false} />
}

export function Photo({ children, account, ...target }: PhotoTarget & { account?: boolean; children?: ReactNode }) {
  const { src, shared, revision } = usePhoto(target)
  // Private portraits appear only in the owner's account, not on shared surfaces.
  return <Thumb src={target.kind === 'cover' || !revision || shared || account ? src : undefined}>{children}</Thumb>
}

type EditorProps = PhotoTarget & { color?: string; fallback?: string }

export function PhotoEditor({ color, fallback, ...target }: EditorProps) {
  const photo = usePhoto(target, true)
  if (!PHOTO_RELEASE_READY || process.env.NEXT_PUBLIC_KOKO_PHOTOS !== '1' || !photo.enabled) return null
  return <PhotoEditorContent key={photo.editorKey} photo={photo} profile={target.kind === 'profile'} color={color} fallback={fallback} />
}

function PhotoEditorContent({ photo, profile, color, fallback }: {
  photo: ReturnType<typeof usePhoto>; profile: boolean; color?: string; fallback?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const generation = useRef(0)
  const selectedRevision = useRef('')
  const [crop, setCrop] = useState<{ source: Source; revision: string }>()
  const [saving, setSaving] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [error, setError] = useState('')
  const caption = profile ? '프로필 사진' : '대표 사진'
  useEffect(() => () => {
    generation.current++
    if (crop) URL.revokeObjectURL(crop.source.url)
  }, [crop])

  async function choose(file: File) {
    setError('')
    setConfirm(null)
    const active = ++generation.current
    const revision = selectedRevision.current
    try {
      const source = await decodePhoto(file)
      if (generation.current !== active) URL.revokeObjectURL(source.url)
      else setCrop({ source, revision })
    } catch {
      if (generation.current === active) setError(file.size > MAX_INPUT_SIZE
        ? '20MB 이하의 사진을 선택해 주세요.'
        : '이 사진을 열 수 없어요. JPG나 PNG로 저장한 뒤 다시 선택해 주세요.')
    }
  }

  async function save(revision: string, value: Blob | boolean | null) {
    setError('')
    setSaving(true)
    try {
      await photo.write(revision, value)
      setCrop(undefined)
      setConfirm(null)
    } catch (e) {
      const stale = e instanceof Error && ['401', '404', '409'].includes(e.message)
      if (stale) {
        setCrop(undefined)
        setError('사진이나 권한이 변경되었어요. 다시 확인해 주세요.')
      } else if (value instanceof Blob) throw e
      else setError('저장하지 못했어요. 다시 시도해 주세요.')
    } finally {
      setSaving(false)
    }
  }

  const revision = photo.revision
  return (
    <>
      <input ref={input} className="hidden" type="file" aria-label={caption + ' 파일'}
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
        onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void choose(file)
        }} />
      {revision && <div className="mb-4 rounded-2xl bg-white px-4 dark:bg-stone-900">
        <div className="flex items-center gap-3 py-3">
          <span aria-hidden="true" className={`grid shrink-0 place-items-center overflow-hidden bg-accent-100 font-semibold text-accent-900 dark:bg-accent-950 dark:text-accent-200 ${profile ? 'size-14 rounded-full' : 'size-16 rounded-2xl'}`}
            style={{ backgroundColor: color }}>
            <Thumb src={photo.src}>{fallback}</Thumb>
          </span>
          <button type="button" disabled={saving} className="min-h-11 flex-1 text-left text-sm font-semibold text-accent-700 dark:text-accent-300"
            onClick={() => { selectedRevision.current = revision; input.current?.click() }}>
            {caption} {photo.src ? '변경' : '추가'}
          </button>
          {photo.src && <button type="button" disabled={saving} className="min-h-11 min-w-11 text-sm text-red-700 dark:text-red-300" aria-label={caption + ' 삭제'}
            onClick={() => setConfirm(revision)}>사진 삭제</button>}
        </div>
        {confirm === revision && <div className="flex flex-wrap items-center gap-2 pb-2 text-sm">
          <span>{caption}을 삭제할까요?</span>
          <button type="button" disabled={saving} className="ml-auto min-h-11 min-w-11" onClick={() => setConfirm(null)}>취소</button>
          <button type="button" disabled={saving} className="min-h-11 min-w-11 font-bold text-red-700 dark:text-red-300" aria-label={caption + ' 삭제 확인'} onClick={() => void save(confirm,null)}>사진만 삭제</button>
        </div>}
        {profile && <button type="button" role="switch" aria-checked={!!photo.shared} disabled={saving || !photo.src}
          onClick={() => void save(revision,!photo.shared)}
          className="flex min-h-14 w-full items-center justify-between gap-3 border-t border-stone-200 text-left text-sm font-medium dark:border-stone-700">
          현재 가족에게 프로필 사진 공개
          <span aria-hidden="true" className={`flex h-7 w-12 shrink-0 items-center rounded-full p-[3px] ${photo.shared ? 'justify-end bg-accent-700' : 'bg-stone-500'}`}>
            <span className="size-[22px] rounded-full bg-white" />
          </span>
        </button>}
      </div>}
      {photo.error && <button type="button" className="min-h-11 text-sm" onClick={photo.reload}>{caption} 다시 불러오기</button>}
      {error && <p role="alert" className="my-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
      {crop && photo.enabled && <PhotoCrop source={crop.source} profile={profile}
        onCancel={() => setCrop(undefined)} onApply={blob => save(crop.revision,blob)} />}
    </>
  )
}
