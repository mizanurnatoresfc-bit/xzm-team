// P0 staging (13 Dec 2026): the two small parts that keep one tab from flooding the database API.
//   lib/netGuard.ts   — a queue of N calls in the air, duplicate reads sent once, a pause for timers while the server fails
//   lib/shellCache.ts — short-lived answers for the page frame, per person
// Run:  npm run test:net
import test from 'node:test'
import assert from 'node:assert/strict'
import { createNetGuard } from '../src/lib/netGuard.ts'
import { cached, dropCached, setShellCacheEnv } from '../src/lib/shellCache.ts'

const BASE = 'https://demo.supabase.co'
const tick = () => new Promise(r => setTimeout(r, 0))
/** A fake server: every call waits until the test lets it go. */
function fakeServer(status = 200) {
  const calls = []
  const fetch = (url, init) => new Promise((ok, fail) => {
    calls.push({ url: String(url), init, ok: (s = status) => ok(new Response(JSON.stringify({ url: String(url) }), { status: s })), fail })
  })
  return { calls, fetch }
}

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
