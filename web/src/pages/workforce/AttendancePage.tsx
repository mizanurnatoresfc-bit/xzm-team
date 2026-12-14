import { useMemo } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../auth/AuthProvider'
import { AppShell, refreshShellCounts } from '../../components/AppShell'
import { Icon } from '../../components/Icon'
import { todayDhaka } from '../../lib/dailyAccounts'
import { ATTENDANCE_HUB, ATTENDANCE_ZONE } from '../../lib/menu'
import { usePrefs } from '../../lib/prefs'
import { resolveWorkHub, useWorkHub } from '../../lib/workHub'
import { LIVE, useLiveLoad, wf, wfFriendly, type HubOverview, type Mark } from '../../lib/workforce'
import { Field } from '../accounts/ui'
import { SfcReport } from './SfcReport'
import { SfcSummaryTab } from './SfcSummary'
import { TimesView } from '../hub/HK02Times'
import { useRegisterSwitches } from '../../lib/registerSwitches'
import { FinalSheetTab, MonthSheetTab } from './FinalSheet'
import { HubReview } from './HubReview'
import { AppsTab, OpsTab } from './HubTabs'
import { MorningPolicy, PublishedPlanTab } from './Morning'
import { MyExplanations } from './MyExplanations'
import { ReopenPanel } from './Reopen'
import { ZoneFinal } from './ZoneFinal'
import { ZoneOps } from './ZoneOps'
import { OpsDeadlineEditor } from './OpsDeadlines'
import { ZoneWindows } from './ZoneWindows'
import { ChipTabs, Loading, LiveDot, Notice, fmtDay, prevMonth, useHubList } from './shared'
import '../../workforce.css'

/**
 * হাজিরা খাতা — the one attendance page for everybody (/app/attendance). What it shows follows the person's permissions:
 *   আমার হাজিরা    every staff member: their own monthly book, and the explanations the manager asked for
 *   হাব            a hub manager: the hub's daily final register, the monthly register, absence applications, the daily report
 *   জোন            a zonal manager: every hub's final register of a day side by side, the zone's numbers, and the setting
 * The final register is the one way attendance reaches the register: staff give it once, the hub manager makes the day final and
 * submits (it locks), only the zonal manager unlocks. Every rule is checked again in the database (att_* and wf_* functions).
 * The old addresses (/app/workforce/hub, /zone, /attendance) lead here (see LegacyAttendanceRedirect in App.tsx).
 */
type View = 'me' | 'hub' | 'zone'
type HubTab = 'plan' | 'final' | 'sfc' | 'month' | 'apps' | 'ops' | 'review' | 'times'
type ZoneTab = 'final' | 'sfc' | 'ops' | 'setting' | 'ops-setting'

export function AttendancePage() {
  const { L } = usePrefs()
  const { can } = useAuth()
  const [sp, setSp] = useSearchParams()
  const canHub = ATTENDANCE_HUB.some(can)   // the same lists the Hub tab and the quick action use (lib/navAccess.ts)
  const canZone = ATTENDANCE_ZONE.some(can)
  const views = useMemo(() => [
    { key: 'me' as View, label: L('আমার হাজিরা', 'My attendance') },
    ...(canHub ? [{ key: 'hub' as View, label: L('হাব', 'Hub') }] : []),
    ...(canZone ? [{ key: 'zone' as View, label: L('জোন', 'Zone') }] : []),
  ], [L, canHub, canZone])
  const asked = sp.get('view')
  const view: View = views.find(v => v.key === asked)?.key ?? (sp.get('give') ? 'me' : canZone ? 'zone' : canHub ? 'hub' : 'me')

  /** Change some of the address's parts at once (null removes one). */
  const put = (patch: Record<string, string | null>) => setSp(p => {
    const q = new URLSearchParams(p)
    for (const [k, v] of Object.entries(patch)) { if (v === null) q.delete(k); else q.set(k, v) }
    return q
  }, { replace: true })

  if (sp.get('tab') === 'morning') {
    const q = new URLSearchParams()
    if (view === 'zone') {
      q.set('tab', 'morning')
      const zone = sp.get('zone')
      if (zone) q.set('zone', zone)
      return <Navigate replace to={`/app/routes?${q}`} />
    }
    const hub = sp.get('hub')
    if (hub) q.set('morningHub', hub)
    return <Navigate replace to={`/app?${q}`} />
  }

  return <AppShell title={L('হাজিরা খাতা', 'Attendance register')}>
    {views.length > 1 && <div className="wm"><ChipTabs<View> tabs={views} value={view} onChange={v => put({ view: v, tab: null, date: null, give: null })} label={L('হাজিরা খাতার অংশ', 'Attendance sections')} /></div>}
    {view === 'me' && <div className="wf"><SfcReport /><MyExplanations /></div>}
    {view === 'hub' && <HubView sp={sp} put={put} canResend={can('ops.route_plan.approve')} />}
    {view === 'zone' && <ZoneView sp={sp} put={put} canSet={can('hr.attendance.configure')} />}
  </AppShell>
}

type Put = (patch: Record<string, string | null>) => void

// ====================================================================================== হাব
const HUB_TABS: HubTab[] = ['plan', 'final', 'sfc', 'month', 'apps', 'ops', 'review', 'times']

function HubView({ sp, put, canResend }: { sp: URLSearchParams; put: Put; canResend: boolean }) {
  const { L, n, lang } = usePrefs()
  const hubsQ = useHubList()
  const hubs = useMemo(() => hubsQ.data?.hubs ?? [], [hubsQ.data])
  const { session, can: hasPermission } = useAuth()
  const sw = useRegisterSwitches()
  const preferred = useWorkHub(session?.user.id ?? '')
  const linkedHub = sp.get('hub')
  const hub = resolveWorkHub(hubs, preferred, linkedHub)
  const hubId = hub?.id ?? ''
  const ovQ = useLiveLoad<HubOverview | null>(() => hubId ? wf.hubOverview(hubId) : Promise.resolve(null), [hubId], LIVE.manage)
  const ov = ovQ.data && ovQ.data.hub.id === hubId ? ovQ.data : null
  const can = ov?.can
  const today = ov?.date ?? todayDhaka()

  const visible: Record<HubTab, boolean> = { plan: !!can?.attendance, final: !!can?.attendance, sfc: !!can?.attendance, month: !!can?.attendance,
    // XZM TEAM takes no leave application any more (#420): the tab stays only while older applications still wait for a decision
    apps: !!can?.attendance && (ov?.pending.applications ?? 0) > 0, ops: !!can?.ops, review: !!(can?.decide || (can?.ops && can?.ops_edit)), times: !!can?.attendance && hasPermission('hr.attendance.configure') }
  const askedTab = sp.get('tab') as HubTab | null
  const tab: HubTab = askedTab && HUB_TABS.includes(askedTab) && visible[askedTab] ? askedTab : can?.attendance ? 'final' : 'ops'
  const go = (t: HubTab) => put({ tab: t })
  const requestedDate = sp.get('date')
  const reviewDate = requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) && requestedDate <= today ? requestedDate : today

  // the days on which staff gave attendance that no final register has settled yet — one tap opens that day's register
  const waitingQ = useLiveLoad(async () => ({
    hubId,
    marks: hubId && can?.attendance ? await wf.marks({ hub: hubId }, prevMonth(today), today, 'waiting') : [] as Mark[],
  }), [hubId, today, can?.attendance], LIVE.manage)
  const backlog = useMemo(() => {
    const m = new Map<string, number>()
    for (const x of waitingQ.data?.hubId === hubId ? waitingQ.data.marks : []) m.set(x.work_date, (m.get(x.work_date) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [waitingQ.data, hubId])

  const tabs: Array<{ key: HubTab; label: string; count?: number; tone?: 'warn' | 'bad' }> = [
    { key: 'final', label: L('দৈনিক হাজিরা যাচাই', 'Daily attendance check'), count: backlog.length },
    { key: 'sfc', label: L('SFC রিপোর্ট — দৈনিক ও মাসিক', 'SFC report — daily & monthly') },
    { key: 'month', label: L('মাসিক খাতা', 'Monthly register') },
    { key: 'times', label: L('হাজিরার সময়', 'Attendance times') },
    { key: 'review', label: L('অনুমোদনের তালিকা', 'Approval queue') },
    { key: 'plan', label: L('পাওয়া রুট প্ল্যান', 'Route plan received') },
    { key: 'apps', label: L('আবেদন', 'Applications'), count: ov?.pending.applications },
    { key: 'ops', label: L('দৈনিক রিপোর্ট', 'Daily report') },
  ]

  return <div className="wm">
    {hub && <div className="da-bar no-print"><span className="muted small">{linkedHub && linkedHub !== preferred ? L('রেকর্ডের হাব', 'Record hub') + ' · ' : ''}{hub.name}</span><LiveDot on={ovQ.live} /></div>}
    {hubs.length > 0 && !hub && <Notice>{linkedHub
      ? <Link to="/app/attendance?view=hub">{L('লিংকের হাবটি দেখা যাচ্ছে না। কাজের হাব খুলুন।', 'This link’s hub is unavailable. Open your working hub.')}</Link>
      : L('হেডার থেকে কাজের হাব বেছে নিন।', 'Choose a working hub in the header.')}</Notice>}

    {hubsQ.error ? <p className="da-error" role="alert">{wfFriendly(hubsQ.error)}</p> : null}
    {hubsQ.data && !hubs.length ? <Notice>{L('আপনার দেখার মতো কোনো হাব নেই।', 'There is no hub you can see.')}</Notice> : null}
    {ovQ.error && !ov ? <p className="da-error" role="alert">{wfFriendly(ovQ.error)}</p> : null}
    {hubId && !ov && !ovQ.error ? <Loading /> : null}

    {ov && can && !can.attendance && !can.ops && <Notice>{L('এই হাবের হাজিরা দেখার অনুমতি আপনার নেই।', 'You may not open this hub’s attendance.')}</Notice>}

    {ov && can && (can.attendance || can.ops) && <>
      {can.attendance && backlog.length > 0 && <section className="panel wm-sec no-print" aria-label={L('ফাইনাল খাতা বাকি', 'Final registers still to make')}>
        <p className="wm-hint"><Icon name="alert" size={16} /> <b>{L(`${n(backlog.length)} দিনের হাজিরা ফাইনাল খাতায় বসার অপেক্ষায়`, `${backlog.length} days of attendance wait for the final register`)}</b>
          {' '}<span className="muted small">{L('কর্মীর দেওয়া হাজিরা তখনই খাতায় ওঠে যখন সেই দিনের ফাইনাল খাতা সাবমিট হয়। দিন বেছে নিন:', 'Staff attendance reaches the register when that day’s final register is submitted. Pick a day:')}</span></p>
        <div className="wm-chips" role="group" aria-label={L('বাকি দিন', 'Days to do')}>
          {backlog.slice(0, 14).map(([d, c]) => <button key={d} type="button" className={`wm-chip${tab === 'final' && sp.get('date') === d ? ' on' : ''}`} onClick={() => put({ tab: 'final', date: d })}>
            {fmtDay(d, lang)}<b className="plain">{n(c)}</b></button>)}
          {backlog.length > 14 && <span className="muted small">+{n(backlog.length - 14)}</span>}
        </div>
      </section>}

      <ChipTabs<HubTab> tabs={tabs.filter(t => visible[t.key])} value={tab} onChange={go} label={L('হাবের বিভাগ', 'Hub sections')} />

      <div key={`${hubId}-${tab}`}>
        {tab === 'review' && <HubReview key={reviewDate} hubId={hubId} date={reviewDate} today={today}
          canAttendance={!!can.decide} canOps={!!(can.ops && can.ops_edit)} onDate={date => put({ date })} />}
        {tab === 'plan' && <PublishedPlanTab hubId={hubId} canResend={canResend} />}
        {(['final', 'sfc', 'month', 'times'] as HubTab[]).includes(tab) && (!sw.ready ? <Loading /> : !sw.switches.attendance ? <Notice>{L('হাজিরা খাতা বর্তমানে বন্ধ।', 'The attendance register is currently disabled.')}</Notice> : <>
          <p className="muted small"><Link to={`/app/registers?book=attendance&hub=${encodeURIComponent(hubId)}`}>{L('পুরোনো রিপোর্ট (আর্কাইভ)', 'Historical reports (archive)')}</Link></p>
          {tab === 'final' && <FinalSheetTab hubId={hubId} />}
          {tab === 'sfc' && <SfcSummaryTab hub={hubId} />}
          {tab === 'month' && <MonthSheetTab hubId={hubId} />}
          {tab === 'times' && <TimesView zone={hub?.zone_id ?? null} lang={lang} n={n} L={L} />}
        </>)}
        {tab === 'apps' && <AppsTab hubId={hubId} can={can} onChanged={() => { void ovQ.reload(); refreshShellCounts() }} />}
        {tab === 'ops' && <OpsTab hubId={hubId} zoneId={hub?.zone_id ?? ''} />}
      </div>
    </>}
  </div>
}

// ====================================================================================== জোন
function ZoneView({ sp, put, canSet }: { sp: URLSearchParams; put: Put; canSet: boolean }) {
  const { L } = usePrefs()
  const { grants } = useAuth()
  const hubsQ = useHubList()
  const tabAsked = sp.get('tab') as ZoneTab | null
  const configuring = canSet && (tabAsked === 'setting' || tabAsked === 'ops-setting')
  const tab: ZoneTab = tabAsked === 'ops' || tabAsked === 'final' || tabAsked === 'sfc' || configuring ? tabAsked : 'final'
  const zones = (hubsQ.data?.zones ?? []).filter(z => !configuring || grants.some(grant =>
    grant.is_super || (grant.permission_code === 'hr.attendance.configure' &&
      (grant.scope_type === 'global' || (grant.scope_type === 'zone' && grant.zone_id === z.id)))))
  const zoneAsked = sp.get('zone') ?? ''
  const zone = zones.some(z => z.id === zoneAsked) ? zoneAsked : ''
  const policyZone = zone || zones[0]?.id || ''
  const tabs: Array<{ key: ZoneTab; label: string }> = [
    { key: 'final', label: L('দৈনিক হাজিরা — হাব অনুযায়ী', 'Daily attendance — by hub') },
    { key: 'sfc', label: L('SFC রিপোর্ট ও বিশেষ তালিকা', 'SFC report & exceptions') },
    { key: 'ops', label: L('পিকআপ · রিটার্ন · ডেলিভারি', 'Pickup · return · delivery') },
    ...(canSet ? [
      { key: 'setting' as const, label: L('সেটিং: হাজিরা বই', 'Setting: attendance book') },
      { key: 'ops-setting' as const, label: L('সেটিং: দৈনিক রিপোর্ট', 'Setting: daily report') },
    ] : []),
  ]

  return <div className="wm">
    {zones.length > 1 && <section className="panel wm-top no-print">
      <Field label={L('জোন', 'Zone')}>
        <select value={configuring ? policyZone : zone} onChange={e => put({ zone: e.target.value || null })}>
          {!configuring && <option value="">{L('সব জোন', 'All zones')}</option>}
          {zones.map(z => <option key={z.id} value={z.id}>{z.name}</option>)}</select></Field>
    </section>}
    {hubsQ.error ? <p className="da-error" role="alert">{wfFriendly(hubsQ.error)}</p> : null}

    <ChipTabs<ZoneTab> tabs={tabs} value={tab} onChange={t => put({ tab: t })} label={L('জোনের বিভাগ', 'Zone sections')} />
    <div key={`${zone}-${tab}`}>
      {tab === 'final' && <><ZoneFinal zone={zone} onOpenHub={(hub, date) => put({ view: 'hub', hub, tab: 'final', date })} />{canSet && <ReopenPanel zone={zone} />}</>}
      {tab === 'sfc' && <SfcSummaryTab zone={zone || null} onOpenHub={(hub, date) => put({ view: 'hub', hub, tab: 'final', date })} />}
      {tab === 'ops' && <ZoneOps zone={zone} />}
      {tab === 'ops-setting' && <OpsDeadlineEditor key={policyZone} zone={policyZone} />}
      {tab === 'setting' && <><MorningPolicy key={policyZone} zone={policyZone} register />{policyZone && <ZoneWindows key={`windows-${policyZone}`} zone={policyZone} />}</>}
    </div>
  </div>
}
