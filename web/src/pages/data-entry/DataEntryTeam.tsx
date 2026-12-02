import { useState, type FormEvent, type ReactNode } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import { AppShell } from '../../components/AppShell'
import { usePrefs } from '../../lib/prefs'
import { supabase } from '../../lib/supabase'
import { org, type Hub as OrgHub } from '../../lib/hr'
import { useWorkHub } from '../../lib/workHub'
import { dataEntryHub, dataEntryZone } from '../../lib/workScope'
import { Modal, useLoad } from '../accounts/ui'
import { DataEntryTargetSettings } from './DataEntryTargets'
import { PerformanceHistory, PerformanceModeSetting, PerformanceSettings } from './PerformancePanels'
import { BasicTargetPanel, MemberLevelTarget } from './BasicTargets'
import { levelNames, type EntryLevel } from '../../lib/dataEntryOps'
import { DataEntryScopePicker, DataEntryShiftHub, HubSettings, MemberShiftControls, dataEntryPages, type EntryPage } from './DataEntryShift'
import { DutyManager, PersonalDuties } from './Duties'
import { MemberTargets } from './SmartLive'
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
      <ZoneTeam key={zone.id + page} zone={zone.id} zoneName={(zones.data ?? []).find(z => z.id === zone.id)?.name ?? ""} page={page} />
    </>}
  </AppShell>
}

function ZoneTeam({ zone, zoneName, page }: { zone: string; zoneName: string; page: EntryPage }) {
  const { L } = usePrefs()
  const team = useLoad(() => teamRpc<Snapshot>('data_entry_team_snapshot', { p_zone: zone }), [zone])
  const ranks = useLoad(() => page === 'team' || page === 'settings'
    ? teamRpc<Rank[]>('data_entry_rank_list', { p_zone: zone })
    : Promise.resolve([]), [zone, page])
  const [term, setTerm] = useState('')
  const [query, setQuery] = useState('')
  const results = useLoad(() => page === 'team' && query
    ? teamRpc<Candidate[]>('data_entry_team_candidates', { p_zone: zone, p_search: query })
    : Promise.resolve([]), [zone, page, query])
  const [candidate, setCandidate] = useState<Candidate | null>(null)
  const [notice, setNotice] = useState('')
  const [removing, setRemoving] = useState<Member | null>(null)

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = term.trim()
    if (value === query) void results.reload()
    setQuery(value)
  }

  async function saved() {
    setCandidate(null)
    setNotice(L('টিমের তথ্য সংরক্ষিত হয়েছে।', 'Team details saved.'))
    await Promise.all([team.reload(), results.reload()])
  }

  if (page === 'live' || page === 'performance') {
    if (team.error) return <p role="alert">{errorText(team.error)}</p>
    if (!team.data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
    return <DataEntryShiftHub hubs={team.data.hubs.filter(hub => hub.available)} page={page} />
  }
  if (page === 'settings') {
    if (team.error) return <p role="alert">{errorText(team.error)}</p>
    if (!team.data) return <p role="status">{L('লোড হচ্ছে…', 'Loading…')}</p>
    return <ZoneSettings zone={{ id: zone, name: zoneName }} hubs={team.data.hubs.filter(hub => hub.available)} ranks={ranks}
      onRanksChanged={async () => { await Promise.all([ranks.reload(), team.reload()]) }} />
  }
  const members = team.data?.members ?? []
  const ranks_ready = (ranks.data ?? []).length > 0
  const setup_hint =
    members.length === 0 ? L(
      '🟡 এখনই শুরু করুন: ১) নিচের "কর্মী যোগ করুন" থেকে এই জোনের DE কর্মী যোগ করুন → ২) প্রতিটি নামে চাপ দিয়ে হাব, লেভেল ও দায়িত্ব দিন → ৩) "সেটিং ও মোড" পাতায় হাব চালু করুন।',
      '🟡 Getting started: 1) Add this zone’s DE workers below → 2) Tap each name to give hub, level and duties → 3) Turn the hub on under "Settings and modes".'
    ) : !ranks_ready ? L(
      '🟡 পরবর্তী ধাপ: "সেটিং ও মোড" → "Advanced Settings" থেকে ডিফল্ট র‍্যাংক তৈরি করুন, তারপর প্রতিটি নামে চাপ দিয়ে র‍্যাংক দিন।',
      '🟡 Next: seed default ranks under "Settings and modes" → "Advanced settings", then tap each name to give a rank.'
    ) : members.some(m => m.is_active && m.rank_number == null) ? L(
      '🟡 কয়েকজন কর্মীর র‍্যাংক এখনো দেওয়া হয়নি। নামে চাপ দিয়ে র‍্যাংক দিন।',
      '🟡 Some workers still have no rank. Tap a name to give one.'
    ) : L(
      '✅ টিম সেটআপ সম্পূর্ণ। হাব চালু আছে কি না "সেটিং ও মোড" পাতায় দেখুন।',
      '✅ Team setup is complete. Check on "Settings and modes" that the hub is on.'
    )
  return <>
    {notice && <p role="status">{notice}</p>}
    <div className="data-entry-setup-banner">
      {setup_hint}
      <small>{L(
        'নতুন কর্মী যোগ করলে ডিফল্ট শিফট/সক্ষমতা আপনা-আপনি বসে যায়; পরে "সেটিং ও মোড" পাতায় পরিবর্তন করা যায়।',
        'Adding a worker auto-seeds default shift & capacity; adjust later on "Settings and modes".'
      )}</small>
    </div>
    {team.loading && !team.data && <p role="status">{L('টিম লোড হচ্ছে…', 'Loading team…')}</p>}
    {team.error ? <p className="da-error" role="alert">{errorText(team.error)}</p> : null}
    {team.data && <>
      <TeamRoster zone={zone} members={team.data.members} hubs={team.data.hubs} ranks={(ranks.data ?? []).filter(r => r.is_active)} loading={team.loading}
        onRefresh={() => { setCandidate(null); void team.reload() }}
        onChanged={async () => { setNotice(''); await team.reload() }}
        onRemove={member => { setRemoving(member); setNotice('') }}
        onReAdd={async member => {
          const hubIds = team.data?.hubs.filter(h => h.available).map(h => h.id) ?? []
          if (!hubIds.includes(member.primary_hub_id)) return 'pick-hub'   // old primary hub is gone: the row opens its hub form
          await teamRpc<string>('data_entry_team_save', { p_zone: zone, p_employee: member.employee_id, p_primary_hub: member.primary_hub_id,
            p_additional_hubs: member.additional_hubs.filter(id => hubIds.includes(id)), p_is_active: true, p_version: member.revision })
          setNotice(L(`${member.name}-কে আবার যোগ করা হয়েছে।`, `${member.name} was added back.`))
          await team.reload()
          return 'done'
        }} />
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
        {query && !results.loading && !results.error && !results.data?.length && <p>{L('যোগ করার মতো কর্মী পাওয়া যায়নি।', 'No eligible employees found.')}</p>}
        {!results.loading && !results.error && (results.data ?? []).map(item => <button type="button" className="secondary" key={item.id} onClick={() => {
          setCandidate(item)
          setNotice('')
        }}>{item.name} · {item.code}</button>)}
      </section>
      <details className="panel data-entry-panel de-zone-duties">
        <summary><b>📋 {L('জোনের সব দায়িত্ব (দল, হাব ও লেভেল অনুযায়ী)', 'All duties of the zone (by team, hub and level)')}</b></summary>
        <DutyManager zone={zone} hubs={team.data.hubs.filter(hub => hub.available)} members={team.data.members.filter(m => m.is_active)} />
      </details>
      {candidate && <Modal title={candidate.name} onClose={() => setCandidate(null)} actions={null}>
        <MemberForm key={candidate.id} zone={zone} member={null} candidate={candidate} hubs={team.data.hubs}
          onSaved={saved} onCancel={() => setCandidate(null)} />
      </Modal>}
      {removing && <RemoveDialog zone={zone} member={removing} onClose={() => setRemoving(null)}
        onDone={async () => { const name = removing.name; setRemoving(null)
          setNotice(L(`${name}-কে ডাটা এন্ট্রির দায়িত্ব থেকে সরানো হয়েছে। অ্যাকাউন্ট, হাজিরা ও পুরোনো রিপোর্ট অক্ষত আছে।`, `${name} was removed from Data Entry duty. Their account, attendance and past reports are untouched.`))
          await team.reload() }} />}
    </>}
  </>
}

/** DE-SET-01 "Settings and modes": zone and hub pickers on top, then every standing setting as one folded block. */
function ZoneSettings({ zone, hubs, ranks, onRanksChanged }: { zone: Choice; hubs: Hub[]; ranks: ReturnType<typeof useLoad<Rank[]>>; onRanksChanged: () => Promise<void> }) {
  const { L } = usePrefs()
  const { session } = useAuth()
  const { hub } = dataEntryHub(hubs, useWorkHub(session?.user.id ?? ''))
  return <>
    <DataEntryScopePicker zone={zone} hubs={hubs} />
    {!hub ? <p>{L('এই জোনে সক্রিয় হাব নেই।', 'This zone has no active hubs.')}</p> : <HubSettings key={hub.id} hub={hub.id} zoneParts={{
      performanceMode: <PerformanceModeSetting zone={zone.id} />,
      basicTargets: <BasicTargetPanel zone={zone.id} />,
      targetEngine: <DataEntryTargetSettings key={hub.id} hub={hub} />,
      performanceRules: <PerformanceSettings zone={zone.id} />,
      advanced: <RankPanel zone={zone.id} ranks={ranks.data ?? []} loading={ranks.loading} error={ranks.error} onChanged={onRanksChanged} />,
    }} />}
  </>
}

function MemberForm({ zone, member, candidate, hubs, onSaved, onCancel }: {
  zone: string
  member: Member | null
  candidate: Candidate | null
  hubs: Hub[]
  onSaved: () => Promise<void>
  onCancel?: () => void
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
          {onCancel && <button type="button" className="secondary" onClick={onCancel}>{L('বাতিল', 'Cancel')}</button>}
        </div>
      </fieldset>
    </form>
  </div>
}

/** DE-SET-01 My team: one compact row per person. Tapping the name opens everything that applies to that person — hubs, team
 *  and level, rank, the three targets, personal duties, Head access, extra duty, performance and reports, remove — each block the
 *  same component and call as before, with the person already chosen. Hub and zone settings are not here (Settings and modes). */
function TeamRoster({ zone, members, hubs, ranks, loading, onRefresh, onChanged, onRemove, onReAdd }: {
  zone: string; members: Member[]; hubs: Hub[]; ranks: Rank[]; loading: boolean
  onRefresh: () => void; onChanged: () => Promise<void>
  onRemove: (m: Member) => void
  onReAdd: (m: Member) => Promise<'done' | 'pick-hub'>
}) {
  const { L, n } = usePrefs()
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState('')
  const [failure, setFailure] = useState('')
  const active = members.filter(m => m.is_active && m.eligible)
  const removed = members.filter(m => !(m.is_active && m.eligible))
  const hubName = (id: string) => hubs.find(h => h.id === id)?.name ?? L('হাব পাওয়া যাচ্ছে না', 'Hub unavailable')
  async function readd(member: Member) {
    setBusy(member.id); setFailure('')
    try { if (await onReAdd(member) === 'pick-hub') setOpen(member.id) } catch (e) { setFailure(errorText(e)) } finally { setBusy('') }
  }
  const row = (member: Member, gone: boolean) => {
    const isOpen = open === member.id
    return <li className={'de-row de-person' + (gone ? ' de-row-removed' : '') + (isOpen ? ' de-person-open' : '')} key={member.id}>
      <button type="button" className="de-person-name" aria-expanded={isOpen} aria-controls={'de-person-' + member.id}
        onClick={() => setOpen(isOpen ? null : member.id)}>
        <span className="de-person-avatar" aria-hidden="true">{member.name.trim().charAt(0) || '?'}</span>
        <span className="de-person-text">
          <strong>{member.name}</strong>
          <small>{gone ? (member.eligible ? hubName(member.primary_hub_id) : L('কোম্পানিতে সক্রিয় নন', 'No longer an active employee'))
            : <>{hubName(member.primary_hub_id)}{member.additional_hubs.length > 0 && ` +${n(member.additional_hubs.length)}`} · {L(...levelNames[member.level ?? 'junior'])}
              {member.rank_number != null && <> · {L(`র‍্যাংক ${n(member.rank_number)}`, `Rank ${n(member.rank_number)}`)}</>}</>}</small>
        </span>
        <span className="de-person-caret" aria-hidden="true">{isOpen ? '▴' : '▾'}</span>
      </button>
      {isOpen && <div className="de-person-body" id={'de-person-' + member.id}>
        {gone ? <>
          {member.eligible && hubs.some(h => h.available && h.id === member.primary_hub_id)
            ? <button type="button" disabled={busy === member.id} onClick={() => void readd(member)}>{L('আবার যোগ করুন', 'Add back')}</button>
            : member.eligible ? <MemberForm zone={zone} member={member} candidate={null} hubs={hubs} onSaved={async () => { setOpen(null); await onChanged() }} />
            : <p className="de2-note">{L('কোম্পানিতে সক্রিয় নন; আবার যোগ করা যাবে না।', 'Not an active employee; cannot be added back.')}</p>}
        </> : <MemberDetail zone={zone} member={member} members={members} hubs={hubs} ranks={ranks} onChanged={onChanged} onRemove={() => onRemove(member)} />}
      </div>}
    </li>
  }
  return <section className="panel data-entry-panel de-roster">
    <div className="de-roster-head">
      <h2>{L('👥 আমার টিম', '👥 My team')}</h2>
      <button type="button" className="secondary" disabled={loading} onClick={onRefresh}>{L('আপডেট', 'Refresh')}</button>
    </div>
    <p className="de-roster-count" role="status">
      <span className="de-count de-count-on">{L('সক্রিয়', 'Active')} <b>{n(active.length)}</b></span>
      <span className="de-count">{L('সরানো', 'Removed')} <b>{n(removed.length)}</b></span>
    </p>
    {failure && <p className="da-error" role="alert">{failure}</p>}
    {members.length === 0 && <p>{L('এই জোনে এখনো কোনো টিম সদস্য নেই।', 'This zone has no team members yet.')}</p>}
    <ul className="de-rows">{active.map(m => row(m, false))}</ul>
    {removed.length > 0 && <details className="de-removed">
      <summary>{L('সরানো কর্মী', 'Removed staff')} ({n(removed.length)})</summary>
      <ul className="de-rows">{removed.map(m => row(m, true))}</ul>
    </details>}
  </section>
}

/** Everything that applies to one person, in folded parts. */
function MemberDetail({ zone, member, members, hubs, ranks, onChanged, onRemove }: {
  zone: string; member: Member; members: Member[]; hubs: Hub[]; ranks: Rank[]; onChanged: () => Promise<void>; onRemove: () => void
}) {
  const { L } = usePrefs()
  const primaryOk = hubs.some(h => h.available && h.id === member.primary_hub_id)
  const part = (key: string, title: string, body: ReactNode, open = false) => <details className="de-person-part" data-part={key} open={open}>
    <summary>{title}</summary><div>{body}</div></details>
  return <>
    {part('hubs', L('🏢 প্রাথমিক ও অতিরিক্ত হাব', '🏢 Primary and additional hubs'),
      <MemberForm key={member.revision} zone={zone} member={member} candidate={null} hubs={hubs} onSaved={onChanged} />)}
    {part('level', L('🧭 টিম, লেভেল ও র‍্যাংক', '🧭 Team, level and rank'), <>
      <MemberLevelTarget zone={zone} member={{ id: member.id, level: member.level ?? 'junior', revision: member.revision }} onChanged={onChanged} />
      {ranks.length > 0
        ? <RankAssign zone={zone} member={member} ranks={ranks} onSaved={onChanged} />
        : <p className="de2-note">{L('র‍্যাংক তৈরি হয়নি ("সেটিং ও মোড" → Advanced Settings)।', 'No ranks yet ("Settings and modes" → Advanced settings).')}</p>}
      <p className="de2-note">{L('র‍্যাংক আগের মতোই কাজ করে; টার্গেট বণ্টন দায়িত্ব ও সক্ষমতা অনুযায়ী চলে।', 'Ranks work as before; target distribution follows duties and capacity.')}</p>
    </>)}
    {primaryOk && part('targets', L('🎯 Basic, Planned ও Live Target', '🎯 Basic, Planned and Live target'), <MemberTargets hub={member.primary_hub_id} member={member.id} />)}
    {part('duties', L('📋 ব্যক্তিগত দায়িত্ব', '📋 Personal duties'),
      <PersonalDuties zone={zone} hubs={hubs.filter(h => h.available)} members={members.filter(m => m.is_active)} member={member} />)}
    {primaryOk && part('head', L('🛡 Data Entry Head, অনুমতি ও অতিরিক্ত দায়িত্ব', '🛡 Data Entry Head, permissions and extra duty'),
      <MemberShiftControls hub={member.primary_hub_id} member={member.id} employee={member.employee_id} />)}
    {primaryOk && part('history', L('📈 পারফরম্যান্স ও রিপোর্ট ইতিহাস', '📈 Performance and report history'),
      <PerformanceHistory hub={member.primary_hub_id} member={member.id} />)}
    <div className="data-entry-actions de-person-remove">
      <button type="button" className="de-danger" onClick={onRemove}>{L('টিম থেকে সরিয়ে দিন', 'Remove from the team')}</button>
    </div>
  </>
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
