// A page's one main "+" action (নতুন কর্মী, হিসাব শুরু). On a phone the big + in the middle of the bottom menu does it,
// so the page needs no floating button of its own stacked above the menu (audit M3, 23 Nov 2026).
// The page says what its action is with usePageAction; the app shell reads it with useCurrentPageAction.
// The floating button of the page is hidden on a phone while an action is registered (body[data-plus-action], theme.css).
// Registering and that mark happen in the same step as the page drawing its button (a layout effect, and the mark is set
// here, not later by the shell): before, the button was on screen for a moment and was then hidden, and a tap — or a
// browser test's click — that had already picked it found nothing to press (website run 49171573988, 14 Dec 2026).
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'

export type PageAction = { label: string; run: () => void }
let current: PageAction | null = null
const subs = new Set<() => void>()
const set = (a: PageAction | null) => {
  current = a
  if (typeof document !== 'undefined') document.body.toggleAttribute('data-plus-action', !!a)
  subs.forEach(f => f())
}

/** Call in a page: while it is on screen (and `on` is true) the phone's centre + does `run`. */
export function usePageAction(label: string, run: () => void, on = true) {
  const latest = useRef(run); latest.current = run
  useLayoutEffect(() => {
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
