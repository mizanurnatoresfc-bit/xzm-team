// P0 staging (13 Dec 2026): the two small parts that keep one tab from flooding the database API.
//   lib/netGuard.ts   — a queue of N calls in the air, duplicate reads sent once, a pause for timers while the server fails
//   lib/shellCache.ts — short-lived answers for the page frame, per person
//   lib/loadGate.ts   — which answer of a slow permission load may still be shown (AuthProvider)
// Run:  npm run test:net
import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createNetGuard } from '../src/lib/netGuard.ts'
import { cached, dropCached, setShellCacheEnv } from '../src/lib/shellCache.ts'
import { createLoadGate } from '../src/lib/loadGate.ts'

const BASE = 'https://demo.supabase.co'
const tick = () => new Promise(r => setTimeout(r, 0))
/** A fake server: every call waits until the test lets it go. */
const servers = []
function fakeServer(status = 200) {
  const calls = []
  servers.push(calls)
  const fetch = (url, init) => new Promise((ok, fail) => {
    calls.push({ url: String(url), init, ok: (s = status) => ok(new Response(JSON.stringify({ url: String(url) }), { status: s })), fail })
    // like the real fetch: a cancelled call ends with the reason of its signal
    init?.signal?.addEventListener('abort', () => fail(init.signal.reason))
  })
  return { calls, fetch }
}

// A test may leave calls unanswered on purpose. Answer them when it ends, so no timer of the guard (hold, read limit)
// outlives the test.
afterEach(async () => {
  for (let round = 0, seen = -1; round < 50; round++) {
    const total = servers.reduce((n, calls) => n + calls.length, 0)
    if (total === seen) break
    seen = total
    for (const calls of servers) for (const c of calls) c.ok()
    await tick(); await tick()
  }
  servers.length = 0
})

test('at most `limit` REST calls are in the air; the rest wait their turn, first come first served', async () => {
  const srv = fakeServer()
  const g = createNetGuard({ base: BASE, limit: 2, fetch: srv.fetch })
  const done = []
  for (let i = 0; i < 5; i++) void g.fetch(`${BASE}/rest/v1/rpc/f${i}`, { method: 'POST', body: '{}' }).then(() => done.push(i))
  await tick()
  assert.equal(srv.calls.length, 2)
  srv.calls[0].ok(); await tick(); await tick()
  assert.equal(srv.calls.length, 3)
  assert.match(srv.calls[2].url, /f2$/)
  for (let i = 1; i < 5; i++) { srv.calls[i].ok(); await tick(); await tick() }
  assert.deepEqual(done, [0, 1, 2, 3, 4])
  assert.equal(g.stats().sent, 5)
  assert.equal(g.stats().queuedMax, 3)
})

test('the same read asked twice at the same moment is sent once; each caller gets its own copy', async () => {
  const srv = fakeServer()
  const g = createNetGuard({ base: BASE, fetch: srv.fetch })
  const h = { Authorization: 'Bearer A', apikey: 'k' }
  const a = g.fetch(`${BASE}/rest/v1/roles?select=name`, { method: 'GET', headers: h })
  const b = g.fetch(`${BASE}/rest/v1/roles?select=name`, { method: 'GET', headers: new Headers(h) })
  await tick()
  assert.equal(srv.calls.length, 1)
  srv.calls[0].ok()
  const [ra, rb] = await Promise.all([a, b])
  assert.notEqual(ra, rb)
  assert.deepEqual(await ra.json(), await rb.json())
  assert.equal(g.stats().shared, 1)
  // once it has answered, the next call goes to the server again: nothing is kept
  void g.fetch(`${BASE}/rest/v1/roles?select=name`, { method: 'GET', headers: h })
  await tick()
  assert.equal(srv.calls.length, 2)
})

test('reads are never shared across logins, and writes, RPC calls and other addresses are never shared', async () => {
  const srv = fakeServer()
  const g = createNetGuard({ base: BASE, limit: 50, fetch: srv.fetch })
  void g.fetch(`${BASE}/rest/v1/roles`, { headers: { Authorization: 'Bearer A' } })
  void g.fetch(`${BASE}/rest/v1/roles`, { headers: { Authorization: 'Bearer B' } })          // another person
  void g.fetch(`${BASE}/rest/v1/roles`, { headers: { Authorization: 'Bearer A', Prefer: 'count=exact' } })
  void g.fetch(`${BASE}/rest/v1/rpc/my_permissions`, { method: 'POST', body: '{}', headers: { Authorization: 'Bearer A' } })
  void g.fetch(`${BASE}/rest/v1/rpc/my_permissions`, { method: 'POST', body: '{}', headers: { Authorization: 'Bearer A' } })
  void g.fetch(`${BASE}/rest/v1/notifications?id=eq.1`, { method: 'PATCH', body: '{}', headers: { Authorization: 'Bearer A' } })
  void g.fetch(`${BASE}/rest/v1/notifications?id=eq.1`, { method: 'PATCH', body: '{}', headers: { Authorization: 'Bearer A' } })
  await tick()
  assert.equal(srv.calls.length, 7)
  assert.equal(g.stats().shared, 0)
})

test('sign-in, storage and functions bypass the guard completely', async () => {
  const srv = fakeServer(503)
  const g = createNetGuard({ base: BASE, limit: 1, fetch: srv.fetch })
  for (const p of ['/auth/v1/token', '/functions/v1/auth-login', '/storage/v1/object/x', '/auth/v1/user']) void g.fetch(BASE + p, { method: 'POST' })
  await tick()
  assert.equal(srv.calls.length, 4)   // not queued behind the limit of 1
  srv.calls.forEach(c => c.ok())
  await tick()
  assert.equal(g.backgroundOk(), true)   // and their failures do not pause the page's timers
  assert.equal(g.stats().sent, 0)
})

test('server failures pause background refreshes 15 s, 30 s … up to 5 min; one success resumes them', async () => {
  let now = 1_000_000
  const srv = fakeServer()
  const g = createNetGuard({ base: BASE, fetch: srv.fetch, now: () => now })
  const call = async (status) => { const p = g.fetch(`${BASE}/rest/v1/rpc/x`, { method: 'POST', body: '{}' }); await tick(); srv.calls.at(-1).ok(status); await p }
  assert.equal(g.backgroundOk(), true)
  await call(504)
  assert.equal(g.backgroundOk(), false)
  assert.equal(g.stats().pausedFor, 15_000)
  now += 15_000
  assert.equal(g.backgroundOk(), true)
  await call(503); assert.equal(g.stats().pausedFor, 30_000)
  await call(522); assert.equal(g.stats().pausedFor, 60_000)
  for (let i = 0; i < 10; i++) await call(503)
  assert.equal(g.stats().pausedFor, 300_000)
  await call(200)
  assert.equal(g.backgroundOk(), true)
  assert.equal(g.stats().failures, 0)
  // 4xx is the server answering (no permission, bad input): not a failure
  await call(403); await call(404)
  assert.equal(g.backgroundOk(), true)
})

test('a call that does not come back (network) counts as a failure and frees its place in the queue', async () => {
  const srv = fakeServer()
  const g = createNetGuard({ base: BASE, limit: 1, fetch: srv.fetch })
  const a = g.fetch(`${BASE}/rest/v1/rpc/a`, { method: 'POST', body: '{}' })
  const b = g.fetch(`${BASE}/rest/v1/rpc/b`, { method: 'POST', body: '{}' })
  await tick()
  srv.calls[0].fail(new TypeError('Failed to fetch'))
  await assert.rejects(a)
  await tick()
  assert.equal(srv.calls.length, 2)
  assert.equal(g.backgroundOk(), false)
  srv.calls[1].ok(); await b
  assert.equal(g.backgroundOk(), true)
})

test('a call that stays silent stops counting after `hold`: the ones behind it go out, and its late answer still arrives', async () => {
  const srv = fakeServer()
  const g = createNetGuard({ base: BASE, limit: 1, hold: 30, fetch: srv.fetch })
  const a = g.fetch(`${BASE}/rest/v1/rpc/hung`, { method: 'POST', body: '{}' })
  const b = g.fetch(`${BASE}/rest/v1/rpc/next`, { method: 'POST', body: '{}' })
  await tick()
  assert.equal(srv.calls.length, 1, 'the second call waits while the first holds the only place')
  await new Promise(r => setTimeout(r, 60))
  assert.equal(srv.calls.length, 2, 'after `hold` the second call is sent although the first never answered')
  srv.calls[1].ok(); assert.equal((await b).status, 200)
  srv.calls[0].ok(); assert.equal((await a).status, 200)
  // the place was given back once only: with limit 1, two new calls still go one at a time
  void g.fetch(`${BASE}/rest/v1/rpc/c`, { method: 'POST', body: '{}' }); void g.fetch(`${BASE}/rest/v1/rpc/d`, { method: 'POST', body: '{}' })
  await tick()
  assert.equal(srv.calls.length, 3)
})

const wait = ms => new Promise(r => setTimeout(r, ms))
const post = (g, name, init = {}) => g.fetch(`${BASE}/rest/v1/rpc/${name}`, { method: 'POST', body: '{}', ...init })
const get = (g, name, init = {}) => g.fetch(`${BASE}/rest/v1/${name}`, { method: 'GET', ...init })

test('a hung server never sees more than 2 x limit calls from one tab: late calls are counted and bounded', async () => {
  const srv = fakeServer()
  const g = createNetGuard({ base: BASE, limit: 2, hold: 20, fetch: srv.fetch })
  const all = []
  for (let i = 0; i < 7; i++) all.push(post(g, `hung${i}`))
  await tick()
  assert.equal(srv.calls.length, 2)
  await wait(50)
  assert.equal(srv.calls.length, 4, 'after `hold` the two silent calls give their places to the next two')
  await wait(80)
  assert.equal(srv.calls.length, 4, 'two calls are already late: nobody else gives a place back, however long the server stays silent')
  assert.deepEqual([g.stats().inAir, g.stats().late], [4, 2])
  // one late call answers: exactly one overdue call becomes late and one waiting call goes out
  srv.calls[0].ok(); await all[0]; await tick()
  assert.equal(srv.calls.length, 5)
  assert.deepEqual([g.stats().inAir, g.stats().late], [4, 2])
  // everything answers: the line drains in order and the counters return to zero
  for (let i = 1; i < 7; i++) { while (!srv.calls[i]) await wait(5); srv.calls[i].ok(); await all[i] }
  await tick()
  assert.deepEqual([g.stats().inAir, g.stats().late, g.stats().sent], [0, 0, 7])
  // and the limit still holds afterwards
  for (let i = 0; i < 3; i++) void post(g, `again${i}`)
  await tick()
  assert.equal(srv.calls.length, 9)
})

test('a silent read is cancelled after `readMax` and counts as a failure; a silent write is never cancelled and never sent twice', async () => {
  const srv = fakeServer()
  const g = createNetGuard({ base: BASE, limit: 4, hold: 10, readMax: 40, fetch: srv.fetch })
  const read = get(g, 'roles?select=name')
  const write = post(g, 'save_bill')
  let writeDone = false
  void write.then(() => { writeDone = true })
  await tick()
  assert.equal(srv.calls.length, 2)
  await assert.rejects(read, /timed out/)
  assert.equal(srv.calls[0].init.signal.aborted, true, 'the read was cancelled on the network, not only forgotten')
  assert.equal(g.backgroundOk(), false, 'a read the server never answered is a server failure')
  await wait(80)
  assert.equal(writeDone, false)
  assert.equal(srv.calls.filter(c => /save_bill$/.test(c.url)).length, 1, 'the write went out once: no retry')
  assert.equal(srv.calls[1].init.signal, undefined, 'the write carries no cancel signal of ours')
  srv.calls[1].ok()
  assert.equal((await write).status, 200, 'its late answer still reaches the page that sent it')
})

test('a call cancelled while it waits in line leaves the line and is never sent; the ones behind it still go', async () => {
  const srv = fakeServer()
  const g = createNetGuard({ base: BASE, limit: 1, fetch: srv.fetch })
  const a = post(g, 'a')
  const stopB = new AbortController(), stopR = new AbortController()
  const b = post(g, 'b', { signal: stopB.signal })
  const r = get(g, 'roles', { signal: stopR.signal })
  const c = post(g, 'c')
  await tick()
  assert.equal(srv.calls.length, 1)
  stopB.abort(); stopR.abort()
  await assert.rejects(b, { name: 'AbortError' })
  await assert.rejects(r, { name: 'AbortError' })
  assert.equal(g.stats().cancelled, 2)
  srv.calls[0].ok(); await a; await tick()
  assert.deepEqual(srv.calls.map(x => x.url.split('/').pop()), ['a', 'c'], 'b and the read were never sent')
  srv.calls[1].ok(); await c
  // already cancelled before it was asked: never sent either
  const gone = new AbortController(); gone.abort()
  await assert.rejects(post(g, 'd', { signal: gone.signal }), { name: 'AbortError' })
  assert.equal(srv.calls.length, 2)
  assert.equal(g.backgroundOk(), true, 'a cancel by the page says nothing about the server')
})

test('a call the page cancels in the air is cancelled on the network (write and read) and is not a server failure', async () => {
  const srv = fakeServer()
  const g = createNetGuard({ base: BASE, fetch: srv.fetch })
  const stopW = new AbortController(), stopR = new AbortController()
  const w = post(g, 'w', { signal: stopW.signal })
  const r = get(g, 'roles', { signal: stopR.signal })
  await tick()
  assert.equal(srv.calls.length, 2)
  assert.equal(srv.calls[0].init.signal, stopW.signal, 'a write keeps the caller\'s own signal')
  stopW.abort(); stopR.abort()
  await assert.rejects(w, { name: 'AbortError' })
  await assert.rejects(r, { name: 'AbortError' })
  assert.equal(srv.calls[1].init.signal.aborted, true)
  assert.equal(g.backgroundOk(), true)
  assert.deepEqual([g.stats().inAir, g.stats().failures], [0, 0])
})

test('the line is bounded: with `maxQueue` calls waiting a new read is refused at once, a write still waits its turn', async () => {
  const srv = fakeServer()
  const g = createNetGuard({ base: BASE, limit: 1, maxQueue: 2, fetch: srv.fetch })
  const first = post(g, 'first')
  const q1 = get(g, 'a'), q2 = get(g, 'b')
  await tick()
  await assert.rejects(get(g, 'c'), /too many requests/)
  const same = get(g, 'a')   // the same read as one already in line joins it: no new place needed
  const w = post(g, 'save')
  await tick()
  assert.equal(srv.calls.length, 1)
  assert.deepEqual([g.stats().refused, g.stats().shared], [1, 1])
  assert.equal(g.backgroundOk(), true, 'a refusal by the tab itself is not a server failure')
  for (let i = 0; i < 4; i++) { while (!srv.calls[i]) await wait(2); srv.calls[i].ok() }
  await Promise.all([first, q1, q2, same, w])
  assert.deepEqual(srv.calls.map(x => x.url.split('/').pop()), ['first', 'a', 'b', 'save'])
})

test('200 beside 503: an older call that answers 200 does not end the pause; a call sent after the failure does', async () => {
  let now = 1_000_000
  const srv = fakeServer()
  const g = createNetGuard({ base: BASE, fetch: srv.fetch, now: () => now })
  const slow = post(g, 'slow'), bad = post(g, 'bad'), slow2 = post(g, 'slow2')
  await tick()
  srv.calls[1].ok(503); await bad
  assert.equal(g.backgroundOk(), false)
  srv.calls[0].ok(200); await slow
  srv.calls[2].ok(404); await slow2
  assert.equal(g.backgroundOk(), false, 'both were sent before the 503: the server may still be failing')
  assert.deepEqual([g.stats().failures, g.stats().pausedFor], [1, 15_000])
  const fresh = post(g, 'fresh'); await tick()
  srv.calls[3].ok(200); await fresh
  assert.equal(g.backgroundOk(), true)
  assert.equal(g.stats().failures, 0)
  // a second failure while an older success is still on its way: the pause grows from the first step again and stays
  const old = post(g, 'old'), bad2 = post(g, 'bad2'); await tick()
  srv.calls[5].ok(502); await bad2
  srv.calls[4].ok(200); await old
  assert.deepEqual([g.backgroundOk(), g.stats().failures], [false, 1])
})

// ------------------------------------------------------------------ shellCache
function fakeStore() {
  const m = new Map()
  return { m, getItem: k => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: k => void m.delete(k), key: i => [...m.keys()][i] ?? null, get length() { return m.size } }
}

test('one call per key inside the time; overlapping callers share it; a failed call is not kept', async () => {
  let now = 0, n = 0
  setShellCacheEnv(null, () => now)
  const load = async () => ++n
  assert.deepEqual(await Promise.all([cached('a|u1', 1000, load), cached('a|u1', 1000, load)]), [1, 1])
  now = 999; assert.equal(await cached('a|u1', 1000, load), 1)
  now = 1000; assert.equal(await cached('a|u1', 1000, load), 2)
  assert.equal(await cached('a|u2', 1000, load), 3)   // another person never gets u1's answer
  await assert.rejects(cached('bad|u1', 1000, async () => { throw new Error('503') }))
  assert.equal(await cached('bad|u1', 1000, async () => 'ok'), 'ok')
})

test('persist keeps the answer for the tab (a full page reload); dropCached forgets by name', async () => {
  let now = 5000, n = 0
  const store = fakeStore()
  setShellCacheEnv(store, () => now)
  assert.equal(await cached('hdr-hubs|u1', 1000, async () => ({ n: ++n }), true).then(v => v.n), 1)
  await new Promise(r => setTimeout(r, 0))
  assert.equal(store.m.size, 1)
  setShellCacheEnv(store, () => now)   // "reload": memory is empty, the tab's storage is not
  now = 5900
  assert.equal(await cached('hdr-hubs|u1', 1000, async () => ({ n: ++n }), true).then(v => v.n), 1)
  now = 6001   // too old
  assert.equal(await cached('hdr-hubs|u1', 1000, async () => ({ n: ++n }), true).then(v => v.n), 2)
  await cached('pulse|u1', 1000, async () => 'p', true)
  await new Promise(r => setTimeout(r, 0))
  dropCached('hdr-')
  assert.deepEqual([...store.m.keys()], ['xzm_sc:pulse|u1'])
  assert.equal(await cached('hdr-hubs|u1', 1000, async () => ({ n: ++n }), true).then(v => v.n), 3)
  dropCached()
  assert.equal(store.m.size, 0)
  // a clock that went backwards (a changed device time) never makes an old answer look fresh
  store.setItem('xzm_sc:x|u1', JSON.stringify({ at: 9_999_999, v: 'future' }))
  assert.equal(await cached('x|u1', 1000, async () => 'new', true), 'new')
})

// ------------------------------------------------------------------ loadGate (permission loads in AuthProvider)
// Each "load" here is what AuthProvider.loadGrants does: begin when it starts, and when its answer arrives write it only
// if fresh() — then commit().
function person() {
  const gate = createLoadGate()
  const shown = { user: null, grants: null }
  const load = (user, grants) => { const turn = gate.begin(user); return { answer: () => { if (!turn.fresh()) return false; turn.commit(); shown.user = user; shown.grants = grants; return true } } }
  return { gate, shown, load }
}

test('slow sign-in A -> sign-out -> sign-in B: A\'s late answer never reaches B\'s screen', () => {
  const { gate, shown, load } = person()
  gate.setUser('A')
  const slowA = load('A', ['a.everything'])
  gate.setUser(null)                                   // A signs out while the load is still on its way
  assert.equal(slowA.answer(), false, 'nobody is signed in: the answer is dropped')
  const slowA2 = load('A', ['a.everything'])            // (a second one that was also in the air)
  gate.setUser('B')
  const b = load('B', ['b.little'])
  assert.equal(b.answer(), true)
  assert.equal(slowA2.answer(), false, 'B is signed in: A\'s answer is dropped')
  assert.deepEqual(shown, { user: 'B', grants: ['b.little'] })
})

test('a fresh permission load that overtakes an older one wins; the older answer arriving later is dropped', () => {
  const { gate, shown, load } = person()
  gate.setUser('A')
  const older = load('A', ['before the role change'])
  const fresh = load('A', ['after the role change'])
  assert.equal(fresh.answer(), true)
  assert.equal(older.answer(), false)
  assert.deepEqual(shown.grants, ['after the role change'])
})

test('an older load is still used when it answers first, and when the newer one failed', () => {
  const { gate, shown, load } = person()
  gate.setUser('A')
  const older = load('A', ['v1']), newer = load('A', ['v2'])
  assert.equal(older.answer(), true, 'nothing newer has answered yet')
  assert.equal(newer.answer(), true, 'the newer answer replaces it')
  assert.deepEqual(shown.grants, ['v2'])
  const slow = load('A', ['v3'])
  load('A', ['never arrives'])                          // a later load that fails: it writes nothing
  assert.equal(slow.answer(), true)
  assert.deepEqual(shown.grants, ['v3'])
  // the same person signs out and in again: a load from before the sign-out is dropped while nobody is signed in
  const before = load('A', ['old session'])
  gate.setUser(null)
  assert.equal(before.answer(), false)
})
