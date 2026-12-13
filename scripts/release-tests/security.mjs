// Cross-hub and cross-zone security test — STAGING, the five DEMO accounts, over the real API (auth-login + PostgREST + RLS).
// The same checks as scripts/role-demo/hk_a02_staging_crosshub.sql (which needs the database password and runs by hand), here
// with only the DEMO password, so it can run in GitHub Actions on every pull request.
//
// Every write below is EXPECTED to be refused (42501). The SQL version rolls back; an API call cannot, so if a rule is broken a
// row may be written on the staging DEMO hubs. Such a result is reported as CRITICAL with what was written, and the gate stays closed.
//
//   E2E_DEMO_PASSWORD=... node scripts/release-tests/security.mjs        (OUT=dir for security-report.json)
import { mkdirSync, writeFileSync } from 'node:fs'
import { HUB_CODES, addDays, apiLogin, recorder, rpc, select, stagingOnly, today } from './lib.mjs'

stagingOnly()
const R = recorder('security')
const OUT = process.env.OUT ?? 'release-test-out'
mkdirSync(OUT, { recursive: true })
const refused = a => a.code === '42501' || a.status === 401 || a.status === 403
const passed = a => a.status >= 200 && a.status < 300
const show = a => `${a.status} ${a.code ?? ''} ${a.body?.message ?? ''}`.trim()

const S = {}
for (const role of ['super_admin', 'zonal', 'hub_mgr', 'staff', 'rider']) {
  try { S[role] = await apiLogin(role); R.check(true, `login: ${role} signs in (auth-login)`) } catch (e) {
    R.check(false, `login: ${role} signs in (auth-login)`, e.message)
    if (e.message.includes('STAGING_UNAVAILABLE')) {
      R.check(false, 'remaining security checks NOT RUN', 'STAGING_UNAVAILABLE; release gate remains closed')
      finish(); process.exit(1)
    }
  }
}
if (!S.super_admin) { finish(); process.exit(1) }

// Resolve the three DEMO hubs and one active person of each other hub, read as the Super Admin (read-only).
const hubsAns = await select(S.super_admin, 'hubs', `select=id,code,zone_id&code=in.(${Object.values(HUB_CODES).join(',')})`)
const hub = Object.fromEntries((hubsAns.body ?? []).map(h => [h.code, h]))
const h1 = hub[HUB_CODES.own]?.id, h2 = hub[HUB_CODES.sameZone]?.id, h3 = hub[HUB_CODES.otherZone]?.id
R.check(h1 && h2 && h3, 'setup: the three staging DEMO hubs exist (DEMO-HUB, DEMO-HUB-2, DEMO-HUB-3)', show(hubsAns))
R.check(h1 && h2 && h3 && hub[HUB_CODES.own].zone_id === hub[HUB_CODES.sameZone].zone_id && hub[HUB_CODES.own].zone_id !== hub[HUB_CODES.otherZone].zone_id,
  'setup: DEMO-HUB-2 is in the same zone, DEMO-HUB-3 in another zone')
if (!(h1 && h2 && h3)) { finish(); process.exit(1) }
const person = async h => (await select(S.super_admin, 'employees', `select=id&hub_id=eq.${h}&status=eq.active&limit=1`)).body?.[0]?.id
const e2 = await person(h2), e3 = await person(h3)
R.check(e2 && e3, 'setup: an active person exists in DEMO-HUB-2 and DEMO-HUB-3')
const d = today()
const save = (s, h, emp) => rpc(s, 'hk4_save', { p_hub: h, p_date: d, p_pickup_parcels: 1, p_pickup_merchants: 1, p_return_parcels: 0, p_return_merchants: 0, p_note: 'release-test: must be refused', ...(emp ? { p_employee: emp } : {}) })
// a write that must be refused: anything else is critical (it may have written on staging)
const mustRefuse = (a, what) => R.check(refused(a), what, show(a) + (passed(a) ? ` — WROTE: ${JSON.stringify(a.body).slice(0, 160)}` : ''), passed(a) ? 'critical' : 'fail')

// ---- STAFF and RIDER: own hub only ----
for (const role of ['staff', 'rider']) {
  const s = S[role]; if (!s) continue
  const list = await select(s, 'hubs', 'select=code')
  const codes = (list.body ?? []).map(h => h.code).sort()
  R.check(passed(list) && codes.length === 1 && codes[0] === HUB_CODES.own, `${role}: the hub list holds only the own hub (DEMO-HUB)`, codes.join(','))
  mustRefuse(await save(s, h2), `${role}: cannot write in another hub of the same zone`)
  mustRefuse(await save(s, h3), `${role}: cannot write in a hub of another zone`)
  const my3 = await rpc(s, 'hk4_my', { p_hub: h3, p_date: d })
  R.check(refused(my3) || my3.body?.assigned !== true, `${role}: another zone's hub page gives nothing (refused or not assigned)`, show(my3))
  R.check(refused(await rpc(s, 'hk_register_months', { p_hub: h1, p_kind: 'pickup_return' })), `${role}: cannot open the main register, even of the own hub`)
  R.check(refused(await rpc(s, 'hk_register_day', { p_hub: h2, p_kind: 'pickup_return', p_date: d })), `${role}: cannot read another hub's main register`)
  const emps = await select(s, 'employees', `select=id&hub_id=eq.${h3}&limit=5`)
  R.check(refused(emps) || (emps.body ?? []).length === 0, `${role}: sees no employee of another zone`, `${emps.status} rows=${(emps.body ?? []).length}`)
}

// ---- HUB MANAGER (DEMO-HUB): no other hub, same zone or not ----
if (S.hub_mgr) {
  const s = S.hub_mgr
  const list = await select(s, 'hubs', 'select=code')
  const codes = (list.body ?? []).map(h => h.code)
  R.check(passed(list) && !codes.includes(HUB_CODES.sameZone) && !codes.includes(HUB_CODES.otherZone), 'hub_mgr: the hub list shows no other DEMO hub', codes.join(','))
  R.check(refused(await rpc(s, 'hk4_day', { p_hub: h2, p_date: d })), "hub_mgr: cannot open another hub's day (same zone)")
  R.check(refused(await rpc(s, 'hk4_day', { p_hub: h3, p_date: d })), "hub_mgr: cannot open another zone's hub day")
  mustRefuse(await save(s, h2, e2), 'hub_mgr: cannot write for a person of another hub (same zone)')
  mustRefuse(await save(s, h3, e3), 'hub_mgr: cannot write for a person of another zone')
  mustRefuse(await save(s, h1, e3), "hub_mgr: cannot write another hub's person into the own hub")
  mustRefuse(await rpc(s, 'hk4_duty_assign', { p_hub: h2, p_employee: e2 }), 'hub_mgr: cannot assign duty in another hub')
  R.check(refused(await rpc(s, 'hk_register_day', { p_hub: h2, p_kind: 'pickup_return', p_date: d })), "hub_mgr: cannot read another hub's main register")
  const own = await rpc(s, 'hk_register_day', { p_hub: h1, p_kind: 'pickup_return', p_date: d })
  R.check(passed(own), "hub_mgr: reads the own hub's main register", show(own))
  mustRefuse(await rpc(s, 'hub_register_switch_set', { p_kind: 'pickup_return', p_on: true }), 'hub_mgr: cannot use the global register switch')
  const emps = await select(s, 'employees', `select=id&hub_id=eq.${h3}&limit=5`)
  R.check(refused(emps) || (emps.body ?? []).length === 0, 'hub_mgr: sees no employee of another zone', `${emps.status} rows=${(emps.body ?? []).length}`)
}

// ---- ZONAL MANAGER (DEMO Zone): both hubs of the own zone, nothing of the other zone ----
if (S.zonal) {
  const s = S.zonal
  const a = await rpc(s, 'hk4_day', { p_hub: h1, p_date: d }), b = await rpc(s, 'hk4_day', { p_hub: h2, p_date: d })
  R.check(passed(a) && passed(b), 'zonal: opens both hubs of the own zone', `${show(a)} / ${show(b)}`)
  R.check(refused(await rpc(s, 'hk4_day', { p_hub: h3, p_date: d })), 'zonal: cannot open a hub of another zone')
  mustRefuse(await save(s, h3, e3), 'zonal: cannot write in another zone')
  mustRefuse(await rpc(s, 'hk4_reopen', { p_hub: h3, p_date: addDays(d, -5), p_reason: 'release-test: must be refused', p_hours: 2 }), 'zonal: cannot reopen a day of another zone')
  R.check(refused(await rpc(s, 'hk_register_months', { p_hub: h3, p_kind: 'pickup_return' })), "zonal: cannot read another zone's main register")
  const m2 = await rpc(s, 'hk_register_months', { p_hub: h2, p_kind: 'pickup_return' })
  R.check(passed(m2), 'zonal: reads the main register of another hub in the own zone', show(m2))
  mustRefuse(await rpc(s, 'hub_register_switch_set', { p_kind: 'pickup_return', p_on: true }), 'zonal: cannot use the global register switch')
  const list = await select(s, 'hubs', `select=code&code=in.(${Object.values(HUB_CODES).join(',')})`)
  const codes = (list.body ?? []).map(h => h.code)
  R.check(!codes.includes(HUB_CODES.otherZone), 'zonal: the hub list does not show the other zone\'s hub', codes.join(','))
  const emps = await select(s, 'employees', `select=id&hub_id=eq.${h3}&limit=5`)
  R.check(refused(emps) || (emps.body ?? []).length === 0, 'zonal: sees no employee of another zone', `${emps.status} rows=${(emps.body ?? []).length}`)
}

// ---- SUPER ADMIN: sees all three (sanity check that the refusals above are rules, not a broken account) ----
const all = await rpc(S.super_admin, 'hk4_day', { p_hub: h3, p_date: d })
R.check(passed(all), 'super_admin: opens the other zone\'s hub day (control check)', show(all))

finish()
process.exit(R.summary().failed ? 1 : 0)

function finish() {
  const sum = R.summary()
  writeFileSync(`${OUT}/security-report.json`, JSON.stringify(sum, null, 2))
  console.log(`\nsecurity: PASSED ${sum.passed}  FAILED ${sum.failed}`)
}
