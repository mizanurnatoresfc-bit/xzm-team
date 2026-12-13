// EM-358 archive access gate: real DEMO staging RLS, read-only; no PII, tokens or record IDs in logs.
import { mkdirSync, writeFileSync } from 'node:fs'
import { ANON_KEY, SUPABASE_URL, STAGING_REF, HUB_CODES, apiLogin, recorder, select, stagingOnly } from './lib.mjs'

stagingOnly()
if (new URL(SUPABASE_URL).origin !== 'https://' + STAGING_REF + '.supabase.co') throw new Error('Expected canonical staging origin')
const R = recorder('em358-archive')
const OUT = process.env.OUT ?? 'em358-archive-out'
mkdirSync(OUT, { recursive: true })
const good = a => a.status >= 200 && a.status < 300 && Array.isArray(a.body)
const denied = a => a.status === 401 || a.status === 403 || (good(a) && a.body.length === 0)
const S = {}
async function login(role) {
  try { S[role] = await apiLogin(role); R.check(true, 'DEMO login: ' + role) }
  catch { R.check(false, 'DEMO login: ' + role, 'Authentication failed') }
}
async function main() {
  for (const role of ['super_admin', 'zonal', 'hub_mgr', 'staff', 'rider']) await login(role)
  if (!S.super_admin) return
  const hubs = await select(S.super_admin, 'hubs', 'select=id,code,zone_id&code=in.(' + Object.values(HUB_CODES).join(',') + ')')
  const by = Object.fromEntries((good(hubs) ? hubs.body : []).map(h => [h.code, h]))
  const own = by[HUB_CODES.own], other = by[HUB_CODES.otherZone]
  R.check(own && other && own.zone_id !== other.zone_id, 'DEMO own zone and foreign zone are distinct')
  if (!own || !other || own.zone_id === other.zone_id) return
  const getFixture = async h => {
    const a = await select(S.super_admin, 'hr_record_files', 'select=id,request_id,kind,zone_id,hub_id&kind=eq.joining&hub_id=eq.' + h.id + '&zone_id=eq.' + h.zone_id + '&order=created_at.desc&limit=1')
    R.check(good(a), 'Super Admin can query joining archive for ' + h.code, 'HTTP ' + a.status)
    const r = good(a) ? a.body[0] : null
    R.check(!!r, 'Existing joining-file fixture in ' + h.code, 'BLOCKED: fixture missing; do not count absence as an RLS pass')
    return r
  }
  const ownRow = await getFixture(own), otherRow = await getFixture(other)
  const byId = (s, r) => select(s, 'hr_record_files', 'select=id,request_id,kind,heads,cells&id=eq.' + r.id)
  if (ownRow && S.zonal) {
    const a = await byId(S.zonal, ownRow)
    R.check(good(a) && a.body.length === 1, 'Zonal can open own-zone joining file by ID', 'HTTP ' + a.status)
    const file = good(a) ? a.body[0] : null
    R.check(!!file && !!file.request_id && Array.isArray(file.heads) && file.heads.length > 0 && Array.isArray(file.cells) && file.heads.length === file.cells.length,
      'Archived joining file has linked request and aligned workbook columns', 'Missing linked request or invalid workbook shape')
  }
  if (otherRow && S.zonal) {
    const a = await byId(S.zonal, otherRow)
    R.check(denied(a), 'Zonal denied direct archive ID from another zone', 'HTTP ' + a.status)
  }
  for (const role of ['hub_mgr', 'staff', 'rider']) {
    if (!S[role]) continue
    for (const [label, row] of [['own', ownRow], ['foreign', otherRow]]) {
      if (!row) continue
      const a = await byId(S[role], row)
      R.check(denied(a), role + ' denied ' + label + ' approval archive ID', 'HTTP ' + a.status)
    }
  }
  if (ownRow) {
    const res = await fetch(SUPABASE_URL + '/rest/v1/hr_record_files?select=id&id=eq.' + ownRow.id, {headers: {apikey: ANON_KEY, authorization: 'Bearer ' + ANON_KEY}})
    const a = { status: res.status, body: await res.json().catch(() => null) }
    R.check(denied(a), 'Unauthenticated direct archive ID denied', 'HTTP ' + a.status)
  }
}
try { await main() } catch { R.check(false, 'Archive test execution', 'Request or test execution error') }
const report = R.summary()
writeFileSync(OUT + '/report.json', JSON.stringify(report, null, 2))
console.log('EM-358 archive: passed ' + report.passed + ', failed ' + report.failed)
process.exitCode = report.failed ? 1 : 0
