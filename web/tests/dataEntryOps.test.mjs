import test from 'node:test'
import assert from 'node:assert/strict'
import { attendanceCard, basicTargetPayload, canAppointAnotherHead, decidableStates, entryLevels, levelNames, reportReviewBlock, MAX_HEADS_PER_HUB } from '../src/lib/dataEntryOps.ts'

test('three levels, each with a Bangla and an English name', () => {
  assert.deepEqual(entryLevels, ['junior', 'senior', 'team_leader'])
  for (const level of entryLevels) assert.equal(levelNames[level].length, 2)
})

test('a hub keeps one or two responsible workers', () => {
  assert.equal(MAX_HEADS_PER_HUB, 2)
  assert.equal(canAppointAnotherHead(0, false), true)
  assert.equal(canAppointAnotherHead(1, false), true)
  assert.equal(canAppointAnotherHead(2, false), false)   // third person refused
  assert.equal(canAppointAnotherHead(2, true), true)     // editing one of the two is fine
})

test('a team leader report is verified by the Zonal Manager only', () => {
  assert.equal(reportReviewBlock({ isOwner: false, reportLevel: 'team_leader' }), 'leader')
  assert.equal(reportReviewBlock({ isOwner: true, reportLevel: 'team_leader' }), null)
  assert.equal(reportReviewBlock({ isOwner: false, reportLevel: 'junior' }), null)
  assert.equal(reportReviewBlock({ isOwner: false, reportLevel: null }), null)
})

test('Basic Target form values are checked before any call', () => {
  const good = { working_minutes: '300', break_minutes: '30', initial_parcels_per_hour: '50', initial_points_per_hour: '100' }
  assert.deepEqual(basicTargetPayload(good), { working_minutes: 300, break_minutes: 30, initial_parcels_per_hour: 50, initial_points_per_hour: 100 })
  assert.equal(basicTargetPayload({ ...good, working_minutes: '' }), null)
  assert.equal(basicTargetPayload({ ...good, working_minutes: '0' }), null)
  assert.equal(basicTargetPayload({ ...good, working_minutes: '1441' }), null)
  assert.equal(basicTargetPayload({ ...good, break_minutes: '301' }), null)      // break longer than the work
  assert.equal(basicTargetPayload({ ...good, initial_parcels_per_hour: '0' }), null)
  assert.equal(basicTargetPayload({ ...good, initial_points_per_hour: 'x' }), null)
  assert.equal(basicTargetPayload({ ...good, working_minutes: '300.5' }), null)
})

test('the own attendance card follows the hub mode and the server answer', () => {
  assert.equal(attendanceCard({ attendance: 'present' }).kind, 'general')                                   // old register: no button
  assert.equal(attendanceCard({ independent: true, can_attend: true, attendance: 'pending' }).kind, 'open')
  assert.equal(attendanceCard({ independent: true, can_attend: false, attendance: 'pending' }).kind, 'closed')
  assert.equal(attendanceCard({ independent: true, can_attend: false, attendance: 'present', attendance_source: 'self' }).kind, 'recorded')
  assert.equal(attendanceCard({ independent: true, can_attend: false, attendance: 'leave', attendance_source: 'head' }).kind, 'recorded')
  assert.equal(attendanceCard({ independent: true, can_attend: true, attendance: 'present', attendance_source: 'legacy' }).kind, 'open')   // adopted row may be replaced
})

test('managers can record exactly these six states', () => {
  assert.deepEqual([...decidableStates], ['present', 'late', 'half_day', 'absent', 'leave', 'off'])
})
