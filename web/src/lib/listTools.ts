// তালিকার টুল (টেবিল / কার্ড / তালিকা / সব সিলেক্ট / প্রিন্ট / Excel / PDF): মাস্টার সুইচ, রোল ও পেজ অনুযায়ী চালু / বন্ধ।
// The database decides (list_tools_effective, list_output_check); this file only asks it. The same rule runs on the
// screen (which buttons exist) and in the database (a print / Excel / PDF is refused and logged there).
// Only the pages listed in TOOL_PAGES follow these switches for now; adding a page is one line here.
import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useAuth } from '../auth/AuthProvider'

export const TOOLS = ['table', 'card', 'list', 'select', 'print', 'excel', 'pdf'] as const
export type Tool = (typeof TOOLS)[number]
export const TOOL_LABEL: Record<Tool, [string, string]> = {
  table: ['টেবিল ভিউ', 'Table view'], card: ['কার্ড ভিউ', 'Card view'], list: ['লিস্ট ভিউ', 'List view'],
  select: ['সব সিলেক্ট', 'Select all'], print: ['প্রিন্ট', 'Print'], excel: ['Excel', 'Excel'], pdf: ['PDF', 'PDF'],
}
/** The pages that follow the switches. `id` is the list's prefKey (or file) in its DataTable. */
export const TOOL_PAGES: Array<{ id: string; bn: string; en: string }> = [
  { id: 'employees', bn: 'কর্মী তালিকা', en: 'Employee list' },
  { id: 'manager-staff', bn: 'হাব ম্যানেজারের সক্রিয় স্টাফ', en: 'Hub manager — active staff' },
  { id: 'hubs', bn: 'হাব তালিকা', en: 'Hub list' },
]
export type Off = Partial<Record<Tool, false>>
/** What is switched OFF — an empty config means everything is on. */
export type ToolConfig = { master: Off; roles: Record<string, Off>; pages: Record<string, Record<string, Off>> }
export const EMPTY_CONFIG: ToolConfig = { master: {}, roles: {}, pages: {} }

type Effective = Record<Tool, boolean>
const ALL_ON = Object.fromEntries(TOOLS.map(t => [t, true])) as Effective
const OUTPUTS: Tool[] = ['print', 'excel', 'pdf']

const missing = (e: { message?: string; code?: string } | null) => /PGRST202|Could not find the function/i.test(`${e?.code ?? ''} ${e?.message ?? ''}`)

export const listTools = {
  config: async (): Promise<ToolConfig> => {
    const { data, error } = await supabase.rpc('list_tools_config')
    if (error) throw error
    const c = (data ?? {}) as Partial<ToolConfig>
    return { master: c.master ?? {}, roles: c.roles ?? {}, pages: c.pages ?? {} }
  },
  save: async (config: ToolConfig): Promise<void> => {
    const { error } = await supabase.rpc('list_tools_save', { p_config: config })
    if (error) throw error
    cache.clear()
  },
}

// What a person gets on a page is remembered for a minute (and forgotten when another person signs in).
const cache = new Map<string, { at: number; value: Effective }>()
async function load(page: string, user: string): Promise<Effective> {
  const key = `${user}|${page}`, hit = cache.get(key)
  if (hit && Date.now() - hit.at < 60_000) return hit.value
  const { data, error } = await supabase.rpc('list_tools_effective', { p_page: page })
  // The database part is not installed yet: nothing is switched off (the person's permissions still decide).
  const value = error ? (missing(error) ? ALL_ON : null) : { ...ALL_ON, ...(data as Partial<Effective>) }
  if (!value) throw error
  cache.set(key, { at: Date.now(), value })
  return value
}

/** Ask the database before a print / Excel / PDF. `log` = false when the page writes its own audit line. */
async function checkOutput(page: string, action: 'print' | 'excel' | 'pdf', rows: number, log: boolean): Promise<{ ok: true } | { ok: false; message: string }> {
  const { error } = await supabase.rpc('list_output_check', { p_page: page, p_action: action, p_rows: rows, p_log: log })
  if (!error || missing(error)) return { ok: true }
  return { ok: false, message: error.code === '42501' ? error.message : 'অনুমতি যাচাই করা যায়নি — ইন্টারনেট দেখে আবার চেষ্টা করুন।' }
}

/**
 * Which tools this person gets on this page. A page that is not in TOOL_PAGES keeps everything on.
 * While the answer is on its way the views and "select" stay as they are, but print / Excel / PDF wait (never shown by mistake).
 */
export function useListTools(page: string | undefined) {
  const user = useAuth().session?.user.id ?? ''
  const managed = !!page && !!user && TOOL_PAGES.some(p => p.id === page)
  const [eff, setEff] = useState<Effective | 'error' | null>(null)
  useEffect(() => {
    if (!managed) return
    let live = true
    load(page!, user).then(v => { if (live) setEff(v) }, () => { if (live) setEff('error') })
    return () => { live = false }
  }, [managed, page, user])
  const known = eff && eff !== 'error' ? eff : null
  return {
    managed,
    allow: (t: Tool): boolean => !managed ? true : known ? known[t] : !OUTPUTS.includes(t),
    check: async (action: 'print' | 'excel' | 'pdf', rows: number, log = true) => managed ? checkOutput(page!, action, rows, log) : ({ ok: true } as const),
  }
}
