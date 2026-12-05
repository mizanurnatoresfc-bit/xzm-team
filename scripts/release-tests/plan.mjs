// Which release tests a run needs (module-wise selection). Used by .github/workflows/release-tests.yml; prints GitHub outputs.
//
//   Manual run:      MODULES input as typed ("all", or e.g. "roles,security,android"); ANDROID=yes|no|auto.
//   Pull request:    the web modules that the changed files touch; the Android emulator only for a Module Release Candidate
//                    (label "release-candidate" or a branch named rc/...), which also runs every module.
//   Web E2E blocks the Release Gate only when it matters for the backend: a manual run, a Release Candidate, or a pull
//   request that changes a file under supabase/. For a browser-only pull request a cancelled or failed staging E2E is
//   reported as a warning (owner decision RP-FINAL-01 option A, 2026-12-03: staging is not always reachable from CI).
//   Input: env EVENT, MODULES, ANDROID, LABELS (comma list), HEAD_REF; changed file names on stdin (one per line).
import { appendFileSync, readFileSync } from 'node:fs'

const WEB = ['roles', 'security', 'hk04', 'hkfinal', 'routepdf']
const env = process.env
const changed = (env.EVENT === 'pull_request' ? readFileSync(0, 'utf8') : '').split('\n').map(s => s.trim()).filter(Boolean)
const labels = (env.LABELS ?? '').split(',').map(s => s.trim()).filter(Boolean)
const rc = labels.includes('release-candidate') || /^rc\//.test(env.HEAD_REF ?? '')

// path → modules. A file can select several; anything under web/ or supabase/ selects the two cheap read-only checks.
const RULES = [
  [/^(web\/|supabase\/|scripts\/release-tests\/|web\/tests\/e2e\/)/, ['roles', 'security']],
  [/^supabase\/(migrations|functions)\//, ['hk04', 'hkfinal']],
  [/^web\/src\/(pages\/(hub|registers)\/|lib\/(hk04|hk_|registerBooks|registerSwitch|registers|navAccess|menu|access)|auth\/|components\/(AppShell|ProtectedRoute))/i, ['hk04', 'hkfinal']],
  [/^scripts\/role-demo\/hka02/, ['hk04']],
  [/^scripts\/role-demo\/hk_final02/, ['hkfinal']],
  [/^web\/src\/(pages\/routes\/RouteParcelPdfs|lib\/(routeAddress|routePdfAreas|planPdf))|^web\/tests\/fixtures\/deliveryListPdf|^scripts\/role-demo\/route_pdf/, ['routepdf']],
  [/^(\.maestro|web\/tests\/maestro)\/|^scripts\/release-tests\/android|^\.github\/workflows\/(android-staging-apk|release-tests)\.yml$/, ['roles']],
]

let modules, android
if (env.EVENT === 'pull_request') {
  if (rc) { modules = [...WEB]; android = true }
  else {
    modules = [...new Set(changed.flatMap(f => RULES.filter(([re]) => re.test(f)).flatMap(([, m]) => m)))]
    android = false
  }
} else {
  const asked = (env.MODULES || 'all').split(',').map(s => s.trim()).filter(Boolean)
  modules = asked.includes('all') ? [...WEB] : asked.filter(m => WEB.includes(m))
  android = env.ANDROID === 'yes' || (env.ANDROID !== 'no' && (asked.includes('all') || asked.includes('android')))
}
modules = WEB.filter(m => modules.includes(m))   // fixed order: roles, security, hk04, hkfinal, routepdf
const webBlocking = env.EVENT !== 'pull_request' || rc || changed.some(f => /^supabase\//.test(f))

const out = { modules: modules.join(','), web: String(modules.length > 0), android: String(android), rc: String(rc), web_blocking: String(webBlocking) }
console.log(JSON.stringify({ ...out, changed: changed.length, labels }))
if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, Object.entries(out).map(([k, v]) => `${k}=${v}`).join('\n') + '\n')
