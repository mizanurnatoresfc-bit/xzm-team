// A page's one main "+" action (নতুন কর্মী, হিসাব শুরু). On a phone the big + in the middle of the bottom menu does it,
// so the page needs no floating button of its own stacked above the menu (audit M3, 23 Nov 2026).
// The page says what its action is with usePageAction; the app shell reads it with useCurrentPageAction.
import { useEffect, useRef, useSyncExternalStore } from 'react'

export type PageAction = { label: string; run: () => void }
let current: PageAction | null = null
const subs = new Set<() => void>()
const set = (a: PageAction | null) => { current = a; subs.forEach(f => f()) }

/** Call in a page: while it is on screen (and `on` is true) the phone's centre + does `run`. */
export function usePageAction(label: string, run: () => void, on = true) {
  const latest = useRef(run); latest.current = run
  useEffect(() => {
    if (!on) return
    const mine: PageAction = { label, run: () => latest.current() }
    set(mine)
    return () => { if (current === mine) set(null) }
  }, [label, on])
}

export function useCurrentPageAction(): PageAction | null {
  return useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => current, () => null)
}

/** The same as usePageAction, as an element — for pages whose action sits after early returns or inside a sub-component. */
export function PageAction({ label, run, on = true }: { label: string; run: () => void; on?: boolean }) { usePageAction(label, run, on); return null }
