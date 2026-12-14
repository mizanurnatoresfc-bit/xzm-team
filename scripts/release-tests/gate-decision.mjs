// Single fail-closed release decision for human/JSON evidence and the required GitHub gate.
const flags = ['true', 'false']
const modules = ['roles', 'security', 'hk04', 'hkfinal', 'routepdf', 'em358']
export function releaseDecision(env, web, flows = []) {
  const planned = { fast: env.FAST_PLANNED === 'true', web: env.WEB_PLANNED === 'true', android: env.ANDROID_PLANNED === 'true' }
  const rc = env.RC === 'true', bad = []
  if (env.PLAN !== 'success') bad.push('plan: ' + (env.PLAN || 'missing'))
  if (env.DRAFT !== 'false') bad.push('draft or missing ready status')
  if (![env.FAST_PLANNED, env.WEB_PLANNED, env.ANDROID_PLANNED, env.RC].every(v => flags.includes(v))) bad.push('missing or invalid plan flags')
  if (!['fast:true','standard:false','secure:false'].includes(env.LANE + ':' + env.FAST_PLANNED)) bad.push('invalid release lane')
  if (planned.fast && (env.FAST_UI !== 'success' || planned.web || planned.android || rc)) bad.push('Fast UI: failed or invalid plan')
  const asked = (env.MODULES || '').split(',').filter(Boolean)
  if (asked.some(m => !modules.includes(m)) || new Set(asked).size !== asked.length || planned.web !== (asked.length > 0)) bad.push('invalid Web module plan')
  if (rc && (!planned.android || !planned.web || asked.length !== modules.length || env.LANE !== 'secure')) bad.push('Release Candidate requires all Web modules and Android')
  if (planned.web) {
    if (env.WEB !== 'success') bad.push('web E2E: ' + (env.WEB || 'missing'))
    if (web?.passed !== true || !Array.isArray(web?.results) || !Array.isArray(web?.modules) ||
        JSON.stringify(web.modules) !== JSON.stringify(asked) ||
        web.results.length !== asked.length || asked.some(m => web.results.filter(r => r?.module === m && r.ok === true).length !== 1) ||
        web.results.some(r => r?.ok !== true || !asked.includes(r.module))) bad.push('Web evidence missing, incomplete or failed')
  }
  if (planned.android) {
    if (env.APK !== 'success') bad.push('Android APK: ' + (env.APK || 'missing'))
    if (env.DROID !== 'success') bad.push('Android E2E: ' + (env.DROID || 'missing'))
    if (!env.RC_BUILD) bad.push('Android APK build evidence missing')
    if (!Array.isArray(flows) || !flows.length || flows.some(f => f?.ok !== true || !f.name)) bad.push('Android Maestro evidence missing or failed')
  }
  return { planned, rc, bad, open: bad.length === 0 }
}
