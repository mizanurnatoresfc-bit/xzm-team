// Route Module Release 01 — parcel PDF import on the STAGING website, DEMO Hub, Bangladesh time (Asia/Dhaka).
// Signs in through the real login page: first the Zonal Manager (desktop, then phone), then the Hub Manager (phone).
// Checks, with an ANONYMISED delivery list (made-up parcel ids, public place names from the staging area catalog, a fake phone):
//   declared total / read total / New / Old / unmatched addresses; a header that does not add up is flagged with the difference;
//   Bangla and English addresses; the review queue; an area correction teaches a phrase and every waiting row it explains moves;
//   cancel/confirm/undo and separation of DEMO accounts sharing one browser;
//   the next PDF of the same browser is matched by the learned phrase; everything is still there after a reload;
//   the same PDF under another name is refused as a duplicate; phone width without sideways scroll; no hub of another zone.
// Writes nothing to the database: the import history and learned phrases stay in the test browser (this batch is browser-local).
// Logs and screenshots show only the made-up fixture, never a customer's phone or address.
//
//   cd web && VITE_SUPABASE_URL=https://mbpjvqeizwjjsvnbjerb.supabase.co VITE_SUPABASE_ANON_KEY=<staging key> npx vite build --outDir dist-staging
//   DEMO_PASSWORD=<staging DEMO password> STAGING_KEY=<staging key> PORT=4298 CHROME=/path/chrome node scripts/role-demo/route_pdf_staging_web.mjs
//   REAL_PDF=/path/naldanga.pdf adds the same flow for a real PDF (counts only are logged; no screenshot of its addresses).
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { deliveryListPdf } from '../../web/tests/fixtures/deliveryListPdf.mjs'
import { HUB_CODES, apiLogin, select } from '../release-tests/lib.mjs'

const WEB = new URL('../../web/', import.meta.url).pathname
const DIST = WEB + 'dist-staging'
const STAGING = 'mbpjvqeizwjjsvnbjerb', PRODUCTION = 'ndgnhvbpmtxrpplgsslz'
const bundle = readdirSync(DIST + '/assets').filter(f => f.endsWith('.js')).map(f => readFileSync(`${DIST}/assets/${f}`, 'utf8')).join('')
if (!bundle.includes(STAGING) || bundle.includes(PRODUCTION)) throw new Error('dist-staging is not a staging-only build')
const PASSWORD = process.env.DEMO_PASSWORD
if (!PASSWORD || !process.env.STAGING_KEY) throw new Error('set DEMO_PASSWORD and STAGING_KEY (staging publishable key)')
const { chromium } = createRequire(WEB)('playwright')
const OUT = process.env.OUT || WEB + 'role-demo-out/route-pdf-staging/'
mkdirSync(OUT, { recursive: true })
const PORT = Number(process.env.PORT || 4298), LOCAL = `http://localhost:${PORT}`
// staging auth-login accepts only the staging site's origin: the test browser answers that host from the local staging build
const BASE = 'https://staging.xzmteam.com'
const server = spawn('npx', ['vite', 'preview', '--outDir', DIST, '--port', String(PORT), '--strictPort'], { cwd: WEB, stdio: 'ignore' })
process.on('exit', () => { try { server.kill() } catch { /* gone */ } })
for (let i = 0; i < 40; i++) { try { if ((await fetch(LOCAL)).ok) break } catch { /* not up */ } await new Promise(r => setTimeout(r, 250)) }

let passed = 0, failed = 0
const results = [], facts = {}
const check = (ok, what, got = '') => { ok ? passed++ : failed++; results.push({ ok: !!ok, what, got: ok ? undefined : String(got) }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && got !== '' ? `  [${got}]` : ''}`) }
const step = async (what, fn) => { try { await fn() } catch (e) { check(false, what, String(e.message).split('\n')[0]) } }

const ROLES = { zonal: '2@xzm.com', mgr: '3@xzm.com' }
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
const desktop = { viewport: { width: 1280, height: 900 } }
const proxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy
const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
  ...(proxyUrl ? { proxy: { server: proxyUrl, bypass: 'localhost,127.0.0.1' } } : {}) })
const shot = (page, n) => page.screenshot({ path: `${OUT}${n}.png`, fullPage: true })
const settle = async page => { await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}); await page.waitForTimeout(600) }
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn().catch(() => false)) return true; await new Promise(r => setTimeout(r, 300)) } return false }
const noSideScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
const BN = '০১২৩৪৫৬৭৮৯'
// the app mixes precomposed and decomposed ড়/য়; NFC gives one form (decomposed) for the page text and these patterns alike
const ascii = s => s.normalize('NFC').replace(/[০-৯]/g, d => String(BN.indexOf(d)))

async function newContext(size) {
  const ctx = await browser.newContext({ ...size, locale: 'bn-BD', timezoneId: 'Asia/Dhaka' })
  await ctx.route(/fonts\.(googleapis|gstatic)|openstreetmap\.org|project-osrm\.org/, r => r.abort())
  await ctx.route(u => u.origin === BASE, async r => {
    const u = new URL(r.request().url())
    const res = await fetch(LOCAL + u.pathname + u.search)
    return r.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) })
  })
  return ctx
}
async function login(ctx, role) {
  const page = await ctx.newPage()
  const errors = []; page.on('pageerror', e => errors.push(e.message))
  await page.goto(BASE + '/login'); await settle(page)
  await page.getByLabel(/এমপ্লয়ি আইডি, মোবাইল বা ইমেইল|Employee ID, mobile or email/).fill(ROLES[role])
  await page.getByLabel(/^পাসওয়ার্ড$|^Password$/).fill(PASSWORD)
  await page.getByRole('button', { name: /সাইন ইন|Sign in/ }).click()
  try { await page.waitForURL(/\/app/, { timeout: 20000 }) } catch {
    await page.waitForTimeout(70000); await page.getByRole('button', { name: /সাইন ইন|Sign in/ }).click()
    await page.waitForURL(/\/app/, { timeout: 20000 })
  }
  await settle(page)
  return { page, errors }
}

// ---------- the DEMO hubs and the area catalog (read with the DEMO accounts' own sessions: real RLS) ----------
const zonalApi = await apiLogin('zonal')
const hubRows = (await select(zonalApi, 'hubs', `select=id,code,name&code=in.(${Object.values(HUB_CODES).join(',')})`)).body ?? []
const superApi = await apiLogin('super_admin')
const allDemo = (await select(superApi, 'hubs', `select=id,code,name&code=in.(${Object.values(HUB_CODES).join(',')})`)).body ?? []
const hubOf = code => allDemo.find(h => h.code === code)
const own = hubOf(HUB_CODES.own), sameZone = hubOf(HUB_CODES.sameZone), otherZone = hubOf(HUB_CODES.otherZone)
if (!own) throw new Error('the DEMO Hub could not be read')
check(!hubRows.some(h => h.code === HUB_CODES.otherZone), 'API: the Zonal Manager cannot read the hub of another zone', hubRows.map(h => h.code).join(','))
const placeRows = (await select(zonalApi, 'route_places', 'select=id,name,name_bn,lat,lng,hidden&hidden=is.false&lat=not.is.null&limit=10000')).body ?? []
const norm = s => (s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
// three places whose names are unique in the catalog and not part of another place's name, so one address = one area
const usable = placeRows.filter(p => p.name && p.name_bn && norm(p.name).length >= 5 && norm(p.name_bn).length >= 4 && /^[a-z ]+$/.test(norm(p.name)))
const unique = usable.filter(p => !placeRows.some(q => q.id !== p.id && [q.name, q.name_bn].some(n => norm(n) && (norm(n).includes(norm(p.name)) || norm(n).includes(norm(p.name_bn)) || norm(p.name).includes(norm(n)) || norm(p.name_bn).includes(norm(n))))))
const [P1, P2, P3] = unique
if (!P3) throw new Error(`the staging area catalog has too few unique place names (${placeRows.length} places)`)
console.log(`catalog: ${placeRows.length} places; fixture areas: ${[P1, P2, P3].map(p => p.name).join(', ')}`)

// ---------- the anonymised delivery list: 45 parcels = 30 New + 15 Old ----------
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date())
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
const U1 = 'ঝিলমিল নতুনপাড়া, মোড়ের পাশে', U2 = 'Jhilmil Notunpara Bazar', U3 = 'অজানা গলি শেষ মাথা'
const plan = [[`${P1.name_bn}, দক্ষিণ পাড়া`, 12], [`Vill: ${P2.name}, Mob 01700000000`, 12], [`গ্রাম: ${P3.name_bn}, পোস্ট ১২৩`, 10], [U1, 6], [U2, 3], [U3, 2]]
const fixtureRows = (base) => { let i = 0; return plan.flatMap(([address, k]) => Array.from({ length: k }, () => ({ id: base + i++, address }))) }
const rowsA = fixtureRows(93000001)
const pdfA = deliveryListPdf({ date: today, hub: own.name, rows: rowsA, declared: { new: 30, old: 15, total: 45 } })
// a second day whose header says 46 but lists 45: the difference must be shown, and U1/U2 must match by the learned phrases
const rowsB = fixtureRows(94000001)
const pdfB = deliveryListPdf({ date: addDays(today, -1), hub: own.name, rows: rowsB, declared: { new: 31, old: 15, total: 46 } })
writeFileSync(OUT + 'fixture-delivery-list.pdf', pdfA)
const expect = { declared: 45, read: 45, new: 30, old: 15, unmatched: 11, afterFirst: 5, afterSecond: 2 }

const panelOf = (page, hubName) => page.locator('section.rm-pdf', { has: page.locator(`h2:text-is("${hubName}")`) })
const historyLine = (panel, file) => panel.locator(`li[data-file="${file}"]`)
async function openPdfs(page, hubId) {
  await page.goto(`${BASE}/app/routes/parcel-pdfs${hubId ? `?hub=${hubId}` : ''}`); await settle(page)
  await until(async () => await page.locator('section.rm-pdf').count() > 0)
}
// a Delivery List is a rider's list: it goes in through a rider's picker (the hub's "incoming" picker takes Dispatch sheets only)
const riderInput = panel => panel.locator('label', { hasText: /রাইডারের PDF যোগ করুন|Add rider PDFs/ }).first().locator('input[type=file]')
async function upload(panel, name, buffer) {
  if (!await riderInput(panel).count()) throw new Error('the DEMO Hub has no rider card to take a delivery list')
  const input = riderInput(panel)
  await until(() => input.isEnabled())
  await input.setInputFiles({ name, mimeType: 'application/pdf', buffer })
  await until(async () => !(await panel.innerText()).normalize('NFC').includes('PDF পড়া হচ্ছে'.normalize('NFC')))
  await panel.page().waitForTimeout(400)
}
const numbersOf = async line => {
  if (!await line.count()) return { missing: true }
  const t = ascii(await line.innerText())
  const num = re => Number(t.match(re)?.[1] ?? NaN)
  return { read: num(/পড়া (\d+)|Read (\d+)/), declared: num(/ঘোষিত (\d+)|Declared (\d+)/), new: num(/নতুন (\d+)|New (\d+)/), old: num(/পুরোনো (\d+)|Old (\d+)/),
    unmatched: num(/অমিল ঠিকানা (\d+)|Unmatched (\d+)/), mismatch: /গরমিল|mismatch/.test(t), diff: t.match(/\(([+−-]\d+)\)/)?.[1] ?? null }
}
async function correct(panel, fileName, hintPart, phrase, place, decision = 'accept') {
  await historyLine(panel, fileName).getByRole('button', { name: /এলাকা যাচাই|Review areas/ }).click()
  const card = panel.locator('.rt-card', { has: panel.page().locator('h4', { hasText: fileName }) })
  const parcel = card.locator('label', { hasText: /অমিল পার্সেল আইডি|Unmatched parcel ID/ }).locator('select')
  const option = parcel.locator('option', { hasText: hintPart }).first()
  await parcel.selectOption(await option.getAttribute('value'))
  await card.locator('label', { hasText: /যে নাম শেখানো হবে|Words to learn/ }).locator('input').fill(phrase)
  await card.locator('label', { hasText: /এলাকার নাম লিখুন|Search area name/ }).locator('input').fill(place.name_bn)
  const pick = card.locator('label', { hasText: /এলাকা বাছুন|Pick area/ }).locator('select')
  await until(async () => await pick.locator(`option[value="${place.id}"]`).count() > 0)
  await pick.selectOption(place.id)
  const page = panel.page()
  const click = card.getByRole('button', { name: /এলাকা সেভ করুন|Save area/ })
  let proposed
  const handleDialog = async dialog => {
    proposed = { type: dialog.type(), message: ascii(dialog.message()) }
    if (proposed.type === 'confirm' && decision === 'accept') await dialog.accept()
    else await dialog.dismiss()
  }
  page.once('dialog', handleDialog)
  try { await click.click() } finally { page.off('dialog', handleDialog) }
  await page.waitForTimeout(500)
  return proposed
}
const hubNamesShown = page => page.locator('section.rm-pdf h2').allInnerTexts()

try {
  // ===== 1. Zonal Manager, desktop: import, counts, review, corrections, next PDF, reload, duplicate =====
  const zctx = await newContext(desktop)
  await step('1 zonal desktop', async () => {
    const z = await login(zctx, 'zonal')
    await openPdfs(z.page)
    const names = await hubNamesShown(z.page)
    facts.zonalHubs = names
    check(names.includes(own.name), '1 zonal: the DEMO Hub has a PDF panel', names.join(' | '))
    check(!otherZone || !names.includes(otherZone.name), '1 zonal: no hub of another zone is shown', names.join(' | '))
    await openPdfs(z.page, own.id)
    const panel = panelOf(z.page, own.name)
    check(await panel.count() === 1 && (await hubNamesShown(z.page)).length === 1, '1 zonal: the hub filter shows only the DEMO Hub')
    await upload(panel, 'demo-delivery-list.pdf', pdfA)
    const line = historyLine(panel, 'demo-delivery-list.pdf')
    check(await line.count() === 1, '1 zonal: the delivery list is in the upload history', (await panel.locator('[role=alert]').allInnerTexts()).join(' | '))
    const a = await numbersOf(line); facts.fixtureImport = a
    check(a.declared === expect.declared && a.read === expect.read, `1 zonal: declared ${a.declared} = read ${a.read} (45 parcels, the row repeated across a page break counted once)`)
    check(a.new === expect.new && a.old === expect.old, `1 zonal: New ${a.new} + Old ${a.old} as the header says`)
    check(!a.mismatch, '1 zonal: a header that adds up is not flagged')
    check(a.unmatched === expect.unmatched, `1 zonal: Bangla and English addresses matched, ${a.unmatched} unmatched go to review (expected 11)`, JSON.stringify(a))
    await shot(z.page, '1-zonal-desktop-imported')
    // review queue: the hints carry no phone number
    await line.getByRole('button', { name: /এলাকা যাচাই|Review areas/ }).click()
    const card = panel.locator('.rt-card', { has: z.page.locator('h4', { hasText: 'demo-delivery-list.pdf' }) })
    const opts = await card.locator('label', { hasText: /অমিল পার্সেল আইডি|Unmatched parcel ID/ }).locator('option').allInnerTexts()
    check(opts.length - 1 === expect.unmatched, `1 zonal: the review queue lists the ${opts.length - 1} unmatched parcels`)
    check(!opts.some(o => /01\d{9}/.test(ascii(o))), '1 zonal: no phone number in the review queue')
    // Cancel must not learn the phrase, confirm moves six rows, and Undo restores the review queue.
    const cancelled = await correct(panel, 'demo-delivery-list.pdf', 'ঝিলমিল', 'ঝিলমিল নতুনপাড়া', P3, 'dismiss')
    check(cancelled?.type === 'confirm' && /(?:সম্ভাব্য মিল|Potential matches:) 6/.test(cancelled.message),
      '1 zonal: confirmation reports six affected rows', cancelled?.message)
    const undo = panel.getByRole('button', { name: /শেষ সংশোধন ফেরান|Undo last correction/ })
    check((await numbersOf(line)).unmatched === expect.unmatched && await undo.count() === 0,
      '1 zonal: cancel leaves all 11 rows unmatched and offers no undo')
    await correct(panel, 'demo-delivery-list.pdf', 'ঝিলমিল', 'ঝিলমিল নতুনপাড়া', P3)
    check((await numbersOf(line)).unmatched === expect.afterFirst, '1 zonal: confirmation leaves five unmatched')
    await shot(z.page, '1-zonal-correction-confirmed')
    await undo.click()
    check((await numbersOf(line)).unmatched === expect.unmatched && await undo.count() === 0,
      '1 zonal: undo restores all 11 rows and clears the undo button')
    await shot(z.page, '1-zonal-correction-undone')
    await correct(panel, 'demo-delivery-list.pdf', 'ঝিলমিল', 'ঝিলমিল নতুনপাড়া', P3)
    const b = await numbersOf(line)
    check(b.unmatched === expect.afterFirst, `1 zonal: after a Bangla correction ${b.unmatched} unmatched remain (6 rows moved at once, expected 5)`)
    // correction 2: the English spelling of the same village
    await correct(panel, 'demo-delivery-list.pdf', 'jhilmil', 'Jhilmil Notunpara', P3)
    const c = await numbersOf(line); facts.afterCorrections = c.unmatched
    check(c.unmatched === expect.afterSecond, `1 zonal: after the English correction ${c.unmatched} unmatched remain (expected 2, an unknown lane)`)
    await shot(z.page, '1-zonal-desktop-corrected')
    // the next PDF in the same browser: the learned phrases match at import; the header that says 46 for 45 is flagged
    await upload(panel, 'demo-delivery-list-day2.pdf', pdfB)
    const d = await numbersOf(historyLine(panel, 'demo-delivery-list-day2.pdf')); facts.secondImport = d
    check(d.unmatched === expect.afterSecond, `1 zonal: a new PDF in the same browser gets the corrected area at import (${d.unmatched} unmatched, expected 2)`)
    check(d.mismatch && d.declared === 46 && d.read === 45 && d.diff !== null, `1 zonal: declared 46 vs read 45 is flagged with the difference (${d.diff})`, JSON.stringify(d))
    // reload: history, corrections and learned phrases stay
    await z.page.reload(); await settle(z.page)
    await until(async () => await historyLine(panelOf(z.page, own.name), 'demo-delivery-list.pdf').count() > 0)
    const e = await numbersOf(historyLine(panelOf(z.page, own.name), 'demo-delivery-list.pdf'))
    check(e.unmatched === expect.afterSecond && e.read === 45, `1 zonal: after a reload the corrected areas stay (${e.unmatched} unmatched)`)
    // the same PDF under another name
    const before = await panelOf(z.page, own.name).locator('.rm-pdf-history li').count()
    await upload(panelOf(z.page, own.name), 'renamed-copy (1).pdf', pdfA)
    const alerts = (await panelOf(z.page, own.name).locator('[role=alert]').allInnerTexts()).join(' | ')
    check(/আগেই আপলোড|already uploaded/.test(alerts), '1 zonal: the same PDF under another name is refused as a duplicate', alerts)
    check(await panelOf(z.page, own.name).locator('.rm-pdf-history li').count() === before, '1 zonal: the duplicate adds nothing to the history')
    check(!z.errors.length, '1 zonal: no page error', z.errors.join(' | '))
    await shot(z.page, '1-zonal-desktop-duplicate')
    await z.page.close()
  })

  // ===== 2. Zonal Manager, phone: same browser storage, upload / result / correction usable at 390 px =====
  await step('2 zonal phone', async () => {
    const state = await zctx.storageState(); await zctx.close()
    const pctx = await newContext({ ...phone, storageState: state })
    pctx.setDefaultTimeout(20000)
    const page = await pctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message))
    await openPdfs(page, own.id)
    const panel = panelOf(page, own.name)
    check(await until(async () => await historyLine(panel, 'demo-delivery-list.pdf').count() > 0), '2 zonal phone: the history of this browser is there')
    check(await noSideScroll(page), '2 zonal phone: the PDF page does not scroll sideways at 390 px')
    check(await riderInput(panel).isEnabled(), '2 zonal phone: the rider PDF picker can be used')
    await historyLine(panel, 'demo-delivery-list.pdf').getByRole('button', { name: /এলাকা যাচাই|Review areas/ }).click()
    const save = panel.getByRole('button', { name: /এলাকা সেভ করুন|Save area/ })
    const box = await save.boundingBox()
    check(box && box.x >= 0 && box.x + box.width <= 391 && box.height >= 28, '2 zonal phone: the correction form fits the screen', JSON.stringify(box))
    check(await noSideScroll(page), '2 zonal phone: the review form does not scroll sideways')
    check(!errors.length, '2 zonal phone: no page error', errors.join(' | '))
    await shot(page, '2-zonal-phone-review')
    await pctx.close()
  })

  // ===== 3. Hub Manager, phone, a fresh browser: own hub only, import, correction, duplicate =====
  await step('3 hub manager phone', async () => {
    const mctx = await newContext(phone); mctx.setDefaultTimeout(20000)
    const m = await login(mctx, 'mgr')
    await openPdfs(m.page)
    const url = m.page.url()
    const names = await hubNamesShown(m.page); facts.managerHubs = names
    if (!names.length) {
      check(false, '3 hub manager: the Hub & rider PDF page opens (needs ops.route_setting.view on the Hub Manager role)', `no PDF panel (url ${url.replace(BASE, '')}): ${(await m.page.locator('main').innerText().catch(() => '')).slice(0, 160)}`)
      await shot(m.page, '3-manager-phone-no-access'); return
    }
    check(names.length === 1 && names[0] === own.name, '3 hub manager: only the own DEMO Hub is shown', names.join(' | '))
    check(!sameZone || !names.includes(sameZone.name), '3 hub manager: the other hub of the zone is not shown')
    const panel = panelOf(m.page, own.name)
    await upload(panel, 'mgr-delivery-list.pdf', pdfA)
    const line = historyLine(panel, 'mgr-delivery-list.pdf')
    const a = await numbersOf(line); facts.managerImport = a
    check(a.declared === 45 && a.read === 45 && a.new === 30 && a.old === 15, `3 hub manager: declared ${a.declared} · read ${a.read} · New ${a.new} · Old ${a.old}`, JSON.stringify(a))
    check(a.unmatched === expect.unmatched, `3 hub manager: a fresh browser has no learned phrase: ${a.unmatched} unmatched (expected 11)`)
    await correct(panel, 'mgr-delivery-list.pdf', 'ঝিলমিল', 'ঝিলমিল নতুনপাড়া', P3)
    const b = await numbersOf(line)
    check(b.unmatched === expect.afterFirst, `3 hub manager: the correction moves every waiting row with the phrase (${b.unmatched} remain)`)
    await m.page.reload(); await settle(m.page)
    await until(async () => await historyLine(panelOf(m.page, own.name), 'mgr-delivery-list.pdf').count() > 0)
    check((await numbersOf(historyLine(panelOf(m.page, own.name), 'mgr-delivery-list.pdf'))).unmatched === expect.afterFirst, '3 hub manager: the correction stays after a reload')
    await upload(panelOf(m.page, own.name), 'whatsapp-forward.pdf', pdfA)
    check(/আগেই আপলোড|already uploaded/.test((await panelOf(m.page, own.name).locator('[role=alert]').allInnerTexts()).join(' ')), '3 hub manager: the renamed copy is refused as a duplicate')
    check(await noSideScroll(m.page), '3 hub manager: no sideways scroll at 390 px')
    check(!m.errors.length, '3 hub manager: no page error', m.errors.join(' | '))
    await shot(m.page, '3-manager-phone')
    // Replace only the test browser's session without globally signing out the shared DEMO account.
    // The first account's PDF and alias data are deliberately left in the same browser storage.
    const retained = await m.page.evaluate(authKey => {
      const aliases = Object.keys(localStorage).filter(key => key.startsWith('xzm.route-aliases.v2:'))
      localStorage.removeItem(authKey)
      return aliases.length
    }, `sb-${STAGING}-auth-token`)
    check(retained > 0, '3 shared browser: the first account’s learned data is still present')
    await m.page.close()
    const next = await login(mctx, 'zonal')
    await openPdfs(next.page, own.id)
    const sameBrowser = panelOf(next.page, own.name)
    check(await historyLine(sameBrowser, 'mgr-delivery-list.pdf').count() === 0,
      '3 shared browser: the second account does not see the first account’s PDF history')
    await upload(sameBrowser, 'zonal-after-switch.pdf', pdfA)
    const switched = await numbersOf(historyLine(sameBrowser, 'zonal-after-switch.pdf'))
    facts.sharedBrowserSecondAccount = switched.unmatched
    check(switched.unmatched === expect.unmatched,
      '3 shared browser: the second account sees all 11 unmatched, with no alias from the first account', switched.unmatched)
    await shot(next.page, '3-same-browser-second-account')
    await mctx.close()
  })

  // ===== 4. optional: the real PDF, counts only (no screenshot, no address in the log) =====
  if (process.env.REAL_PDF && existsSync(process.env.REAL_PDF)) await step('4 real PDF', async () => {
    const rctx = await newContext(desktop); const r = await login(rctx, 'zonal')
    await openPdfs(r.page, own.id)
    const panel = panelOf(r.page, own.name)
    await upload(panel, 'real.pdf', readFileSync(process.env.REAL_PDF))
    const alerts = (await panel.locator('[role=alert]').allInnerTexts()).join(' | ')
    const line = historyLine(panel, 'real.pdf')
    facts.realPdf = await line.count() ? await numbersOf(line) : { refused: alerts.replace(/\d{6,}/g, '…') }
    console.log('real PDF:', JSON.stringify(facts.realPdf))
    await rctx.close()
  })
} finally {
  await browser.close()
  writeFileSync(OUT + 'report.json', JSON.stringify({ at: new Date().toISOString(), today, staging: STAGING, hub: own?.code, passed, failed, facts, results }, null, 2))
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
