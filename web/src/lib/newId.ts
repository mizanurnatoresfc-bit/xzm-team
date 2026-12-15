// EM-358 — New ID application in seven steps (Employment Management → Employee ID & Files Management).
// This file holds only the rules of the form: the steps, what each step must have, and how the answers are handed to the
// EXISTING application path (employees draft → employee_sensitive → employee_documents → employee_compensation →
// hr_submit_application → the ID CREATE request the zonal inbox already decides). Nothing here talks to the database, so the
// rules are also run by tests/newId.test.mjs. The company's Excel layout is NOT described here: it stays in Format Studio.

// Owner's final order (Release 01): identity paper first, so OCR fills the person's details before anything is typed.
export const NEW_ID_STEPS: ReadonlyArray<readonly [string, string]> = [
  ['এনআইডি / জন্ম নিবন্ধন', 'NID front & back'], ['কর্মীর ছবি', 'Employee photo'], ['ব্যক্তিগত তথ্য', 'Personal information'],
  ['চাকরির তথ্য', 'Employment information'], ['বেতন ও কমিশন', 'Salary & commission'], ['প্রিভিউ, ডাউনলোড ও জমা', 'Preview, download & submit'], ['অনুমোদন ও আইডি', 'Approval & official ID'],
]
export const STEP = { identity: 0, photo: 1, personal: 2, employment: 3, pay: 4, preview: 5, approval: 6 } as const
export const LAST_FORM_STEP = STEP.preview
export const APPROVAL_STEP = STEP.approval
/** The server draft needs a hub. A preparer with one hub gets it when the first step is saved (hr_new_id_draft); one who picks the hub on the
 *  employment step gets it when that step is saved. Until then photos and answers stay in this page's memory only. */
export const OPEN_AFTER_STEP = STEP.employment
/** The name an early draft carries until the real one is typed (private.new_id_placeholder() on the server). It is never shown as a name. */
export const NEW_ID_PLACEHOLDER = 'নতুন আবেদন (খসড়া)'

export type IdentityKind = 'nid' | 'birth'
export type NewIdForm = {
  hub: string; position: string; department: string; joining_date: string; manager: string
  full_name: string; full_name_bn: string; mobile: string; alt_mobile: string; email: string; blood_group: string; date_of_birth: string; permanent_address: string
  /** Parents' names as printed on the card (optional; kept with the other private details in employee_sensitive). */
  father_name: string; mother_name: string
  ref_code: string; ref_name: string; ref_id: string; identity: IdentityKind; nid_number: string
  basic: string; conveyance: string; commission: string
  /** Phn bill, Pick & Drop, Return, Weight Bonus, Entry Com. — keyed by PAY_EXTRAS[].key */
  extras: Record<string, string>
  reason: string; remarks: string
  /** The person preparing the form has checked what OCR filled in (asked only when OCR filled something). */
  verified: boolean
}
export const blankForm = (today = ''): NewIdForm => ({
  hub: '', position: '', department: '', joining_date: today, manager: '',
  full_name: '', full_name_bn: '', mobile: '', alt_mobile: '', email: '', blood_group: '', date_of_birth: '', permanent_address: '',
  father_name: '', mother_name: '',
  ref_code: '', ref_name: '', ref_id: '', identity: 'nid', nid_number: '',
  basic: '', conveyance: '', commission: '', extras: {}, reason: '', remarks: '', verified: false,
})

/** Private answers (identity, date of birth, address, pay) are never written to the browser's storage: they live in memory until the step is saved
 *  on the server. The draft kept on the device holds only what is not private, so a shared phone never keeps them. */
/** What never goes to browser storage: identity, date of birth, address, pay, and who the person is (name, phones, email, reference, reason, remarks).
 *  It lives in this page's memory and in the server draft; the device keeps only the choices (hub, post, dates, …). */
const PRIVATE_KEYS = ['nid_number', 'date_of_birth', 'permanent_address', 'basic', 'conveyance', 'commission', 'extras',
  'full_name', 'full_name_bn', 'father_name', 'mother_name', 'mobile', 'alt_mobile', 'email', 'ref_code', 'ref_name', 'ref_id', 'reason', 'remarks'] as const
export type SecretPart = Pick<NewIdForm, typeof PRIVATE_KEYS[number]>
export const secretOf = (f: NewIdForm): SecretPart => Object.fromEntries(PRIVATE_KEYS.map(k => [k, f[k]])) as SecretPart
export const forDevice = (f: NewIdForm): NewIdForm => ({ ...f, ...Object.fromEntries(PRIVATE_KEYS.map(k => [k, k === 'extras' ? {} : ''])) })

/** The five pay columns the profile has no fixed box for. `match` finds the profile box (Format Studio → "new profile box") that holds it, if the
 *  company made one; without a box the value still travels with the request, so nothing typed is lost. */
export const PAY_EXTRAS: ReadonlyArray<{ key: string; head: string; bn: string; match: RegExp }> = [
  { key: 'phn_bill', head: 'Phn bill', bn: 'ফোন বিল', match: /^(phn|phone|mobile)[ _]?bill$|ফোন বিল|মোবাইল বিল/ },
  { key: 'pick_drop', head: 'Pick & Drop', bn: 'পিক ও ড্রপ', match: /^pick[ _&and]*drop$|পিক.*ড্রপ/ },
  { key: 'return', head: 'Return', bn: 'রিটার্ন', match: /^return([ _]?(com|commission))?$|^রিটার্ন/ },
  { key: 'weight_bonus', head: 'Weight Bonus', bn: 'ওয়েট বোনাস', match: /^weight[ _]?bonus$|ওয়েট বোনাস|ওজন বোনাস/ },
  { key: 'entry_com', head: 'Entry Com.', bn: 'এন্ট্রি কমিশন', match: /^entry[ _]?(com|commission)$|এন্ট্রি কম/ },
]
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9ঀ-৿&]+/g, ' ').trim()
export type BoxLike = { id: string; code: string; label: string; label_bn?: string | null; field_type: string; archived_at?: string | null }
/** The profile box for a heading, by its code or either label. */
export function findBox<T extends BoxLike>(boxes: T[], match: RegExp): T | undefined {
  return boxes.find(b => !b.archived_at && [b.code.replace(/_/g, ' '), b.label, b.label_bn ?? ''].some(x => x && match.test(norm(x))))
}
export const ALT_MOBILE_BOX = /^alt(ernative)?[ _]?(mobile|phone)([ _]?number)?$|বিকল্প (মোবাইল|ফোন)/
export const BLOOD_BOX = /^blood[ _]?group$|রক্তের গ্রুপ/
/** Reason and Remarks of the company sheet: kept in the profile so the company Excel can show them (boxes made by migration 20261209120000). */
export const REASON_BOX = /^(new id )?reason$|^আইডি খোলার কারণ$|^কারণ$/
export const REMARKS_BOX = /^(new id )?remarks?$|^মন্তব্য$/

export const MOBILE = /^01[3-9][0-9]{8}$/
const digits = (s: string) => s.replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/\D/g, '')
/** An identity number as the database keeps it: digits only, Bangla digits read as the same number (never dropped). */
export const idDigits = (s: string) => digits(s)
export const cleanPhone = (s: string) => { const d = digits(s); return d.startsWith('880') ? d.slice(2) : d.startsWith('88') ? d.slice(2) : d }
/** '' = not known yet (kept apart from a real zero); a number text = that amount. */
export function amount(s: string | undefined): number | null {
  const t = (s ?? '').replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/,/g, '').trim()
  if (t === '') return null
  return /^[0-9]+(\.[0-9]{1,2})?$/.test(t) ? Number(t) : NaN
}
const badAmount = (s: string | undefined) => Number.isNaN(amount(s))

export type StepCtx = {
  /** The post is an Admin (official) post: Gmail is asked. */
  admin: boolean
  /** Reporting managers can be chosen for this hub (the database asks for one when the zone has active staff). */
  managers: boolean
  /** The post carries no department of its own and the company has departments to choose from. */
  askDepartment?: boolean
  /** Paper types already given for this application (uploaded, or held in memory until the draft is opened). */
  docs: ReadonlySet<string>
  /** OCR filled at least one box: the preparer must confirm the details were checked against the card. */
  ocr?: boolean
  /** The card is still being read on this phone: the number it is about to give is not asked for yet, so the photo and the next
   *  steps can go on meanwhile. It is asked for as soon as the reading ends, and always before sending. */
  reading?: boolean
  /** Blood group is a profile box of the company. */
  blood: boolean
  /** Youngest age the company takes (hr.min_age_years). */
  minAge?: number
  today: string
}
export type Errors = Partial<Record<string, string>>

function age(dob: string, today: string): number {
  const [y, m, d] = dob.split('-').map(Number), [ty, tm, td] = today.split('-').map(Number)
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0)
}

/** What is wrong on a step, by box. Empty = the step may be left. The database checks everything again on submit. */
export function stepErrors(step: number, f: NewIdForm, c: StepCtx): Errors {
  const e: Errors = {}
  if (step === STEP.identity) {
    if (f.identity === 'birth') { if (!c.docs.has('birth_certificate')) e.birth_certificate = 'জন্ম নিবন্ধনের ছবি দিন' }
    else {
      if (!c.docs.has('nid_front')) e.nid_front = 'এনআইডির সামনের ছবি দিন'
      if (!c.docs.has('nid_back')) e.nid_back = 'এনআইডির পেছনের ছবি দিন'
    }
    const n = digits(f.nid_number)
    if (c.reading && f.identity === 'nid' && !f.nid_number.trim()) { /* the reading in flight may still give it */ }
    else if (f.identity === 'nid' ? ![10, 13, 17].includes(n.length) : n.length !== 17) {
      e.nid_number = f.identity === 'nid' ? 'এনআইডি নম্বর ১০, ১৩ বা ১৭ অঙ্কের হবে' : 'জন্ম নিবন্ধন নম্বর ১৭ অঙ্কের হবে'
    }
  } else if (step === STEP.photo) {
    if (!c.docs.has('photo')) e.photo = 'কর্মীর ছবি দিন'
  } else if (step === STEP.personal) {
    if (f.full_name.trim().length < 2) e.full_name = 'পূর্ণ নাম লিখুন'
    if (!MOBILE.test(cleanPhone(f.mobile))) e.mobile = 'সঠিক মোবাইল নম্বর দিন (যেমন 01711000000)'
    if (f.alt_mobile.trim() && !MOBILE.test(cleanPhone(f.alt_mobile))) e.alt_mobile = 'বিকল্প মোবাইল নম্বর দিন'
    else if (f.alt_mobile.trim() && cleanPhone(f.alt_mobile) === cleanPhone(f.mobile)) e.alt_mobile = 'বিকল্প নম্বরটি মূল নম্বর থেকে আলাদা হতে হবে'
    if (c.blood && !f.blood_group) e.blood_group = 'রক্তের গ্রুপ বেছে নিন'
    if (!f.date_of_birth) e.date_of_birth = 'জন্মতারিখ দিন'
    else if (f.date_of_birth > c.today) e.date_of_birth = 'জন্মতারিখ আজকের পরে হতে পারে না'
    else if (c.minAge && age(f.date_of_birth, c.today) < c.minAge) e.date_of_birth = `বয়স কমপক্ষে ${c.minAge} বছর হতে হবে`
    if (f.permanent_address.trim().length < 5) e.permanent_address = 'স্থায়ী ঠিকানা লিখুন'
    if (c.ocr && !f.verified) e.verified = 'কার্ডের সাথে মিলিয়ে দেখে টিক দিন'
  } else if (step === STEP.employment) {
    if (!f.hub) e.hub = 'হাব বেছে নিন'
    if (!f.position) e.position = 'পদবি বেছে নিন'
    if (c.askDepartment && !f.department) e.department = 'বিভাগ বেছে নিন'
    if (!f.joining_date) e.joining_date = 'যোগদানের তারিখ দিন'
    if (c.managers && !f.manager) e.manager = 'রিপোর্টিং ম্যানেজার বেছে নিন'
    if (c.admin && !/^[a-z0-9._%+-]+@gmail\.com$/i.test(f.email.trim())) e.email = 'অ্যাডমিন পদের জন্য Gmail ঠিকানা দিন (…@gmail.com)'
    if (!c.admin && f.email.trim() && !/^\S+@\S+\.\S+$/.test(f.email.trim())) e.email = 'ইমেইল ঠিকানা সঠিক নয়'
    if (!f.ref_id && f.ref_name.trim().length < 2) e.ref_name = 'রেফারেন্সের আইডি দিয়ে খুঁজুন, অথবা নাম লিখুন'
  } else if (step === STEP.pay) {
    const b = amount(f.basic)
    if (b === null) e.basic = 'Basic লিখুন (না থাকলে 0 দিন)'
    else if (Number.isNaN(b)) e.basic = 'শুধু সংখ্যা লিখুন'
    if (badAmount(f.conveyance)) e.conveyance = 'শুধু সংখ্যা লিখুন'
    if (badAmount(f.commission)) e.commission = 'শুধু সংখ্যা লিখুন'
    for (const x of PAY_EXTRAS) if (badAmount(f.extras[x.key])) e[`extras.${x.key}`] = 'শুধু সংখ্যা লিখুন'
  } else if (step === STEP.preview) {
    if (f.reason.trim().length < 3) e.reason = 'আইডি খোলার কারণ লিখুন'
  }
  return e
}
/** The first step that still has something wrong, or -1. `upto` looks only at the steps before the one the person is on. */
export function firstBadStep(f: NewIdForm, c: StepCtx, upto: number = LAST_FORM_STEP + 1): number {
  for (let i = 0; i < Math.min(upto, LAST_FORM_STEP + 1); i++) if (Object.keys(stepErrors(i, f, c)).length) return i
  return -1
}

/** Where a gap reported by the database (hr_application_missing_fields) is fixed. */
export function missingStep(code: string): number {
  if (/^(hub|hub_id|position|position_id|department|department_id|joining_date|reporting_manager|email|reference)$/.test(code)) return STEP.employment
  if (/^(full_name|mobile|date_of_birth|permanent_address|present_address|emergency_contact.*|field:(alt_mobile|blood_group))$/.test(code)) return STEP.personal
  if (/^(nid|nid_number)$/.test(code) || /^document:(nid_front|nid_back|birth_certificate)$/.test(code)) return STEP.identity
  if (code.startsWith('document:') || code === 'photo') return STEP.photo
  if (code === 'basic_salary') return STEP.pay
  return code.startsWith('field:') ? STEP.personal : STEP.preview
}

/** OCR suggestions laid over the form. A box the person typed (or already confirmed) is never overwritten; a box OCR filled before may be
 *  refreshed by a newer reading. Returns the new form and the boxes OCR filled. The raw recognized text never reaches this function. */
export type OcrBox = 'nid_number' | 'full_name' | 'full_name_bn' | 'father_name' | 'mother_name' | 'date_of_birth' | 'permanent_address'
export function applyOcr(f: NewIdForm, suggestions: Partial<Record<OcrBox, { value: string }>>, filled: ReadonlySet<OcrBox>): { form: NewIdForm; filled: Set<OcrBox> } {
  const out = { ...f }, now = new Set(filled)
  for (const [k, s] of Object.entries(suggestions) as Array<[OcrBox, { value: string } | undefined]>) {
    if (!s?.value) continue
    if (out[k].trim() && !filled.has(k)) continue
    if (out[k] !== s.value) { out[k] = s.value; out.verified = false }
    now.add(k)
  }
  return { form: out, filled: now }
}

/** Takes back what an earlier reading had filled, when its card side is replaced or two readings disagree (#383). Only boxes a reading
 *  filled are emptied — a box the person typed or corrected is not in `filled` and stays. What changed must be confirmed again. */
export function dropOcr(f: NewIdForm, filled: ReadonlySet<OcrBox>, drop: readonly OcrBox[]): { form: NewIdForm; filled: Set<OcrBox> } {
  const out = { ...f }, now = new Set(filled)
  for (const k of drop) { if (!now.has(k)) continue; out[k] = ''; out.verified = false; now.delete(k) }
  return { form: out, filled: now }
}

/** What goes with the ID CREATE request (hr_requests.data): the answers the request form names, plus what the profile has no box for. */
export function requestData(f: NewIdForm, names: { position: string; hub: string }): Record<string, string> {
  const out: Record<string, string> = {
    full_name: f.full_name.trim(), mobile: cleanPhone(f.mobile), position: names.position, hub: names.hub, joining_date: f.joining_date,
    address: f.permanent_address.trim(), reason: f.reason.trim(), remarks: f.remarks.trim(),
    identity_paper: f.identity === 'birth' ? 'Birth Certificate' : 'NID',
  }
  for (const x of PAY_EXTRAS) { const a = amount(f.extras[x.key]); if (a !== null && !Number.isNaN(a)) out[x.key] = String(a) }
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== ''))
}

/** Reference as one line for the profile ("Name (ID: 1023)") when the person was typed, not found. */
export const referenceLine = (f: Pick<NewIdForm, 'ref_name' | 'ref_code'>) =>
  [f.ref_name.trim(), f.ref_code.trim() ? `(ID: ${f.ref_code.trim().toUpperCase()})` : ''].filter(Boolean).join(' ')

export type AppStage = 'draft' | 'returned' | 'submitted' | 'approved' | 'rejected'
/** Where an application stands, from what the viewer is allowed to read. After sending, a hub manager may no longer read the application row itself
 *  (only its request and the person), so the request and the person's status answer when the application does not. */
export function stageOf(application: AppStage | null | undefined, request: string | null | undefined, employee: string): AppStage {
  if (application) return application
  if (request === 'done') return 'approved'
  if (request === 'rejected' || request === 'cancelled' || employee === 'rejected') return 'rejected'
  if (request === 'submitted' || request === 'processing') return 'submitted'
  return employee === 'applicant' ? 'draft' : 'approved'
}
/** The four lines of step 7, in order, with which are done. An application number, the internal record and the company's official ID are three things. */
export function approvalTrack(stage: AppStage, hasRequest: boolean, code: string | null): Array<{ key: string; bn: string; en: string; state: 'done' | 'now' | 'wait' | 'bad' }> {
  const sent = stage === 'submitted' || stage === 'approved' || stage === 'rejected'
  return [
    { key: 'sent', bn: 'আবেদন জমা', en: 'Application sent', state: sent ? 'done' : 'now' },
    { key: 'inbox', bn: 'জোনাল ইনবক্সে পৌঁছেছে', en: 'In the zonal inbox', state: !sent ? 'wait' : hasRequest || stage !== 'submitted' ? 'done' : 'now' },
    { key: 'decide', bn: stage === 'rejected' ? 'আবেদন বাতিল হয়েছে' : 'যাচাই ও অনুমোদন', en: stage === 'rejected' ? 'Rejected' : 'Review & approval',
      state: stage === 'approved' ? 'done' : stage === 'rejected' ? 'bad' : sent && hasRequest ? 'now' : 'wait' },
    { key: 'id', bn: code ? `অফিসিয়াল আইডি: ${code}` : 'অফিসিয়াল আইডি', en: code ? `Official ID: ${code}` : 'Official ID', state: stage === 'approved' && code ? 'done' : 'wait' },
  ]
}
