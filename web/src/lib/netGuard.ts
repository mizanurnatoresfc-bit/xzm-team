// Keeps one browser tab from flooding the database API (P0 staging, 13 Dec 2026).
// What happened: every page fired ~50 REST calls at once over HTTP/2, the API's 10 database connections were all taken,
// later calls waited until "PGRST003 Timed out acquiring connection from connection pool" (HTTP 504), and the pages kept
// polling every minute while the database was down, so it could not recover.
// Three plain rules, applied to /rest/v1/ only (sign-in, storage, functions and realtime are untouched):
//  1. at most LIMIT calls in the air per tab; the rest wait their turn (first come, first served);
//     a call that has not answered after HOLD (20 s) stops counting, so a hung call never blocks the ones behind it;
//  2. the same read (GET/HEAD, same address, same login) asked twice at the same moment is sent once and shared;
//  3. when the server answers 5xx or does not answer, background refreshes pause (15 s, 30 s … up to 5 min) until a call succeeds.
// Nothing is cached here and no answer is ever reused after it arrived: rule 2 only joins calls that overlap in time.
// No React and no browser globals in here, so node can test it (tests/netGuard.test.mjs).

export type NetGuard = {
  fetch: typeof fetch
  /** false while the server is failing: timers skip their background refresh. A person's own click always goes out. */
  backgroundOk: () => boolean
  /** Counters for tests and for the page-load measurement. */
  stats: () => { sent: number; shared: number; queuedMax: number; failures: number; pausedFor: number }
}

const SHARE_HEADERS = ['authorization', 'apikey', 'accept', 'accept-profile', 'prefer', 'range', 'range-unit']
const FIRST_PAUSE = 15_000
const MAX_PAUSE = 300_000
const HOLD = 20_000

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return (input as Request).url
}

export function createNetGuard(o: { base: string; limit?: number; hold?: number; fetch?: typeof fetch; now?: () => number }): NetGuard {
  const raw: typeof fetch = o.fetch ?? ((...a) => fetch(...a))
  const now = o.now ?? Date.now
  const limit = Math.max(1, o.limit ?? 6)
  const hold = o.hold ?? HOLD
  const rest = `${o.base.replace(/\/+$/, '')}/rest/v1/`
  const flying = new Map<string, Promise<Response>>()
  const waiting: Array<() => void> = []
  let active = 0, sent = 0, shared = 0, queuedMax = 0, failures = 0, pausedUntil = 0

  const note = (ok: boolean) => {
    if (ok) { failures = 0; pausedUntil = 0; return }
    failures++
    pausedUntil = now() + Math.min(MAX_PAUSE, FIRST_PAUSE * 2 ** Math.min(failures - 1, 10))
  }
  const release = () => { active--; const next = waiting.shift(); if (next) next() }
  const slot = () => new Promise<void>(go => {
    if (active < limit) { active++; go(); return }
    waiting.push(() => { active++; go() })
    queuedMax = Math.max(queuedMax, waiting.length)
  })
  async function send(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    await slot()
    sent++
    // the place in the line is given back once: when the call ends, or after `hold` if it is still silent
    let held = true
    const free = () => { if (held) { held = false; release() } }
    const timer = setTimeout(free, hold)
    try {
      const res = await raw(input, init)
      note(res.status < 500)
      return res
    } catch (e) {
      // a call the page itself gave up on (AbortController) says nothing about the server
      if (!(init?.signal?.aborted)) note(false)
      throw e
    } finally { clearTimeout(timer); free() }
  }

  const guarded = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = urlOf(input)
    if (!url.startsWith(rest)) return raw(input, init)
    const method = (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase()
    const shareable = (method === 'GET' || method === 'HEAD') && !init?.body && !init?.signal && typeof input !== 'object'
    if (!shareable) return send(input, init)
    const h = new Headers(init?.headers)
    const key = [method, url, ...SHARE_HEADERS.map(n => h.get(n) ?? '')].join('\n')
    let p = flying.get(key)
    if (p) shared++
    else {
      p = send(input, init)
      flying.set(key, p)
      const done = () => { if (flying.get(key) === p) flying.delete(key) }
      p.then(done, done)
    }
    // every caller reads its own copy of the answer
    return p.then(r => r.clone())
  }) as typeof fetch

  return {
    fetch: guarded,
    backgroundOk: () => now() >= pausedUntil,
    stats: () => ({ sent, shared, queuedMax, failures, pausedFor: Math.max(0, pausedUntil - now()) }),
  }
}
