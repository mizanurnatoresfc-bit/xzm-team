import test from 'node:test'
import assert from 'node:assert/strict'
import {
  roundRole, roundLabel, roundNames, slotName, cumulativeDelta, cumulativeText, reportPayload, roundState, canEditRound,
  forecastView, noForecastText, ledgerCheck, rankBonusApplies, liveTiles, listTitles, canDecideDuty, dutyOpenForWork, dutyPayload,
  dutySubmitProblem, parseOffsets, dutyStatusNames, importanceNames, impactNames, recurrenceNames, weekdayNames, basicSourceNames,
} from '../src/lib/dataEntryPart2.ts'
import { reportReviewBlock } from '../src/lib/dataEntryOps.ts'

const pts = (...kinds) => kinds.map((kind, i) => ({ slot: i + 1, minute: i * 60, at: '2026-12-01T12:00:00Z', kind: kind === 'x' ? 'extra' : 'scheduled', final: kind === 'f' }))

test('timeline names: opening, progress, closing and extra rounds, any count', () => {
  const three = pts('s', 's', 'f')
  assert.equal(roundRole(three[0], 0, three), 'opening')
  assert.equal(roundRole(three[1], 1, three), 'progress')
  assert.equal(roundRole(three[2], 2, three), 'final')
  const five = [...pts('s', 's', 'x', 's', 'f')]
  assert.deepEqual(five.map((p, i) => roundRole(p, i, five)), ['opening', 'progress', 'extra', 'progress', 'final'])
  const one = pts('f')
  assert.equal(roundRole(one[0], 0, one), 'final')                     // a single report is the closing report
  assert.deepEqual(roundLabel(three[0], 0, three), roundNames.opening)
  // an older database sends no kind / final: first opening, last closing
  const old = [{ slot: 1, minute: 0, at: 'x' }, { slot: 2, minute: 90, at: 'x' }, { slot: 3, minute: 180, at: 'x' }]
  assert.deepEqual(old.map((p, i) => roundRole(p, i, old)), ['opening', 'progress', 'final'])
  assert.deepEqual(slotName(7), ['রিপোর্ট 7', 'Report 7'])
})

test('reports are cumulative: 100 → 150 → 200 shows what each round added', () => {
  assert.equal(cumulativeDelta(100, 150), 50)
  assert.equal(cumulativeDelta(null, 100), 100)
  assert.equal(cumulativeText(100, 150), '100 → 150 (+50)')
  assert.equal(cumulativeText(150, 200), '150 → 200 (+50)')
  assert.equal(cumulativeText(null, 100), '100 (+100)')
  assert.equal(cumulativeText(150, 120), '150 → 120 (-30)')           // a lower figure is shown as wrong, not as a gain
  assert.equal(cumulativeText(null, null), '')
  assert.equal(cumulativeText(100, 150, n => `<${n}>`), '<100> → <150> (+<50>)')
})

test('report form: entries needed, merchants needed only in a Smart hub, minutes and note optional', () => {
  const ok = reportPayload(2, { attempted: '150', merchants: '12' }, { smart: true, previous: { attempted: 100, merchants: 10 } })
  assert.deepEqual(ok, { ok: true, values: { slot: 2, attempted: 150, merchants: 12, entry_minutes: null, note: '' } })
  assert.equal(reportPayload(1, { attempted: '' }, { smart: true }).error, 'entries')
  assert.equal(reportPayload(1, { attempted: '10' }, { smart: true }).error, 'merchants')
  assert.equal(reportPayload(1, { attempted: '10' }, { smart: false }).ok, true)              // old hub: merchants optional
  assert.equal(reportPayload(1, { attempted: '10', merchants: '11' }, { smart: false }).error, 'merchants')
  assert.equal(reportPayload(1, { attempted: '10', merchants: '2', minutes: '721' }, { smart: true }).error, 'minutes')
  assert.equal(reportPayload(1, { attempted: '10', merchants: '2', minutes: '' }, { smart: true }).ok, true)   // minutes never mandatory
  assert.equal(reportPayload(2, { attempted: '90', merchants: '12' }, { smart: true, previous: { attempted: 100 } }).error, 'cumulative_entries')
  assert.equal(reportPayload(2, { attempted: '120', merchants: '5' }, { smart: true, previous: { attempted: 100, merchants: 10 } }).error, 'cumulative_merchants')
  assert.equal(reportPayload(3, { attempted: '200', merchants: '20', note: '  ok ' }, { smart: true }).values.note, 'ok')
  assert.equal(reportPayload(3, { attempted: '1.5', merchants: '1' }, { smart: true }).error, 'entries')
})

test('a round card: open, submitted, returned (open again), verified (final)', () => {
  assert.equal(roundState(null), 'open')
  assert.equal(roundState({ reviewed_at: null, returned_at: null }), 'submitted')
  assert.equal(roundState({ reviewed_at: null, returned_at: '2026-12-01T10:00:00Z' }), 'returned')
  assert.equal(roundState({ reviewed_at: '2026-12-01T10:00:00Z', returned_at: null }), 'verified')
  assert.equal(canEditRound('verified'), false)
  for (const s of ['open', 'submitted', 'returned']) assert.equal(canEditRound(s), true)
})

test('an unknown forecast is never shown as zero', () => {
  const none = forecastView({ parcels: null, source: 'none', reason: 'no_data' })
  assert.equal(none.known, false); assert.equal(none.value, null); assert.deepEqual(none.text, noForecastText); assert.equal(none.needsFirstEstimate, true)
  assert.equal(forecastView(null).known, false)
  assert.match(forecastView({ parcels: null, reason: 'insufficient_history' }).text[0], /পর্যাপ্ত/)
  const zero = forecastView({ parcels: 0, source: 'manager_override' })       // a real zero set by the manager is a real zero
  assert.equal(zero.known, true); assert.equal(zero.value, 0)
  assert.equal(forecastView({ parcels: 580, source: 'verified_average' }).source[1], 'Average of the last 7 verified days')
  assert.equal(forecastView({ parcels: 580, source: 'first_estimate' }).needsFirstEstimate, false)
})

test('allocation identity: allocated + unassigned = real total; nobody loses verified work', () => {
  assert.deepEqual(ledgerCheck(300, { allocated: 250, unassigned: 50 }).ok, true)
  assert.equal(ledgerCheck(300, { allocated: 250, unassigned: 40 }).ok, false)
  assert.equal(ledgerCheck(300, { allocated: 250, unassigned: 40 }).reason, 'identity')
  assert.equal(ledgerCheck(300, { allocated: 320, unassigned: -20 }).reason, 'over_allocated')
  assert.equal(ledgerCheck(null, { allocated: 0, unassigned: null }).ok, true)             // no real total yet: nothing to check
  assert.equal(ledgerCheck(100, { allocated: 100, unassigned: 0 }, [{ entitled: 40, completed: 60, excess: 0 }]).reason, 'lost_work')
  assert.equal(ledgerCheck(100, { allocated: 100, unassigned: 0 }, [{ entitled: 40, completed: 60, excess: 20 }]).ok, true)   // frozen excess is accounted
})

test('Basic Target benefit is counted once', () => {
  assert.equal(rankBonusApplies('default'), true)
  assert.equal(rankBonusApplies(null), true)
  assert.equal(rankBonusApplies('level'), false)
  assert.equal(rankBonusApplies('person'), false)
  for (const k of ['person', 'level', 'default']) assert.equal(basicSourceNames[k].length, 2)
})

test('Smart Live Control: every number has a list behind it', () => {
  const t = { forecast: 500, actual: 520, allocated: 500, completed: 200, remaining: 300, unassigned: 20, excess: 0, workers: 5, present: 4, not_present: 1,
    duties_total: 6, duties_done: 3, duties_submitted: 1, duties_pending: 2, duties_overdue: 1, mismatches: 2, reported: 3, not_reported: 1 }
  const tiles = liveTiles(t)
  assert.equal(tiles.length, 13)
  for (const tile of tiles) { assert.ok(listTitles[tile.key], tile.key); assert.equal(tile.label.length, 2) }
  const by = Object.fromEntries(tiles.map(x => [x.label[1], x]))
  assert.equal(by['Duties pending'].value, 3)                                               // not done yet = open + returned + waiting for a verifier
  assert.equal(by['Unassigned work'].tone, 'warn')
  assert.equal(by['Allocation mismatches'].tone, 'bad')
  assert.equal(by['Present workers'].value, 4)
  const calm = liveTiles({ ...t, unassigned: 0, mismatches: 0, duties_overdue: 0, not_reported: 0 })
  assert.equal(calm.filter(x => x.tone === 'bad' || x.tone === 'warn').length, 0)
  assert.equal(liveTiles({ ...t, forecast: null, actual: null, unassigned: null })[0].value, null)   // unknown stays unknown (shown as —)
})

test('duty buttons: decide only when the server allows it and the duty waits', () => {
  assert.equal(canDecideDuty({ status: 'submitted', can_decide: true }), true)
  assert.equal(canDecideDuty({ status: 'submitted', can_decide: false }), false)             // own duty, or a leader's duty for a Head
  assert.equal(canDecideDuty({ status: 'open', can_decide: true }), false)
  assert.equal(canDecideDuty({ status: 'verified', can_decide: true }), false)
  assert.equal(dutyOpenForWork('returned'), true); assert.equal(dutyOpenForWork('verified'), false)
  assert.equal(dutySubmitProblem({ require_proof: false }, '', ''), 'empty')
  assert.equal(dutySubmitProblem({ require_proof: false }, 'done', ''), null)
  assert.equal(dutySubmitProblem({ require_proof: false }, '', 'photo #12'), null)
  assert.equal(dutySubmitProblem({ require_proof: true }, 'done', ''), 'proof')
})

test('a verifier never gets a button on their own work, nor on a leader unless Zonal Manager', () => {
  assert.equal(reportReviewBlock({ isOwner: true, reportLevel: 'junior', ownWork: true }), 'own')
  assert.equal(reportReviewBlock({ isOwner: false, reportLevel: 'team_leader' }), 'leader')
  assert.equal(reportReviewBlock({ isOwner: true, reportLevel: 'team_leader' }), null)
  assert.equal(reportReviewBlock({ isOwner: false, reportLevel: 'senior' }), null)
})

test('duty form → payload (daily, weekdays, one time; assignee required)', () => {
  const base = { title: 'গাড়ি লোড', recurrence: 'daily', all_team: true }
  const ok = dutyPayload({ ...base, minutes: '30', due_time: '02:00', importance: 'high', impact: 'medium' })
  assert.equal(ok.ok, true)
  assert.equal(ok.values.minutes, 30); assert.equal(ok.values.due_time, '02:00'); assert.deepEqual(ok.values.weekdays, [])
  assert.equal(dutyPayload({ ...base, title: ' ' }).error, 'title')
  assert.equal(dutyPayload({ ...base, recurrence: 'weekly' }).error, 'weekdays')
  assert.deepEqual(dutyPayload({ ...base, recurrence: 'weekly', weekdays: [1, 4] }).values.weekdays, [1, 4])
  assert.equal(dutyPayload({ ...base, recurrence: 'once' }).error, 'date')
  assert.equal(dutyPayload({ ...base, recurrence: 'once', once_date: '2026-12-05' }).values.once_date, '2026-12-05')
  assert.equal(dutyPayload({ title: 'x1', recurrence: 'daily' }).error, 'assignee')
  assert.equal(dutyPayload({ title: 'x1', recurrence: 'daily', member_ids: ['m'] }).ok, true)
  assert.equal(dutyPayload({ ...base, minutes: '481' }).error, 'minutes')
  assert.equal(dutyPayload({ ...base, starts_on: '2026-12-05', ends_on: '2026-12-01' }).error, 'ends')
  assert.equal(dutyPayload({ ...base, recurrence: 'bad' }).error, 'recurrence')
})

test('report plan offsets: increasing, inside the shift, 1 to 8 reports', () => {
  assert.deepEqual(parseOffsets('0, 90, 180', 360), [0, 90, 180])
  assert.deepEqual(parseOffsets('0 60 120 180 240', 360), [0, 60, 120, 180, 240])
  assert.equal(parseOffsets('0, 90, 90', 360), null)
  assert.equal(parseOffsets('0, 400', 360), null)
  assert.equal(parseOffsets('', 360), null)
  assert.equal(parseOffsets('0,1,2,3,4,5,6,7,8', 360), null)
  assert.equal(parseOffsets('-5, 10', 360), null)
})

test('every label table has Bangla and English', () => {
  for (const table of [dutyStatusNames, importanceNames, impactNames, recurrenceNames]) for (const v of Object.values(table)) assert.equal(v.length, 2)
  assert.equal(weekdayNames.length, 7)
})
