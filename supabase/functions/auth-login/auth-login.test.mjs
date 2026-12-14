// auth-login, tested as it runs: the real function (index.ts) under Deno, against a stand-in for Supabase on this
// machine (the three database functions it calls and the Auth service's password endpoint). No network, no secrets.
//
//   node --test supabase/functions/auth-login/auth-login.test.mjs      (needs `deno` on PATH, or DENO_BIN=/path/to/deno)
//
// What it guards: a sign-in the Auth service could not judge (gateway timeout, 5xx, dropped connection, rate limit)
// is answered 503 "busy" and is never written as a failed password, so a slow database cannot lock a correct account.
// A password the Auth service refused is still counted, and the fifth one still locks.
import test, { before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { signInOutcome } from './outcome.ts'

const here = dirname(fileURLToPath(import.meta.url))
const DENO = process.env.DENO_BIN || 'deno'

// ---------------------------------------------------------------- the rule on its own
test('rule: only a 4xx answer of the Auth service is a refused password', () => {
  assert.equal(signInOutcome(true, null), 'ok')
  assert.equal(signInOutcome(false, null), 'unavailable')                 // no session and no error: not a judgement
  for (const s of [400, 401, 403, 422]) assert.equal(signInOutcome(false, { status: s }), 'refused', `status ${s}`)
  for (const s of [0, 408, 429, 500, 502, 503, 504, 546, undefined, NaN])
    assert.equal(signInOutcome(false, { status: s }), 'unavailable', `status ${s}`)
  assert.equal(signInOutcome(false, {}), 'unavailable')                   // an error with no status at all
})

// ---------------------------------------------------------------- stand-in for Supabase
const GOOD = 'correct horse battery staple'
let auth = 'password'            // how the Auth service behaves: password | 504 | 500 | 429 | 403 | drop
let lockRead = 'ok'              // ok | error
let resolveRead = 'ok'           // ok | error
let calls = []                   // every request the function made, in order
let failed = new Map()           // e-mail -> failed sign-ins counted by record_login_attempt
let lockedUntil = new Map()      // e-mail -> ISO time

const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }

const supabase = http.createServer((req, res) => {
  let raw = ''
  req.on('data', c => { raw += c })
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : {}
    const path = req.url.split('?')[0]
    calls.push({ path, body })
    if (path === '/rest/v1/rpc/login_resolve') {
      if (resolveRead === 'error') return json(res, 503, { code: 'PGRST003', message: 'Timed out acquiring connection from connection pool.' })
      return json(res, 200, body.p_identifier === 'e-1001' ? 'staff@example.test' : null)
    }
    if (path === '/rest/v1/rpc/login_lock_state') {
      if (lockRead === 'error') return json(res, 503, { code: 'PGRST003', message: 'Timed out acquiring connection from connection pool.' })
      const until = lockedUntil.get(body.p_email)
      return json(res, 200, [{ locked: !!until, locked_until: until ?? null, active: body.p_email !== 'gone@example.test' }])
    }
    if (path === '/rest/v1/rpc/record_login_attempt') {
      if (body.p_success) { failed.set(body.p_email, 0); return json(res, 200, [{ locked: false, locked_until: null, failed_count: 0 }]) }
      const n = (failed.get(body.p_email) ?? 0) + 1
      failed.set(body.p_email, n)
      if (n >= 5) lockedUntil.set(body.p_email, '2099-01-01T00:00:00+00:00')
      return json(res, 200, [{ locked: n >= 5, locked_until: lockedUntil.get(body.p_email) ?? null, failed_count: n }])
    }
    if (path === '/auth/v1/token') {
      if (auth === 'drop') return req.socket.destroy()
      if (auth === '504') { res.writeHead(504, { 'content-type': 'text/html' }); return res.end('<html>504 Gateway Time-out</html>') }
      if (auth === '500') return json(res, 500, { code: 500, error_code: 'unexpected_failure', msg: 'error finding user: context canceled' })
      if (auth === '429') return json(res, 429, { code: 429, error_code: 'over_request_rate_limit', msg: 'Request rate limit reached' })
      if (auth === '403') return json(res, 403, { code: 403, error_code: 'hook_failed', msg: 'Account locked after too many failed sign-ins.' })
      if (body.password !== GOOD) return json(res, 400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' })
      return json(res, 200, {
        access_token: 'access-token-for-test', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: 'refresh-token-for-test',
        user: { id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated', email: body.email, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
      })
    }
    json(res, 404, { message: 'not part of the stand-in: ' + path })
  })
})

let fn, fnUrl, fnLog = ''
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
const freePort = async () => { const s = http.createServer(); const p = await listen(s); await new Promise(r => s.close(r)); return p }

before(async () => {
  const supaPort = await listen(supabase)
  const fnPort = await freePort()
  fnUrl = `http://127.0.0.1:${fnPort}/`
  fn = spawn(DENO, ['run', '--allow-net', '--allow-env', '--no-prompt', join(here, 'index.ts')], {
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME ?? '', DENO_DIR: process.env.DENO_DIR ?? '',
      // certificate and proxy settings of this machine, so Deno can fetch its one npm package
      ...Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(DENO_CERT|DENO_TLS_CA_STORE|SSL_CERT_FILE|NODE_EXTRA_CA_CERTS|HTTPS?_PROXY|https?_proxy|NO_PROXY|no_proxy)$/.test(k))),
      DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${fnPort}`,
      SUPABASE_URL: `http://127.0.0.1:${supaPort}`, SUPABASE_ANON_KEY: 'anon-key-for-test', SUPABASE_SERVICE_ROLE_KEY: 'service-key-for-test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  fn.stdout.on('data', d => { fnLog += d }); fn.stderr.on('data', d => { fnLog += d })
  const startFailed = new Promise((_, reject) => {
    fn.once('error', e => reject(new Error(`could not start Deno ("${DENO}"): ${e.message}. Install Deno or set DENO_BIN.`)))
    fn.once('exit', code => reject(new Error(`the function stopped while starting (exit ${code}):\n${fnLog}`)))
  })
  const ready = (async () => {
    for (let i = 0; i < 600; i++) {            // the first start downloads supabase-js
      try { const r = await fetch(fnUrl, { method: 'OPTIONS' }); if (r.ok) return } catch { /* not listening yet */ }
      await new Promise(r => setTimeout(r, 100))
    }
    throw new Error('the function did not start in 60 s:\n' + fnLog)
  })()
  await Promise.race([ready, startFailed])
})

after(async () => {
  if (fn && fn.exitCode === null) { fn.removeAllListeners('exit'); fn.kill('SIGKILL') }
  await new Promise(r => supabase.close(r))
})

beforeEach(() => { auth = 'password'; lockRead = 'ok'; resolveRead = 'ok'; calls = []; failed = new Map(); lockedUntil = new Map() })

let n = 0
// A new caller address each time: the function allows 20 tries per address in 10 minutes.
async function signIn(email, password) {
  const res = await fetch(fnUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${(n++ % 250) + 1}` },
    body: JSON.stringify({ email, password, portal: 'staff' }),
  })
  return { status: res.status, retryAfter: res.headers.get('retry-after'), body: await res.json() }
}
const recorded = () => calls.filter(c => c.path === '/rest/v1/rpc/record_login_attempt').map(c => c.body)
const passwordChecks = () => calls.filter(c => c.path === '/auth/v1/token').length

// ---------------------------------------------------------------- the function as it runs
test('correct password: tokens, one successful attempt recorded', async () => {
  const r = await signIn('staff@example.test', GOOD)
  assert.equal(r.status, 200)
  assert.deepEqual(r.body, { access_token: 'access-token-for-test', refresh_token: 'refresh-token-for-test', expires_in: 3600 })
  assert.deepEqual(recorded().map(a => a.p_success), [true])
})

test('wrong password: 401, counted as one failed attempt', async () => {
  const r = await signIn('staff@example.test', 'not the password')
  assert.equal(r.status, 401)
  assert.deepEqual(r.body, { error: 'invalid' })
  assert.deepEqual(recorded().map(a => [a.p_success, a.p_failure_reason]), [[false, 'Invalid login credentials']])
})

test('five wrong passwords lock the account; the sixth try is refused without a password check', async () => {
  const seen = []
  for (let i = 0; i < 5; i++) seen.push((await signIn('staff@example.test', 'not the password')).status)
  assert.deepEqual(seen, [401, 401, 401, 401, 423])
  const before = passwordChecks()
  const r = await signIn('staff@example.test', GOOD)          // even the right password, while locked
  assert.equal(r.status, 423)
  assert.equal(r.body.error, 'locked')
  assert.equal(passwordChecks(), before, 'a locked account must not reach the password check')
})

for (const [how, label] of [['504', 'gateway timeout (504)'], ['500', 'Auth service error (500)'], ['429', 'rate limit (429)'], ['drop', 'dropped connection']]) {
  test(`${label}: 503 busy, nothing counted, nobody locked`, async () => {
    auth = how
    for (let i = 0; i < 7; i++) {                             // more than the lock limit of five
      const r = await signIn('staff@example.test', GOOD)
      assert.equal(r.status, 503, `try ${i + 1}`)
      assert.deepEqual(r.body, { error: 'busy' })
      assert.equal(r.retryAfter, '30')
    }
    assert.deepEqual(recorded(), [], 'an attempt that was not judged must not be recorded as a failed password')
    assert.equal(lockedUntil.size, 0)
    auth = 'password'                                         // the service is back: the same account signs in at once
    assert.equal((await signIn('staff@example.test', GOOD)).status, 200)
  })
}

test('failures of the service between wrong passwords do not add to the count', async () => {
  for (let i = 0; i < 4; i++) assert.equal((await signIn('staff@example.test', 'not the password')).status, 401)
  auth = '504'
  for (let i = 0; i < 3; i++) assert.equal((await signIn('staff@example.test', GOOD)).status, 503)
  auth = 'password'
  assert.equal(failed.get('staff@example.test'), 4)
  assert.equal((await signIn('staff@example.test', GOOD)).status, 200)       // still not locked
})

test('a sign-in refused by the Auth service itself (hook, 403) is still counted', async () => {
  auth = '403'
  const r = await signIn('staff@example.test', GOOD)
  assert.equal(r.status, 401)
  assert.deepEqual(recorded().map(a => a.p_success), [false])
})

test('lock state cannot be read: 503 and the password is never checked (fail closed)', async () => {
  lockRead = 'error'
  const r = await signIn('staff@example.test', GOOD)
  assert.equal(r.status, 503)
  assert.equal(r.retryAfter, '30')
  assert.equal(passwordChecks(), 0)
  assert.deepEqual(recorded(), [])
})

test('inactive account: 401 without a password check', async () => {
  const r = await signIn('gone@example.test', GOOD)
  assert.equal(r.status, 401)
  assert.equal(passwordChecks(), 0)
  assert.deepEqual(recorded().map(a => a.p_failure_reason), ['inactive account'])
})

test('employee ID: resolved to the e-mail; unknown ID is 401; a failed lookup is 503, not "unknown"', async () => {
  assert.equal((await signIn('E-1001', GOOD)).status, 200)
  assert.equal(recorded()[0].p_email, 'staff@example.test')
  assert.equal((await signIn('E-9999', GOOD)).status, 401)
  resolveRead = 'error'
  const r = await signIn('E-1001', GOOD)
  assert.equal(r.status, 503)
  assert.deepEqual(r.body, { error: 'busy' })
})
