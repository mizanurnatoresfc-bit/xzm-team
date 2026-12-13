// Release test runner — STAGING ONLY. Runs the selected web modules one after another, keeps every log, screenshot and report,
// and writes one summary (summary.json + summary.md) that GitHub Actions shows on the run page and uploads as the report artifact.
//
// It reuses the tests that already exist instead of writing them again:
//   roles     View + Permission  — web/tests/e2e/roles.mjs (PR #304: real login page, page matrix per DEMO role, read-only)
//   security  Cross hub / zone   — scripts/release-tests/security.mjs (the API form of scripts/role-demo/hk_a02_staging_crosshub.sql)
//   hk04      Input, Submit, Approve, Correction, Permission — scripts/role-demo/hka02_staging_web.mjs (TASK-09, the five DEMO roles)
//   hkfinal   Pending & return register (HK-FINAL-01/02): duty month report, review queue, Accounts books, 320/360/390 px — read-only
//             scripts/role-demo/hk_final02_staging_web.mjs
//   routepdf  Parcel PDF import (Route Module Release 01): counts, Bangla/English address match, review, correction, duplicate,
//             phone; Zonal then Hub Manager; anonymised fixture, browser-local only — scripts/role-demo/route_pdf_staging_web.mjs
//   em358     New ID (EM-358): seven steps with real photo uploads as the Hub Manager, approval, Employees Files and the company Excel as
//             the Zonal Manager, Staff refused; one made-up DEMO person per run, taken out again — scripts/role-demo/em358_staging_web.mjs
// Android (Maestro on an emulator) runs in its own GitHub job: scripts/release-tests/android-e2e.sh.
//
//   cd web && npm ci && npx playwright install chromium
//   E2E_DEMO_PASSWORD=... MODULES=all node ../scripts/release-tests/run.mjs          (MODULES=roles,security to narrow)
//   OUT=/path for the evidence folder (default web/release-test-out); CHROME=/path/to/chromium for an installed browser.
import { spawn } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { ANON_KEY, HUB_CODES, PASSWORD, PRODUCTION_REF, STAGING_REF, SUPABASE_URL, apiLogin, select, stagingOnly } from './lib.mjs'

stagingOnly()
const ROOT = new URL('../../', import.meta.url).pathname
const WEB = ROOT + 'web/'
const OUT = process.env.OUT ?? WEB + 'release-test-out'
export const WEB_MODULES = ['roles', 'security', 'hk04', 'hkfinal', 'routepdf', 'em358']
const asked = (process.env.MODULES ?? 'all').split(',').map(s => s.trim()).filter(Boolean)
const MODULES = asked.includes('all') ? WEB_MODULES : asked.filter(m => WEB_MODULES.includes(m))
const unknown = asked.filter(m => m !== 'all' && m !== 'android' && !WEB_MODULES.includes(m))
if (unknown.length) throw new Error(`unknown module(s): ${unknown.join(', ')} — known: ${WEB_MODULES.join(', ')}, android, all`)
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true })

const run = (name, cmd, args, env, cwd = WEB) => new Promise(done => {
  const started = Date.now()
  const log = []
  const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  const take = chunk => { const s = chunk.toString(); log.push(s); process.stdout.write(s.replace(/^/gm, `[${name}] `)) }
  p.stdout.on('data', take); p.stderr.on('data', take)
  p.on('exit', code => {
    const text = log.join('')
    writeFileSync(`${OUT}/${name}.log`, text)
    done({ module: name, ok: code === 0, exit: code, seconds: Math.round((Date.now() - started) / 1000),
      failures: text.split('\n').filter(l => /^(FAIL|CRIT)\b/.test(l)).slice(0, 40) })
  })
})

// One staging build for every browser test: this checkout, pointed at the staging project, never at production.
async function buildStaging() {
  if (process.env.E2E_SKIP_BUILD && existsSync(WEB + 'dist-staging')) return
  const r = await run('build', 'npx', ['vite', 'build', '--outDir', 'dist-staging'], { VITE_SUPABASE_URL: SUPABASE_URL, VITE_SUPABASE_ANON_KEY: ANON_KEY })
  if (!r.ok) throw new Error('the staging build failed (see build.log)')
  const js = readdirSync(WEB + 'dist-staging/assets').filter(f => f.endsWith('.js')).map(f => readFileSync(`${WEB}dist-staging/assets/${f}`, 'utf8')).join('')
  if (!js.includes(STAGING_REF) || js.includes(PRODUCTION_REF)) throw new Error('dist-staging is not a staging-only build')
  // PR #304's runner serves dist-e2e: give it the same files instead of a second build
  rmSync(WEB + 'dist-e2e', { recursive: true, force: true }); cpSync(WEB + 'dist-staging', WEB + 'dist-e2e', { recursive: true })
}

const results = []
const browser = MODULES.some(m => m === 'roles' || m === 'hk04' || m === 'hkfinal' || m === 'routepdf' || m === 'em358')
try { if (browser) await buildStaging() } catch (e) { results.push({ module: 'build', ok: false, exit: 1, seconds: 0, failures: [e.message] }) }

for (const m of MODULES) {
  if (results.some(r => r.failures?.some(line => line.includes('STAGING_UNAVAILABLE')))) {
    results.push({ module: m, ok: false, exit: null, seconds: 0, failures: ['NOT RUN: STAGING_UNAVAILABLE; release gate remains closed'] }); continue
  }
  if (results.some(r => r.module === 'build' && !r.ok) && m !== 'security') { results.push({ module: m, ok: false, exit: null, seconds: 0, failures: ['not run: the staging build failed'] }); continue }
  if (m === 'security') results.push(await run(m, 'node', [ROOT + 'scripts/release-tests/security.mjs'], { OUT: `${OUT}/security` }))
  if (m === 'roles') results.push(await run(m, 'node', ['tests/e2e/roles.mjs'], {
    E2E_DEMO_PASSWORD: PASSWORD, E2E_SKIP_BUILD: '1', E2E_PORT: '4291', E2E_OUT: `${OUT}/roles`,
    ROLES: process.env.E2E_ROLES ?? process.env.ROLES ?? 'staff,hub_mgr,zonal,super_admin,rider',
  }))
  if (m === 'routepdf') {
    mkdirSync(`${OUT}/routepdf`, { recursive: true })
    results.push(await run(m, 'node', [ROOT + 'scripts/role-demo/route_pdf_staging_web.mjs'], {
      DEMO_PASSWORD: PASSWORD, STAGING_KEY: ANON_KEY, PORT: '4298', OUT: `${OUT}/routepdf/` }))
  }
  if (m === 'em358') {
    mkdirSync(`${OUT}/em358`, { recursive: true })
    results.push(await run(m, 'node', [ROOT + 'scripts/role-demo/em358_staging_web.mjs'], {
      DEMO_PASSWORD: PASSWORD, STAGING_KEY: ANON_KEY, PORT: '4299', OUT: `${OUT}/em358/` }))
  }
  if (m === 'hk04' || m === 'hkfinal') {
    // the DEMO Hub id, read as the Super Admin (the existing script asks for it by hand)
    let hubId = process.env.HUB_ID
    if (!hubId) {
      try { hubId = (await select(await apiLogin('super_admin'), 'hubs', `select=id&code=eq.${HUB_CODES.own}`)).body?.[0]?.id } catch (e) { console.log(e.message) }
    }
    if (!hubId) { results.push({ module: m, ok: false, exit: null, seconds: 0, failures: ['the DEMO Hub id could not be read'] }); continue }
    mkdirSync(`${OUT}/${m}`, { recursive: true })
    const script = m === 'hk04' ? 'hka02_staging_web.mjs' : 'hk_final02_staging_web.mjs'
    results.push(await run(m, 'node', [ROOT + 'scripts/role-demo/' + script], {
      DEMO_PASSWORD: PASSWORD, HUB_ID: hubId, STAGING_KEY: ANON_KEY, PORT: m === 'hk04' ? '4296' : '4297', OUT: `${OUT}/${m}/` }))
  }
}

// ---- the report ----
const TITLE = { build: 'Staging build', roles: 'View & Permission (5 DEMO roles, page matrix)', security: 'Cross Hub & Cross Zone security (API)', hk04: 'Input · Submit · Approve · Correction (HK-04)', hkfinal: 'Pending & return register + Accounts books (HK-FINAL, 320/360/390 px)', em358: 'New ID · approval · Employees Files · company Excel (EM-358)', routepdf: 'Parcel PDF import · address match · counts (Route R01, DEMO Hub)' }
const failed = results.filter(r => !r.ok)
const summary = { at: new Date().toISOString(), staging: SUPABASE_URL, modules: MODULES, passed: failed.length === 0, results }
writeFileSync(`${OUT}/summary.json`, JSON.stringify(summary, null, 2))
const md = [
  `## ${failed.length ? '❌ Release gate CLOSED' : '✅ Web release tests passed'} — staging \`${STAGING_REF}\``,
  '', '| Module | Result | Time |', '|---|---|---|',
  ...results.map(r => `| ${TITLE[r.module] ?? r.module} | ${r.ok ? '✅ pass' : '❌ FAIL'} | ${r.seconds}s |`),
  ...(failed.length ? ['', '### Failures', ...failed.flatMap(r => [`**${TITLE[r.module] ?? r.module}**`, '```', ...(r.failures.length ? r.failures : [`exit code ${r.exit} — see ${r.module}.log`]), '```'])] : []),
  '', 'Screenshots, logs and JSON reports: the **release-test-report** artifact of this run.',
].join('\n')
writeFileSync(`${OUT}/summary.md`, md + '\n')
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n')
console.log('\n' + md)
process.exit(failed.length ? 1 : 0)
