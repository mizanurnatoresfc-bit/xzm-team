// Company sheets: the company's own Excel layouts (ID create, ID transfer, ...), learnt from the
// company's file, filled from Employee requests or the staff records, and downloaded looking the same.
// When the company changes its layout, the new file is read again and the columns that stayed keep
// their source; only what is new has to be pointed at something.
import { supabase } from './supabase'
import { HrError, dmy, org } from './hr'
import { hrReq, slugKey, type FieldType, type HrRequest, type ReqField, type ReqFormat, type ReqKind, type ReqStatus } from './hrreq'
import { manpower, type RegisterRow } from './manpower'
import { EXPORT_FIELDS, exportValue, staffAdmin } from './staffAdmin'
import type { CField } from './extra'
import type { BookSheet } from './sheetRead'
import { download, laidXlsxBlob, type LaidSheet } from './xlsx'

export type SheetCol = { head: string; group?: string; src: string; w?: number; /** the type of a typed-in (input:) column */ type?: InputType; options?: string[] }
export type InputType = 'text' | 'number' | 'date' | 'dropdown'
/** What a format is for. Chosen on the format, never guessed from its name. */
export type SheetAction = 'add_new' | 'active' | 'inactive' | 'transfer' | 'employee_list' | 'custom'
export const ACTIONS: Array<[SheetAction, string, string]> = [
  ['add_new', 'নতুন কর্মী (Add New)', 'Add New'], ['active', 'আইডি চালু (Active)', 'Active'], ['inactive', 'আইডি বন্ধ (Inactive)', 'Inactive'],
  ['transfer', 'বদলি (Transfer)', 'Transfer'], ['employee_list', 'কর্মী তালিকা', 'Employee list'], ['custom', 'অন্য ফরমেট', 'Other format'],
]
export const actionLabel = (a: string | null | undefined) => ACTIONS.find(x => x[0] === a)?.[1] ?? 'অন্য ফরমেট'
export type CompanySheet = {
  id: string; name: string; name_bn: string | null; source: 'requests' | 'staff'; kind: ReqKind | null; format_id: string | null
  title: string | null; title_at: [number, number] | null; columns: SheetCol[]; file_name: string | null; sort_order: number; archived_at: string | null
  zone_id: string | null; action: SheetAction | null; is_default: boolean; version: number
}
export type SheetDraft = Omit<CompanySheet, 'id' | 'archived_at' | 'sort_order' | 'version'> & { id?: string; sort_order?: number }
export type SheetVersion = { id: string; sheet_id: string; version: number; note: string | null; created_at: string; snapshot: { name?: string; columns?: SheetCol[]; action?: string | null } }
export type ProfileMatch = { kind: 'standard' | 'custom'; code: string; label: string } | null

/** The format that serves an action: the zone's own default first, then the company-wide default, then any of that action. No name guessing. */
export function pickSheet(list: CompanySheet[], action: SheetAction, zone: string | null): CompanySheet | undefined {
  const mine = list.filter(s => !s.archived_at && s.action === action && (!s.zone_id || s.zone_id === zone))
  const rank = (s: CompanySheet) => (s.zone_id ? 0 : 2) + (s.is_default ? 0 : 1)
  return [...mine].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))[0]
}

const fail = (e: { message: string; code?: string } | null) => { if (e) throw new HrError(e.message, e.code) }

export const companySheets = {
  list: async (): Promise<CompanySheet[]> => {
    const { data, error } = await supabase.from('company_sheets').select('*').is('archived_at', null).order('sort_order').order('name')
    fail(error); return (data ?? []) as CompanySheet[]
  },
  save: async (s: SheetDraft) => {
    const row = { name: s.name, name_bn: s.name_bn || null, source: s.source, kind: s.source === 'requests' ? s.kind : null,
      format_id: s.source === 'requests' ? s.format_id || null : null, title: s.title || null, title_at: s.title_at ?? null,
      columns: s.columns.map(c => ({ head: c.head, ...(c.group ? { group: c.group } : {}), src: c.src, ...(c.w ? { w: c.w } : {}),
        ...(c.type && c.type !== 'text' ? { type: c.type } : {}), ...(c.options?.length ? { options: c.options } : {}) })),
      file_name: s.file_name || null, zone_id: s.zone_id ?? null, action: s.action ?? 'custom', is_default: s.is_default }
    const r = s.id ? await supabase.from('company_sheets').update(row).eq('id', s.id) : await supabase.from('company_sheets').insert(row)
    fail(r.error)
  },
  archive: async (id: string, reason: string) => {
    const { error } = await supabase.from('company_sheets').update({ archived_at: new Date().toISOString(), archive_reason: reason || null }).eq('id', id)
    fail(error)
  },
  versions: async (id: string): Promise<SheetVersion[]> => {
    const { data, error } = await supabase.from('company_sheet_versions').select('*').eq('sheet_id', id).order('version', { ascending: false }).limit(30)
    fail(error); return (data ?? []) as SheetVersion[]
  },
  /** Makes an older version the live one again (a new version is written; nothing is lost). */
  restore: async (id: string, version: number, note?: string) => {
    const { error } = await supabase.rpc('company_sheet_restore', { p_sheet: id, p_version: version, p_note: note || null }); fail(error)
  },
  /** Does the profile already have a box for this heading? null = no. */
  profileMatch: async (text: string): Promise<ProfileMatch> => {
    const { data, error } = await supabase.rpc('profile_field_match', { p_text: text }); fail(error)
    return (data ?? null) as ProfileMatch
  },
  people: async (ids: string[], fields: string[]): Promise<Record<string, Record<string, unknown>>> => {
    if (!ids.length) return {}
    const { data, error } = await supabase.rpc('hr_sheet_people', { p_ids: ids, p_fields: fields }); fail(error)
    return (data ?? {}) as Record<string, Record<string, unknown>>
  },
}

export function sheetFriendly(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err)
  if (/needs a heading/i.test(m)) return 'প্রতিটা কলামের একটা শিরোনাম দিন'
  if (/needs a source|unknown source/i.test(m)) return 'একটা কলামের তথ্যের উৎস ঠিক নেই — আবার বেছে দিন'
  if (/cannot take a value from a request/i.test(m)) return 'কর্মী তালিকার শিটে রিকুয়েস্টের ঘর বসানো যায় না'
  if (/does not match the kind/i.test(m)) return 'ফর্ম আর শিটের ধরন মিলছে না'
  if (/company_sheets_name_uq|duplicate key|unique/i.test(m)) return 'এই নামে একটা শিট আগেই আছে — অন্য নাম দিন'
  if (/company_sheets.*does not exist|schema cache|PGRST205/i.test(m)) return 'কোম্পানি শিট এখনো ডাটাবেসে চালু হয়নি (migration 20261121000500 বসাতে হবে)'
  if (/company_sheets_default_uq|already.*default/i.test(m)) return 'এই কাজের জন্য আরেকটা ডিফল্ট ফরমেট আগেই আছে — সেটা ডিফল্ট থেকে সরিয়ে আবার চেষ্টা করুন'
  if (/row-level security|42501|Not authorised/i.test(m)) return 'এই কাজের অনুমতি আপনার নেই'
  if (/Too many people/i.test(m)) return 'এক শিটে সর্বোচ্চ ৫০০০ জন — হাব বা তারিখ বেছে ছোট করুন'
  return m
}

// ------------------------------------------------------------------ where a column's value comes from
/** "a|b|fixed:x|y" → ['a', 'b', 'fixed:x|y'] (a fixed text may hold a bar, so it is always last). */
export function srcParts(src: string): string[] {
  const s = src || 'blank'
  if (s.startsWith('fixed:')) return [s]
  const i = s.indexOf('|fixed:')
  return i < 0 ? s.split('|').filter(Boolean) : [...s.slice(0, i).split('|').filter(Boolean), s.slice(i + 1)]
}
export const joinSrc = (parts: string[]) => parts.filter(p => p && p !== 'blank').join('|') || 'blank'

export const DOC_SRC: Array<[string, string]> = [['doc:photo', 'ছবি জমা আছে কি (Yes)'], ['doc:nid_front', 'NID সামনের ছবি আছে কি'], ['doc:nid_back', 'NID পেছনের ছবি আছে কি'], ['doc:birth_certificate', 'জন্ম নিবন্ধনের ছবি আছে কি'],
  ['doc:signature', 'স্বাক্ষর আছে কি'], ['doc:cv', 'সিভি আছে কি']]
export const REQ_SRC: Array<[string, string]> = [['req.hub', 'রিকুয়েস্টের হাব (বদলিতে: পুরোনো হাব)'], ['req.no', 'রিকুয়েস্ট নং'], ['req.date', 'রিকুয়েস্টের তারিখ'], ['req.status', 'রিকুয়েস্টের অবস্থা'],
  ['req.result', 'ফলাফল'], ['req.note', 'নোট'], ['req.decision', 'সিদ্ধান্তের নোট']]

/** Typed in while the file is made (the new hub, the date, the reason…): used only in the file, never saved to the employee. */
export const INPUT_SRC: Array<[string, string]> = [['input:to_hub', 'নতুন হাব (টাইপ/বাছাই)'], ['input:effective_date', 'কার্যকরের তারিখ (টাইপ)'], ['input:reason', 'কারণ (টাইপ)'],
  ['input:remarks', 'মন্তব্য (টাইপ)'], ['input:extra', 'অন্য তথ্য (টাইপ)']]
export const INPUT_KEY_LABEL: Record<string, string> = { to_hub: 'নতুন হাব', from_hub: 'আগের হাব', effective_date: 'কার্যকরের তারিখ', reason: 'কারণ', remarks: 'মন্তব্য', extra: 'অন্য তথ্য' }
export type SrcCtx = { source: 'requests' | 'staff'; fields: ReqField[]; custom: CField[] }
export type SrcGroup = { label: string; items: Array<[string, string]> }

/** Everything a column may be pointed at, grouped for the picker. */
export function srcGroups(ctx: SrcCtx): SrcGroup[] {
  const out: SrcGroup[] = [
    { label: 'সাধারণ', items: [['sl', 'ক্রমিক নং (১, ২, ৩…)'], ['blank', 'খালি — নামানোর আগে হাতে লিখব'], ['ref', 'রেফারেন্স — নাম ও আইডি'], ['fixed:', 'সব সারিতে একই লেখা…']] },
    { label: 'ফাইল বানানোর সময় টাইপ', items: INPUT_SRC },
    { label: 'কর্মীর তথ্য', items: [...EXPORT_FIELDS.map(([f, bn]) => [`emp:${f}`, bn] as [string, string]),
      ...ctx.custom.map(c => [`emp:cf:${c.code}`, `${c.label_bn || c.label} (প্রোফাইলের ঘর)`] as [string, string])] },
    { label: 'কাগজপত্র', items: DOC_SRC },
  ]
  if (ctx.source === 'requests') {
    out.push({ label: 'রিকুয়েস্ট', items: REQ_SRC })
    if (ctx.fields.length) out.push({ label: 'ফর্মের ঘর', items: ctx.fields.map(f => [`req:${f.key}`, f.label] as [string, string]) })
    out.push({ label: 'ফর্মে নেই?', items: [['__new:text', '➕ ফর্মে নতুন ঘর বানান (লেখা)'], ['__new:number', '➕ ফর্মে নতুন ঘর বানান (সংখ্যা)'], ['__new:date', '➕ ফর্মে নতুন ঘর বানান (তারিখ)']] })
  }
  return out
}
export function srcLabel(part: string, ctx: SrcCtx): string {
  if (part.startsWith('fixed:')) return `“${part.slice(6)}”`
  if (part.startsWith('input:') && !INPUT_SRC.some(i => i[0] === part)) return `টাইপ: ${INPUT_KEY_LABEL[part.slice(6)] ?? part.slice(6)}`
  for (const g of srcGroups(ctx)) { const hit = g.items.find(i => i[0] === part); if (hit) return hit[1] }
  if (part.startsWith('req:')) return `ফর্মের ঘর: ${part.slice(4)}`
  return part
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9ঀ-৿]+/g, ' ').trim()

/** Best guess of where a heading's value lives. `sure` is false when nothing in the system matched. */
export function guessSrc(head: string, group: string, ctx: SrcCtx): { src: string; sure: boolean } {
  const h = norm(head), g = norm(group), R = ctx.source === 'requests'
  const has = (k: string) => ctx.fields.some(f => f.key === k)
  const req = (k: string) => (R && has(k) ? `|req:${k}` : '')
  const cf = (re: RegExp) => { const f = ctx.custom.find(c => re.test(norm(c.label)) || re.test(norm(c.label_bn ?? '')) || re.test(c.code)); return f ? `emp:cf:${f.code}` : '' }
  const yes = (src: string) => ({ src, sure: true })
  const isNew = /\bnew\b|নতুন|revised|পরিবর্তিত/.test(g)
  const pay = (field: string, key: string) => !isNew ? yes(`emp:${field}`) : R && has(key) ? yes(`req:${key}|emp:${field}`) : { src: 'blank', sure: false }

  if (/^(sl|s l|sl no|serial|serial no|no|ক্রমিক|ক্রমিক নং|নং)$/.test(h)) return yes('sl')
  if (/picture|photo|image|ছবি/.test(h)) return yes(/birth|জন্ম/.test(h) ? 'doc:birth_certificate' : /front|সামনে/.test(h) ? 'doc:nid_front' : /back|পেছ|পিছ/.test(h) ? 'doc:nid_back' : /signature|স্বাক্ষর/.test(h) ? 'doc:signature' : 'doc:photo')
  if (/refer|rafer|রেফা/.test(h)) return yes('ref')
  if (/(alt|alternative|second|বিকল্প).*(phone|mobile|number|নম্বর|মোবাইল)/.test(h)) { const c = cf(/alt/); return yes(joinSrc([c, 'emp:emergency_contact_phone'])) }
  if (/(old|previous|present|current|from|পুরা|পুরো|বর্তমান|আগের).*(hub|হাব)/.test(h)) return yes(R ? 'req.hub' + req('from_hub') : 'emp:hub_name')
  if (/(new|to|transfer|নতুন).*(hub|হাব)/.test(h)) return R && has('to_hub') ? yes('req:to_hub') : { src: 'blank', sure: false }
  if (/hub code|হাব কোড/.test(h)) return yes('emp:hub_code')
  if (/hub|হাব/.test(h)) return yes(R ? 'emp:hub_name|req.hub' : 'emp:hub_name')
  if (/designation|position|\bpost\b|পদবি|পদ/.test(h)) return yes('emp:position_name' + req('position'))
  if (/mail/.test(h)) return yes('emp:email')
  if (/blood|রক্ত/.test(h)) { const c = cf(/blood|রক্ত/); return c ? yes(c) : { src: 'blank', sure: false } }
  if (/nid|national id|birth certificate|জন্ম নিবন্ধন|এনআইডি/.test(h)) return yes('emp:nid_number' + req('nid'))
  if (/date of birth|\bdob\b|birth|জন্ম/.test(h)) return yes('emp:date_of_birth')
  if (/father|বাবা|পিতা/.test(h)) return yes('emp:father_name')
  if (/mother|মায়ের|মাতা/.test(h)) return yes('emp:mother_name')
  if (/perma|স্থায়ী/.test(h)) return yes('emp:permanent_address|emp:present_address' + req('address'))
  if (/present address|বর্তমান ঠিকানা/.test(h)) return yes('emp:present_address|emp:permanent_address')
  if (/address|ঠিকানা/.test(h)) return yes('emp:permanent_address|emp:present_address' + req('address'))
  if (/join|যোগদান/.test(h)) return yes('emp:joining_date' + req('joining_date'))
  if (/reason|remark|কারণ|মন্তব্য/.test(h)) return R ? yes(joinSrc([has('reason') ? 'req:reason' : '', 'req.note'])) : { src: 'blank', sure: false }
  if (/^basic|basic salary|মূল বেতন|বেসিক/.test(h)) return pay('basic_salary', 'new_basic')
  if (/fuel|fuyel|conveyance|transport|যাতায়াত|ফুয়েল/.test(h)) return pay('transport_allowance', 'new_bill')
  if (/commis|কমিশন/.test(h)) return pay('commission', 'new_commission')
  if (/^(id|id no|employee id|rider id|staff id|আইডি|আইডি নং)$/.test(h)) return yes('emp:employee_code' + req('employee_code'))
  if (/phone|mobile|contact|মোবাইল|ফোন/.test(h) && !/bill|বিল/.test(h)) return yes('emp:mobile' + req('mobile'))
  if (/status|অবস্থা/.test(h)) return yes(R ? 'req.status' : 'emp:status')
  if (/zone|area|জোন|এরিয়া/.test(h)) return yes('emp:zone_name')
  if (/department|বিভাগ/.test(h)) return yes('emp:department_name')
  if (/^date$|তারিখ/.test(h) && R) return yes('req.date')
  if (/name|নাম/.test(h)) return yes('emp:full_name' + req('full_name'))
  // the form or the profile may have a box with exactly this heading
  const fld = R ? ctx.fields.find(f => norm(f.label) === h) : undefined
  if (fld) return yes(`req:${fld.key}`)
  const own = ctx.custom.find(c => norm(c.label) === h || norm(c.label_bn ?? '') === h)
  if (own) return yes(`emp:cf:${own.code}`)
  return { src: 'blank', sure: false }
}

// ------------------------------------------------------------------ learning a layout from the company's own file
export type Learnt = { title: string; title_at: [number, number] | null; cols: Array<{ head: string; group: string; w?: number; sample: string }> }

/** Finds the row of column headings, the title and grouped headings above it, widths and one sample row. */
export function learnLayout(sheet: BookSheet): Learnt {
  const rows = sheet.rows
  const filled = (r: string[] | undefined) => (r ?? []).filter(c => c !== '').length
  let hr = -1, best = 1
  for (let i = 0; i < Math.min(rows.length, 15); i++) if (filled(rows[i]) > best) { best = filled(rows[i]); hr = i }
  if (hr < 0) throw new Error('এই শিটে কলামের শিরোনামের সারি পাওয়া যায়নি')
  const headRow = rows[hr]
  const keep: number[] = []                       // file column numbers that carry a heading
  headRow.forEach((h, c) => { if (h !== '') keep.push(c) })
  const pos = new Map(keep.map((c, i) => [c, i]))
  // cells above the headings: the widest is the title, the others group the columns under them
  const tops: Array<{ text: string; c0: number; c1: number }> = []
  for (let r = 0; r < hr; r++) (rows[r] ?? []).forEach((text, c) => {
    if (text === '') return
    const m = sheet.merges.find(x => x.r0 === r && x.c0 === c)
    tops.push({ text, c0: c, c1: m ? m.c1 : c })
  })
  const span = (t: { c0: number; c1: number }) => keep.filter(c => c >= t.c0 && c <= t.c1)
  const titleCell = [...tops].sort((a, b) => span(b).length - span(a).length || a.c0 - b.c0)[0]
  const groupOf = new Map<number, string>()
  for (const t of tops) if (t !== titleCell) for (const c of span(t)) groupOf.set(c, t.text)
  let title_at: [number, number] | null = null
  if (titleCell) {
    const cs = span(titleCell)
    if (cs.length && cs.length < keep.length) title_at = [pos.get(cs[0])!, pos.get(cs[cs.length - 1])!]
  }
  const sampleRow = rows.slice(hr + 1).find(r => keep.filter(c => (r?.[c] ?? '') !== '').length > 1)
  return { title: titleCell?.text ?? '', title_at,
    cols: keep.map(c => ({ head: headRow[c].replace(/\s+/g, ' '), group: groupOf.get(c) ?? '', w: sheet.widths[c], sample: sampleRow?.[c] ?? '' })) }
}

const colKey = (c: { head: string; group?: string }) => `${norm(c.group ?? '')}›${norm(c.head)}`

/** Lays the new file's columns over an older layout: a column that was there keeps its source, a new one is guessed. */
export function mergeLearnt(learnt: Learnt, old: SheetCol[], ctx: SrcCtx): { cols: Array<SheetCol & { sample: string; state?: 'kept' | 'new' | 'unsure' }>; dropped: SheetCol[] } {
  const left = [...old]
  const cols = learnt.cols.map(c => {
    const i = left.findIndex(o => colKey(o) === colKey(c))
    if (i >= 0) { const [o] = left.splice(i, 1); return { head: c.head, group: c.group || undefined, src: o.src, w: c.w ?? o.w, sample: c.sample, state: 'kept' as const } }
    const g = guessSrc(c.head, c.group, ctx)
    return { head: c.head, group: c.group || undefined, src: g.src, w: c.w, sample: c.sample, state: !g.sure ? 'unsure' as const : old.length ? 'new' as const : undefined }
  })
  return { cols, dropped: old.length ? left : [] }
}

/** Adds boxes to a request form for columns the system has nowhere to take from; returns the key of each, in order. */
export async function addFormFields(format: ReqFormat, wanted: Array<{ label: string; type: FieldType }>): Promise<string[]> {
  if (!wanted.length) return []
  const fields = [...format.fields], keys: string[] = []
  for (const w of wanted) {
    const same = fields.find(f => norm(f.label) === norm(w.label))
    if (same) { keys.push(same.key); continue }
    const key = slugKey(w.label, fields.map(f => f.key))
    fields.push({ key, label: w.label, type: w.type }); keys.push(key)
  }
  if (fields.length !== format.fields.length) await hrReq.saveFormat({ fields }, format.id)
  return keys
}

// ------------------------------------------------------------------ filling a sheet
export type BuiltRow = { id: string; label: string; status?: ReqStatus; /** made directly in the system, with no request behind it */ direct?: boolean; cells: Array<string | number> }
export type Built = { rows: BuiltRow[]; hidden: number }
export type BuildOpts = { from?: string | null; to?: string | null; hub?: string | null; zone?: string | null; statuses?: ReqStatus[]; status?: string | null; q?: string | null
  /** also list transfers / status changes made straight in the system, which have no request */ withDirect?: boolean
  custom: CField[]; lang?: string
  /** staff sheet: exactly these people (the ones ticked on the screen) instead of a filter */ ids?: string[]
  /** typed-in values for input: columns — per row id, and one value for everybody */ inputs?: Record<string, Record<string, string>>; common?: Record<string, string> }

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' })
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
// An amount typed on a form goes out as a number (a mobile number keeps its leading 0, a long NID stays text).
const AMOUNT = /^(0|[1-9]\d{0,8})(\.\d{1,2})?$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const REQ_STATUS_EN: Record<string, string> = { submitted: 'Submitted', processing: 'Processing', done: 'Done', rejected: 'Rejected', cancelled: 'Cancelled' }
let hubCache: Promise<Record<string, string>> | null = null
/** Hub names as the company writes them (no number code added). */
const hubNames = () => (hubCache ??= org.hubs().then(l => Object.fromEntries(l.map(h => [h.id, h.name]))).catch(() => { hubCache = null; return {} as Record<string, string> }))

function valueOf(part: string, i: number, emp: Record<string, unknown> | undefined, r: HrRequest | undefined, hubs: Record<string, string>, o: BuildOpts, rid = ''): string | number {
  if (part === 'sl') return i + 1
  if (part === 'blank') return ''
  if (part.startsWith('input:')) { const k = part.slice(6); return o.inputs?.[rid]?.[k] ?? o.common?.[k] ?? '' }
  if (part.startsWith('fixed:')) return part.slice(6)
  if (part === 'ref') {
    const name = r?.ref_name || (emp?.referrer_name as string | undefined) || '', code = r?.ref_name ? r.ref_code : r?.ref_code || (emp?.referrer_code as string | undefined)
    return [name, code ? `ID: ${code}` : ''].filter(Boolean).join('\n')
  }
  if (part.startsWith('emp:')) { const f = part.slice(4); return emp ? exportValue(f, emp[f], o.lang ?? 'en', o.custom) : '' }
  if (part.startsWith('doc:')) return emp?.[part] ? 'Yes' : ''
  if (!r) return ''
  if (part.startsWith('req:')) {
    const v = String(r.data[part.slice(4)] ?? '').trim()
    return hubs[v] ?? (ISO_DAY.test(v) ? dmy(v) : UUID.test(v) ? '' : AMOUNT.test(v) ? Number(v) : v)
  }
  switch (part) {
    case 'req.no': return r.request_no
    case 'req.date': return dmy(new Date(r.created_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }))
    case 'req.status': return REQ_STATUS_EN[r.status] ?? r.status
    case 'req.result': return r.result ?? ''
    case 'req.note': return r.note ?? ''
    case 'req.decision': return r.decision_note ?? ''
    case 'req.hub': return hubs[r.hub_id ?? ''] ?? ''
    default: return ''
  }
}

/** Kinds of sheet that can also show what was done straight in the system (the staff page's transfer / active / inactive buttons). */
export const DIRECT_KINDS: ReqKind[] = ['id_transfer', 'id_active', 'id_inactive']
const OFF_STATUS = ['inactive', 'resigned', 'terminated']

/** Transfers and status changes made in the system with no request, shaped like requests so the same columns fill.
 *  One that a listed request already covers (same person, same kind of change) is left out, so nobody is listed twice. */
async function directChanges(kind: ReqKind, o: BuildOpts, requests: HrRequest[], hubs: Record<string, string>): Promise<HrRequest[]> {
  // the request rows must still come out if the register cannot be read
  const reg = (await manpower.register(o.zone ?? null, o.from || '2000-01-01', o.to || today()).catch(() => null)) ?? ([] as RegisterRow[])
  const covered = new Set(requests.map(r => r.employee_id))
  const fits = (r: RegisterRow) => kind === 'id_transfer' ? r.kind === 'transfer' && r.from_hub !== r.to_hub
    : r.kind === 'status' && (kind === 'id_active' ? r.to_status === 'active' : OFF_STATUS.includes(r.to_status ?? ''))
  return reg.filter(r => r.source === 'system' && r.employee_id && fits(r) && !covered.has(r.employee_id) && (!o.hub || r.from_hub === hubs[o.hub] || r.to_hub === hubs[o.hub]))
    .map((r, i) => ({ id: `direct:${i}:${r.employee_id}:${r.recorded_at}`, request_no: '', format_id: '', kind, employee_id: r.employee_id, zone_id: '', hub_id: null,
      data: { full_name: r.full_name ?? '', employee_code: r.employee_code ?? '', mobile: r.mobile ?? '', position: r.position_name ?? '', from_hub: r.from_hub ?? '', hub: r.from_hub ?? '',
        to_hub: r.to_hub ?? '', effective_date: r.event_date ?? '', last_date: r.event_date ?? '', reason: r.reason ?? '' },
      note: null, status: 'done' as ReqStatus, submitted_by: '', submitter_employee_id: null, decided_by: null, decided_at: null, decision_note: null, result: null,
      ref_employee_id: null, ref_name: null, ref_code: null, ref_hub: null, ref_position: null, created_at: r.recorded_at }))
}

/** The rows of a sheet, taken from the system: one per request (requests sheet) or per employee (staff sheet). */
export async function buildSheet(sheet: Pick<CompanySheet, 'source' | 'kind' | 'format_id' | 'columns'>, o: BuildOpts): Promise<Built> {
  const chains = sheet.columns.map(c => srcParts(c.src))
  const all = chains.flat()
  const empFields = [...new Set([...all.filter(p => p.startsWith('emp:')).map(p => p.slice(4)), ...all.filter(p => p.startsWith('doc:')),
    ...(all.includes('ref') ? ['referrer_name', 'referrer_code'] : []), 'full_name', 'employee_code'])]
  const hubs = await hubNames()
  const cells = (i: number, emp: Record<string, unknown> | undefined, r: HrRequest | undefined, rid = '') =>
    chains.map(ch => { for (const p of ch) { const v = valueOf(p, i, emp, r, hubs, o, rid); if (v !== '' && v !== '—') return v } return '' })

  if (sheet.source === 'staff') {
    const ids = o.ids ?? (await staffAdmin.exportRows(['employee_code', 'full_name'], { zone: o.zone, hub: o.hub, status: o.status, q: o.q })).map(b => String(b._id))
    const people = await companySheets.people(ids, empFields)
    const seen = ids.filter(id => people[id])
    return { rows: seen.map((id, i) => ({ id, label: String(people[id].full_name ?? ''), cells: cells(i, people[id], undefined, id) })), hidden: ids.length - seen.length }
  }
  const ofKind = (await hrReq.between(o.from ?? null, o.to ?? null)).filter(r => r.kind === sheet.kind && (!sheet.format_id || r.format_id === sheet.format_id))
  const direct = o.withDirect && DIRECT_KINDS.includes(sheet.kind ?? 'custom') ? await directChanges(sheet.kind!, o, ofKind, hubs) : []
  const list = [...ofKind.filter(r => (!o.hub || r.hub_id === o.hub) && (!o.statuses?.length || o.statuses.includes(r.status))), ...direct]
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
  const people = await companySheets.people([...new Set(list.map(r => r.employee_id).filter(Boolean) as string[])], empFields)
  return { rows: list.map((r, i) => { const emp = r.employee_id ? people[r.employee_id] : undefined
    return { id: r.id, label: String(r.data.full_name || emp?.full_name || r.request_no), status: r.status, direct: r.id.startsWith('direct:') || undefined, cells: cells(i, emp, r, r.id) } }), hidden: 0 }
}

/** The merged cells above the headings: the title and the grouped headings, placed as in the company's file. */
export function bandOf(sheet: Pick<CompanySheet, 'title' | 'title_at' | 'columns'>): Pick<LaidSheet, 'top' | 'topRows'> {
  const n = sheet.columns.length
  const groups: LaidSheet['top'] = []
  sheet.columns.forEach((c, i) => {
    const g = (c.group ?? '').trim(); if (!g) return
    const last = groups[groups.length - 1]
    if (last && last.text === g && last.c1 === i - 1) last.c1 = i; else groups.push({ text: g, c0: i, c1: i })
  })
  const top = [...groups]
  const title = (sheet.title ?? '').trim()
  if (title) {
    const grouped = (a: number, b: number) => groups.some(g => g.c0 <= b && g.c1 >= a)
    let at: [number, number] | null = sheet.title_at && sheet.title_at[0] >= 0 && sheet.title_at[1] < n && sheet.title_at[0] <= sheet.title_at[1] && !grouped(sheet.title_at[0], sheet.title_at[1]) ? sheet.title_at : null
    if (!at) {                                    // the longest run of columns with no grouped heading
      let s = -1
      for (let i = 0; i <= n; i++) {
        const free = i < n && !grouped(i, i)
        if (free && s < 0) s = i
        if (!free && s >= 0) { if (!at || i - 1 - s > at[1] - at[0]) at = [s, i - 1]; s = -1 }
      }
    }
    if (at) top.unshift({ text: title, c0: at[0], c1: at[1] })
  }
  return { top, topRows: top.length ? (groups.length ? 2 : 1) : 0 }
}

/** Downloads the sheet with these rows; SL is counted again so a sheet with some rows left out still runs 1, 2, 3. */
export function downloadSheet(sheet: Pick<CompanySheet, 'name' | 'title' | 'title_at' | 'columns' | 'file_name'> & Partial<Pick<CompanySheet, 'action'>>, rows: Array<Array<string | number>>): string {
  const slCols = sheet.columns.map((c, i) => (srcParts(c.src)[0] === 'sl' ? i : -1)).filter(i => i >= 0)
  const body = rows.map((r, ri) => r.map((v, ci) => (slCols.includes(ci) ? ri + 1 : v)))
  const base = (sheet.file_name || sheet.name).replace(/\.xlsx$/i, '').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'company-sheet'
  const file = `${base} ${today()}.xlsx`
  download(laidXlsxBlob([{ name: 'Sheet1', ...bandOf(sheet), heads: sheet.columns.map(c => c.head), rows: body, widths: sheet.columns.map(c => c.w), plainHeader: sheet.action === 'add_new' }]), file)
  return file
}

// ------------------------------------------------------------------ what a cell still needs (the "missing data" marks)
export type CellNeed = 'auto' | 'input' | 'none'
/** 'auto' = comes from the profile (empty = data is missing); 'input' = typed while making the file; 'none' = fixed / blank / serial. */
export function colNeed(c: Pick<SheetCol, 'src'>): CellNeed {
  const p = srcParts(c.src)
  if (p.some(x => x.startsWith('input:'))) return 'input'
  if (p.some(x => x.startsWith('emp:') || x.startsWith('doc:'))) return 'auto'
  return 'none'
}
/** The profile box a column reads (emp:cf:<code> → code), so a missing value can be collected. */
export function colProfileCode(c: Pick<SheetCol, 'src'>): string | null {
  const p = srcParts(c.src).find(x => x.startsWith('emp:cf:')); return p ? p.slice(7) : null
}
/** The input keys a format asks for while the file is made. */
export function inputKeys(cols: SheetCol[]): Array<{ key: string; col: SheetCol }> {
  const seen = new Set<string>(), out: Array<{ key: string; col: SheetCol }> = []
  for (const c of cols) for (const p of srcParts(c.src)) if (p.startsWith('input:')) { const key = p.slice(6); if (!seen.has(key)) { seen.add(key); out.push({ key, col: c }) } }
  return out
}

/** A format written for requests (req:<box> columns) used on people picked from the list: each request box becomes a typed input of the same name,
 *  so "New Hub Name" (req:to_hub) is asked for while the file is made. Formats already written for people are returned as they are. */
export function asPeopleSheet<T extends Pick<CompanySheet, 'source' | 'columns'>>(sheet: T): T & { source: 'staff' } {
  // request boxes that are simply facts about the person are read from the profile (the old hub is the hub he is in now)
  const PROFILE: Record<string, string> = { full_name: 'emp:full_name', employee_code: 'emp:employee_code', mobile: 'emp:mobile', position: 'emp:position_name',
    from_hub: 'emp:hub_name', hub: 'emp:hub_name', old_hub: 'emp:hub_name', nid: 'emp:nid_number', address: 'emp:permanent_address', joining_date: 'emp:joining_date' }
  // the rest is asked while the file is made
  const KEY: Record<string, string> = { last_date: 'effective_date', new_hub: 'to_hub', reason_type: 'reason', note: 'remarks' }
  const map = (part: string) => {
    if (part.startsWith('req:')) { const k = part.slice(4); return PROFILE[k] ?? `input:${KEY[k] ?? k}` }
    if (part === 'req.hub') return 'emp:hub_name'
    if (part === 'req.date') return 'input:effective_date'
    if (part === 'req.note' || part === 'req.decision') return 'input:remarks'
    if (part.startsWith('req.')) return 'blank'
    return part
  }
  if (sheet.source !== 'requests') return sheet as T & { source: 'staff' }
  return { ...sheet, source: 'staff' as const, columns: sheet.columns.map(c => {
    const parts = srcParts(c.src).map(map)
    const typed = parts.find(p => p.startsWith('input:'))
    return { ...c, src: joinSrc([...new Set(parts)]), ...(typed && /date/i.test(typed) ? { type: 'date' as const } : {}) }
  }) }
}

/** Headings that are asked for while the file is made, not read from the profile (new hub, effective date, reason). null = not one of them. */
export function guessInput(head: string): { src: string; type: InputType } | null {
  const h = norm(head)
  if (/(new|to|transfer|নতুন|গন্তব্য).*(hub|হাব)|(hub|হাব).*(new|to|নতুন)/.test(h) && !/old|present|from|পুরো|বর্তমান/.test(h)) return { src: 'input:to_hub', type: 'text' }
  if (/(effective|last working|from date|কার্যকর|শেষ কর্মদিবস)|^date$|তারিখ/.test(h) && !/birth|জন্ম|join|যোগদান/.test(h)) return { src: 'input:effective_date', type: 'date' }
  if (/reason|remark|কারণ|মন্তব্য/.test(h)) return { src: 'input:reason', type: 'text' }
  return null
}
