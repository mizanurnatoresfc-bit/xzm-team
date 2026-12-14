// Small answers the page frame asks for on EVERY page (role names, the header's hub list, "which employee pages may I open",
// the menu numbers …) kept for a short time, so opening a page does not ask the database the same thing again.
// P0 staging, 13 Dec 2026: these frame questions were 400,000 of 694,000 API calls and over 40% of all database time.
//  * one call at a time per key (callers that overlap share it);
//  * an answer is reused for `ttl` milliseconds; a failed call is never kept;
//  * `persist` also keeps it in sessionStorage (this tab only), so a full page reload inside the time does not ask again.
//    Only for reference data that hardly ever changes (names, feature switches, the hub and zone lists, own role names).
//    Anything that changes during the day (the menu numbers, attendance alerts, pulse questions, employee access) is kept in
//    memory only: a full page load always reads it again — the release tests and a person pressing "reload" rely on that.
// Keys are "<what>|<user id>", so one login never sees another login's answer; sign-out and a permission change clear everything.
// This only decides what the screen shows. Every read and write is still checked by the database (RLS) for the signed-in person.
// No React in here, so node can test it (tests/netGuard.test.mjs).

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void; key(i: number): string | null; readonly length: number }
const PREFIX = 'xzm_sc:'
const mem = new Map<string, { at: number; p: Promise<unknown> }>()
let store: Store | null | undefined
let clock: () => number = Date.now

function box(): Store | null {
  if (store !== undefined) return store
  try { store = typeof sessionStorage === 'undefined' ? null : sessionStorage } catch { store = null }
  return store
}
/** Tests only: a fake storage and clock. */
export function setShellCacheEnv(s: Store | null, now: () => number = Date.now) { store = s; clock = now; mem.clear() }

export function cached<T>(key: string, ttl: number, load: () => Promise<T>, persist = false): Promise<T> {
  const hit = mem.get(key)
  if (hit && clock() - hit.at < ttl) return hit.p as Promise<T>
  if (persist) {
    try {
      const kept = JSON.parse(box()?.getItem(PREFIX + key) ?? 'null') as { at: number; v: T } | null
      if (kept && typeof kept.at === 'number' && clock() - kept.at < ttl && clock() >= kept.at) {
        const p = Promise.resolve(kept.v)
        mem.set(key, { at: kept.at, p })
        return p
      }
    } catch { /* unreadable: ask again */ }
  }
  const at = clock()
  const p = load()
  mem.set(key, { at, p })
  p.then(v => {
    if (!persist || mem.get(key)?.p !== p) return
    try { box()?.setItem(PREFIX + key, JSON.stringify({ at, v })) } catch { /* storage full or private window: memory only */ }
  }, () => { if (mem.get(key)?.p === p) mem.delete(key) })
  return p
}

/** Forget answers whose key starts with `what` (everything when empty). Call after a change that makes them stale. */
export function dropCached(what = '') {
  for (const k of [...mem.keys()]) if (k.startsWith(what)) mem.delete(k)
  const s = box()
  if (!s) return
  try {
    const gone: string[] = []
    for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k && k.startsWith(PREFIX + what)) gone.push(k) }
    gone.forEach(k => s.removeItem(k))
  } catch { /* nothing kept */ }
}
