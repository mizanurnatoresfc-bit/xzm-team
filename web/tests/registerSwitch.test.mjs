// Hub registers: the global on/off ("চালু" / "শীঘ্রই") switch per register. Run:  npm run test:switch
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { SWITCH_DEFAULTS, SWITCH_KINDS, normalizeSwitches } from '../src/lib/registerSwitchRules.ts'
import { BOOK_KINDS } from '../src/lib/registerBooks.ts'

const src = f => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')

test('the switches cover exactly the five main registers', () => {
  assert.deepEqual([...SWITCH_KINDS].sort(), [...BOOK_KINDS].sort())
})

test('the defaults are today\'s behaviour: delivery and expense off, the other three on', () => {
  assert.deepEqual(SWITCH_DEFAULTS, { delivery_cash: false, pickup_return: true, pending_return: true, attendance: true, hub_expense: false })
})

test('normalizeSwitches: only real booleans count, anything else falls back to the default, unknown keys are dropped', () => {
  assert.deepEqual(normalizeSwitches(null), SWITCH_DEFAULTS)
  assert.deepEqual(normalizeSwitches('x'), SWITCH_DEFAULTS)
  assert.deepEqual(normalizeSwitches({ attendance: false, delivery_cash: true }), { ...SWITCH_DEFAULTS, attendance: false, delivery_cash: true })
  assert.deepEqual(normalizeSwitches({ attendance: 'no', pickup_return: 0, junk: true }), SWITCH_DEFAULTS)
  assert.deepEqual(Object.keys(normalizeSwitches({ junk: true })).sort(), [...SWITCH_KINDS].sort())
})

test('the landing card and the register\'s own page use the same "coming soon" sentence', () => {
  const sw = src('pages/hub/RegisterSwitch.tsx')
  assert.match(sw, /এই খাতা শীঘ্রই এখানে লেখা যাবে।/)
  assert.equal((sw.match(/এই খাতা শীঘ্রই এখানে লেখা যাবে।/g) ?? []).length, 1, 'the sentence is written once, in ComingSoonNote')
  assert.match(sw, /export function ComingSoonNote/)
  assert.match(sw, /<ComingSoonNote \/>/, 'the register page renders ComingSoonNote')
  assert.match(src('pages/hub/HubRegisters.tsx'), /<ComingSoonNote \/>/, 'the card renders ComingSoonNote')
  assert.doesNotMatch(src('pages/hub/HubRegisters.tsx'), /এই খাতা শীঘ্রই এখানে লেখা যাবে/, 'the card does not repeat the words')
})

test('both writing pages are closed by their own switch, after the data hooks', () => {
  // #420: attendance is written on the one attendance page; its hub register tabs are closed by the attendance switch
  const pickup = src('pages/hub/HK04Pickup.tsx'), att = src('pages/workforce/AttendancePage.tsx')
  assert.match(pickup, /!sw\.switches\.pickup_return\) return <RegisterComingSoon/)
  assert.match(att, /!sw\.switches\.attendance \? <Notice>/)
  assert.ok(pickup.indexOf('useRegisterSwitches()') < pickup.indexOf('RegisterComingSoon ready'), 'the hook is called before the early return')
  assert.ok(att.indexOf('useRegisterSwitches()') < att.indexOf('!sw.switches.attendance'), 'the hook is called before the switch is read')
})

test('only a person with system.settings.configure sees the switches, and the call is to the database function', () => {
  assert.match(src('pages/hub/HubRegisters.tsx'), /access\.can\('system\.settings\.configure'\) && <RegisterSwitchPanel/)
  const lib = src('lib/registerSwitches.ts')
  assert.match(lib, /supabase\.rpc\('hub_register_switches'\)/)
  assert.match(lib, /supabase\.rpc\('hub_register_switch_set'/)
  assert.match(lib, /catch \{ setSwitches\(SWITCH_DEFAULTS\)/, 'a missing database function shows today\'s behaviour instead of breaking the page')
})
