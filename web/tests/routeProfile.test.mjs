// RP-SUPER-03 R01 — Digital Route Profile maths, on anonymised fixtures (made-up parcel ids and area ids).
import test from 'node:test'
import assert from 'node:assert/strict'
const P = await import('../src/lib/routeProfile.ts')

const day = (n) => new Date(Date.parse('2026-12-01T00:00:00Z') - n * 864e5).toISOString().slice(0, 10)
let pid = 1
const file = (d, areas, check) => ({ id: 'f' + d + Math.random(), name: 'x.pdf', day: day(d), rider: '', rows: areas.map(a => ({ id: pid++, area: a })), check })

test('each parcel counts once per day across PDFs; unknown area kept apart, never guessed', () => {
  const a = file(0, ['A', 'A', null])
  const b = { ...a, id: 'copy', rows: a.rows.map(r => ({ ...r, area: r.area ?? 'B' })) }   // the same parcels in a second PDF, unknown now known
  const da = P.dayAreas([a, b])
  assert.deepEqual([...da.get(day(0))], [['A', 2], ['B', 1]])
})

test('7/30/90 history, trend, forecast and heat; too little data gives null', () => {
  const files = []
  for (let d = 0; d < 28; d++) files.push(file(d, Array(d < 7 ? 10 : 5).fill('A')))
  files.push(file(0, ['C']))
  const s = P.areaStats(P.dayAreas(files), day(0))
  const A = s.find(x => x.area === 'A'), C = s.find(x => x.area === 'C')
  assert.equal(A.d7, 70); assert.equal(A.d30, 70 + 21 * 5); assert.equal(A.trend, 'up')
  assert.ok(A.forecast >= 5 && A.forecast <= 10)
  assert.equal(A.heat, 4)
  assert.equal(C.forecast, null, 'one day of data: no forecast'); assert.equal(C.trend, null)
})

test('old pressure from PDF headers; route load; riders needed only with a verified capacity', () => {
  const files = [file(0, ['A'], { declared: 59, declaredNew: 35, declaredOld: 24 }), file(1, ['A'], { declared: 41, declaredNew: 41, declaredOld: 0 })]
  assert.equal(P.oldPressure(files, day(0)), 24)
  assert.equal(P.oldPressure([file(0, ['A'])], day(0)), null)
  const stats = P.areaStats(P.dayAreas(Array.from({ length: 5 }, (_, d) => file(d, ['A', 'A', 'B']))), day(0))
  const [r] = P.routeLoads([{ id: 'r1', stops: [{ place_id: 'A' }, { place_id: 'B' }, { place_id: null }], road_minutes: null }], stats)
  assert.equal(r.areas, 2); assert.equal(r.d7, 15); assert.equal(r.minutes, null, 'no recorded road time: none invented')
  assert.equal(P.ridersNeeded(59, 25), 3)
  assert.equal(P.ridersNeeded(59, null), null)
})

test('OCR fallback: scanned text of a 35 + 24 = 59 list (Bangla digits too) gives the ids and totals, marked for checking', async () => {
  const { parseOcrText } = await import('../src/lib/planPdfOcr.ts')
  const lines = ['Delivery List Information', 'Date: November 30, 2026 Hub: Demo Hub Assigned By: Demo',
    'Total Parcels ( New ): ৩৫ Total Parcels ( Old from other lists ): 24 Grand Total: 59']
  for (let i = 0; i < 59; i++) lines.push(`#${90000001 + i} Merchant ${i} ${i % 2 ? 'খাজুরা' : 'Madnag'}`)
  lines.push('#90000001 Merchant 0 Madnag')   // a page break repeat
  const rows = []
  const p = parseOcrText(lines.join('\n'), rows)
  assert.equal(p.parcel_ids.length, 59); assert.equal(rows.length, 59)
  assert.deepEqual([p.counts.declared_parcels, p.counts.declared_new, p.counts.declared_old], [59, 35, 24])
  assert.equal(p.doc_date, '2026-11-30'); assert.equal(p.hub_text, 'Demo Hub')
  assert.deepEqual(p.warnings, ['ocr'])
  assert.throws(() => parseOcrText('no parcels here', []))
})
