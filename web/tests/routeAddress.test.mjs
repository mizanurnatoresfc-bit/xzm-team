// RP-SUPER-02 · Release 01 — address intelligence. Anonymised fixtures only (made-up names, numbers and villages).
import test from 'node:test'
import assert from 'node:assert/strict'

const A = await import('../src/lib/routeAddress.ts')
const nf = s => s.normalize('NFKC')   // the library compares NFKC text (precomposed and decomposed Bangla letters are equal)
const { routePdfAreaMatcher } = await import('../src/lib/routePdfAreas.ts')

const places = [
  { id: 'p1', name: 'Khajura', name_bn: 'খাজুরা' },
  { id: 'p2', name: 'Madnag', name_bn: 'মাদনাগ' },
  { id: 'p3', name: 'Kalibari Bazar', name_bn: 'কালিবাড়ি বাজার' },
]

test('normalises Bangla/English spellings, drops phone numbers, ids and noise words', () => {
  assert.equal(A.normalizeAddress('Vill: Kalibari Bazaar, Mob ০১৭১২৩৪৫৬৭৮, #12345678'), 'kalibari বাজার'.normalize('NFKC'))
  assert.equal(A.normalizeAddress('গ্রাম- খাজুরা, পশ্চিম পারা, পোস্ট: ১২৩'), nf('খাজুরা পশ্চিম পাড়া'))
  assert.equal(A.addressHint('Rahim 01711000000 ' + 'x'.repeat(100)).length <= 60, true)
  assert.doesNotMatch(A.addressHint('Customer 01711-000000 Madnag'), /0171/)
})

test('classifies rows: matched, ambiguous, unknown; hints only for rows that need a human', () => {
  const match = routePdfAreaMatcher(places)
  const rows = A.classifyRows([
    { id: 1, text: 'খাজুরা, 01700000000' },
    { id: 2, text: 'নতুন গ্রাম দক্ষিণপাড়া' },
  ], match)
  assert.deepEqual(rows[0], { id: 1, area: 'p1', state: 'matched' })
  assert.equal(rows[1].state, 'unknown')
  assert.equal(rows[1].area, null)
  assert.ok(rows[1].hint && !/0170/.test(rows[1].hint))
})

test('learns an alias from an approved correction and applies it to every waiting row', () => {
  const book = A.learnAlias({}, 'দক্ষিণপাড়া', 'p2')
  assert.deepEqual(book, { [nf('দক্ষিণপাড়া')]: 'p2' })
  const waiting = [{ id: 5, area: null, state: 'unknown', hint: 'নতুন দক্ষিণপাড়া' }, { id: 6, area: null, state: 'unknown', hint: 'অন্য জায়গা' }]
  const after = A.applyAlias(waiting, book)
  assert.deepEqual(after[0], { id: 5, area: 'p2', state: 'matched' })
  assert.equal(after[1].area, null)
  const match = A.withAliases(routePdfAreaMatcher(places), book)
  assert.deepEqual([...match('vill দক্ষিণপাড়া')], ['p2'])
  assert.deepEqual([...match('খাজুরা')], ['p1'], 'the base matcher still wins when it is sure')
})

test('duplicate PDF: same parcels in any order give the same fingerprint; a different list does not', () => {
  const base = { kind: 'update_list', doc_no: '', doc_date: '2026-11-25', hub_text: 'Demo Hub', rider_code: null }
  const a = A.pdfFingerprint({ ...base, parcel_ids: [3, 1, 2] })
  assert.equal(a, A.pdfFingerprint({ ...base, hub_text: ' demo hub ', parcel_ids: [1, 2, 3] }))
  assert.notEqual(a, A.pdfFingerprint({ ...base, parcel_ids: [1, 2, 4] }))
  assert.notEqual(a, A.pdfFingerprint({ ...base, doc_date: '2026-11-26', parcel_ids: [1, 2, 3] }))
})

test('header total vs unique parcels; old parcels are not new work', () => {
  const ok = A.reconcile({ kind: 'update_list', counts: { declared_parcels: 3, declared_new: 2, declared_old: 1 }, parcel_ids: [1, 2, 3, 3] })
  assert.deepEqual(ok, { unique: 3, declared: 3, declaredNew: 2, declaredOld: 1, ok: true, diff: 0 })
  assert.equal(A.newParcels(ok), 2)
  const bad = A.reconcile({ kind: 'update_list', counts: { declared_parcels: 5 }, parcel_ids: [1, 2, 3] })
  assert.equal(bad.ok, false); assert.equal(bad.diff, -2)
  const split = A.reconcile({ kind: 'update_list', counts: { declared_parcels: 3, declared_new: 1, declared_old: 1 }, parcel_ids: [1, 2, 3] })
  assert.equal(split.ok, false, 'new + old must add up to the grand total')
  const disp = A.reconcile({ kind: 'dispatch', counts: { pieces: 4, declared_pieces: 4 }, parcel_ids: [1, 2, 3] })
  assert.equal(disp.ok, true, 'a dispatch sheet is checked by pieces')
})
