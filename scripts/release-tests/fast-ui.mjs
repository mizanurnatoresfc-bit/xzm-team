// Narrow owner-approved pilot: exact reviewed footer source AND smoke-test blobs.
import { execFileSync } from 'node:child_process'

const approved = new Map([
  ['web/src/components/AppDownloadCard.tsx', ['0631f466f2f914a59e4e2b012950f870e15890b3', '28b036a5e5c23b077469e6bae7de5879cb596cac']],
  ['web/tests/smoke.mjs', ['622a5a85e65b9cac40748e830e20f2a99aed786c', 'bbd1cdaefc11ed9ecb3d968c2d4afd9836e581cb']],
])
const sha = /^[0-9a-f]{40}$/
export function approvedFooterDiff(raw, changed) {
  if (changed.length !== approved.size || new Set(changed).size !== approved.size || changed.some(p => !approved.has(p))) return false
  const fields = raw.split('\0')
  if (fields.pop() !== '' || fields.length !== approved.size * 2) return false
  const seen = new Set()
  for (let i = 0; i < fields.length; i += 2) {
    const path = fields[i + 1], pair = approved.get(path)
    if (!pair || seen.has(path) || fields[i] !== ':100644 100644 ' + pair.join(' ') + ' M') return false
    seen.add(path)
  }
  return seen.size === approved.size
}
export function fastFooterAllowed({event, rc, base, head, repo, headRepo, changed, git = args => execFileSync('git', args, { encoding: 'utf8' })}) {
  if (event !== 'pull_request' || rc || !sha.test(base || '') || !sha.test(head || '') || !repo || repo !== headRepo) return false
  try {
    // GitHub pull_request checkout must be the actual candidate merge of these exact parents.
    if (git(['rev-parse', 'HEAD^1']).trim() !== base || git(['rev-parse', 'HEAD^2']).trim() !== head) return false
    return approvedFooterDiff(git(['diff', '--raw', '--no-abbrev', '--no-renames', '-z', base, 'HEAD', '--']), changed)
  } catch { return false }
}
