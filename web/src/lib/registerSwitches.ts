// Hub registers — one global on/off switch per register (all hubs together).
// "on" = the register is written on /app/hub-registers ("চালু"); "off" = the card and the register's own page say "শীঘ্রই" (coming soon).
// The values live in ONE settings row read through the database function hub_register_switches (migration 20261130130000);
// only a person who holds system.settings.configure may change one. This is a display switch: it does not change the database rules of a register.
// Until that migration is on a database the call fails, and the page then shows TODAY's behaviour (the defaults below) instead of breaking.
import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { normalizeSwitches, SWITCH_DEFAULTS, type SwitchKind, type Switches } from './registerSwitchRules'

export { SWITCH_KINDS, SWITCH_DEFAULTS, normalizeSwitches } from './registerSwitchRules'
export type { SwitchKind, Switches } from './registerSwitchRules'

export async function loadSwitches(): Promise<Switches> {
  const { data, error } = await supabase.rpc('hub_register_switches')
  if (error) throw error
  return normalizeSwitches(data)
}

export async function setSwitch(kind: SwitchKind, on: boolean): Promise<Switches> {
  const { data, error } = await supabase.rpc('hub_register_switch_set', { p_kind: kind, p_on: on })
  if (error) throw error
  return normalizeSwitches(data)
}

/** The switches for the page. `ready` is false only until the first answer; on an error the defaults are used and `available` is false. */
export function useRegisterSwitches() {
  const [switches, setSwitches] = useState<Switches>(SWITCH_DEFAULTS)
  const [ready, setReady] = useState(false)
  const [available, setAvailable] = useState(true)
  const reload = useCallback(async () => {
    try { setSwitches(await loadSwitches()); setAvailable(true) }
    catch { setSwitches(SWITCH_DEFAULTS); setAvailable(false) }
    finally { setReady(true) }
  }, [])
  useEffect(() => { void reload() }, [reload])
  return { switches, ready, available, reload, apply: setSwitches }
}
