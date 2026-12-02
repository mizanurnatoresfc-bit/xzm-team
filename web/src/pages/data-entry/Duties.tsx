import { useState } from 'react'
import { usePrefs } from '../../lib/prefs'
import { Modal, useLoad } from '../accounts/ui'
import {
  canDecideDuty, dutyErrorText, dutyPayload, dutyStatusNames, importanceNames, impactNames, recurrenceNames, weekdayNames,
  type DutyBoardItem, type DutyForm, type DutyStatus,
} from '../../lib/dataEntryPart2'
import { entryLevels, levelNames, type EntryLevel } from '../../lib/dataEntryOps'
import { ActButton, Chip, Field2, Form2, Num, clock, rpc, text, usePoll } from './part2Shared'
import './data-entry.css'

type Choice = { id: string; name: string }
type Member = Choice & { level?: EntryLevel; is_active: boolean; primary_hub_id?: string }
type Def = {
  id: string; title: string; detail: string; recurrence: string; weekdays: number[]; once_date: string | null; due_time: string | null; minutes: number
  importance: string; impact: string; require_proof: boolean; all_team: boolean; hub_ids: string[]; levels: string[]; member_ids: string[]
  starts_on: string; ends_on: string | null; active: boolean; revision: number; today: { assigned: number; verified: number; submitted: number }
}
type BoardItem = DutyBoardItem & {
  name: string; level: EntryLevel; title: string; detail: string; importance: string; impact: string; minutes: number; due_at: string | null
  report: string; proof: string; require_proof: boolean; submitted_at: string | null; decided_at: string | null; decision_note: string; return_count: number
}
const tone = (s: DutyStatus) => s === 'verified' ? 'ok' : s === 'returned' ? 'bad' : s === 'submitted' ? 'info' : s === 'cancelled' ? 'neutral' : 'warn'
const importanceTone = (i: string) => i === 'critical' ? 'bad' : i === 'high' ? 'warn' : 'neutral'

/** Zonal Manager: create and change the zone's duties. A duty is made once and appears for every worker it names. */
export function DutyManager({ zone, hubs, members }: { zone: string; hubs: Choice[]; members: Member[] }) {
  const { L, n } = usePrefs()
  const list = useLoad(() => rpc<{ duties: Def[] }>('data_entry_duty_list', { p_zone: zone }), [zone])
  const [editing, setEditing] = useState<Def | 'new' | null>(null)
  const duties = list.data?.duties ?? []
  const hubName = (id: string) => hubs.find(h => h.id === id)?.name ?? '—'
  const who = (d: Def) => [d.all_team ? L('পুরো টিম', 'Whole team') : '', ...d.hub_ids.map(hubName), ...d.levels.map(l => L(...levelNames[l as EntryLevel])),
    ...d.member_ids.map(id => members.find(m => m.id === id)?.name ?? '—')].filter(Boolean).join(' · ')
  return <section className="de2 panel data-entry-panel" aria-label={L('দায়িত্ব ব্যবস্থাপনা', 'Duty management')}>
    <h2>📋 {L('দায়িত্ব তৈরি ও বণ্টন', 'Create and assign duties')}</h2>
    <p className="de2-note">{L('হাব, টিম, ব্যক্তি বা কর্মীর ধরন অনুযায়ী দায়িত্ব দিন। দৈনিক, নির্দিষ্ট বার বা এককালীন। দায়িত্বের সময় কর্মীর টার্গেটের সক্ষমতা থেকে বাদ যায়।',
      'Assign by hub, team, person or level — daily, on chosen weekdays or one time. A duty’s minutes leave the person’s entry capacity.')}</p>
    <div className="de2-actions"><button type="button" onClick={() => setEditing('new')}>＋ {L('নতুন দায়িত্ব', 'New duty')}</button></div>
    {list.error ? <p className="da-error" role="alert">{String((list.error as Error).message)}</p> : null}
    {!list.loading && !duties.length && <p>{L('এখনো কোনো দায়িত্ব তৈরি হয়নি।', 'No duties created yet.')}</p>}
    <ul className="de2-list">{duties.map(d => <li key={d.id}>
      <div className="de2-row"><b>{d.title}</b>
        <span><Chip tone={importanceTone(d.importance)}>{L(...importanceNames[d.importance])}</Chip> {!d.active && <Chip tone="neutral">{L('বন্ধ', 'Paused')}</Chip>}</span></div>
      <p className="de2-note">{L(...recurrenceNames[d.recurrence])}
        {d.recurrence === 'weekly' && ': ' + d.weekdays.map(w => L(...weekdayNames.find(x => x[0] === w)![1])).join(', ')}
        {d.recurrence === 'once' && d.once_date ? ': ' + d.once_date : ''}
        {d.due_time ? ' · ' + L('সময়', 'by') + ' ' + d.due_time : ''} · {n(d.minutes)} {L('মিনিট', 'min')} · {L(...impactNames[d.impact])}{d.require_proof ? ' · ' + L('প্রমাণ লাগবে', 'proof required') : ''}</p>
      <p className="de2-note">{L('কাকে', 'For')}: {who(d)}</p>
      <p className="de2-note">{L('এই শিফটে', 'This shift')}: {n(d.today.assigned)} {L('জনকে', 'assigned')} · {n(d.today.submitted)} {L('যাচাই বাকি', 'to verify')} · {n(d.today.verified)} {L('যাচাইকৃত', 'verified')}</p>
      <div className="de2-actions">
        <button type="button" className="secondary" onClick={() => setEditing(d)}>{L('সম্পাদনা', 'Edit')}</button>
        <ActButton tone="secondary" onClick={async () => { await rpc('data_entry_duty_save', { p_zone: zone, p_id: d.id, p: { active: !d.active, revision: d.revision } }); await list.reload() }}>
          {d.active ? L('বন্ধ রাখুন', 'Pause') : L('চালু করুন', 'Resume')}</ActButton>
      </div>
    </li>)}</ul>
    {editing && <DutyEditor zone={zone} hubs={hubs} members={members} def={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await list.reload() }} />}
  </section>
}

/** A duty given to this one person only (no whole team, hub or level). */
const personalOnly = (d: Def, member: string) => !d.all_team && !d.hub_ids.length && !d.levels.length && d.member_ids.length === 1 && d.member_ids[0] === member

/** DE-SET-01 My team: the duties given to one person by name — add, edit, remove — with the person already chosen.
 *  Same list and save as the duty manager (data_entry_duty_list / data_entry_duty_save). Removing takes the person off a shared
 *  duty; a duty that was only theirs is paused (kept, can be resumed), never deleted. */
export function PersonalDuties({ zone, hubs, members, member }: { zone: string; hubs: Choice[]; members: Member[]; member: Member }) {
  const { L, n } = usePrefs()
  const list = useLoad(() => rpc<{ duties: Def[] }>('data_entry_duty_list', { p_zone: zone }), [zone])
  const [editing, setEditing] = useState<Def | 'new' | null>(null)
  const mine = (list.data?.duties ?? []).filter(d => d.member_ids.includes(member.id))
  const shared = (list.data?.duties ?? []).filter(d => d.active && !d.member_ids.includes(member.id) && (d.all_team || d.levels.includes(member.level ?? 'junior')
    || (member.primary_hub_id != null && d.hub_ids.includes(member.primary_hub_id))))
  async function remove(d: Def) {
    const p = personalOnly(d, member.id) ? { active: false, revision: d.revision } : { member_ids: d.member_ids.filter(id => id !== member.id), revision: d.revision }
    await rpc('data_entry_duty_save', { p_zone: zone, p_id: d.id, p })
    await list.reload()
  }
  return <section className="de2 de-member-sub" aria-label={L('ব্যক্তিগত দায়িত্ব', 'Personal duties')}>
    <h4>📋 {L('ব্যক্তিগত দায়িত্ব', 'Personal duties')}</h4>
    {list.error ? <p className="da-error" role="alert">{String((list.error as Error).message)}</p> : null}
    {list.loading && !list.data && <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>}
    {list.data && !mine.length && <p className="de2-note">{L('নাম ধরে কোনো দায়িত্ব দেওয়া নেই।', 'No duty given by name.')}</p>}
    <ul className="de2-list">{mine.map(d => <li key={d.id}>
      <div className="de2-row"><b>{d.title}</b>
        <span><Chip tone={importanceTone(d.importance)}>{L(...importanceNames[d.importance])}</Chip> {!d.active && <Chip tone="neutral">{L('বন্ধ', 'Paused')}</Chip>}
          {!personalOnly(d, member.id) && <Chip tone="info">{L('অন্যদের সাথে', 'Shared')}</Chip>}</span></div>
      <p className="de2-note">{L(...recurrenceNames[d.recurrence])}{d.due_time ? ' · ' + L('সময়', 'by') + ' ' + d.due_time : ''} · {n(d.minutes)} {L('মিনিট', 'min')}</p>
      <div className="de2-actions">
        <button type="button" className="secondary" onClick={() => setEditing(d)}>{L('সম্পাদনা', 'Edit')}</button>
        {d.active ? <ActButton tone="secondary" onClick={() => remove(d)}>{L('সরিয়ে দিন', 'Remove')}</ActButton>
          : <ActButton tone="secondary" onClick={async () => { await rpc('data_entry_duty_save', { p_zone: zone, p_id: d.id, p: { active: true, revision: d.revision } }); await list.reload() }}>{L('আবার চালু', 'Resume')}</ActButton>}
      </div>
    </li>)}</ul>
    <div className="de2-actions"><button type="button" onClick={() => setEditing('new')}>＋ {L('এই কর্মীকে দায়িত্ব দিন', 'Give this person a duty')}</button></div>
    {shared.length > 0 && <p className="de2-note">{L('দল/হাব/ধরন অনুযায়ী আরও প্রযোজ্য', 'Also applies through team, hub or level')}: {shared.map(d => d.title).join(', ')}</p>}
    {editing && <DutyEditor zone={zone} hubs={hubs} members={members} def={editing === 'new' ? null : editing} fixedMember={member}
      onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await list.reload() }} />}
  </section>
}

function DutyEditor({ zone, hubs, members, def, onClose, onSaved, fixedMember }: { zone: string; hubs: Choice[]; members: Member[]; def: Def | null; onClose: () => void; onSaved: () => Promise<void>; fixedMember?: Member }) {
  const { L } = usePrefs()
  // Opened from a person (My team): a new or personal duty is theirs, the "who" part is not asked again.
  const fixed = fixedMember && (!def || personalOnly(def, fixedMember.id)) ? fixedMember : null
  const [recurrence, setRecurrence] = useState(def?.recurrence ?? 'daily')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function save(form: FormData) {
    if (busy) return
    const picks = (name: string) => form.getAll(name).map(String)
    const draft: DutyForm = {
      title: text(form, 'title'), detail: text(form, 'detail'), recurrence, weekdays: picks('weekday').map(Number), once_date: text(form, 'once_date'),
      due_time: text(form, 'due_time'), minutes: text(form, 'minutes'), importance: text(form, 'importance'), impact: text(form, 'impact'), require_proof: form.has('proof'),
      all_team: form.has('all_team'), hub_ids: picks('hub'), levels: picks('level'), member_ids: picks('member'), starts_on: text(form, 'starts_on'), ends_on: text(form, 'ends_on'), active: true,
    }
    const payload = dutyPayload(draft)
    if (!payload.ok) { setError(L(...dutyErrorText[payload.error])); return }
    setBusy(true); setError('')
    try {
      await rpc('data_entry_duty_save', { p_zone: zone, p_id: def?.id ?? null, p: def ? { ...payload.values, revision: def.revision } : payload.values })
      await onSaved()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return <Modal title={def ? L('দায়িত্ব সম্পাদনা', 'Edit duty') : L('নতুন দায়িত্ব', 'New duty')} onClose={onClose} wide
    actions={<button type="button" className="secondary" onClick={onClose}>{L('বন্ধ করুন', 'Close')}</button>}>
    <form onSubmit={e => { e.preventDefault(); void save(new FormData(e.currentTarget)) }} className="de2-form">
      <fieldset className="data-entry-action" disabled={busy}>
        <Field2 label={L('দায়িত্বের নাম', 'Duty name')}><input name="title" defaultValue={def?.title ?? ''} required minLength={2} maxLength={120} /></Field2>
        <Field2 label={L('বিবরণ (ঐচ্ছিক)', 'Details (optional)')}><textarea name="detail" rows={2} maxLength={500} defaultValue={def?.detail ?? ''} /></Field2>
        <Field2 label={L('কখন', 'When')}><select value={recurrence} onChange={e => setRecurrence(e.currentTarget.value)}>
          {Object.entries(recurrenceNames).map(([k, v]) => <option key={k} value={k}>{L(...v)}</option>)}</select></Field2>
        {recurrence === 'weekly' && <div className="de2-weekdays" role="group" aria-label={L('বার', 'Weekdays')}>{weekdayNames.map(([num, name]) =>
          <label key={num}><input type="checkbox" name="weekday" value={num} defaultChecked={def?.weekdays.includes(num)} />{L(...name)}</label>)}</div>}
        {recurrence === 'once' && <Field2 label={L('তারিখ', 'Date')}><input type="date" name="once_date" defaultValue={def?.once_date ?? ''} /></Field2>}
        <Field2 label={L('কখনের মধ্যে করতে হবে (ঐচ্ছিক)', 'Must be done by (optional)')}><input type="time" name="due_time" defaultValue={def?.due_time ?? ''} /></Field2>
        <Num name="minutes" label={L('কাজে সময় লাগে (মিনিট)', 'Time it takes (minutes)')} value={def?.minutes ?? 0} max={480} />
        <Field2 label={L('গুরুত্ব', 'Importance')}><select name="importance" defaultValue={def?.importance ?? 'normal'}>
          {Object.entries(importanceNames).map(([k, v]) => <option key={k} value={k}>{L(...v)}</option>)}</select></Field2>
        <Field2 label={L('পারফরম্যান্সে প্রভাব', 'Performance impact')}><select name="impact" defaultValue={def?.impact ?? 'low'}>
          {Object.entries(impactNames).map(([k, v]) => <option key={k} value={k}>{L(...v)}</option>)}</select></Field2>
        <label className="data-entry-check"><input type="checkbox" name="proof" defaultChecked={def?.require_proof} />{L('জমা দিতে প্রমাণ লাগবে', 'Proof is required to submit')}</label>
        <Field2 label={L('শুরুর তারিখ (ঐচ্ছিক)', 'Start date (optional)')}><input type="date" name="starts_on" defaultValue={def?.starts_on ?? ''} /></Field2>
        <Field2 label={L('শেষ তারিখ (ঐচ্ছিক)', 'End date (optional)')}><input type="date" name="ends_on" defaultValue={def?.ends_on ?? ''} /></Field2>
        {fixed ? <p className="de2-note" role="status">{L('কাকে', 'For')}: <b>{fixed.name}</b><input type="hidden" name="member" value={fixed.id} /></p> : <>
        <h4>{L('কাকে দেওয়া হবে', 'Who gets it')}</h4>
        <label className="data-entry-check"><input type="checkbox" name="all_team" defaultChecked={def?.all_team} />{L('পুরো টিম', 'Whole team')}</label>
        <p className="de2-note">{L('হাব ও ধরন দুটোই দিলে উভয় মিললে তবেই দায়িত্ব যাবে। ব্যক্তি আলাদাভাবে যোগ হয়।', 'Hub and level together mean both must match. Persons are added on their own.')}</p>
        <div className="de2-checks" role="group" aria-label={L('হাব', 'Hubs')}>{hubs.map(h => <label key={h.id}><input type="checkbox" name="hub" value={h.id} defaultChecked={def?.hub_ids.includes(h.id)} />{h.name}</label>)}</div>
        <div className="de2-checks" role="group" aria-label={L('কর্মীর ধরন', 'Employee type')}>{entryLevels.map(l => <label key={l}><input type="checkbox" name="level" value={l} defaultChecked={def?.levels.includes(l)} />{L(...levelNames[l])}</label>)}</div>
        <div className="de2-checks" role="group" aria-label={L('ব্যক্তি', 'Persons')}>{members.filter(m => m.is_active).map(m => <label key={m.id}><input type="checkbox" name="member" value={m.id} defaultChecked={def?.member_ids.includes(m.id)} />{m.name}</label>)}</div>
        </>}
        <button type="submit" disabled={busy}>{busy ? L('পাঠানো হচ্ছে…', 'Sending…') : L('সংরক্ষণ করুন', 'Save')}</button>
        {error && <p className="da-error" role="alert">{error}</p>}
      </fieldset>
    </form>
  </Modal>
}

/** The hub's duty board for the shift: who has what, what was handed in, verify or send back. */
export function DutyBoard({ hub, owner }: { hub: string; owner: boolean }) {
  const { L, n } = usePrefs()
  const board = useLoad(() => rpc<{ day: string; items: BoardItem[] }>('data_entry_duty_board', { p_hub: hub, p_day: null }), [hub])
  usePoll(board.reload)
  const [returning, setReturning] = useState<BoardItem | null>(null)
  const items = board.data?.items ?? []
  const after = async () => { await board.reload() }
  if (board.error && !board.data) return null   // an older database has no duty board yet
  if (!board.data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
  return <section className="de2" aria-label={L('দায়িত্ব বোর্ড', 'Duty board')}>
    <h3 className="data-entry-section-title">✅ {L('দায়িত্ব বোর্ড', 'Duty board')} · {board.data.day}</h3>
    {!items.length && <p>{L('এই শিফটে কোনো দায়িত্ব নেই।', 'No duties this shift.')}</p>}
    <ul className="de2-list">{items.map(it => <li key={it.id}>
      <div className="de2-row"><span><b>{it.name}</b> {it.level && it.level !== 'junior' && <Chip tone="info">{L(...levelNames[it.level])}</Chip>}</span>
        <Chip tone={tone(it.status)}>{L(...dutyStatusNames[it.status])}</Chip></div>
      <p>{it.title} <Chip tone={importanceTone(it.importance)}>{L(...importanceNames[it.importance])}</Chip> <Chip tone="neutral">{L(...impactNames[it.impact])}</Chip>
        {it.due_at && <> · {L('সময়', 'by')} {clock(it.due_at)}</>} {it.overdue && <Chip tone="bad">{L('সময় পার', 'Overdue')}</Chip>}</p>
      {(it.report || it.proof) && <p className="de2-note">{it.report}{it.proof ? ` · ${L('প্রমাণ', 'Proof')}: ${it.proof}` : ''}</p>}
      {it.return_count > 0 && <p className="de2-note">{L('সংশোধনে ফেরত', 'Sent back')} {n(it.return_count)} {L('বার', 'time(s)')}{it.decision_note ? ' · ' + it.decision_note : ''}</p>}
      {canDecideDuty(it) && <div className="de2-actions">
        <ActButton onClick={async () => { await rpc('data_entry_duty_decide', { p_item: it.id, p_decision: 'verify', p_note: '' }); await after() }}>✓ {L('যাচাই করুন', 'Verify')}</ActButton>
        <button type="button" className="secondary" onClick={() => setReturning(it)}>{L('সংশোধনে ফেরত', 'Send back')}</button>
      </div>}
      {it.status === 'submitted' && !it.can_decide && <p className="de2-note">{L('এটি আপনি যাচাই করতে পারবেন না (নিজের কাজ নিজে নয়; টিম লিডারের কাজ জোনাল ম্যানেজার)।', 'You cannot verify this one (not your own work; a team leader’s work is the Zonal Manager’s).')}</p>}
      {owner && (it.status === 'open' || it.status === 'returned') && <CancelDuty item={it} onDone={after} />}
    </li>)}</ul>
    {returning && <Modal title={L('সংশোধনে ফেরত পাঠান', 'Send back for correction')} onClose={() => setReturning(null)}
      actions={<button type="button" className="secondary" onClick={() => setReturning(null)}>{L('বন্ধ করুন', 'Close')}</button>}>
      <p><b>{returning.name}</b> · {returning.title}</p>
      <Form2 label={L('ফেরত পাঠান', 'Send back')} onSave={async form => { await rpc('data_entry_duty_decide', { p_item: returning.id, p_decision: 'return', p_note: text(form, 'note') }); setReturning(null); await after() }}>
        <Field2 label={L('কী ঠিক করতে হবে', 'What to correct')}><input name="note" required minLength={3} maxLength={250} /></Field2>
      </Form2>
    </Modal>}
  </section>
}

/** Only the Zonal Manager can cancel one day's item; the server refuses everybody else, so the button is offered only on the manager's board. */
function CancelDuty({ item, onDone }: { item: BoardItem; onDone: () => Promise<void> }) {
  const { L } = usePrefs()
  const [open, setOpen] = useState(false)
  if (!open) return <div className="de2-actions"><button type="button" className="secondary" onClick={() => setOpen(true)}>{L('এই দিনের জন্য বাতিল', 'Cancel for today')}</button></div>
  return <Form2 label={L('বাতিল করুন', 'Cancel it')} tone="danger" onSave={async form => { await rpc('data_entry_duty_cancel', { p_item: item.id, p_reason: text(form, 'reason') }); await onDone() }}>
    <Field2 label={L('কারণ', 'Reason')}><input name="reason" required minLength={3} maxLength={250} /></Field2>
  </Form2>
}
