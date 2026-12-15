// EM-358 — the New ID wizard's calls. Every write goes through a path that already existed before the wizard:
//   hr_start_application → employees / employee_sensitive / employee_custom_field_values (row security: the preparer's open draft)
//   → employee_documents + the private "employee-docs" bucket → hr_propose_compensation → hr_submit_application
//   → hr_request_submit (the ID CREATE request the zonal inbox decides with hr_request_decide, which writes the joining file).
// No new table, function or bucket. The company Excel comes from Format Studio (company_sheets) and never writes anything.
import { supabase } from './supabase'
import { HrError, docs, hr, hrFriendly, pay, type Application, type Compensation, type CompanyFormatPerson, type DocAction, type EmpDocument, type Employee } from './hr'
import { fields, referrals, type CField, type FieldValue } from './extra'
import { hrReq, type HrRequest } from './hrreq'
import { ALT_MOBILE_BOX, BLOOD_BOX, NEW_ID_PLACEHOLDER, PAY_EXTRAS, REASON_BOX, REMARKS_BOX, amount, blankForm, cleanPhone, findBox, idDigits, referenceLine, requestData, type NewIdForm } from './newId'

const fail = (e: { message: string; code?: string } | null) => { if (e) throw new HrError(e.message, e.code) }
const text = (v: unknown) => (v === null || v === undefined ? '' : String(v))

export type Boxes = { all: CField[]; alt?: CField; blood?: CField; reason?: CField; remarks?: CField; extras: Record<string, CField | undefined> }
export function pickBoxes(all: CField[], zone: string | null): Boxes {
  const mine = all.filter(f => !f.archived_at && (!f.zone_id || f.zone_id === zone))
  const words = mine.filter(f => f.field_type === 'text' || f.field_type === 'textarea')
  return { all: mine, alt: findBox(mine, ALT_MOBILE_BOX), blood: findBox(mine, BLOOD_BOX), reason: findBox(words, REASON_BOX), remarks: findBox(words, REMARKS_BOX),
    extras: Object.fromEntries(PAY_EXTRAS.map(x => [x.key, findBox(mine.filter(f => f.field_type === 'number' || f.field_type === 'text'), x.match)])) }
}

export type Loaded = {
  employee: Employee; application: Application | null; form: Partial<NewIdForm>; documents: EmpDocument[]
  salary: Compensation | null; request: HrRequest | null; values: FieldValue[]; mine: boolean
}
const REQ_OPEN = ['submitted', 'processing']

async function requestOf(employee: string): Promise<HrRequest | null> {
  const { data, error } = await supabase.from('hr_requests').select('*').eq('employee_id', employee).eq('kind', 'id_create')
    .order('created_at', { ascending: false }).limit(1)
  fail(error); return ((data ?? [])[0] ?? null) as HrRequest | null
}

export type IdRequest = Pick<HrRequest, 'id' | 'request_no' | 'status' | 'employee_id' | 'hub_id' | 'data' | 'created_at' | 'decided_at' | 'decision_note' | 'result' | 'submitted_by'>
export type MyApplication = { application: Application; employee: Pick<Employee, 'id' | 'full_name' | 'mobile' | 'hub_id' | 'position_id' | 'employee_code' | 'status'> }

export const newIdApi = {
  /** Applications this person may see, newest first, with the person each is about. Row security decides the list. */
  applications: async (): Promise<MyApplication[]> => {
    const apps = await hr.applications()
    const ids = apps.map(a => a.employee_id)
    if (!ids.length) return []
    const { data, error } = await supabase.from('employees').select('id,full_name,mobile,hub_id,position_id,employee_code,status').in('id', ids.slice(0, 500))
    fail(error)
    const by = new Map(((data ?? []) as MyApplication['employee'][]).map(e => [e.id, e] as const))
    return apps.flatMap(a => { const e = by.get(a.employee_id); return e ? [{ application: a, employee: e }] : [] })
  },

  /** The ID CREATE requests this person may see (own, own hub's, or the zone's to decide), newest first. */
  requests: async (): Promise<IdRequest[]> => {
    const { data, error } = await supabase.from('hr_requests').select('id,request_no,status,employee_id,hub_id,data,created_at,decided_at,decision_note,result,submitted_by')
      .eq('kind', 'id_create').order('created_at', { ascending: false }).limit(200)
    fail(error); return (data ?? []) as IdRequest[]
  },

  /** One application with everything the wizard shows. Private boxes come back only to the preparer of an open draft (row security). */
  load: async (id: string, me: string | undefined, boxes: (zone: string | null) => Boxes): Promise<Loaded | null> => {
    const employee = await hr.employee(id)
    if (!employee) return null
    const application = await hr.applicationOf(id)
    const editable = !!me && application?.created_by === me && (application.status === 'draft' || application.status === 'returned')
    // An editable draft must never silently replace a failed read with empty values: a later save
    // can overwrite saved identity/pay answers. Read-only viewers retain the existing limited view.
    const read = <T,>(p: Promise<T>, fallback: T): Promise<T> => editable ? p : p.catch(() => fallback)
    const [sens, documents, comps, values, request] = await Promise.all([
      read(hr.sensitive(id), null), read(docs.list(id), [] as EmpDocument[]),
      read(pay.list(id), [] as Compensation[]), read(fields.values(id), [] as FieldValue[]), read(requestOf(id), null)])
    const b = boxes(employee.zone_id)
    const val = (f?: CField) => (f ? text(values.find(v => v.field_id === f.id)?.value) : '')
    const salary = comps.find(c => c.status === 'pending' || c.status === 'approved') ?? null
    const ref = /^(.*?)\s*\(ID:\s*([^)]+)\)\s*$/.exec(employee.reference_info ?? '')
    const form: Partial<NewIdForm> = {
      hub: employee.hub_id ?? '', position: employee.position_id ?? '', department: employee.department_id ?? '', manager: employee.reporting_manager_id ?? '',
      ...(employee.joining_date ? { joining_date: employee.joining_date } : {}),
      full_name: employee.full_name === NEW_ID_PLACEHOLDER ? '' : employee.full_name ?? '', full_name_bn: employee.full_name_bn ?? '', mobile: employee.mobile ?? '', email: employee.email ?? '',
      alt_mobile: employee.emergency_contact_phone ?? val(b.alt), blood_group: val(b.blood),
      ref_name: ref ? ref[1] : employee.reference_info ?? '', ref_code: ref ? ref[2] : '',
      ...(sens ? { date_of_birth: sens.date_of_birth ?? '', permanent_address: sens.permanent_address ?? '', nid_number: sens.nid_number ?? '',
        father_name: sens.father_name ?? '', mother_name: sens.mother_name ?? '' } : {}),
      ...(documents.some(d => d.doc_type === 'birth_certificate') && !documents.some(d => d.doc_type === 'nid_front') ? { identity: 'birth' as const } : {}),
      ...(salary ? { basic: String(salary.basic_salary), conveyance: String(salary.transport_allowance), commission: String(salary.commission) } : {}),
    }
    const extras = Object.fromEntries(PAY_EXTRAS.map(x => [x.key, val(b.extras[x.key]) || text(request?.data?.[x.key])]).filter(([, v]) => v !== ''))
    if (Object.keys(extras).length) form.extras = extras
    const reason = text(request?.data?.reason) || val(b.reason), remarks = text(request?.data?.remarks) || val(b.remarks)
    if (reason) form.reason = reason
    if (remarks) form.remarks = remarks
    return { employee, application, form, documents, salary, request, values, mine: !!me && application?.created_by === me }
  },

  /** The employment step is done: the draft is opened on the server (an applicant + a draft application), so photos can be attached and the work can go on from any device. */
  open: (f: NewIdForm, department: string | null) =>
    hr.startApplication({ name: f.full_name.trim(), mobile: cleanPhone(f.mobile), hub: f.hub, department, position: f.position }),

  /** Phase 2 (20261211140000): the draft opened at step 1 with only the hub, so the card pictures and number are kept on the server
   *  from the first step and nothing private waits in the browser. Opening again reuses the preparer's blank draft of that hub. */
  /** The early server draft, or null where the server does not have it yet (a database before 20261211140000): the page then opens the draft
   *  on the employment step, as before. */
  draft: async (hub: string): Promise<string | null> => {
    try { return await hr.newIdDraft(hub) }
    catch (x) { if ((x as { code?: string }).code === 'PGRST202') return null; throw x }
  },

  /** Auto save of the open draft: the same updates the application page made before the wizard. Boxes not reached yet (an early draft
   *  has no name, phone or post) are left as they are on the server instead of being written empty. */
  save: async (id: string, f: NewIdForm, department: string | null, b: Boxes, values: FieldValue[]) => {
    const n = (s: string) => s.trim() || null
    const given = (k: string, v: unknown) => (v === '' || v === null || v === undefined ? {} : { [k]: v })
    await hr.updateEmployee(id, {
      ...given('full_name', f.full_name.trim().length > 1 ? f.full_name.trim() : ''), full_name_bn: n(f.full_name_bn), ...given('mobile', cleanPhone(f.mobile)), email: n(f.email),
      ...given('hub_id', f.hub), ...given('position_id', f.position), ...given('department_id', department),
      joining_date: n(f.joining_date), reporting_manager_id: n(f.manager),
      emergency_contact_phone: n(cleanPhone(f.alt_mobile)), reference_info: n(referenceLine(f)) })
    if (f.date_of_birth || f.permanent_address.trim() || f.nid_number.trim() || f.father_name.trim() || f.mother_name.trim()) {
      await hr.saveSensitive(id, { nid_number: n(idDigits(f.nid_number)), date_of_birth: n(f.date_of_birth), permanent_address: n(f.permanent_address),
        father_name: n(f.father_name), mother_name: n(f.mother_name) })
    }
    const put = async (box: CField | undefined, raw: string) => {
      if (!box || raw.trim() === '') return
      const value: unknown = box.field_type === 'number' ? Number(raw) : raw.trim()
      if (typeof value === 'number' && Number.isNaN(value)) return
      const old = values.find(v => v.field_id === box.id)
      if (old && JSON.stringify(old.value) === JSON.stringify(value)) return
      await fields.saveValue(id, box.id, value, !!old)
      if (old) old.value = value; else values.push({ field_id: box.id, value })
    }
    await put(b.alt, cleanPhone(f.alt_mobile))
    await put(b.blood, f.blood_group)
    await put(b.reason, f.reason.trim().slice(0, 500))
    await put(b.remarks, f.remarks.trim().slice(0, 500))
    for (const x of PAY_EXTRAS) { const a = amount(f.extras[x.key]); if (a !== null && !Number.isNaN(a)) await put(b.extras[x.key], String(a)) }
  },

  /** What the database still wants before it takes the application. */
  missing: (id: string) => hr.missingFields(id),

  /** The salary proposal is written once, just before sending (a pending proposal cannot be edited, so it is not made while the form is still open). */
  proposeSalary: async (id: string, f: NewIdForm, existing: Compensation | null) => {
    if (existing) return
    const b = amount(f.basic)
    if (b === null || Number.isNaN(b)) throw new HrError('Basic লিখুন (না থাকলে 0 দিন)')
    // a preparer who may not read salary rows cannot see an earlier proposal: the database's "already pending" answer means it is there
    try { await pay.propose(id, f.joining_date, b, amount(f.conveyance) || 0, amount(f.commission) || 0, 'New ID application') }
    catch (x) { if (!/pending salary proposal/i.test(x instanceof Error ? x.message : String(x))) throw x }
  },

  /** Sends the ID CREATE request for a submitted application, once. Safe to call again after a dropped network. */
  ensureRequest: async (id: string, f: NewIdForm, names: { position: string; hub: string }): Promise<HrRequest> => {
    const have = await requestOf(id)
    if (have && REQ_OPEN.includes(have.status)) return have
    const format = (await hrReq.formats()).filter(x => x.kind === 'id_create').sort((a, b) => Number(b.code === 'ID_CREATE') - Number(a.code === 'ID_CREATE'))[0]
    if (!format) throw new HrError('“নতুন আইডি” রিকুয়েস্ট ফরম্যাট পাওয়া যায়নি — জোনাল ম্যানেজারকে জানান')
    try {
      await hrReq.submit({ format: format.id, employee: id, hub: f.hub, data: requestData(f, names), note: f.reason.trim(),
        ref: { employee: f.ref_id || null, name: f.ref_name.trim(), code: f.ref_code.trim() } })
    } catch (e) {
      // Refused, yet an open request is there: another phone (or an earlier press whose answer was lost) filed it a moment ago.
      // The database keeps one open request per applicant — that one is this application's request.
      const other = await requestOf(id).catch(() => null)
      if (other && REQ_OPEN.includes(other.status)) return other
      throw e
    }
    const made = await requestOf(id)
    if (!made) throw new HrError('রিকুয়েস্ট পাঠানো যায়নি — আবার চেষ্টা করুন')
    return made
  },

  /** Final step of the form, in an order that can always be repeated from the form itself after a dropped network:
   *  salary proposal (skipped when one is there) → the ID CREATE request (skipped when one is open) → the application is sent (the database checks completeness).
   *  Until the last call succeeds the draft stays open with everything typed, and pressing "submit" again finishes what is left without doing anything twice.
   *  A request whose application was never sent cannot be approved (hr_request_decide refuses it). */
  submit: async (id: string, f: NewIdForm, names: { position: string; hub: string }, salary: Compensation | null): Promise<{ request: HrRequest; referenceAsked: boolean }> => {
    await newIdApi.proposeSalary(id, f, salary)
    const request = await newIdApi.ensureRequest(id, f, names)
    const app = await hr.applicationOf(id)
    if (!app || app.status === 'draft' || app.status === 'returned') await hr.submitApplication(id)
    // The person who brought the applicant: asked through the existing reference request (HR approves it); never set directly here.
    let referenceAsked = false
    if (f.ref_id) { try { await referrals.requestReference(id, f.ref_id, null, 'New ID application'); referenceAsked = true } catch { referenceAsked = false } }
    return { request, referenceAsked }
  },

  lookupReference: (code: string) => referrals.lookup(code),
  myEmployeeId: () => referrals.myEmployeeId().catch(() => null),
  /** Active people of the hub, for "reporting manager". */
  managers: async (hub: string) => (hub ? (await hr.employees({ hub, status: 'active', limit: 300 })).map(e => ({ id: e.id, full_name: e.full_name, employee_code: e.employee_code })) : []),
  uploadPaper: (id: string, type: string, file: File) => docs.upload(id, type, file),
  /** A link that works for two minutes; the bucket is private, the file is checked against the caller every time, and opening an
   *  identity paper is written to the audit log first (view, download or share). */
  paperUrl: (path: string, action: DocAction = 'view') => docs.url(path, action),
  papers: (id: string) => docs.list(id),
  person: async (id: string): Promise<CompanyFormatPerson | null> => {
    const { data, error } = await supabase.from('employees').select('id,employee_code,full_name,full_name_bn,mobile,hub_id,zone_id,status').eq('id', id).maybeSingle()
    fail(error); return data as CompanyFormatPerson | null
  },
  hubPeople: async (hub: string): Promise<CompanyFormatPerson[]> => {
    const { data, error } = await supabase.from('employees').select('id,employee_code,full_name,full_name_bn,mobile,hub_id,zone_id,status')
      .eq('hub_id', hub).is('archived_at', null).order('full_name').limit(1000)
    fail(error); return (data ?? []) as CompanyFormatPerson[]
  },
}

export const mergeForm = (today: string, server: Partial<NewIdForm>): NewIdForm => ({ ...blankForm(today), ...server, extras: { ...(server.extras ?? {}) } })

const BN: Array<[RegExp, string]> = [
  [/employee_sensitive_nid_number_key|nid_number.*(unique|duplicate)|duplicate.*nid/i, 'এই এনআইডি / জন্ম নিবন্ধন নম্বরে আগে থেকেই একটি আবেদন বা কর্মী আছে'],
  [/employees_mobile_uniq/i, 'এই মোবাইল নম্বরে আগে থেকেই একজন কর্মী বা আবেদন আছে'],
  [/Application is incomplete/i, 'আবেদনে কিছু তথ্য বাকি আছে — নিচের তালিকা দেখে পূরণ করুন'],
  [/Only the preparer/i, 'যিনি আবেদন খুলেছেন শুধু তিনিই জমা দিতে পারবেন'],
  [/min_age|at least .* years old|\bage\b/i, 'বয়স কোম্পানির নিয়মের কম'],
  [/NID|nid_pattern/i, 'এনআইডি / জন্ম নিবন্ধন নম্বর সঠিক নয়'],
  [/Failed to fetch|NetworkError|network/i, 'ইন্টারনেট সংযোগ নেই — লেখা এই ফোনে সেভ আছে, সংযোগ এলে আবার চেষ্টা করুন'],
]
const DUPLICATE_NID = /employee_sensitive_nid_number_key|nid_number.*(unique|duplicate)|duplicate.*nid/i
/** The database refused the identity number because it is already on file (unique key). The page then goes back to the number's own step. */
export const isDuplicateNid = (err: unknown) => DUPLICATE_NID.test(err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : String(err))
/** Database messages in plain Bangla. A duplicate says only that one exists — never whose it is. */
export function newIdFriendly(err: unknown): string {
  const msg = err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : String(err)
  if (/[ঀ-৿]/.test(msg)) return msg
  const hit = BN.find(([re]) => re.test(msg))
  return hit ? hit[1] : hrFriendly(err)
}
