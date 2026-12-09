// UI_UX_ANDROID_STANDARD gate (docs/project-control/UI_UX_ANDROID_STANDARD.md, XZM-SMART-RELEASE-04 Package C).
// Checks ONLY the lines a pull request adds under web/src, so the whole app moves to the standard release by release
// (§05) without one big rewrite. Pure Node, no install, reads `git diff`.
//
//   errors (fail the check)
//     colour     a hard-coded colour (#hex, rgb(), hsl()) in an added CSS line or in a TSX string/style  → §02-15, §11 "রং"
//                (a fallback inside var(--token, …) is fine; theme.css, which defines the tokens, is exempt)
//     width      a fixed min-width / width above 320 px outside a @media (min-width …) block → no sideways scroll at 320 px (§07)
//     pr-line    web/src UI changed but the PR description has no "UI_UX_ANDROID_STANDARD" line → §09
//   warnings (shown, do not fail)
//     shadow     rgba() black/white in a shadow line (prefer a token)
//     font       font-size below 12 px                                                          → §11 Typography
//
//   node scripts/ui-standard/check.mjs [base-ref]         base defaults to origin/main; PR_BODY or GITHUB_EVENT_PATH gives the description
//   node scripts/ui-standard/check.mjs --self-test
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'

const EXEMPT = new Set(['web/src/theme.css'])
const UI = /^web\/src\/.*\.(css|tsx)$/

/** Added lines per file from a unified diff with -U0: [{ file, line, text, media }] (media = inside a min-width @media block). */
export function addedLines(diff) {
  const out = []
  let file = null, line = 0
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('+++ ')) { file = raw.slice(4).replace(/^b\//, ''); continue }
    if (raw.startsWith('@@')) { const m = /\+(\d+)/.exec(raw); line = m ? Number(m[1]) : 0; continue }
    if (!file || raw.startsWith('---')) continue
    if (raw.startsWith('+')) { out.push({ file, line, text: raw.slice(1) }); line++ }
  }
  return out
}

const stripFallbacks = s => s.replace(/var\(\s*--[\w-]+\s*,[^()]*(\([^()]*\))?[^()]*\)/g, 'var()')
const COLOR = /#[0-9a-fA-F]{3,8}\b|\b(rgba?|hsla?)\(/
const stripComments = s => s.replace(/\/\*.*?\*\//g, '').replace(/^\s*\/\/.*$/, '')

/** Check one added line. `fileText` is the whole new file (for @media context), or '' when unknown. */
export function checkLine({ file, line, text }, fileText = '') {
  const found = []
  if (EXEMPT.has(file) || !UI.test(file)) return found
  const code = stripComments(text)
  if (!code.trim()) return found
  const css = file.endsWith('.css')
  if (css) {
    const bare = stripFallbacks(code)
    if (COLOR.test(bare)) {
      const shadowOnly = /shadow/i.test(bare) && !/#[0-9a-fA-F]{3,8}\b/.test(bare) && /rgba?\(\s*(0\s*,\s*0\s*,\s*0|255\s*,\s*255\s*,\s*255)\s*[,/)]/.test(bare)
      found.push(shadowOnly
        ? { level: 'warning', rule: 'shadow', file, line, msg: 'black/white rgba() in a shadow: prefer a theme token (--shadow …)' }
        : { level: 'error', rule: 'colour', file, line, msg: 'hard-coded colour: use a theme.css variable (var(--surface), var(--text), var(--ok) …) so light and dark both work' })
    }
    const w = /(?:^|[;{\s])(min-width|width)\s*:\s*(\d+)px/.exec(bare)
    if (w && Number(w[2]) > 320 && !insideMinWidthMedia(fileText, line))
      found.push({ level: 'error', rule: 'width', file, line, msg: `${w[1]}: ${w[2]}px is wider than a 320 px phone: use max-width / % / a @media (min-width) block` })
    const f = /font-size\s*:\s*(\d+(?:\.\d+)?)(px|rem)/.exec(bare)
    if (f && (f[2] === 'px' ? Number(f[1]) : Number(f[1]) * 16) < 12)
      found.push({ level: 'warning', rule: 'font', file, line, msg: `font-size ${f[1]}${f[2]} is below 12 px` })
  } else {
    // TSX: a colour literal in a string (style={{ color: '#fff' }}, fill="#0a0", 'rgb(…)'). Class names and token vars are fine.
    const strings = [...code.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)].map(m => stripFallbacks(m[2]))
    if (strings.some(s => /^#[0-9a-fA-F]{3,8}$|^\s*(rgba?|hsla?)\(|(?:^|[\s:;])#[0-9a-fA-F]{3,8}\b/.test(s)))
      found.push({ level: 'error', rule: 'colour', file, line, msg: 'hard-coded colour in TSX: use a class or var(--token)' })
  }
  return found
}

/** True when line N of a CSS file sits inside an @media block that has a min-width (a desktop-only rule). */
export function insideMinWidthMedia(text, n) {
  if (!text) return false
  const lines = text.split('\n').slice(0, n - 1).join('\n')
  let depth = 0; const stack = []
  for (const m of lines.matchAll(/@media[^{]*\{|\{|\}/g)) {
    if (m[0] === '}') { stack.pop(); depth-- } else { stack.push(m[0].startsWith('@media') && /min-width/.test(m[0])); depth++ }
  }
  return stack.some(Boolean)
}

export function prLineMissing(files, body) {
  const ui = files.some(f => UI.test(f))
  return ui && !/UI_UX_ANDROID_STANDARD/.test(body ?? '')
}

function prBody() {
  if (process.env.PR_BODY != null) return process.env.PR_BODY
  try { return JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).pull_request?.body ?? null } catch { return null }
}

function selfTest() {
  const t = (cond, what) => { if (!cond) { console.error('FAIL ' + what); process.exitCode = 1 } else console.log('ok   ' + what) }
  const css = (text, file = 'web/src/x.css', ft = '') => checkLine({ file, line: 1, text }, ft).map(f => f.rule)
  t(css('.a{color:#fff}').includes('colour'), 'hex colour in CSS is an error')
  t(css('.a{background:rgb(1,2,3)}').includes('colour'), 'rgb() in CSS is an error')
  t(!css('.a{color:var(--text)}').length, 'a token is fine')
  t(!css('.a{border-top:1px solid var(--line, #ddd)}').length, 'a fallback inside var() is fine')
  t(!css('--x:#fff;', 'web/src/theme.css').length, 'theme.css defines the tokens and is exempt')
  t(css('.a{box-shadow:0 1px 2px rgba(0,0,0,.2)}').join() === 'shadow', 'black rgba() in a shadow is a warning only')
  t(css('.a{min-width:400px}').includes('width'), 'min-width 400px breaks 320 px')
  t(!css('.a{max-width:900px}').length, 'max-width is fine')
  t(!css('.a{width:100%}').length, 'percent width is fine')
  t(!checkLine({ file: 'web/src/x.css', line: 2, text: '  .a{width:600px}' }, '@media (min-width:900px){\n  .a{width:600px}\n}').length, 'a wide width inside @media (min-width) is fine')
  t(checkLine({ file: 'web/src/x.css', line: 4, text: '.b{width:600px}' }, '@media (min-width:900px){\n  .a{width:600px}\n}\n.b{width:600px}').length === 1, 'the same width after the @media block closes is an error')
  t(css('.a{font-size:10px}').join() === 'font', 'font-size 10px is a warning')
  t(!css('/* #fff was here */').length, 'comments are ignored')
  const tsx = text => checkLine({ file: 'web/src/A.tsx', line: 1, text }).map(f => f.rule)
  t(tsx(`<b style={{ color: '#fff' }}>`).includes('colour'), 'TSX inline hex is an error')
  t(tsx(`<path fill="#0a0" />`).includes('colour'), 'TSX SVG hex fill is an error')
  t(!tsx(`<a href="#top" className="x">`).length, 'an anchor link #top is not a colour')
  t(!tsx(`<b style={{ color: 'var(--ok)' }}>`).length, 'TSX token is fine')
  t(!tsx(`const id = '#' + n`).length, 'a lone # is not a colour')
  t(prLineMissing(['web/src/A.tsx'], 'no line'), 'a UI PR needs the UI_UX_ANDROID_STANDARD line')
  t(!prLineMissing(['web/src/A.tsx'], 'UI_UX_ANDROID_STANDARD parts that apply here: §02'), 'the line is found')
  t(!prLineMissing(['docs/x.md'], ''), 'a docs PR does not need it')
  const d = addedLines('+++ b/web/src/x.css\n@@ -1,0 +5,2 @@\n+.a{color:#fff}\n+.b{}\n')
  t(d.length === 2 && d[0].line === 5 && d[1].line === 6, 'diff parsing keeps the new line numbers')
}

if (process.argv.includes('--self-test')) { selfTest(); process.exit(process.exitCode ?? 0) }

const base = process.argv[2] ?? process.env.BASE_REF ?? 'origin/main'
const git = args => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 << 20 })
const files = git(['diff', '--name-only', '--diff-filter=AM', `${base}...HEAD`]).split('\n').filter(Boolean)
const diff = git(['diff', '-U0', '--diff-filter=AM', `${base}...HEAD`, '--', 'web/src'])
const texts = new Map()
const found = addedLines(diff).flatMap(l => {
  if (!texts.has(l.file)) texts.set(l.file, existsSync(l.file) ? readFileSync(l.file, 'utf8') : '')
  return checkLine(l, texts.get(l.file))
})
const body = prBody()
if (body != null && prLineMissing(files, body))
  found.push({ level: 'error', rule: 'pr-line', file: null, line: null, msg: 'the PR changes web/src UI: add "UI_UX_ANDROID_STANDARD parts that apply here: …" and what is out of scope (§09)' })

for (const f of found) {
  const where = f.file ? ` file=${f.file},line=${f.line}` : ''
  if (process.env.GITHUB_ACTIONS) console.log(`::${f.level}${where}::[${f.rule}] ${f.msg}`)
  else console.log(`${f.level.toUpperCase().padEnd(7)} ${f.file ? `${f.file}:${f.line}` : '(PR)'} [${f.rule}] ${f.msg}`)
}
const errors = found.filter(f => f.level === 'error'), warnings = found.filter(f => f.level === 'warning')
const uiFiles = files.filter(f => UI.test(f))
const md = [`## ${errors.length ? '❌' : '✅'} UI_UX_ANDROID_STANDARD — ${uiFiles.length} UI file(s) changed`, '',
  `Errors ${errors.length} · warnings ${warnings.length}. Only the lines this PR adds are checked (docs/project-control/UI_UX_ANDROID_STANDARD.md §02, §07, §09, §11).`,
  ...(found.length ? ['', '| Level | Where | Rule | What |', '|---|---|---|---|', ...found.slice(0, 60).map(f => `| ${f.level} | ${f.file ? `\`${f.file}:${f.line}\`` : 'PR description'} | ${f.rule} | ${f.msg} |`)] : []),
].join('\n')
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n')
console.log('\n' + md)
process.exit(errors.length ? 1 : 0)
