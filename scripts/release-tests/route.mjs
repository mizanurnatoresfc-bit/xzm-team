// ROUTE-FINAL-01 — the whole Route Centre workflow on the staging DEMO Hub, over the real API with the DEMO logins
// (auth-login + PostgREST + RLS): Zonal Manager (2@), Hub Manager (3@), Rider (5@).
//
//   set-up (zonal)      two test routes on DEMO-HUB: RF01 (the DEMO Rider's own) and RF02 (no rider = needs a backup); due time 09:30
//   morning (hub mgr)   the morning input says the rider is here (skipped when it is already submitted)
//   plan (hub mgr)      the rider takes RF01 + the vacant RF02 as backup; send for approval
//   submit lock         a second save / send is refused (55000); the timeline says "locked"; take back; change; send again
//   zonal               send back with a note → hub manager sends again → approve = publish; resend
//   rider               my parcels (70), my route today lists RF02 as backup, the published-plan notification
//   GPS                 check-in on the backup route (needs ops.route_visit.create; without it the refusal is reported, not failed)
//   permission          the rider cannot save / approve; the hub manager cannot approve; nobody reads another zone's plan
//
// STAGING ONLY. It writes on DEMO-HUB only: two routes named "RF01/RF02 ROUTE-FINAL-01" and today's plan (reopened first when one exists).
//   E2E_DEMO_PASSWORD=... node scripts/release-tests/route.mjs        (OUT=dir for route-report.json)
import { mkdirSync, writeFileSync } from 'node:fs'
import { HUB_CODES, apiLogin, recorder, rpc, select, stagingOnly, today } from './lib.mjs'

stagingOnly()
const R = recorder('route')
const OUT = process.env.OUT ?? 'release-test-out'
mkdirSync(OUT, { recursive: true })
const ok = a => a.status >= 200 && a.status < 300
const show = a => `${a.status} ${a.code ?? ''} ${a.body?.message ?? ''}`.trim()
const refused = a => a.code === '42501' || a.status === 401 || a.status === 403
const finish = () => writeFileSync(`${OUT}/route-report.json`, JSON.stringify(R.summary(), null, 2))
const must = (a, what) => { R.check(ok(a), what, show(a)); return a.body }

const S = {}
for (const role of ['super_admin', 'zonal', 'hub_mgr', 'rider']) {
  try { S[role] = await apiLogin(role); R.check(true, `login: ${role}`) } catch (e) { R.check(false, `login: ${role}`, e.message) }
}
if (!S.super_admin || !S.zonal || !S.hub_mgr || !S.rider) { finish(); process.exit(1) }
const d = today()

// ---------------------------------------------------------------- set-up (zonal)
// the DEMO hubs, read as the Super Admin (read-only), like security.mjs
const hubs = (await select(S.super_admin, 'hubs', `select=id,code,zone_id&code=in.(${HUB_CODES.own},${HUB_CODES.otherZone})`)).body ?? []
const hub = hubs.find(h => h.code === HUB_CODES.own)?.id, zone = hubs.find(h => h.code === HUB_CODES.own)?.zone_id
const other = hubs.find(h => h.code === HUB_CODES.otherZone)?.id
R.check(!!hub && !!other, 'setup: DEMO-HUB and DEMO-HUB-3 exist')
if (!hub) { finish(); process.exit(1) }
const rider = must(await rpc(S.rider, 'my_employee_id'), 'setup: the DEMO Rider has an employee record')
let ov = must(await rpc(S.zonal, 'route_zone_overview', { p_zone: zone }), 'setup: zone route overview')
const find = name => (ov?.routes ?? []).find(r => r.hub_id === hub && r.name === name)
const ensure = async (name, lat, lng) => {
  if (find(name)) return find(name).id
  return must(await rpc(S.zonal, 'route_save', { p: { hub_id: hub, name, stops: [{ name: `${name} stop`, lat, lng }] } }), `setup: route "${name}" made`)
}
const RF1 = await ensure('RF01 ROUTE-FINAL-01', 24.3640, 88.6290)
const RF2 = await ensure('RF02 ROUTE-FINAL-01', 24.3720, 88.6150)
must(await rpc(S.zonal, 'route_riders_set', { p_route: RF1, p_employees: [rider] }), 'setup: the DEMO Rider rides RF01')
must(await rpc(S.zonal, 'route_riders_set', { p_route: RF2, p_employees: [] }), 'setup: RF02 has no rider (a backup is needed)')
const rules = must(await rpc(S.zonal, 'route_plan_rules_save', { p_zone: zone, p: { due: '09:30', approve_min: 30 } }), 'clock: the zone sets the due time 09:30')
R.check(rules?.due === '09:30', 'clock: the due time is saved', JSON.stringify(rules))
R.check(refused(await rpc(S.hub_mgr, 'route_plan_rules_save', { p_zone: zone, p: { due: '10:00' } })), 'permission: the hub manager cannot change the clock')

// ---------------------------------------------------------------- morning input (hub manager)
const mg = must(await rpc(S.hub_mgr, 'wf_morning_get', { p_hub: hub, p_date: null }), 'morning: the form opens')
if (mg?.status === 'open' && mg?.can?.fill) {
  must(await rpc(S.hub_mgr, 'wf_morning_submit', { p_hub: hub, p_date: null, p_lines: [{ employee_id: rider, state: 'present' }] }), 'morning: submitted with the rider present')
} else R.check(true, `morning: already ${mg?.status ?? 'closed'} — kept as it is`)

// ---------------------------------------------------------------- today's plan: start clean
let g = must(await rpc(S.hub_mgr, 'route_plan_get', { p_hub: hub, p_date: d }), 'plan: the hub manager opens today')
if (g?.plan?.status === 'approved') must(await rpc(S.zonal, 'route_plan_reopen', { p_plan: g.plan.id, p_reason: 'ROUTE-FINAL-01 release test' }), 'plan: an approved plan of today is reopened first')
if (g?.plan?.status === 'sent') must(await rpc(S.hub_mgr, 'route_plan_recall', { p_plan: g.plan.id, p_reason: 'release test start' }), 'plan: a sent plan of today is taken back first')
const body = n => ({ arrived: n, carried: 0, sent: 0, cancelled: 0, pickups: 0, route_parcels: { [RF1]: 40, [RF2]: n - 40 },
  people: [{ employee_id: rider, kind: 'rider', present: true, capacity: null, parcels: n, pickups: 0, detail: [{ route_id: RF1, parcels: 40 }, { route_id: RF2, parcels: n - 40 }] }] })
const plan = must(await rpc(S.hub_mgr, 'route_plan_save', { p_hub: hub, p_date: d, p: body(70), p_send: true }), 'plan: the hub manager sends 70 parcels (RF01 40 + backup RF02 30)')

// ---------------------------------------------------------------- submit lock
const again = await rpc(S.hub_mgr, 'route_plan_save', { p_hub: hub, p_date: d, p: body(71), p_send: false })
R.check(again.code === '55000', 'lock: the hub manager cannot change the sent plan', show(again))
const resend = await rpc(S.hub_mgr, 'route_plan_save', { p_hub: hub, p_date: d, p: {}, p_send: true })
R.check(resend.code === '55000', 'lock: nor send it again', show(resend))
let tl = must(await rpc(S.hub_mgr, 'route_plan_timeline', { p_hub: hub, p_date: d }), 'lock: the timeline answers')
R.check(tl?.locked === true && tl?.can_recall === true && tl?.due === '09:30', 'lock: locked for the manager, may take back, due 09:30', JSON.stringify({ locked: tl?.locked, can_recall: tl?.can_recall, due: tl?.due }))
R.check(refused(await rpc(S.rider, 'route_plan_recall', { p_plan: plan })), 'permission: the rider cannot take the plan back')
must(await rpc(S.hub_mgr, 'route_plan_recall', { p_plan: plan, p_reason: 'one more parcel came' }), 'take back: the hub manager takes it back')
must(await rpc(S.hub_mgr, 'route_plan_save', { p_hub: hub, p_date: d, p: body(71), p_send: true }), 'take back: changed (71) and sent again')

// ---------------------------------------------------------------- zonal: send back, approve, resend
R.check(refused(await rpc(S.hub_mgr, 'route_plan_decide', { p_plan: plan, p_ok: true, p_note: null })), 'permission: the hub manager cannot approve')
R.check(refused(await rpc(S.rider, 'route_plan_decide', { p_plan: plan, p_ok: true, p_note: null })), 'permission: the rider cannot approve')
must(await rpc(S.zonal, 'route_plan_decide', { p_plan: plan, p_ok: false, p_note: 'ROUTE-FINAL-01: check the backup' }), 'zonal: sends the plan back with a note')
tl = must(await rpc(S.hub_mgr, 'route_plan_timeline', { p_hub: hub, p_date: d }), 'zonal: the hub manager reads the history')
R.check(tl?.events?.[0]?.kind === 'sent_back' && tl?.locked === false, 'zonal: "sent back" is the latest step and the plan is open again', JSON.stringify(tl?.events?.[0]))
must(await rpc(S.hub_mgr, 'route_plan_save', { p_hub: hub, p_date: d, p: body(70), p_send: true }), 'hub manager: sends it again')
const appr = await rpc(S.zonal, 'route_plan_decide', { p_plan: plan, p_ok: true, p_note: null })
R.check(ok(appr), 'zonal: approves = publishes', show(appr))
const pub = must(await rpc(S.hub_mgr, 'route_plan_published', { p_hub: hub, p_date: d }), 'publish: the published plan answers')
R.check(pub?.version?.no >= 1 && (pub?.lines ?? []).some(l => l.employee_id === rider && l.parcels === 70), 'publish: a numbered version with the rider’s 70 parcels', JSON.stringify(pub?.version))
const rs = await rpc(S.zonal, 'route_plan_resend', { p_plan: plan })
R.check(ok(rs) && rs.body >= 1, 'resend: the zonal manager sends the same version again', show(rs))

// ---------------------------------------------------------------- rider
const mine = must(await rpc(S.rider, 'route_plan_mine'), 'rider: my parcels today')
R.check(mine?.parcels === 70 && (mine?.detail ?? []).length === 2, 'rider: 70 parcels on two routes, nothing to accept', JSON.stringify(mine))
const mr = must(await rpc(S.rider, 'my_route_today'), 'rider: my route today')
const backup = (mr?.routes ?? []).find(r => r.id === RF2)
R.check(backup && backup.regular === false && backup.today_parcels === 30, 'rider: RF02 is listed as today’s backup route with 30 parcels', JSON.stringify(backup ? { regular: backup.regular, today_parcels: backup.today_parcels } : null))
const notes = (await select(S.rider, 'notifications', `select=title,kind,created_at&kind=eq.route_plan&order=created_at.desc&limit=5`)).body ?? []
R.check(notes.some(x => x.title === 'আপনার আজকের রুট'), 'rider: the published-plan notification arrived', JSON.stringify(notes.slice(0, 2)))
const stop = backup?.stops?.find(s => s.lat !== null)
if (stop) {
  const ci = await rpc(S.rider, 'route_checkin', { p_stop: stop.id, p_lat: Number(stop.lat) + 0.0001, p_lng: Number(stop.lng) + 0.0001, p_accuracy: 10, p_note: 'ROUTE-FINAL-01', p_at: null })
  if (ci.code === '42501' && /Not authorised to check in/i.test(ci.body?.message ?? '')) R.check(true, 'GPS: check-in on the backup route refused only for lack of ops.route_visit.create (Super Admin decides)')
  else R.check(ok(ci) && ci.body?.near === true, 'GPS: the rider checks in on the backup route (near)', show(ci))
} else R.check(false, 'GPS: the backup route has a stop with a location')

// ---------------------------------------------------------------- cross zone
if (other) R.check(refused(await rpc(S.zonal, 'route_plan_timeline', { p_hub: other, p_date: d })), 'permission: the zonal manager cannot read another zone’s plan')
R.check(refused(await rpc(S.hub_mgr, 'route_plan_timeline', { p_hub: other ?? hub, p_date: d })) || !other, 'permission: the hub manager cannot read another zone’s plan')
finish()
process.exit(R.summary().failed ? 1 : 0)
