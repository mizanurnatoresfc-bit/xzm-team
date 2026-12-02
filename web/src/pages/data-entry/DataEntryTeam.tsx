import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import { AppShell } from '../../components/AppShell'
import { usePrefs } from '../../lib/prefs'
import { supabase } from '../../lib/supabase'
import { org, type Hub as OrgHub } from '../../lib/hr'
import { useWorkHub } from '../../lib/workHub'
import { dataEntryZone } from '../../lib/workScope'
import { Modal, useLoad } from '../accounts/ui'
import { DataEntryTargetSettings } from './DataEntryTargets'
import { PerformanceSettings } from './PerformancePanels'
import { BasicTargetPanel, MemberLevelTarget } from './BasicTargets'
import { levelNames, type EntryLevel } from '../../lib/dataEntryOps'
import { DataEntryShiftHub, dataEntryPages, type EntryPage } from './DataEntryShift'
import { DutyManager } from './Duties'
import './data-entry.css'

type Choice = { id: string; name: string }
type Hub = Choice & { available: boolean }
type Candidate = Choice & { code: string; hub_id: string | null }
type Member = Choice & {
  employee_id: string
  code: string | null
  is_active: boolean
  primary_hub_id: string
  additional_hubs: string[]
  eligible: boolean
  revision: number
  rank_id: string | null
  rank_number: number | null
  level?: EntryLevel
}
type Snapshot = { hubs: Hub[]; members: Member[] }
type Rank = {
  id: string
  rank_number: number
  name_bn: string
  name: string | null
  target_multiplier_pct: number
  is_active: boolean
  revision: number
}

async function teamRpc<T>(name: string, args: Record<string, unknown> = {}) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(error.message)
  return data as T
}
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)

export function DataEntryTeam({ page = 'team' }: { page?: EntryPage }) {
  const { L } = usePrefs()
  const { viewAs, session } = useAuth()
  const preview = Boolean(viewAs)
  const zones = useLoad(() => preview ? Promise.resolve([]) : teamRpc<Choice[]>('data_entry_team_zones'), [preview])
  // Zone and hub are chosen once, in the app header: the zone is the working hub's zone (no selector on this page).
  const workHub = useWorkHub(session?.user.id ?? '')
  const allHubs = useLoad(() => preview ? Promise.resolve([] as OrgHub[]) : org.hubs().catch(() => [] as OrgHub[]), [preview, session?.user.id])
  const zone = zones.data && !allHubs.loading ? dataEntryZone(zones.data, allHubs.data ?? [], workHub) ?? null : null

  if (preview) return <AppShell title={L(dataEntryPages[page][0], dataEntryPages[page][1])}>
    <p>{L('টিম পরিচালনার জন্য নিজের অ্যাকাউন্টের ভিউতে ফিরুন।', 'Return to your own account view to manage the team.')}</p>
  </AppShell>

  return <AppShell title={L(dataEntryPages[page][0], dataEntryPages[page][1])}>
    {zones.loading && <p role="status">{L('জোন লোড হচ্ছে…', 'Loading zones…')}</p>}
    {zones.error ? <p className="da-error" role="alert">{errorText(zones.error)}</p> : null}
    {!zones.loading && !zones.error && !zone && <p>{L('এই টিম পরিচালনার জন্য কোনো জোনে আপনার অনুমতি নেই।', 'You do not have access to manage this team in a zone.')}</p>}
    {zone && <>
      <ZoneTeam key={zone.id + page} zone={zone.id} page={page} />
    </>}
  </AppShell>
}

function ZoneTeam({ zone, page }: { zone: string; page: EntryPage }) {
  const { L } = usePrefs()
  const team = useLoad(() => teamRpc<Snapshot>('data_entry_team_snapshot', { p_zone: zone }), [zone])
  const ranks = useLoad(() => page === 'team'
    ? teamRpc<Rank[]>('data_entry_rank_list', { p_zone: zone })
    : Promise.resolve([]), [zone, page])
  const [term, setTerm] = useState('')
  const [query, setQuery] = useState('')
  const results = useLoad(() => page === 'team' && query
    ? teamRpc<Candidate[]>('data_entry_team_candidates', { p_zone: zone, p_search: query })
    : Promise.resolve([]), [zone, page, query])
  const [candidate, setCandidate] = useState<Candidate | null>(null)
  const [editing, setEditing] = useState<Member | null>(null)
  const [notice, setNotice] = useState('')
  const [removing, setRemoving] = useState<Member | null>(null)
  const [ranking, setRanking] = useState<Member | null>(null)

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = term.trim()
    if (value === query) void results.reload()
    setQuery(value)
  }

  async function saved() {
    setCandidate(null)
    setEditing(null)
    setNotice(L('টিমের তথ্য সংরক্ষিত হয়েছে।', 'Team details saved.'))
    await Promise.all([team.reload(), results.reload()])
  }

  if (page !== 'team') {
    if (team.error) return <p role="alert">{errorText(team.error)}</p>
    if (!team.data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
    return <DataEntryShiftHub hubs={team.data.hubs.filter(hub => hub.available)} page={page} />
  }
  const members = team.data?.members ?? []
  const ranks_ready = (ranks.data ?? []).length > 0
  const setup_hint =
    members.length === 0 ? L(
      '🟡 এখনই শুরু করুন: ১) নিচের "কর্মী যোগ করুন" থেকে এই জোনের DE কর্মী যোগ করুন → ২) "সিনিয়র র‍্যাংক" সেকশন থেকে ডিফল্ট ১–৮ র‍্যাংক তৈরি করুন → ৩) প্রতিটি কর্মীকে র‍্যাংক দিন → ৪) এই পাতার "টার্গেট" অংশে হাব চালু করুন।',
      '🟡 Getting started: 1) Add this zone’s DE workers below → 2) Seed default senior ranks → 3) Assign a rank to each worker → 4) Turn the hub on under "Targets" on this page.'
    ) : !ranks_ready ? L(
      '🟡 পরবর্তী ধাপ: "সিনিয়র র‍্যাংক ১–৮" সেকশন থেকে ডিফল্ট র‍্যাংক তৈরি করুন, তারপর প্রতিটি কর্মীকে র‍্যাংক দিন।',
      '🟡 Next: Seed default senior ranks below and assign one to each worker.'
    ) : members.some(m => m.rank_number == null) ? L(
      '🟡 কয়েকজন কর্মীর র‍্যাংক এখনো দেওয়া হয়নি। প্রতিটি কর্মীর কার্ডে র‍্যাংক select করুন।',
      '🟡 Some workers still have no rank. Pick one from each worker card.'
    ) : L(
      '✅ টিম সেটআপ সম্পূর্ণ। এই পাতার "টার্গেট" অংশে হাব চালু আছে কি না দেখুন।',
      '✅ Team setup is complete. Check the "Targets" section of this page to confirm the hub is on.'
    )
  return <>
    {notice && <p role="status">{notice}</p>}
    <div className="data-entry-setup-banner">
      {setup_hint}
      <small>{L(
        'নতুন কর্মী যোগ করলে ডিফল্ট শিফট/সক্ষমতা আপনা-আপনি বসে যায়; পরে এই পাতার "টার্গেট" অংশে পরিবর্তন করা যায়।',
        'Adding a worker auto-seeds default shift & capacity; adjust later in the "Targets" section of this page.'
      )}</small>
    </div>
    <section className="panel data-entry-panel">
      <h2>{L('➕ কর্মী যোগ করুন', '➕ Add employee')}</h2>
      <form className="data-entry-search" onSubmit={search}>
        <label className="data-entry-field">{L('কর্মীর নাম বা আইডি', 'Employee name or ID')}
          <input value={term} onChange={e => setTerm(e.currentTarget.value)} required minLength={2} maxLength={100} />
        </label>
        <button type="submit" disabled={term.trim().length < 2}>{L('খুঁজুন', 'Search')}</button>
      </form>
      {results.loading && query && <p role="status">{L('কর্মী খোঁজা হচ্ছে…', 'Searching employees…')}</p>}
      {results.error ? <p className="da-error" role="alert">{errorText(results.error)}</p> : null}
      {query && !results.loading && !results.error && !results.data?.length && <p>{L('যোগ করার মতো কর্মী পাওয়া যায়নি।', 'No eligible employees found.')}</p>}
      {!results.loading && !results.error && (results.data ?? []).map(item => <button type="button" className="secondary" key={item.id} onClick={() => {
        setCandidate(item)
        setEditing(null)
        setNotice('')
      }}>{item.name} · {item.code}</button>)}
    </section>

    {team.loading && <p role="status">{L('টিম লোড হচ্ছে…', 'Loading team…')}</p>}
    {team.error ? <p className="da-error" role="alert">{errorText(team.error)}</p> : null}
    {team.data && <>
      <DataEntryShiftHub hubs={team.data.hubs.filter(hub => hub.available)} page="team"
        renderTargetSettings={hub => <DataEntryTargetSettings key={hub.id} hub={hub} />} />
      <DutyManager zone={zone} hubs={team.data.hubs.filter(hub => hub.available)} members={team.data.members.filter(m => m.is_active)} />
      {(candidate || editing) && <Modal title={editing?.name ?? candidate?.name ?? ''} onClose={() => { setCandidate(null); setEditing(null) }} actions={null}>
        <MemberForm
          key={editing?.id ?? candidate?.id}
          zone={zone} member={editing} candidate={candidate} hubs={team.data.hubs}
          onSaved={saved} onCancel={() => { setCandidate(null); setEditing(null) }}
        />
      </Modal>}
      {removing && <RemoveDialog zone={zone} member={removing} onClose={() => setRemoving(null)}
        onDone={async () => { const name = removing.name; setRemoving(null)
          setNotice(L(`${name}-কে ডাটা এন্ট্রির দায়িত্ব থেকে সরানো হয়েছে। অ্যাকাউন্ট, হাজিরা ও পুরোনো রিপোর্ট অক্ষত আছে।`, `${name} was removed from Data Entry duty. Their account, attendance and past reports are untouched.`))
          await team.reload() }} />}
      {ranking && <Modal title={ranking.name} onClose={() => setRanking(null)}
        actions={<button type="button" className="secondary" onClick={() => setRanking(null)}>{L('বন্ধ করুন', 'Close')}</button>}>
        <MemberLevelTarget zone={zone} member={{ id: ranking.id, level: team.data.members.find(m => m.id === ranking.id)?.level ?? ranking.level ?? 'junior',
          revision: team.data.members.find(m => m.id === ranking.id)?.revision ?? ranking.revision }} onChanged={async () => { await team.reload() }} />
        {(ranks.data ?? []).some(r => r.is_active)
          ? <RankAssign zone={zone} member={team.data.members.find(m => m.id === ranking.id) ?? ranking} ranks={(ranks.data ?? []).filter(r => r.is_active)}
              onSaved={async () => { await team.reload() }} />
          : <p>{L('আগে নিচের "সিনিয়র র‍্যাংক" থেকে র‍্যাংক তৈরি করুন।', 'Create ranks first from "Senior ranks" below.')}</p>}
      </Modal>}
      <TeamRoster members={team.data.members} hubs={team.data.hubs} loading={team.loading}
        onRefresh={() => { setCandidate(null); setEditing(null); void team.reload() }}
        onHubs={member => { setEditing(member); setCandidate(null); setNotice('') }}
        onRank={member => { setRanking(member); setNotice('') }}
        onRemove={member => { setRemoving(member); setNotice('') }}
        onReAdd={async member => {
          const hubIds = team.data?.hubs.filter(h => h.available).map(h => h.id) ?? []
          if (!hubIds.includes(member.primary_hub_id)) { setEditing(member); setCandidate(null); return }   // old primary hub is gone: pick one
          await teamRpc<string>('data_entry_team_save', { p_zone: zone, p_employee: member.employee_id, p_primary_hub: member.primary_hub_id,
            p_additional_hubs: member.additional_hubs.filter(id => hubIds.includes(id)), p_is_active: true, p_version: member.revision })
          setNotice(L(`${member.name}-কে আবার যোগ করা হয়েছে।`, `${member.name} was added back.`))
          await team.reload()
        }} />
      <RankPanel zone={zone} ranks={ranks.data ?? []} loading={ranks.loading}
        error={ranks.error} onChanged={async () => { await Promise.all([ranks.reload(), team.reload()]) }} />
      <BasicTargetPanel zone={zone} />
      <PerformanceSettings zone={zone} />
    </>}
  </>
}

function MemberForm({ zone, member, candidate, hubs, onSaved, onCancel }: {
  zone: string
  member: Member | null
  candidate: Candidate | null
  hubs: Hub[]
  onSaved: () => Promise<void>
  onCancel: () => void
}) {
  const { L } = usePrefs()
  const initialHub = member?.primary_hub_id ?? candidate?.hub_id ?? ''
  const [primary, setPrimary] = useState(hubs.some(hub => hub.id === initialHub && hub.available) ? initialHub : '')
  const [additional, setAdditional] = useState(member?.additional_hubs ?? [])
  const active = true   // removal goes through the confirmation dialog; saving here always means "active"
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const employee = member?.employee_id ?? candidate?.id
  const available = hubs.filter(hub => hub.available)
  const missingAdditional = additional.some(id => !available.some(hub => hub.id === id))

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!employee || busy) return
    setBusy(true)
    setFailure('')
    try {
      await teamRpc<string>('data_entry_team_save', {
        p_zone: zone,
        p_employee: employee,
        p_primary_hub: primary || null,
        p_additional_hubs: additional,
        p_is_active: active,
        p_version: member?.revision ?? null,
      })
    } catch (error) {
      setFailure(errorText(error))
      setBusy(false)
      return
    }
    await onSaved()
  }

  return <div className="de-member-form">
    <form onSubmit={submit}>
      <fieldset disabled={busy}>
        <label className="data-entry-field">{L('প্রাথমিক হাব', 'Primary hub')}
          <select value={primary} required onChange={e => {
            const value = e.currentTarget.value
            setPrimary(value)
            setAdditional(ids => ids.filter(id => id !== value))
          }}>
            <option value="">{L('হাব বাছুন', 'Select a hub')}</option>
            {available.map(hub => <option key={hub.id} value={hub.id}>{hub.name}</option>)}
          </select>
        </label>
        <fieldset>
          <legend>{L('অতিরিক্ত হাব', 'Additional hubs')}</legend>
          {available.filter(hub => hub.id !== primary).map(hub => <label key={hub.id} className="data-entry-check">
            <input type="checkbox" checked={additional.includes(hub.id)} onChange={e => {
              const checked = e.currentTarget.checked
              setAdditional(ids => checked ? [...ids, hub.id] : ids.filter(id => id !== hub.id))
            }} />{hub.name}
          </label>)}
          {missingAdditional && <button type="button" className="secondary"
            onClick={() => setAdditional(ids => ids.filter(id => available.some(hub => hub.id === id)))}>
            {L('অকার্যকর হাব বাদ দিন', 'Remove unavailable hubs')}
          </button>}
        </fieldset>
        {failure && <p className="da-error" role="alert">{failure}</p>}
        <div className="data-entry-actions">
          <button type="submit" disabled={!primary || missingAdditional || (member != null && !member.eligible)}>{member && !member.is_active ? L('আবার যোগ করুন', 'Add back') : L('সংরক্ষণ করুন', 'Save')}</button>
          <button type="button" className="secondary" onClick={onCancel}>{L('বাতিল', 'Cancel')}</button>
        </div>
      </fieldset>
    </form>
  </div>
}

function TeamRoster({ members, hubs, loading, onRefresh, onHubs, onRank, onRemove, onReAdd }: {
  members: Member[]; hubs: Hub[]; loading: boolean
  onRefresh: () => void
  onHubs: (m: Member) => void; onRank: (m: Member) => void; onRemove: (m: Member) => void
  onReAdd: (m: Member) => Promise<void>
}) {
  const { L, n } = usePrefs()
  const [menu, setMenu] = useState<string | null>(null)
  const [menuUp, setMenuUp] = useState(false)   // open upwards when the bottom bar / screen edge would hide the menu
  const [busy, setBusy] = useState('')
  const [failure, setFailure] = useState('')
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('click', close); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('click', close); document.removeEventListener('keydown', key) }
  }, [menu])
  const active = members.filter(m => m.is_active && m.eligible)
  const removed = members.filter(m => !(m.is_active && m.eligible))
  const hubName = (id: string) => hubs.find(h => h.id === id)?.name ?? L('হাব পাওয়া যাচ্ছে না', 'Hub unavailable')
  async function readd(member: Member) {
    setBusy(member.id); setFailure('')
    try { await onReAdd(member) } catch (e) { setFailure(errorText(e)) } finally { setBusy('') }
  }
  return <section className="panel data-entry-panel de-roster">
    <div className="de-roster-head">
      <h2>{L('👥 টিম সদস্য', '👥 Team members')}</h2>
      <button type="button" className="secondary" disabled={loading} onClick={onRefresh}>{L('আপডেট', 'Refresh')}</button>
    </div>
    <p className="de-roster-count" role="status">
      <span className="de-count de-count-on">{L('সক্রিয়', 'Active')} <b>{n(active.length)}</b></span>
      <span className="de-count">{L('সরানো', 'Removed')} <b>{n(removed.length)}</b></span>
    </p>
    {failure && <p className="da-error" role="alert">{failure}</p>}
    {members.length === 0 && <p>{L('এই জোনে এখনো কোনো টিম সদস্য নেই।', 'This zone has no team members yet.')}</p>}
    <ul className="de-rows">{active.map(member => <li className="de-row" key={member.id}>
      <div className="de-row-main">
        <strong>{member.name}</strong>{member.code && <span className="de-row-code"> · {member.code}</span>}
        <div className="de-row-sub">
          <span>{hubName(member.primary_hub_id)}{member.additional_hubs.length > 0 && ` +${n(member.additional_hubs.length)}`}</span>
          <span className={'de-chip' + (member.level === 'team_leader' ? ' de-level-chip-leader' : '')}>{L(...levelNames[member.level ?? 'junior'])}</span>
          <span className={'de-chip' + (member.rank_number == null ? ' de-chip-warn' : '')}>
            {member.rank_number != null ? L(`র‍্যাংক ${n(member.rank_number)}`, `Rank ${n(member.rank_number)}`) : L('র‍্যাংক নেই', 'No rank')}</span>
        </div>
      </div>
      <div className="de-kebab-wrap">
        <button type="button" className="de-kebab" aria-label={L(`${member.name}-এর অ্যাকশন`, `Actions for ${member.name}`)}
          aria-haspopup="menu" aria-expanded={menu === member.id}
          onClick={e => { e.stopPropagation(); setMenuUp(window.innerHeight - e.currentTarget.getBoundingClientRect().bottom < 260); setMenu(menu === member.id ? null : member.id) }}>⋮</button>
        {menu === member.id && <div className={'de-menu' + (menuUp ? ' de-menu-up' : '')} role="menu" onClick={e => e.stopPropagation()}>
          <button type="button" role="menuitem" onClick={() => { setMenu(null); onHubs(member) }}>{L('হাব পরিবর্তন', 'Change hub')}</button>
          <button type="button" role="menuitem" onClick={() => { setMenu(null); onRank(member) }}>{L('স্তর, টার্গেট ও র‍্যাংক', 'Level, target and rank')}</button>
          <button type="button" role="menuitem" className="de-menu-danger" onClick={() => { setMenu(null); onRemove(member) }}>{L('সরিয়ে দিন', 'Remove')}</button>
        </div>}
      </div>
    </li>)}</ul>
    {removed.length > 0 && <details className="de-removed">
      <summary>{L('সরানো কর্মী', 'Removed staff')} ({n(removed.length)})</summary>
      <ul className="de-rows">{removed.map(member => <li className="de-row de-row-removed" key={member.id}>
        <div className="de-row-main">
          <strong>{member.name}</strong>{member.code && <span className="de-row-code"> · {member.code}</span>}
          <div className="de-row-sub"><span>{member.eligible ? hubName(member.primary_hub_id) : L('কোম্পানিতে সক্রিয় নন', 'No longer an active employee')}</span></div>
        </div>
        <button type="button" className="secondary" disabled={!member.eligible || busy === member.id} onClick={() => void readd(member)}>
          {L('আবার যোগ', 'Add back')}</button>
      </li>)}</ul>
    </details>}
  </section>
}

function RemoveDialog({ zone, member, onClose, onDone }: { zone: string; member: Member; onClose: () => void; onDone: () => Promise<void> }) {
  const { L } = usePrefs()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  async function confirm() {
    setBusy(true); setFailure('')
    try {
      await teamRpc<string>('data_entry_team_save', { p_zone: zone, p_employee: member.employee_id, p_primary_hub: member.primary_hub_id,
        p_additional_hubs: member.additional_hubs, p_is_active: false, p_version: member.revision })
      await onDone()
    } catch (e) { setFailure(errorText(e)); setBusy(false) }
  }
  return <Modal title={L(`${member.name}-কে সরাবেন?`, `Remove ${member.name}?`)} onClose={busy ? () => undefined : onClose}
    actions={<>
      <button type="button" className="secondary" disabled={busy} onClick={onClose}>{L('বাতিল', 'Cancel')}</button>
      <button type="button" className="de-danger" disabled={busy} onClick={() => void confirm()}>{busy ? L('সরানো হচ্ছে…', 'Removing…') : L('হ্যাঁ, সরান', 'Yes, remove')}</button>
    </>}>
    <p>{L('শুধু ডাটা এন্ট্রির দায়িত্ব বাতিল হবে এবং আজকের টার্গেট বাকি কর্মীদের মধ্যে নতুন করে ভাগ হবে।', 'Only the Data Entry duty is cancelled, and today’s targets are re-split among the remaining team.')}</p>
    <p>{L('কর্মীর অ্যাকাউন্ট, হাজিরা ও পুরোনো রিপোর্ট অক্ষত থাকবে। পরে "সরানো কর্মী" থেকে আবার যোগ করা যাবে।', 'The account, attendance and past reports stay as they are. You can add them back later from "Removed staff".')}</p>
    {failure && <p className="da-error" role="alert">{failure}</p>}
  </Modal>
}

function RankPanel({ zone, ranks, loading, error, onChanged }: {
  zone: string
  ranks: Rank[]
  loading: boolean
  error: unknown
  onChanged: () => Promise<void>
}) {
  const { L, n } = usePrefs()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [saved, setSaved] = useState(false)
  const [edits, setEdits] = useState<Record<string, { name_bn: string; multiplier: string; active: boolean }>>({})
  const draftOf = (rank: Rank) => edits[rank.id] ?? { name_bn: rank.name_bn, multiplier: String(rank.target_multiplier_pct), active: rank.is_active }
  const isDirty = (rank: Rank) => { const d = draftOf(rank); return d.name_bn !== rank.name_bn || d.multiplier !== String(rank.target_multiplier_pct) || d.active !== rank.is_active }
  const dirty = ranks.filter(isDirty)

  async function seed() {
    setBusy(true); setFailure('')
    try { await teamRpc('data_entry_rank_seed_defaults', { p_zone: zone }); await onChanged() }
    catch (e) { setFailure(errorText(e)) }
    finally { setBusy(false) }
  }

  // One button saves every edited rank (each with its own revision); a rank that fails keeps its edit.
  async function saveAll() {
    for (const rank of dirty) {
      const multiplier = Number(draftOf(rank).multiplier)
      if (!Number.isFinite(multiplier) || multiplier < 0 || multiplier > 300) {
        setFailure(L(`র‍্যাংক ${n(rank.rank_number)}: শতাংশ ০ থেকে ৩০০-এর মধ্যে হতে হবে।`, `Rank ${rank.rank_number}: percentage must be between 0 and 300.`))
        return
      }
    }
    setBusy(true); setFailure(''); setSaved(false)
    const failed: string[] = []
    for (const rank of dirty) {
      const draft = draftOf(rank)
      try {
        await teamRpc('data_entry_rank_save', {
          p_zone: zone, p_rank_id: rank.id, p_name_bn: draft.name_bn, p_name: null,
          p_multiplier: Number(draft.multiplier), p_is_active: draft.active, p_version: rank.revision,
        })
        setEdits(prev => { const next = { ...prev }; delete next[rank.id]; return next })
      } catch (e) { failed.push(L(`র‍্যাংক ${n(rank.rank_number)}: `, `Rank ${rank.rank_number}: `) + errorText(e)) }
    }
    try { await onChanged() } finally { setBusy(false) }
    if (failed.length) setFailure(failed.join(' · ')); else setSaved(true)
  }

  return <section className="panel data-entry-panel de-ranks">
    {loading && <p role="status">{L('র‍্যাংক লোড হচ্ছে…', 'Loading ranks…')}</p>}
    {error ? <p className="da-error" role="alert">{errorText(error)}</p> : null}
    {!loading && !error && ranks.length === 0 && <>
      <h2>{L('🏅 সিনিয়র র‍্যাংক ১–৮', '🏅 Senior ranks 1–8')}</h2>
      <p>{L('এই জোনে এখনো কোনো র‍্যাংক সেট করা হয়নি।', 'No ranks have been set for this zone yet.')}</p>
      <button type="button" disabled={busy} onClick={() => void seed()}>
        {L('ডিফল্ট ১–৮ র‍্যাংক তৈরি করুন', 'Seed default ranks 1–8')}
      </button>
    </>}
    {failure && <p className="da-error" role="alert">{failure}</p>}
    {ranks.length > 0 && <details className="de-ranks-box">
      <summary>
        <span>{L('🏅 সিনিয়র র‍্যাংক ১–৮', '🏅 Senior ranks 1–8')}</span>
        <span className="de-ranks-meta">{L(`${n(ranks.filter(r => r.is_active).length)} চালু`, `${ranks.filter(r => r.is_active).length} on`)}{dirty.length > 0 && ` · ${L('অসংরক্ষিত', 'unsaved')} ${n(dirty.length)}`}</span>
      </summary>
      <div className="de-rank-head" aria-hidden="true"><span /><span>{L('নাম', 'Name')}</span><span>%</span><span>{L('চালু', 'On')}</span></div>
      {ranks.map(rank => {
        const draft = draftOf(rank)
        const set = (patch: Partial<typeof draft>) => setEdits(prev => ({ ...prev, [rank.id]: { ...draft, ...patch } }))
        return <div className={'de-rank-row' + (isDirty(rank) ? ' de-rank-dirty' : '') + (draft.active ? '' : ' de-rank-off')} key={rank.id}>
          <b className="de-rank-no">#{n(rank.rank_number)}</b>
          <input aria-label={L(`র‍্যাংক ${n(rank.rank_number)} নাম`, `Rank ${rank.rank_number} name`)} value={draft.name_bn} maxLength={60}
            onChange={e => set({ name_bn: e.currentTarget.value })} />
          <input aria-label={L(`র‍্যাংক ${n(rank.rank_number)} শতাংশ`, `Rank ${rank.rank_number} percent`)} type="number" inputMode="decimal"
            min={0} max={300} step="0.01" value={draft.multiplier} onChange={e => set({ multiplier: e.currentTarget.value })} />
          <label className="de-rank-on"><input type="checkbox" checked={draft.active} aria-label={L(`র‍্যাংক ${n(rank.rank_number)} সক্রিয়`, `Rank ${rank.rank_number} active`)}
            onChange={e => set({ active: e.currentTarget.checked })} /></label>
        </div>
      })}
      <div className="de-rank-foot">
        <button type="button" disabled={dirty.length === 0 || busy} onClick={() => void saveAll()}>
          {busy ? L('সংরক্ষণ হচ্ছে…', 'Saving…') : dirty.length ? L(`সংরক্ষণ (${n(dirty.length)})`, `Save (${dirty.length})`) : L('সংরক্ষণ', 'Save')}</button>
        {dirty.length > 0 && !busy && <button type="button" className="secondary" onClick={() => setEdits({})}>{L('বাতিল', 'Discard')}</button>}
        {saved && dirty.length === 0 && <span role="status">{L('সংরক্ষিত', 'Saved')}</span>}
      </div>
      <p className="data-entry-note">{L('১০০% = স্বাভাবিক ভাগ। শতাংশ বেশি হলে আজকের টার্গেটে ওই কর্মী তত বেশি অংশ পান।', '100% is a normal share. A higher percentage gives that person a larger share of the day’s target.')}</p>
    </details>}
  </section>
}

function RankAssign({ zone, member, ranks, onSaved }: {
  zone: string
  member: Member
  ranks: Rank[]
  onSaved: () => Promise<void>
}) {
  const { L } = usePrefs()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  if (ranks.length === 0) return null
  async function change(value: string) {
    setBusy(true); setFailure('')
    try {
      await teamRpc('data_entry_rank_assign', { p_zone: zone, p_member: member.id, p_rank_id: value || null })
      await onSaved()
    } catch (e) { setFailure(errorText(e)) }
    finally { setBusy(false) }
  }
  return <div className="data-entry-rank-assign">
    <label>{L('র‍্যাংক', 'Rank')}
      <select disabled={busy} value={member.rank_id ?? ''} onChange={e => void change(e.currentTarget.value)}>
        <option value="">{L('নির্ধারিত নয়', 'Unassigned')}</option>
        {ranks.map(r => <option key={r.id} value={r.id}>#{r.rank_number} · {r.name_bn} · {r.target_multiplier_pct}%</option>)}
      </select>
    </label>
    {failure && <span className="da-error" role="alert">{failure}</span>}
  </div>
}
