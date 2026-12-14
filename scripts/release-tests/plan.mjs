// Which release tests a run needs (module-wise selection). Used by .github/workflows/release-tests.yml; prints GitHub outputs.
//
//   Manual run:      MODULES input as typed ("all", or e.g. "roles,security,android"); ANDROID=yes|no|auto.
//   Pull request:    the web modules that the changed files touch; the Android emulator only for a Module Release Candidate
//                    (label "release-candidate" or a branch named rc/...), which also runs every module.
//   Input: env EVENT, MODULES, ANDROID, LABELS (comma list), HEAD_REF; changed file names on stdin (one per line).
import { appendFileSync, readFileSync } from 'node:fs'
import { fastFooterAllowed } from './fast-ui.mjs'
import { releaseLane, secureExtraModules } from './release-lanes.mjs'

const WEB = ['roles', 'security', 'hk04', 'hkfinal', 'routepdf', 'em358']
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
  [/^web\/src\/(pages\/employee\/|lib\/newId)|^supabase\/migrations\/\d+_em358|^scripts\/role-demo\/em358/, ['em358']],
  [/^(\.maestro|web\/tests\/maestro)\/|^scripts\/release-tests\/android|^\.github\/workflows\/(android-staging-apk|release-tests)\.yml$/, ['roles']],
]

const fast = fastFooterAllowed({event: env.EVENT, rc, base: env.BASE_SHA, head: env.HEAD_SHA, repo: env.GITHUB_REPOSITORY, headRepo: env.HEAD_REPO, changed})
const lane = releaseLane({fast,event:env.EVENT,rc,changed})
let modules, android
if (env.EVENT === 'pull_request') {
  if (rc) { modules = [...WEB]; android = true }
  else if (fast) { modules = []; android = false }
  else {
    modules = [...new Set(changed.flatMap(f => RULES.filter(([re]) => re.test(f)).flatMap(([, m]) => m)))]
    android = false
  }
} else {
  const asked = (env.MODULES || 'all').split(',').map(s => s.trim()).filter(Boolean)
  modules = asked.includes('all') ? [...WEB] : asked.filter(m => WEB.includes(m))
  android = env.ANDROID === 'yes' || (env.ANDROID !== 'no' && (asked.includes('all') || asked.includes('android')))
}
if (env.EVENT === 'pull_request') modules.push(...secureExtraModules(lane, changed))
modules = WEB.filter(m => modules.includes(m))   // fixed order: roles, security, hk04, hkfinal, routepdf, em358

const out = { lane, fast: String(fast), modules: modules.join(','), web: String(modules.length > 0), android: String(android), rc: String(rc) }
console.log(JSON.stringify({ ...out, changed: changed.length, labels }))
if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, Object.entries(out).map(([k, v]) => `${k}=${v}`).join('\n') + '\n')
