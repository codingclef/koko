import { useLayoutEffect, type DependencyList, type RefObject } from 'react'

const OVERFLOW_TOLERANCE_PX = 1

export function useVerticalScrollability(
  ref: RefObject<HTMLElement | null>,
  active = true,
  deps: DependencyList = []
) {
  useLayoutEffect(() => {
    const element = ref.current
    if (!element || !active) return

    const update = () => {
      const scrollable = element.scrollHeight > element.clientHeight + OVERFLOW_TOLERANCE_PX
      element.dataset.scrollableY = scrollable ? 'true' : 'false'
    }

    update()
    window.addEventListener('resize', update)

    if (typeof ResizeObserver === 'undefined') {
      return () => window.removeEventListener('resize', update)
    }

    const observer = new ResizeObserver(update)
    observer.observe(element)
    const observedChildren = new Set<Element>()
    const syncChildObservers = () => {
      const currentChildren = new Set(Array.from(element.children))
      for (const child of observedChildren) {
        if (!currentChildren.has(child)) {
          observer.unobserve(child)
          observedChildren.delete(child)
        }
      }
      for (const child of currentChildren) {
        if (!observedChildren.has(child)) {
          observedChildren.add(child)
          observer.observe(child)
        }
      }
    }
    syncChildObservers()

    const mutationObserver = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => {
          syncChildObservers()
          update()
        })
      : null
    mutationObserver?.observe(element, { childList: true })

    return () => {
      window.removeEventListener('resize', update)
      observer.disconnect()
      mutationObserver?.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, active, ...deps])
}
