// The menu's employee numbers (active total / staff / official) follow the data. Whatever changes who is active —
// add, inactive, transfer, archive, wrong entry, approval — calls this, and the menu reads the numbers again.
export const notifyEmployeeCounts = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event('xzm-counts')) }

/** Wraps the named functions of an api object so each call (when it succeeds) tells the menu to recount. */
export function recountAfter<T extends object, K extends keyof T>(api: T, names: readonly K[]): void {
  for (const k of names) {
    const f = api[k] as unknown
    if (typeof f !== 'function') continue
    api[k] = ((...a: unknown[]) => Promise.resolve((f as (...x: unknown[]) => unknown)(...a)).then(r => { notifyEmployeeCounts(); return r })) as T[K]
  }
}
