// Explicit risk classification; never authorizes a skip. Only fastFooterAllowed does that.
const secure = [
  /^supabase\//, /^web\/src\/auth\//,
  /^web\/src\/(pages\/(access|accounts|employee|hr|zonal)\/|lib\/(access|navAccess|permissions|supabase|newId|nid|ocr|hr|accounts|lifecycle|auth|workScope)|components\/(ProtectedRoute|AppShell))/i,
  /^\.github\/workflows\/(release-tests|supabase-backup|supabase-migrate|sign-in-function)\.yml$/,
  /^scripts\/release-tests\//,
  /^web\/(package(?:-lock)?\.json|vite\.config\.)/,
]
export function releaseLane({fast, event, rc, changed}) {
  if (fast && event === 'pull_request' && !rc) return 'fast'
  if (event !== 'pull_request' || rc || changed.some(p => secure.some(re => re.test(p)))) return 'secure'
  return 'standard'
}
export function secureExtraModules(lane, changed) {
  if (lane !== 'secure') return []
  if (changed.some(p=>/^supabase\/(migrations|functions)\//.test(p))) return ['roles','security','hk04','hkfinal','routepdf','em358']
  if (changed.some(p=>/^web\/src\/pages\/accounts\//.test(p))) return ['roles','security','hkfinal']
  return []
}
