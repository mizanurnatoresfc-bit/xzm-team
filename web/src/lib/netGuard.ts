// Keeps one browser tab from flooding the database API (P0 staging, 13 Dec 2026).
// What happened: every page fired ~50 REST calls at once over HTTP/2, the API's 10 database connections were all taken,
// later calls waited until "PGRST003 Timed out acquiring connection from connection pool" (HTTP 504), and the pages kept
// polling every minute while the database was down, so it could not recover.
// Plain rules, applied to /rest/v1/ only (sign-in, storage, functions and realtime are untouched):
//  1. at most LIMIT calls hold a place per tab; the rest wait their turn (first come, first served).
//     A call still silent after HOLD (20 s) gives its place to the next one, but at most LIMIT such late calls exist at a
//     time: a hung server never sees more than 2 x LIMIT calls from one tab, and one hung call never blocks the line.
//  2. a read (GET/HEAD) still silent after READ_MAX (60 s, the database's own statement limit) is cancelled: no answer
//     can come later. A write (POST/PATCH/PUT/DELETE) is never cancelled here and nothing is ever sent twice: whether a
//     silent write happened is for the page that sent it to find out.
//  3. a call the page cancels (AbortSignal) while it waits in line leaves the line and is never sent; cancelled in the
//     air, it is cancelled on the network as before.
//  4. the line is bounded: with MAX_QUEUE calls already waiting, a new read is refused at once (never sent). Writes always wait.
//  5. the same read (same address, same login) asked twice at the same moment is sent once and shared.
//  6. when the server answers 5xx or does not answer, background refreshes pause (15 s, 30 s ... up to 5 min). Only a call
//     sent AFTER the last failure ends the pause: an older call that answers 200 beside a 503 does not.
// Nothing is cached here and no answer is ever reused after it arrived: rule 5 only joins calls that overlap in time.
// No React and no browser globals in here, so node can test it (tests/netGuard.test.mjs).

export type NetGuard = {
  fetch: typeof fetch
  /** false while the server is failing: timers skip their background refresh. A person's own click always goes out. */
  backgroundOk: () => boolean
  /** Counters for tests and for the page-load measurement. */
  stats: () => { sent: number; shared: number; queuedMax: number; failures: number; pausedFor: number; inAir: number; late: number; cancelled: number; refused: number }
}

const SHARE_HEADERS = ['authorization', 'apikey', 'accept', 'accept-profile', 'prefer', 'range', 'range-unit']
const FIRST_PAUSE = 15_000
const MAX_PAUSE = 300_000
const HOLD = 20_000
const READ_MAX = 60_000
const MAX_QUEUE = 200

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return (input as Request).url
}
const isRequest = (input: RequestInfo | URL): input is Request => typeof input === 'object' && !(input instanceof URL)
const abortError = (signal: AbortSignal): unknown => signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')

export function createNetGuard(o: { base: string; limit?: number; hold?: number; readMax?: number; maxQueue?: number; fetch?: typeof fetch; now?: () => number }): NetGuard {
  const raw: typeof fetch = o.fetch ?? ((...a) => fetch(...a))
  const now = o.now ?? Date.now
  const limit = Math.max(1, o.limit ?? 6)
  const hold = o.hold ?? HOLD
  const readMax = o.readMax ?? READ_MAX
  const maxQueue = Math.max(0, o.maxQueue ?? MAX_QUEUE)
  const rest = `${o.base.replace(/\/+$/, '')}/rest/v1/`
  const flying = new Map<string, Promise<Response>>()
  const waiting: Array<() => void> = []          // calls in line for a place
  const overdue: Array<() => boolean> = []       // calls past `hold` that could not give their place back yet (rule 1)
  // active = calls holding a place; late = calls sent, still silent, whose place was given to the next one
  let active = 0, late = 0, sent = 0, shared = 0, queuedMax = 0, failures = 0, pausedUntil = 0, cancelled = 0, refused = 0
  let seqNo = 0, lastFailSeq = 0

  const note = (ok: boolean, seq: number) => {
    if (ok) { if (seq > lastFailSeq) { failures = 0; pausedUntil = 0 }; return }
    failures++
    lastFailSeq = seqNo   // every call already sent is older than this failure: its answer cannot end the pause
    pausedUntil = now() + Math.min(MAX_PAUSE, FIRST_PAUSE * 2 ** Math.min(failures - 1, 10))
  }
  const release = () => { active--; const next = waiting.shift(); if (next) next() }
  const slot = (signal?: AbortSignal | null) => new Promise<void>((go, stop) => {
    if (active < limit) { active++; go(); return }
    const turn = () => { signal?.removeEventListener('abort', leave); active++; go() }
    const leave = () => { const i = waiting.indexOf(turn); if (i >= 0) waiting.splice(i, 1); cancelled++; stop(abortError(signal!)) }
    signal?.addEventListener('abort', leave, { once: true })
    waiting.push(turn)
    queuedMax = Math.max(queuedMax, waiting.length)
  })

  async function send(input: RequestInfo | URL, init: RequestInit | undefined, read: boolean): Promise<Response> {
    const callerSignal = init?.signal ?? (isRequest(input) ? input.signal : undefined)
    if (callerSignal?.aborted) { cancelled++; throw abortError(callerSignal) }
    await slot(callerSignal)
    sent++
    const seq = ++seqNo
    // the place in the line is given back once: when the call ends, or after `hold` if it is still silent and fewer than
    // `limit` calls are already late (otherwise as soon as one of those ends)
    let state: 'held' | 'late' | 'done' = 'held'
    const goLate = () => { if (state !== 'held') return false; state = 'late'; late++; release(); return true }
    const holdTimer = setTimeout(() => { if (state !== 'held') return; if (late < limit) goLate(); else overdue.push(goLate) }, hold)
    // reads only: our own cancel after `readMax`, joined with the caller's signal. A write goes out exactly as it came.
    let timedOut = false, readTimer: ReturnType<typeof setTimeout> | undefined
    let fetchInit = init
    if (read) {
      const ctl = new AbortController()
      callerSignal?.addEventListener('abort', () => ctl.abort(abortError(callerSignal)), { once: true })
      readTimer = setTimeout(() => { timedOut = true; ctl.abort(new TypeError('timed out')) }, readMax)
      fetchInit = { ...init, signal: ctl.signal }
    }
    try {
      const res = await raw(input, fetchInit)
      note(res.status < 500, seq)
      return res
    } catch (e) {
      // a call the page itself gave up on (AbortController) says nothing about the server
      if (timedOut || !callerSignal?.aborted) note(false, seq)
      else cancelled++
      throw e
    } finally {
      clearTimeout(holdTimer); clearTimeout(readTimer)
      const was = state
      state = 'done'
      if (was === 'held') release()
      else { late--; while (overdue.length && late < limit) { if (overdue.shift()!()) break } }
    }
  }

  const guarded = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = urlOf(input)
    if (!url.startsWith(rest)) return raw(input, init)
    const method = (init?.method ?? (isRequest(input) ? input.method : 'GET')).toUpperCase()
    const read = method === 'GET' || method === 'HEAD'
    const shareable = read && !init?.body && !init?.signal && typeof input !== 'object'
    let key = ''
    if (shareable) {
      const h = new Headers(init?.headers)
      key = [method, url, ...SHARE_HEADERS.map(n => h.get(n) ?? '')].join('\n')
      const p = flying.get(key)
      // every caller reads its own copy of the answer
      if (p) { shared++; return p.then(r => r.clone()) }
    }
    if (read && waiting.length >= maxQueue) { refused++; return Promise.reject(new TypeError('too many requests are waiting in this tab')) }
    if (!shareable) return send(input, init, read)
    const p = send(input, init, true)
    flying.set(key, p)
    const done = () => { if (flying.get(key) === p) flying.delete(key) }
    p.then(done, done)
    return p.then(r => r.clone())
  }) as typeof fetch

  return {
    fetch: guarded,
    backgroundOk: () => now() >= pausedUntil,
    stats: () => ({ sent, shared, queuedMax, failures, pausedFor: Math.max(0, pausedUntil - now()), inAir: active + late, late, cancelled, refused }),
  }
}
