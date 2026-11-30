import { useState, type FormEvent } from 'react'
import { usePrefs } from '../../lib/prefs'
import { supabase } from '../../lib/supabase'
import { basicTargetPayload, entryLevels, levelNames, type EntryLevel } from '../../lib/dataEntryOps'
import { useLoad } from '../accounts/ui'
import './data-entry.css'

type Rule = { working_minutes: number; break_minutes: number; initial_parcels_per_hour: number; initial_points_per_hour: number }
type Person = { member_id: string; name: string; level: EntryLevel; revision: number; custom: boolean; rule: Rule | null; source: 'person' | 'level' | null }
type Listing = { levels: (Rule & { level: EntryLevel })[]; people: Person[] }

async function rpc<T>(name: string, args: Record<string, unknown> = {}) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(error.message)
  return data as T
}
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)

function RuleFields({ rule }: { rule: Rule | null | undefined }) {
  const { L } = usePrefs()
  return <div className="de-bt-grid">
    <label>{L('কাজের মিনিট', 'Working minutes')}<input name="working_minutes" type="number" inputMode="numeric" min={1} max={1440} required defaultValue={rule?.working_minutes ?? ''} /></label>
    <label>{L('বিরতির মিনিট', 'Break minutes')}<input name="break_minutes" type="number" inputMode="numeric" min={0} max={1440} required defaultValue={rule?.break_minutes ?? ''} /></label>
    <label>{L('ঘণ্টায় পার্সেল (শুরুর)', 'Parcels per hour (initial)')}<input name="initial_parcels_per_hour" type="number" inputMode="decimal" step="0.01" min={0.01} required defaultValue={rule?.initial_parcels_per_hour ?? ''} /></label>
    <label>{L('ঘণ্টায় পয়েন্ট (শুরুর)', 'Points per hour (initial)')}<input name="initial_points_per_hour" type="number" inputMode="decimal" step="0.01" min={0.01} required defaultValue={rule?.initial_points_per_hour ?? ''} /></label>
  </div>
}
const formValues = (form: HTMLFormElement) => Object.fromEntries([...new FormData(form).entries()].map(([k, v]) => [k, String(v)]))

function useSave(onDone: () => Promise<void>) {
  const { L } = usePrefs()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failure, setFailure] = useState('')
  async function run(task: () => Promise<void>) {
    setBusy(true); setFailure(''); setMessage('')
    try { await task(); await onDone(); setMessage(L('সংরক্ষিত', 'Saved')) } catch (e) { setFailure(errorText(e)) } finally { setBusy(false) }
  }
  return { busy, message, failure, run, setFailure }
}

/** Zone default Basic Target for junior, senior and team leader. A person without their own target follows their level. */
export function BasicTargetPanel({ zone }: { zone: string }) {
  const { L, n } = usePrefs()
  const list = useLoad(() => rpc<Listing>('data_entry_basic_target_list', { p_zone: zone }), [zone])
  const action = useSave(async () => { await list.reload() })
  function save(event: FormEvent<HTMLFormElement>, level: EntryLevel) {
    event.preventDefault()
    const payload = basicTargetPayload(formValues(event.currentTarget))
    if (!payload) { action.setFailure(L('কাজের মিনিট, বিরতি ও দুটি হার সঠিকভাবে দিন (বিরতি কাজের মিনিটের বেশি হবে না)।', 'Enter working minutes, break and both rates correctly (break cannot exceed working minutes).')); return }
    void action.run(() => rpc('data_entry_basic_target_save', { p_zone: zone, p_scope: 'level', p_level: level, p_member: null, p_values: payload }))
  }
  const sourceLabel = (p: Person) => p.source === 'person' ? L('ব্যক্তিগত টার্গেট', 'Personal target') : p.source === 'level' ? L('স্তরের টার্গেট', 'Level target') : L('টার্গেট দেওয়া নেই', 'No target set')
  return <section className="panel data-entry-panel">
    <details>
      <summary>{L('🎯 বেসিক টার্গেট (জুনিয়র · সিনিয়র · টিম লিডার)', '🎯 Basic Target (junior · senior · team leader)')}</summary>
      {list.error ? <p className="da-error" role="alert">{errorText(list.error)}</p> : null}
      {list.loading && !list.data && <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>}
      {list.data && <>
        <p className="data-entry-note">{L('স্তরের টার্গেট ওই স্তরের সবাই পান, যার ব্যক্তিগত টার্গেট নেই। কারও জন্য আলাদা টার্গেট দিতে টিম তালিকায় তাঁর "স্তর ও টার্গেট" খুলুন।',
          'A level target applies to everyone of that level without a personal target. To set a personal target open "Level and target" from the team list.')}</p>
        {entryLevels.map(level => {
          const row = list.data!.levels.find(item => item.level === level)
          return <form className="de-bt-card" key={level + (row ? JSON.stringify(row) : '')} onSubmit={e => save(e, level)} data-testid={'basic-target-' + level}>
            <h4>{L(...levelNames[level])}{!row && <small> · {L('এখনও দেওয়া নেই', 'not set yet')}</small>}</h4>
            <RuleFields rule={row} />
            <div className="data-entry-actions"><button type="submit" disabled={action.busy}>{L('সংরক্ষণ', 'Save')}</button></div>
          </form>
        })}
        {action.failure && <p className="da-error" role="alert">{action.failure}</p>}
        {action.message && <p role="status">{action.message}</p>}
        <h4>{L('কার টার্গেট কোথা থেকে', 'Where each person’s target comes from')}</h4>
        <ul className="data-entry-rows">{list.data.people.map(p => <li key={p.member_id}>
          <b>{p.name}</b> · {L(...levelNames[p.level])} · <span className="de-bt-source">{sourceLabel(p)}</span>
          {p.rule && p.source && <small> · {n(p.rule.working_minutes)} {L('মি.', 'min')}</small>}
        </li>)}</ul>
      </>}
    </details>
  </section>
}

/** Inside the member's "duty / rank" dialog: the person's level and a personal Basic Target. */
export function MemberLevelTarget({ zone, member, onChanged }: {
  zone: string; member: { id: string; level: EntryLevel; revision: number }; onChanged: () => Promise<void>
}) {
  const { L } = usePrefs()
  const list = useLoad(() => rpc<Listing>('data_entry_basic_target_list', { p_zone: zone }), [zone, member.revision])
  const action = useSave(async () => { await Promise.all([list.reload(), onChanged()]) })
  const person = list.data?.people.find(p => p.member_id === member.id)
  const levelRule = list.data?.levels.find(l => l.level === member.level)
  function pin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const payload = basicTargetPayload(formValues(event.currentTarget))
    if (!payload) { action.setFailure(L('কাজের মিনিট, বিরতি ও দুটি হার সঠিকভাবে দিন।', 'Enter working minutes, break and both rates correctly.')); return }
    void action.run(() => rpc('data_entry_basic_target_save', { p_zone: zone, p_scope: 'person', p_level: null, p_member: member.id, p_values: payload }))
  }
  return <div className="de-bt-card">
    <label className="data-entry-field">{L('স্তর', 'Level')}
      <select value={member.level} disabled={action.busy} onChange={e => void action.run(() =>
        rpc('data_entry_member_level_set', { p_zone: zone, p_member: member.id, p_level: e.currentTarget.value, p_version: member.revision }).then(() => undefined))}>
        {entryLevels.map(level => <option key={level} value={level}>{L(...levelNames[level])}</option>)}
      </select></label>
    <p className="de-bt-source" role="status">{person?.source === 'person' ? L('এই কর্মীর ব্যক্তিগত টার্গেট চালু আছে।', 'A personal target is in use for this worker.')
      : person?.source === 'level' ? L('এই কর্মী স্তরের টার্গেট অনুসরণ করছেন।', 'This worker follows the level target.') : L('স্তরের টার্গেট দেওয়া নেই; কর্মীর আগের সেটিং চলছে।', 'No level target set; the worker’s earlier setting applies.')}</p>
    <form key={(person?.rule ? JSON.stringify(person.rule) : 'none') + String(person?.custom) + (levelRule ? 1 : 0)} onSubmit={pin} data-testid="person-target">
      <RuleFields rule={person?.custom ? person.rule : (levelRule ?? person?.rule)} />
      <div className="data-entry-actions">
        <button type="submit" disabled={action.busy}>{L('ব্যক্তিগত টার্গেট সংরক্ষণ', 'Save personal target')}</button>
        {person?.custom && <button type="button" className="secondary" disabled={action.busy}
          onClick={() => void action.run(() => rpc('data_entry_basic_target_save', { p_zone: zone, p_scope: 'person_clear', p_level: null, p_member: member.id, p_values: {} }).then(() => undefined))}>
          {L('স্তরের টার্গেটে ফিরুন', 'Back to the level target')}</button>}
      </div>
    </form>
    {action.failure && <p className="da-error" role="alert">{action.failure}</p>}
    {action.message && <p role="status">{action.message}</p>}
  </div>
}
