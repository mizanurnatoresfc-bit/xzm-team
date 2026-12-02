import test from 'node:test'
import assert from 'node:assert/strict'
import { dataEntryTabs, legacyPageTarget, weightMove, goodStreak, medalFor, canDecideFairness, canCheckVehicle, perfSettingsPayload,
  factorKeys, factorNames, dutyStatusNames, dutyWhyNames, perfStatusNames } from '../src/lib/dataEntryOps.ts'
import { readFileSync } from 'node:fs'

test('the Zonal Manager panel has exactly four tabs and old pages map onto them', () => {
  assert.deepEqual([...dataEntryTabs], ['live', 'team', 'work', 'performance'])
  assert.deepEqual(legacyPageTarget, { targets: 'team', reports: 'work', updates: 'work' })
})

test('nine factors, each with Bangla and English names; every status and duty reason is worded', () => {
  assert.equal(factorKeys.length, 9)
  for (const k of factorKeys) assert.ok(factorNames[k][0] && factorNames[k][1])
  for (const v of [...Object.values(perfStatusNames), ...Object.values(dutyStatusNames), ...Object.values(dutyWhyNames)]) assert.ok(v[0] && v[1])
})

test('weight move: direction and size', () => {
  assert.deepEqual(weightMove({ prior_weight: 100, weight: 102 }), { diff: 2, dir: 'up' })
  assert.deepEqual(weightMove({ prior_weight: 100, weight: 99.5 }), { diff: -0.5, dir: 'down' })
  assert.deepEqual(weightMove({ prior_weight: 100, weight: 100 }), { diff: 0, dir: 'same' })
})

test('streak counts good final days; pending, running and leave days do not break it', () => {
  const rows = [
    { work_date: '2026-11-30', status: 'running', score: 40 },
    { work_date: '2026-11-29', status: 'final', score: 95 },
    { work_date: '2026-11-28', status: 'incomplete', score: 10 },
    { work_date: '2026-11-27', status: 'final', score: 80 },
    { work_date: '2026-11-26', status: 'excused', score: null },
    { work_date: '2026-11-25', status: 'final', score: 72 },
    { work_date: '2026-11-24', status: 'final', score: 50 },
    { work_date: '2026-11-23', status: 'final', score: 99 },
  ]
  assert.equal(goodStreak(rows), 3)
  assert.equal(goodStreak([]), 0)
})

test('a medal uses final scores only', () => {
  assert.deepEqual(medalFor([{ status: 'incomplete', score: 10 }, { status: 'running', score: 5 }]), { medal: 'none', average: null })
  assert.equal(medalFor([{ status: 'final', score: 92 }, { status: 'incomplete', score: 0 }]).medal, 'gold')
  assert.equal(medalFor([{ status: 'final', score: 80 }]).medal, 'silver')
  assert.equal(medalFor([{ status: 'final', score: 60 }]).medal, 'bronze')
})

test('only the Zonal Manager decides fairness; nobody checks their own vehicle duty; a leader only by the Zonal Manager', () => {
  assert.equal(canDecideFairness(true), true)
  assert.equal(canDecideFairness(false), false)
  assert.equal(canCheckVehicle({ isOwner: false, canAssign: true, selfMember: 'a', target: 'a', targetIsLeader: false }), false)
  assert.equal(canCheckVehicle({ isOwner: false, canAssign: true, selfMember: 'a', target: 'b', targetIsLeader: true }), false)
  assert.equal(canCheckVehicle({ isOwner: true, canAssign: false, selfMember: null, target: 'b', targetIsLeader: true }), true)
  assert.equal(canCheckVehicle({ isOwner: false, canAssign: true, selfMember: 'a', target: 'b', targetIsLeader: false }), true)
  assert.equal(canCheckVehicle({ isOwner: false, canAssign: false, selfMember: 'a', target: 'b', targetIsLeader: false }), false)
})

test('settings payload: valid values pass, impossible ones are refused before the server sees them', () => {
  const rules = Object.fromEntries(factorKeys.map(k => [k, { enabled: true, weight: '10', reward: '1', penalty: '1' }]))
  const ok = { settings: { min_weight: '80', max_weight: '120', max_daily_step: '2', met_pct: '90', miss_pct: '60', min_reports: '1', need_vehicle: true }, rules }
  const p = perfSettingsPayload(ok)
  assert.ok(p && p.rules.length === 9 && p.settings.need_vehicle === true && p.settings.need_attendance === true)
  assert.equal(p.settings.enabled, false, 'the switch stays off unless ticked')
  assert.equal(perfSettingsPayload({ ...ok, settings: { ...ok.settings, enabled: true } }).settings.enabled, true)
  assert.equal(perfSettingsPayload({ ...ok, settings: { ...ok.settings, min_weight: '120', max_weight: '110' } }), null)
  assert.equal(perfSettingsPayload({ ...ok, settings: { ...ok.settings, miss_pct: '95' } }), null)
  assert.equal(perfSettingsPayload({ ...ok, settings: { ...ok.settings, max_daily_step: '' } }), null)
  assert.equal(perfSettingsPayload({ ...ok, rules: { ...rules, attendance: { enabled: true, weight: '500', reward: '1', penalty: '1' } } }), null)
})

test('the pages use only the new performance calls and never touch the hub monthly register', () => {
  const src = readFileSync(new URL('../src/pages/data-entry/PerformancePanels.tsx', import.meta.url), 'utf8')
  const calls = [...src.matchAll(/rpc(?:<[^>]*>)?\('([a-z_]+)'/g)].map(m => m[1])
  assert.ok(calls.length >= 6)
  for (const c of calls) assert.match(c, /^data_entry_/)
  assert.ok(!/att_month_sheet|att_day|hub-registers/.test(src))
  assert.ok(!/from\('/.test(src), 'no direct table access')
})

test('Data Entry pages stay inside the module: no other module is imported', () => {
  for (const f of ['PerformancePanels.tsx', 'DataEntryShift.tsx']) {
    const src = readFileSync(new URL('../src/pages/data-entry/' + f, import.meta.url), 'utf8')
    assert.ok(!/hub-registers|pages\/hr|pages\/accounts\/(?!ui)/.test(src.replace(/from '\.\.\/accounts\/ui'/g, '')), f)
  }
})
