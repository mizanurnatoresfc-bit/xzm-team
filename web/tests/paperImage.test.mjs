// EM-358 Phase 2 — card / photo picture checks (src/lib/paperImage.ts), OCR plausibility (src/lib/nidCheck.ts) and the rule that OCR never
// overwrites a box a person corrected (applyOcr). Synthetic pictures only: no real card or face is used. Run:  npm run test:newid
import test from 'node:test'
import assert from 'node:assert/strict'
import { cardBox, measure, nextQuality, passportRect, PASSPORT, qualityIssues, stretch, toGray } from '../src/lib/paperImage.ts'
import { ocrWarnings } from '../src/lib/nidCheck.ts'
import { applyOcr, blankForm } from '../src/lib/newId.ts'

/** A grey picture from a function of (x, y). */
const pic = (w, h, f) => { const px = new Uint8ClampedArray(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px[y * w + x] = f(x, y); return { w, h, px } }
/** Box blur, radius r, applied n times (a soft, out-of-focus picture). */
const blur = (g, r = 3, n = 3) => {
  let cur = g
  for (let k = 0; k < n; k++) {
    const out = new Uint8ClampedArray(cur.px.length)
    for (let y = 0; y < cur.h; y++) for (let x = 0; x < cur.w; x++) {
      let s = 0, c = 0
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < cur.w && yy < cur.h) { s += cur.px[yy * cur.w + xx]; c++ } }
      out[y * cur.w + x] = s / c
    }
    cur = { ...cur, px: out }
  }
  return cur
}
/** A light card with dark "text" lines on a darker table: card at (x0, y0) size cw × ch. */
const cardOnTable = (w, h, x0, y0, cw, ch) => pic(w, h, (x, y) => {
  const inCard = x >= x0 && x < x0 + cw && y >= y0 && y < y0 + ch
  if (!inCard) return 70
  const lx = x - x0, ly = y - y0
  const text = ly > ch * 0.15 && ly < ch * 0.9 && lx > cw * 0.06 && lx < cw * 0.94 && Math.floor(ly / 7) % 2 === 0 && Math.floor(lx / 4) % 3 !== 0
  return text ? 30 : 225
})

test('toGray uses BT.601 luminance', () => {
  const g = toGray(new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]), 4, 1)
  assert.deepEqual([...g.px], [76, 150, 29, 255])
})

test('a sharp card passes; the same card out of focus is called blurry', () => {
  const sharp = cardOnTable(800, 520, 20, 20, 760, 480)
  const q = measure(sharp)
  assert.deepEqual(qualityIssues(q, 'card', { width: 1600, height: 1040 }), [], JSON.stringify(q))
  const soft = measure(blur(sharp))
  assert.ok(soft.sharpness < q.sharpness / 10, 'blur lowers the Laplacian variance a lot')
  assert.ok(qualityIssues(soft, 'card', { width: 1600, height: 1040 }).includes('blurry'))
})

test('dark, over-bright, glare, flat and small pictures are each named', () => {
  const big = { width: 1600, height: 1000 }
  assert.ok(qualityIssues(measure(pic(200, 120, (x, y) => ((x + y) % 9 ? 20 : 60))), 'card', big).includes('dark'))
  assert.ok(qualityIssues(measure(pic(200, 120, (x, y) => ((x + y) % 9 ? 240 : 200))), 'card', big).includes('bright'))
  const glare = measure(pic(400, 260, (x, y) => (x < 120 ? 255 : (Math.floor(x / 4) + Math.floor(y / 4)) % 2 ? 40 : 200)))
  assert.ok(qualityIssues(glare, 'card', big).includes('glare'), JSON.stringify(glare))
  assert.ok(qualityIssues(measure(pic(200, 120, () => 128)), 'card', big).includes('low_contrast'))
  assert.ok(qualityIssues(measure(cardOnTable(400, 260, 0, 0, 400, 260)), 'card', { width: 400, height: 260 }).includes('small'))
  assert.ok(!qualityIssues(measure(cardOnTable(400, 260, 0, 0, 400, 260)), 'photo', { width: 400, height: 520 }).includes('small'), 'a photo may be smaller than a card')
  // a dark picture is not also called blurry: one clear reason
  assert.deepEqual(qualityIssues(measure(pic(200, 120, () => 10)), 'card', big).filter(x => x === 'blurry'), [])
})

test('cardBox finds a card lying flat, cuts with a small margin, and says when it stands up', () => {
  const g = cardOnTable(800, 600, 120, 110, 560, 353)
  const b = cardBox(g)
  assert.ok(b, 'found')
  assert.equal(b.turned, false)
  assert.ok(b.x >= 85 && b.x <= 120 && b.y >= 80 && b.y <= 110, JSON.stringify(b))
  assert.ok(b.x + b.w >= 680 && b.x + b.w <= 715 && b.y + b.h >= 463 && b.y + b.h <= 495, JSON.stringify(b))
  // the same card photographed standing up
  const up = cardOnTable(600, 800, 110, 120, 353, 560)
  assert.equal(cardBox(up)?.turned, true)
})

test('cardBox cuts nothing on a guess', () => {
  assert.equal(cardBox(pic(400, 300, () => 120)), null, 'a blank picture')
  assert.equal(cardBox(cardOnTable(800, 600, 380, 280, 40, 30)), null, 'a card far away (too small a share)')
  assert.equal(cardBox(cardOnTable(800, 600, 100, 100, 400, 400)), null, 'a square thing is not a card')
})

test('passportRect: 7 : 9, inside the picture, around the face when one is found', () => {
  for (const [w, h] of [[1200, 1600], [1600, 1200], [300, 300], [3000, 900]]) {
    const r = passportRect(w, h)
    assert.ok(Math.abs(r.w / r.h - PASSPORT.ratio) < 0.01, `${w}x${h} ratio`)
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h, `${w}x${h} inside: ${JSON.stringify(r)}`)
  }
  const face = { x: 500, y: 300, w: 200, h: 260 }
  const r = passportRect(1200, 1600, face)
  assert.ok(r.x < face.x && r.x + r.w > face.x + face.w && r.y < face.y && r.y + r.h > face.y + face.h, 'the whole face is in the crop')
  assert.ok(face.h / r.h > 0.4 && face.h / r.h < 0.6, 'the face is about half the height')
  const edge = passportRect(1200, 1600, { x: 1100, y: 10, w: 90, h: 120 })
  assert.ok(edge.x + edge.w <= 1200 && edge.y >= 0, 'a face at the edge still gives a crop inside the picture')
  assert.equal(PASSPORT.w / PASSPORT.h, PASSPORT.ratio)
})

test('stretch widens faint text without touching an empty picture', () => {
  const faint = pic(100, 10, x => 110 + (x % 10) * 3)
  const s = stretch(faint)
  assert.ok(Math.max(...s.px) - Math.min(...s.px) > 200)
  assert.notEqual(s.px, faint.px, 'a new picture')
  assert.deepEqual([...stretch(pic(10, 10, () => 128)).px].every(v => v === 128), true)
})

test('nextQuality steps down to the size limit and never below 0.5', () => {
  assert.equal(nextQuality(0.88, 100_000, 150_000), null)
  assert.equal(nextQuality(0.88, 400_000, 150_000), 0.73)
  assert.equal(nextQuality(0.88, 160_000, 150_000), 0.81)
  assert.equal(nextQuality(0.55, 900_000, 150_000), 0.5)
  assert.equal(nextQuality(0.5, 900_000, 150_000), null)
})

test('ocrWarnings: wrong-looking readings are named, a good one is quiet', () => {
  const today = '2026-12-11'
  assert.deepEqual(ocrWarnings({ nid_number: { value: '19951234567890123' }, date_of_birth: { value: '1995-03-02' } }, { today, confidence: 80 }), [])
  assert.deepEqual(ocrWarnings({ nid_number: { value: '19961234567890123' }, date_of_birth: { value: '1995-03-02' } }, { today }), ['nid_dob_mismatch'])
  assert.deepEqual(ocrWarnings({ nid_number: { value: '1234567890' }, date_of_birth: { value: '2010-01-01' } }, { today }), ['age_low'])
  assert.deepEqual(ocrWarnings({ nid_number: { value: '1234567890' }, date_of_birth: { value: '1930-01-01' } }, { today }), ['age_high'])
  assert.deepEqual(ocrWarnings({}, { today, confidence: 40 }), ['no_number', 'low_confidence'])
  assert.deepEqual(ocrWarnings({}, { today, side: 'back' }), [], 'the back of a card has no number: not a warning')
  assert.deepEqual(ocrWarnings({ nid_number: { value: '1234567890' }, date_of_birth: { value: '2008-12-11' } }, { today }), [], 'exactly 18 today is fine')
})

test('a box the person corrected is never overwritten by a later card reading', () => {
  let f = { ...blankForm('2026-12-11') }
  // 1. the front is read: three boxes filled
  let r = applyOcr(f, { full_name: { value: 'Md Rahim' }, nid_number: { value: '1234567890' }, date_of_birth: { value: '1995-03-02' } }, new Set())
  f = r.form; let auto = r.filled
  // 2. the person corrects the name (typed(): the box leaves the OCR set) and ticks "checked"
  f = { ...f, full_name: 'Md. Rahim Uddin', verified: true }; auto = new Set([...auto].filter(k => k !== 'full_name'))
  // 3. the back (or a retake of the front) is read with a different name and number
  r = applyOcr(f, { full_name: { value: 'Md Rahirn' }, nid_number: { value: '1234567899' }, permanent_address: { value: 'Village, Upazila' } }, auto)
  assert.equal(r.form.full_name, 'Md. Rahim Uddin', 'the corrected name stays')
  assert.equal(r.form.nid_number, '1234567899', 'a box OCR filled itself may be refreshed')
  assert.equal(r.form.verified, false, 'and then "checked" must be ticked again')
  assert.ok(!r.filled.has('full_name'))
  // a box resumed from the server (typed earlier, OCR set empty after a reload) is not touched either
  const resumed = applyOcr({ ...blankForm('2026-12-11'), nid_number: '5555555555', verified: true }, { nid_number: { value: '1234567890' } }, new Set())
  assert.equal(resumed.form.nid_number, '5555555555'); assert.equal(resumed.form.verified, true)
})
