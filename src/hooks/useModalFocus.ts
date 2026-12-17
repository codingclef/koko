'use client'

import { useEffectEvent, useLayoutEffect, useRef } from 'react'

const TABBABLE = 'button, a[href], input, select, textarea, [tabindex], [contenteditable="true"]'
const modalStack: HTMLDivElement[] = []
const inertBranches = new Set<HTMLElement>()

function topModal() {
  return modalStack.at(-1)
}

function updateInertBranches() {
  for (const branch of inertBranches) branch.removeAttribute('inert')
  inertBranches.clear()

  // Leave the ancestors of the topmost modal operable so nested dialogs work.
  for (let node: HTMLElement | null | undefined = topModal(); node && node !== document.body; node = node.parentElement) {
    for (const sibling of node.parentElement?.children ?? []) {
      if (!(sibling instanceof HTMLElement) || sibling === node || sibling.hasAttribute('inert')) continue
      sibling.setAttribute('inert', '')
      inertBranches.add(sibling)
    }
  }
}

function getTabStops(root: HTMLElement) {
  return Array.from(root.querySelectorAll<HTMLElement>(TABBABLE)).filter((el) =>
    el.tabIndex >= 0 &&
    !el.matches(':disabled, [aria-disabled="true"], [type="hidden"]') &&
    !el.closest('[hidden], [inert], [aria-hidden="true"]') &&
    getComputedStyle(el).visibility !== 'hidden' &&
    // Display:none on an ancestor removes all of its descendants' layout boxes.
    el.getClientRects().length > 0
  )
}

function isUsableRestoreTarget(target: HTMLElement | null, remaining?: HTMLElement): target is HTMLElement {
  return Boolean(target?.isConnected && target !== document.body && target !== document.documentElement &&
    !target.matches(':disabled, [aria-disabled="true"]') &&
    !target.closest('[inert], [hidden], [aria-hidden="true"]') &&
    getComputedStyle(target).visibility === 'visible' &&
    target.getClientRects().length > 0 &&
    (!remaining || remaining.contains(target)))
}

/** Focus, keyboard dismissal and background isolation for stacked dialogs. */
export function useModalFocus(
  onDismiss: () => void,
  active = true,
  restoreTargets?: (trigger: HTMLElement | null) => Array<HTMLElement | null>,
) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const dismiss = useEffectEvent(onDismiss)
  const hasRestoreTargets = restoreTargets !== undefined
  const restoreAfterRemoval = useEffectEvent((root: HTMLElement, trigger: HTMLElement | null, remaining?: HTMLDivElement) => {
    if (topModal() !== remaining) return
    const current = document.activeElement
    if (current instanceof HTMLElement && current !== trigger && !root.contains(current) &&
      current !== document.body && isUsableRestoreTarget(current, remaining)) return

    const candidates = restoreTargets?.(trigger) ?? []
    ;[...candidates, remaining ?? null]
      .find((target) => isUsableRestoreTarget(target, remaining))
      ?.focus({ preventScroll: true })
  })

  useLayoutEffect(() => {
    const root = dialogRef.current
    if (!root || !active) return
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    modalStack.push(root)
    updateInertBranches()
    const initialFocus = root.querySelector<HTMLElement>('[data-autofocus]:not(:disabled)')
    ;(initialFocus ?? root).focus({ preventScroll: true })

    const handleKey = (event: KeyboardEvent) => {
      if (topModal() !== root || event.defaultPrevented || event.isComposing) return
      // A locally-opened portal (e.g. the date popup) owns its own keys.
      const focused = document.activeElement
      if (focused && focused !== document.body && !root.contains(focused)) return

      if (event.key === 'Escape') {
        event.preventDefault()
        dismiss()
      } else if (event.key === 'Tab') {
        const stops = getTabStops(root)
        const focusedIndex = stops.indexOf(focused as HTMLElement)
        if (focusedIndex < 0 || (event.shiftKey ? focusedIndex === 0 : focusedIndex === stops.length - 1)) {
          event.preventDefault()
          const target = event.shiftKey ? stops.at(-1) : stops[0]
          ;(target ?? root).focus()
        }
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => {
      const wasTop = topModal() === root
      modalStack.splice(modalStack.indexOf(root), 1)
      updateInertBranches()
      document.removeEventListener('keydown', handleKey)
      if (wasTop) {
        const remaining = topModal()
        if (hasRestoreTargets) {
          // An optimistic deletion can remove the opener in the same commit.
          requestAnimationFrame(() => restoreAfterRemoval(root, trigger, remaining))
        } else if (trigger?.isConnected && !trigger.closest('[inert], [hidden]') && (!remaining || remaining.contains(trigger))) {
          trigger.focus({ preventScroll: true })
        } else {
          remaining?.focus({ preventScroll: true })
        }
      }
    }
  }, [active, hasRestoreTargets])

  return dialogRef
}
