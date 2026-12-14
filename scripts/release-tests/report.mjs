// One release test report for a run (Release Gate job). Reads the evidence the other jobs uploaded and writes
//   release-report/RELEASE_REPORT.md   — human report (also shown on the run page)
//   release-report/release-report.json — the same, for tools
//   release-report/screenshots/        — the Android step screenshots and the web failure screenshots, flat, for a phone
// No network, no secret: only files of this run. Missing evidence is reported as missing, never as passed.
//   env: EVIDENCE (download folder), OUT, PR, HEAD_SHA, RUN_URL, RC, MODULES, WEB_PLANNED, ANDROID_PLANNED, RC_BUILD,
//        PLAN, WEB, APK, DROID (job results)
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const env = process.env
const EV = env.EVIDENCE ?? 'evidence'
const OUT = env.OUT ?? 'release-report'
mkdirSync(join(OUT, 'screenshots'), { recursive: true })

const walk = dir => !existsSync(dir) ? [] : readdirSync(dir).flatMap(f => {
  const p = join(dir, f)
  return statSync(p).isDirectory() ? walk(p) : [p]
})

// ---- web: summary.json written by scripts/release-tests/run.mjs ----
const webDir = join(EV, 'release-test-report')
let web = null
try { web = JSON.parse(readFileSync(join(webDir, 'summary.json'), 'utf8')) } catch { /* not run or not uploaded */ }

// ---- android: Maestro JUnit written by scripts/release-tests/android-e2e.sh ----
const droidDir = join(EV, 'android-e2e-evidence')
const flows = []
const junit = join(droidDir, 'maestro-junit.xml')
if (existsSync(junit)) {
  const xml = readFileSync(junit, 'utf8')
  for (const m of xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const attr = k => (m[1].match(new RegExp(`${k}="([^"]*)"`)) ?? [])[1] ?? ''
    const body = m[3] ?? ''
    const fail = /<(failure|error)\b/.test(body)
    const msg = fail ? (body.match(/<(?:failure|error)[^>]*message="([^"]*)"/) ?? [])[1] ?? 'failed' : ''
    flows.push({ name: attr('name'), ok: !fail, seconds: Math.round(Number(attr('time')) || 0), message: msg.slice(0, 300) })
  }
}

// screenshots, flat and prefixed so a phone gallery keeps them apart
const shots = []
for (const [dir, prefix] of [[join(droidDir, 'screenshots'), 'android'], [webDir, 'web']]) {
  for (const f of walk(dir).filter(p => /\.png$/i.test(p))) {
    const name = `${prefix}-${basename(f)}`
    copyFileSync(f, join(OUT, 'screenshots', name)); shots.push(name)
  }
}
shots.sort()

// ---- the gate decision (the same rules the Decide step enforces) ----
const planned = { fast: env.FAST_PLANNED === 'true', web: env.WEB_PLANNED === 'true', android: env.ANDROID_PLANNED === 'true' }
const rc = env.RC === 'true'
const bad = []
if (env.PLAN !== 'success') bad.push(`plan: ${env.PLAN || 'missing'}`)
if (env.DRAFT === 'true') bad.push('draft: mark Ready for review; no staging was used')
if (!['fast:true','standard:false','secure:false'].includes(`${env.LANE}:${env.FAST_PLANNED}`)) bad.push('invalid release lane')
if (!['true', 'false'].includes(env.FAST_PLANNED)) bad.push('missing Fast UI decision')
if (planned.fast && (env.FAST_UI !== 'success' || planned.web || planned.android || rc)) bad.push(`Fast UI: ${env.FAST_UI || 'missing'} or invalid plan`)
if (planned.web && env.WEB !== 'success') bad.push(`web E2E: ${env.WEB || 'missing'}`)
if (planned.android) {
  if (env.APK !== 'success') bad.push(`Android APK: ${env.APK || 'missing'}`)
  if (env.DROID !== 'success') bad.push(`Android E2E: ${env.DROID || 'missing'}`)
  if (!env.RC_BUILD) bad.push('Android: the APK did not report which pages it carries')
} else if (rc) bad.push('Release Candidate without the Android test')
if (planned.android && env.DROID === 'success' && !flows.length) bad.push('Android passed but no Maestro report was found')
const open = bad.length === 0

const report = {
  at: new Date().toISOString(), pr: env.PR || null, head: env.HEAD_SHA || null, run: env.RUN_URL || null,
  lane: env.LANE || null, draft: env.DRAFT === 'true', releaseCandidate: rc, gate: open ? 'OPEN' : 'CLOSED', reasons: bad,
  fastUi: { planned: planned.fast, result: env.FAST_UI || 'skipped' },
  web: { planned: planned.web, result: env.WEB || 'skipped', modules: env.MODULES || '', summary: web },
  android: { planned: planned.android, apk: env.APK || 'skipped', result: env.DROID || 'skipped', pagesBuild: env.RC_BUILD || null, flows },
  screenshots: shots,
}
writeFileSync(join(OUT, 'release-report.json'), JSON.stringify(report, null, 2))

const yes = b => (b ? 'yes' : 'no')
const md = [
  `# ${open ? '✅ Release Gate OPEN' : '❌ Release Gate CLOSED'}${env.PR ? ` — PR #${env.PR}` : ''}`,
  '',
  `- Commit tested: \`${(env.HEAD_SHA || '').slice(0, 10) || '?'}\`${rc ? ' · **Module Release Candidate**' : ''}`,
  `- Release lane: ${env.LANE || 'unknown'}${env.DRAFT === 'true' ? ' · draft' : ''}`,
  `- Staging only (Supabase \`mbpjvqeizwjjsvnbjerb\`). No production call, no deploy.`,
  env.RUN_URL ? `- Run: ${env.RUN_URL}` : '',
  '',
  '## Fast UI (offline build and browser smoke)',
  `Planned: ${yes(planned.fast)} · result: **${env.FAST_UI || 'skipped'}**`,
  '',
  '## Web (Playwright)',
  `Planned: ${yes(planned.web)} · result: **${env.WEB || 'skipped'}** · modules: ${env.MODULES || '—'}`,
  ...(web?.results?.length ? ['', '| Module | Result | Time |', '|---|---|---|',
    ...web.results.map(r => `| ${r.module} | ${r.ok ? '✅ pass' : '❌ FAIL'} | ${r.seconds}s |`)] : planned.web ? ['', '⚠️ no web summary was uploaded'] : []),
  '',
  '## Android (emulator + Maestro)',
  `Planned: ${yes(planned.android)} · APK: **${env.APK || 'skipped'}** · emulator: **${env.DROID || 'skipped'}**`,
  env.RC_BUILD ? `Pages inside the APK: build \`${env.RC_BUILD}\` = this Release Candidate (not main's pages).` : '',
  ...(flows.length ? ['', '| Flow (role) | Result | Time |', '|---|---|---|',
    ...flows.map(f => `| ${f.name} | ${f.ok ? '✅ pass' : `❌ FAIL — ${f.message}`} | ${f.seconds}s |`)] : planned.android ? ['', '⚠️ no Maestro report was uploaded'] : []),
  '',
  ...(bad.length ? ['## Why the gate is closed', ...bad.map(b => `- ❌ ${b}`), ''] : []),
  `## Screenshots (${shots.length})`,
  shots.length ? shots.slice(0, 60).map(s => `- screenshots/${s}`).join('\n') : '—',
  '',
  'Evidence: artifacts **release-report** (this file + screenshots), **release-test-report** (web logs), **android-e2e-evidence** (recording, logcat, JUnit), **XZM-STAGING-apk**.',
  '',
  'Production deploy needs the owner\'s approval — this report never deploys.',
].filter(l => l !== null).join('\n')
writeFileSync(join(OUT, 'RELEASE_REPORT.md'), md + '\n')
if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, md + '\n')
console.log(md)
