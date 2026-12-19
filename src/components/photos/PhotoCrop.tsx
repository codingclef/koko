'use client'

import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { adjust, exportPhoto, gesture, INITIAL, layout, MASK, type Point, type Source } from '@/lib/photo-crop'

interface Props {
  source: Source
  profile: boolean
  onCancel: () => void
  onApply: (blob: Blob) => Promise<void>
}

export function PhotoCrop({ source, profile, onCancel, onApply }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const [crop, setCrop] = useState(INITIAL)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const rect = layout(source, crop.zoom)

  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [])

  function pointer(event: PointerEvent<HTMLDivElement>) {
    if (busy) return
    const points = pointers.current
    const box = event.currentTarget.getBoundingClientRect()
    const side = box.width * MASK
    const point = {
      x: (event.clientX - box.left - box.width/2) / side,
      y: (event.clientY - box.top - box.height/2) / side,
    }
    if (event.type === 'pointerdown') {
      if (points.size === 2 || event.button !== 0) return
      event.currentTarget.setPointerCapture(event.pointerId)
      points.set(event.pointerId, point)
    } else if (points.has(event.pointerId)) {
      const from = gesture([...points.values()])
      points.set(event.pointerId, point)
      const to = gesture([...points.values()])
      const ratio = from.distance > 0 ? to.distance / from.distance : 1
      setCrop(old => adjust(source, old, old.zoom * ratio, from, to))
    }
  }

  function release(event: PointerEvent<HTMLDivElement>) { pointers.current.delete(event.pointerId) }

  async function apply() {
    if (busy) return
    setBusy(true)
    try {
      await onApply(await exportPhoto(source, crop, profile))
    } catch {
      setError('사진을 저장하지 못했어요. 다시 시도해 주세요.')
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="photo-heading"
      onCancel={e => { e.preventDefault(); if (!busy) onCancel() }}
      onClick={e => e.stopPropagation()}
      className="m-auto max-h-[90dvh] w-[min(346px,92vw,calc(90dvh-8rem))] min-w-[16rem] overflow-y-auto rounded-3xl bg-white px-4 py-6 text-stone-900 backdrop:bg-black/65 dark:bg-stone-950 dark:text-stone-50">
      <h2 id="photo-heading" className="mb-4 px-1 text-xl font-bold">사진 자르기</h2>
      <div
        aria-label="사진 위치 및 확대" role="group" tabIndex={0}
        aria-describedby="photo-help"
        className="relative aspect-[314/328] select-none overflow-hidden rounded-2xl bg-neutral-900 outline-offset-2"
        style={{ touchAction: 'none' }}
        onPointerDown={pointer} onPointerMove={pointer} onPointerUp={release}
        onPointerCancel={release} onLostPointerCapture={release}
        onKeyDown={event => {
          if (busy) return
          const keys: Record<string, number[]> = {
            ArrowUp: [0, -.04, 1], ArrowDown: [0, .04, 1],
            ArrowLeft: [-.04, 0, 1], ArrowRight: [.04, 0, 1],
            '+': [0, 0, 1.15], '=': [0, 0, 1.15], '-': [0, 0, 1/1.15],
          }
          if (!Object.hasOwn(keys, event.key) || event.ctrlKey || event.metaKey) return
          event.preventDefault()
          const [x, y, ratio] = keys[event.key]
          setCrop(old => adjust(source, old, old.zoom * ratio, INITIAL, { x, y }))
        }}>
        <span id="photo-help" className="sr-only">한 손가락으로 이동하고 두 손가락으로 확대하세요. 키보드는 방향키와 더하기, 빼기 키를 사용하세요.</span>
        <div className="absolute left-1/2 top-1/2 aspect-square -translate-x-1/2 -translate-y-1/2"
          style={{ width: `${MASK*100}%` }}>
          {/* Local-only blob. Never proxy the original through an image service. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={source.url} alt="" draggable={false} className="pointer-events-none absolute max-w-none"
            style={{ width: `${rect.width*100}%`, height: `${rect.height*100}%`,
              left: `${(0.5 + crop.x - rect.width/2)*100}%`, top: `${(0.5 + crop.y - rect.height/2)*100}%` }} />
          <div className="pointer-events-none absolute inset-0 border border-white shadow-[0_0_0_100vmax_rgba(0,0,0,.58)]"
            style={{ borderRadius: profile ? '50%' : '25%' }} />
        </div>
      </div>
      <div className="sr-only">
        {(['확대', '축소', '왼쪽', '오른쪽', '위', '아래'] as const).map((label, i) => (
          <button key={label} type="button" disabled={busy} tabIndex={-1}
            onClick={() => setCrop(old => adjust(source, old, old.zoom * [1.15,1/1.15,1,1,1,1][i],
              INITIAL, { x: [0,0,-.04,.04,0,0][i], y: [0,0,0,0,-.04,.04][i] }))}>{label}</button>
        ))}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-300">{error}</p>}
      <div className="mt-6 flex gap-3 text-sm font-semibold">
        <button type="button" disabled={busy} className="min-h-12 w-[37%] rounded-2xl border border-stone-200 dark:border-stone-700 dark:bg-stone-900" onClick={onCancel}>취소</button>
        <button type="button" disabled={busy} className="min-h-12 flex-1 rounded-2xl bg-accent-700 text-white dark:bg-accent-300 dark:text-stone-950" onClick={() => void apply()}>
          {busy ? '저장 중' : '이대로 적용'}
        </button>
      </div>
    </dialog>
  )
}

