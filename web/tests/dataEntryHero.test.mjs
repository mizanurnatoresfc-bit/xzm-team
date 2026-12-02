import test from 'node:test'
import assert from 'node:assert/strict'
import { badges, dayLevel, distribution, dutyGlance, greeting, heroProgress, milestones, nowIndex, ringDash, timeline } from '../src/lib/dataEntryHero.ts'

const at = h => `2026-12-01T${String(h).padStart(2, '0')}:00:00Z`   // UTC hours; Dhaka = +6
const NOW = new Date(at(8))                                           // 14:00 in Dhaka

test('progress: none without an allocation, clamped, target hit and excess', () => {
  assert.equal(heroProgress(null), null)
  assert.equal(heroProgress({ entitled: 0, completed: 5, excess: 0 }), null)
  assert.deepEqual(heroProgress({ entitled: 80, completed: 20, excess: 0 }), { done: 20, target: 80, pct: 25, excess: 0, hit: false })
  const over = heroProgress({ entitled: 50, completed: 60, excess: 10 })
  assert.equal(over.pct, 100); assert.equal(over.hit, true); assert.equal(over.excess, 10)
})

test('milestones and ring follow the real percentage', () => {
  assert.deepEqual(milestones(60).map(m => m.reached), [true, true, false, false])
  assert.deepEqual(milestones(null).map(m => m.reached), [false, false, false, false])
  const r = ringDash(50, 10)
  assert.ok(Math.abs(r.offset - r.circumference / 2) < 1e-9)
  assert.equal(ringDash(null).offset, ringDash(0).offset)
})

const rounds = [
  { slot: 1, kind: 'scheduled', opens_at: at(4), report: { submitted_at: at(4.5 | 0), reviewed_at: at(5), returned_at: null, attempted: 40, correct: 40 } },
  { slot: 2, kind: 'scheduled', opens_at: at(7), report: { submitted_at: at(7), reviewed_at: null, returned_at: null, attempted: 70 } },
  { slot: 3, kind: 'scheduled', opens_at: at(10), report: null },
]

test('badges are earned only from real events', () => {
  const b = Object.fromEntries(badges({ worker: { entitled: 100, completed: 70, remaining: 30, reported: 70, excess: 0 }, rounds, duties: [], now: NOW }).map(x => [x.key, x.earned]))
  assert.equal(b.first_report, true)
  assert.equal(b.all_reports, true)          // round 3 has not opened yet
  assert.equal(b.all_verified, false)        // round 2 waits for verification
  assert.equal(b.no_correction, true)
  assert.equal(b.target_hit, false)
  assert.equal(b.extra_help, false)
  assert.equal(b.duties_done, false)         // no duty: nothing to earn
  const none = badges({ now: NOW })
  assert.ok(none.every(x => !x.earned), 'an empty day earns nothing')
  const returned = badges({ rounds: [{ ...rounds[0], report: { ...rounds[0].report, returned_at: at(6) } }], now: NOW })
  assert.equal(returned.find(x => x.key === 'no_correction').earned, false)
  assert.equal(returned.find(x => x.key === 'all_verified').earned, false)
})

test('day level grows with badges and milestones', () => {
  assert.deepEqual(dayLevel(0, 0), { xp: 0, level: 1, next: 30, into: 0 })
  assert.equal(dayLevel(3, 2).level, 3)       // 30 + 30 = 60 xp
})

test('distribution: my done, my remaining, colleagues, unassigned; null when empty', () => {
  const d = distribution({ entitled: 100, completed: 60, remaining: 40, reported: 60, excess: 0 }, { allocated: 300, completed: 150, remaining: 150, excess: 0, unassigned: 20 })
  assert.deepEqual(d.segments.map(s => s.value), [60, 40, 200, 20])
  assert.equal(d.total, 320)
  assert.equal(distribution(null, null), null)
  assert.equal(distribution({ entitled: 0, completed: 0, remaining: 0, reported: 0, excess: 0 }, { allocated: 0, completed: 0, remaining: 0, excess: 0, unassigned: null }), null)
})

test('duty glance: counts, next due first, cancelled ignored', () => {
  const g = dutyGlance([
    { id: 'a', title: 'Load', status: 'open', due_at: at(9), overdue: false },
    { id: 'b', title: 'Big', status: 'returned', due_at: at(6), overdue: true },
    { id: 'c', title: 'Help', status: 'verified', due_at: null, overdue: false },
    { id: 'd', title: 'X', status: 'cancelled', due_at: at(1), overdue: false },
  ], NOW)
  assert.equal(g.total, 3); assert.equal(g.overdue, 1); assert.equal(g.pct, 33)
  assert.equal(g.next.id, 'b'); assert.equal(g.nextLate, true)
  assert.equal(dutyGlance([]).pct, null)
})

test('timeline: ordered, verified / returned / due / upcoming, now marker', () => {
  const ev = timeline({ shiftOpenedAt: at(3), rounds, duties: [{ id: 'a', title: 'Load', status: 'open', due_at: at(9), overdue: false }], now: NOW })
  assert.deepEqual(ev.map(e => e.kind), ['shift', 'report', 'verified', 'report', 'duty_due', 'round_open'])
  assert.ok(ev.every((e, i) => i === 0 || ev[i - 1].at <= e.at), 'oldest first')
  assert.equal(ev.at(-1).when, 'upcoming'); assert.equal(ev.at(-1).tone, 'neutral')
  assert.equal(nowIndex(ev), 4)
  assert.equal(nowIndex([]), 0)
  const late = timeline({ rounds: [{ slot: 1, kind: 'scheduled', opens_at: at(7), report: null }], now: NOW })
  assert.equal(late[0].tone, 'warn'); assert.deepEqual(late[0].detail, ['এখন জমা দিন', 'Due now'])
})

test('greeting uses the Dhaka hour', () => {
  assert.equal(greeting(new Date('2026-12-01T03:00:00Z'))[1], 'Good morning')    // 09:00 Dhaka
  assert.equal(greeting(new Date('2026-12-01T12:00:00Z'))[1], 'Good evening')    // 18:00 Dhaka
})

test('clock: Bangla part of day and digits in Dhaka time', async () => {
  const { dhakaClock } = await import('../src/lib/dataEntryHero.ts')
  assert.equal(dhakaClock('2026-12-01T03:30:00Z'), 'সকাল ৯:৩০')
  assert.equal(dhakaClock('2026-12-01T17:25:00Z'), 'রাত ১১:২৫')
  assert.equal(dhakaClock('2026-12-01T18:05:00Z'), 'রাত ১২:০৫')
  assert.equal(dhakaClock('2026-12-01T17:25:00Z', 'en'), '11:25 PM')
})

// XZM-SMART-RELEASE-04 Package B: extra work, from the engine's own answers only
import { extraWork } from '../src/lib/dataEntryHero.ts'
test('extra work: nothing extra → null; parcels, extra rounds, take-overs and duties counted', () => {
  assert.equal(extraWork({}), null)
  assert.equal(extraWork({ worker: { excess: 0 }, rounds: [{ slot: 1, kind: 'scheduled', opens_at: at(4), report: null }], transfers: [], shiftDuties: [] }), null)
  const x = extraWork({
    worker: { excess: 12 }, meId: 'me',
    rounds: [{ slot: 1, kind: 'scheduled', opens_at: at(4), report: null },
      { slot: 2, kind: 'extra', opens_at: at(6), report: { submitted_at: at(6), reviewed_at: null, returned_at: null } },
      { slot: 3, kind: 'extra', opens_at: at(9), report: null }],
    transfers: [
      { id: 'a', kind: 'assist', parcels: 20, status: 'approved', mine: true, from_id: 'x', to_id: 'me' },     // counted
      { id: 'b', kind: 'handover', parcels: 5, status: 'approved', mine: true, from_id: 'y', to_id: 'me' },    // counted
      { id: 'c', kind: 'assist', parcels: 9, status: 'pending', mine: true, from_id: 'x', to_id: 'me' },       // not approved
      { id: 'd', kind: 'handover', parcels: 7, status: 'approved', mine: true, from_id: 'me', to_id: 'z' },    // I gave it away
      { id: 'e', kind: 'excess_approval', parcels: 3, status: 'approved', mine: true, from_id: null, to_id: 'me' }],
    shiftDuties: [
      { kind: 'loading', minutes: 30, completed_at: at(5), approved_at: at(6) },
      { kind: 'loading', minutes: 15, completed_at: null, approved_at: null },
      { kind: 'big_parcel', minutes: 60, completed_at: at(7), approved_at: null }],
  })
  assert.equal(x.parcels, 12)
  assert.deepEqual(x.reports, { opened: 2, submitted: 1 })
  assert.deepEqual(x.helps, { count: 2, parcels: 25 })
  assert.equal(x.minutes, 105); assert.equal(x.dutyCount, 3); assert.equal(x.dutyDone, 2)
  assert.deepEqual(x.duties.map(d => [d.kind, d.count, d.minutes, d.done, d.approved]), [['big_parcel', 1, 60, 1, 0], ['loading', 2, 45, 1, 1]])
})
test('extra work: without my member id, transfers are not counted (direction unknown)', () => {
  const x = extraWork({ worker: { excess: 1 }, transfers: [{ id: 'a', kind: 'assist', parcels: 20, status: 'approved', mine: true, from_id: 'x', to_id: 'me' }] })
  assert.deepEqual(x.helps, { count: 0, parcels: 0 })
})
