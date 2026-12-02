// Hub registers — the pure part of the global on/off switches (no database, no React). Also run by tests/registerSwitch.test.mjs.
export const SWITCH_KINDS = ['delivery_cash', 'pickup_return', 'pending_return', 'attendance', 'hub_expense'] as const
export type SwitchKind = typeof SWITCH_KINDS[number]
export type Switches = Record<SwitchKind, boolean>

/** Today's behaviour: the two registers without a writing page yet are off, the other three on. Same as the database default. */
export const SWITCH_DEFAULTS: Switches = { delivery_cash: false, pickup_return: true, pending_return: true, attendance: true, hub_expense: false }

/** Whatever the database returned → five real booleans. Anything missing or not a boolean falls back to the default, unknown keys are dropped. */
export function normalizeSwitches(raw: unknown): Switches {
  const src = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  return Object.fromEntries(SWITCH_KINDS.map(k => [k, typeof src[k] === 'boolean' ? src[k] : SWITCH_DEFAULTS[k]])) as Switches
}
