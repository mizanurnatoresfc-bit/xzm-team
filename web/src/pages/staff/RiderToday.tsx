// RD-UI-SMART-01 — the rider's "today" block on the staff panel. Shown only when the database says the login is a
// rider (da_rider_open_managers.is_rider); every other role sees the staff panel exactly as before.
// Everything here is read from existing RPCs/tables (da_rider_open_managers, hk4_my, notifications) or passed in from
// StaffPanel's own load. No number is made up, and every card links to the page that does the work.
import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { RIDER_COUNT_CHANGED } from '../../components/RiderQuick'
import { scrollBehavior } from '../../lib/a11y'
import { da } from '../../lib/dailyAccounts'
import { hk04 } from '../../lib/hk04'
import { usePrefs } from '../../lib/prefs'
import { supabase } from '../../lib/supabase'
import { useLoad } from '../accounts/ui'
import './rider-today.css'

const HK04 = '/app/hub-registers/pickup-return'

export type RiderTodayProps = {
  hubId: string | null
  showAccounts?: boolean
  attDone: boolean            // today's attendance is on the register or waiting for approval
  attTitle: string
  attTone: string             // g / o / r / w / p / b — same tones as the staff panel hero
  routes: Array<{ name: string; areas: string[] }>
  duties: number
  waitingBills: number
  openIssues: number
  ok: (to: string) => boolean // the role's page list (pageAllowed)
}

const unread = async () => {
  const { count, error } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null)
  if (error) throw error
  return count ?? 0
}

export function RiderToday(p: RiderTodayProps) {
  const { L, n } = usePrefs()
  const q = useLoad(async () => {
    const open = await da.riderOpen()
    if (!open?.is_rider) return null
    const [hk, notes] = await Promise.all([
      p.hubId ? hk04.my(p.hubId).catch(() => null) : Promise.resolve(null),
      unread().catch(() => null),
    ])
    return { open, hk, notes }
  }, [p.hubId])
  const reload = q.reload
  useEffect(() => {
    const onChange = () => { void reload() }
    window.addEventListener(RIDER_COUNT_CHANGED, onChange)
    return () => window.removeEventListener(RIDER_COUNT_CHANGED, onChange)
  }, [reload])

  if (q.loading && !q.data) return <section className="rt" aria-busy="true" aria-label={L('লোড হচ্ছে', 'Loading')}>
    <div className="rt-sk rt-sk-sum" /><div className="rt-grid">{[0, 1, 2, 3].map(i => <div key={i} className="rt-sk rt-sk-card" />)}</div></section>
  if (q.error) return <section className="rt"><div className="rt-err" role="alert">
    <Icon name="alert" size={18} /><span>{L('আজকের সারাংশ আনা যায়নি', "Could not load today's summary")}</span>
    <button type="button" className="rt-retry" onClick={() => void q.reload()}>{L('আবার চেষ্টা', 'Retry')}</button></div></section>
  const v = q.data
  if (!v) return null   // not a rider: nothing changes on the panel

  const hk = v.hk?.assigned ? v.hk : null
  const entry = hk?.entry ?? null
  const returned = entry?.status === 'returned'
  const hkNeeded = !!hk && !hk.on_leave && !!hk.can_write
  const sent = v.open.my_times > 0
  // Status counts describe only the rider's own sent lines, not manager-entered figures.
  const ownLines = (v.open.mine ?? []).filter(x => x.source === 'rider')
  const waitingCount = ownLines.filter(x => x.status === 'pending').length
  const acceptedCount = ownLines.filter(x => x.status === 'accepted').length

  // Today's jobs, only the ones that apply today. Done/left drives the progress bar.
  const jobs = [
    { key: 'att', label: L('হাজিরা', 'Attendance'), done: p.attDone, to: '/app/attendance?give=today' },
    ...(hk && !hk.on_leave ? [{ key: 'hk', label: L('পিকআপ ও রিটার্ন', 'Pickup & return'), done: !!entry && !returned, to: HK04 }] : []),
    ...(p.showAccounts && v.open.session_id ? [{ key: 'send', label: L('হিসাব পাঠানো', 'Count sent'), done: sent, to: '#rsend' }] : []),
  ]
  const done = jobs.filter(j => j.done).length
  const pct = jobs.length ? Math.round(100 * done / jobs.length) : 0
  const pending = jobs.filter(j => !j.done)

  const card = (key: string, to: string, tone: string, icon: string, title: string, sub: string, count?: number) => {
    const body = <><span className="rt-ic"><Icon name={icon} size={20} /></span>
      <span className="rt-tx"><b>{title}</b><small>{sub}</small></span>
      {count ? <span className="rt-cnt">{n(count)}</span> : <Icon name="chev" size={16} />}</>
    // '#rsend' = the send-count card further down this same page
    if (to.startsWith('#')) return <button key={key} type="button" className={`rt-card t-${tone}`}
      onClick={() => document.querySelector('.rsend')?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' })}>{body}</button>
    return p.ok(to.split(/[?#]/)[0]) ? <Link key={key} to={to} className={`rt-card t-${tone}`}>{body}</Link> : null
  }

  const hkSub = !hk ? '' : hk.on_leave ? L('আজ ছুটিতে', 'On leave today')
    : !entry ? (hkNeeded ? L('আজ এখনো জমা দেননি', 'Not given today') : L('আজ জমা দেওয়া যাবে না', 'Closed for today'))
    : entry.status === 'approved' ? L('অনুমোদিত', 'Approved') : returned ? L('ফেরত এসেছে', 'Returned') : L('ম্যানেজারের অপেক্ষায়', 'Waiting for manager')

  const cards = [
    !p.attDone && card('attendance', '/app/attendance?give=today', 'b', 'clock', L('হাজিরা দিন', 'Mark attendance'), p.attTitle),
    p.showAccounts && v.open.session_id && card('send', '#rsend', sent ? 'g' : 'b', 'cash',
      sent ? L('পাঠানো হিসাব দেখুন', 'View submissions') : L('হিসাব পাঠান', 'Send counts'),
      L('পিকআপ, ডেলিভারি ও টাকা', 'Pickup, delivery and cash')),
    hk && card('hk', HK04, returned ? 'r' : entry ? 'g' : 'b', 'box', L('পিকআপ ও মার্চেন্ট রিটার্ন', 'Pickup & merchant return'), hkSub),
    pending.length > 0 && card('pending', pending[0].to, 'o', 'clock', L('পেন্ডিং রিপোর্ট', 'Pending reports'), pending.map(j => j.label).join(' · '), pending.length),
    returned && card('fix', HK04, 'r', 'edit', L('সংশোধনের অনুরোধ', 'Correction asked'), entry?.return_reason ?? L('ম্যানেজার ফেরত দিয়েছেন', 'Returned by manager'), 1),
    p.waitingBills > 0 && card('bills', '/app/accounts/mine', 'o', 'receipt', L('অপেক্ষমাণ বিল', 'Bills waiting'), L('ম্যানেজারের সিদ্ধান্ত বাকি', 'Manager has not decided'), p.waitingBills),
    p.openIssues > 0 && card('issues', '/app/issues?tab=given', 'p', 'alert', L('চলমান ইস্যু', 'Open issues'), L('আপনার জানানো সমস্যা', 'Problems you reported'), p.openIssues),
    v.notes !== null && card('notes', '/app/notifications', v.notes ? 'b' : 'g', 'bell', L('নোটিফিকেশন', 'Notifications'), v.notes ? L('নতুন বার্তা আছে', 'New messages') : L('সব পড়া হয়েছে', 'All read'), v.notes),
  ].filter(Boolean)

  return <section className="rt" aria-label={L('আজকের রাইডার সারাংশ', "Rider's day")}>
    <div className="rt-sum" aria-busy={q.loading}>
      {q.loading && <p className="rt-refresh" role="status">{L('সর্বশেষ তথ্য আনা হচ্ছে…', 'Refreshing latest information…')}</p>}
      <div className="rt-row">
        <span className={`rt-pill t-${p.attTone}`}><Icon name={p.attDone ? 'check' : 'clock'} size={14} />{p.attTitle}</span>
        {v.open.hub && <span className="rt-pill t-n"><Icon name="home" size={14} />{v.open.hub}</span>}
      </div>
      <div className="rt-row rt-meta">
        {p.routes.length ? <details style={{ minWidth: 0, overflowWrap: 'anywhere', flex: '1 1 100%' }}>
          <summary style={{ minHeight: 48, paddingBlock: 12, cursor: 'pointer', boxSizing: 'border-box' }}>
            <Icon name="map" size={14} /> {L('আমার রুট', 'My route')} · {p.routes.map(r => r.name).join(', ')}
          </summary>
          {p.routes.map((route, i) => <p key={i}><b>{route.name}</b> · {route.areas?.join(', ') || L('এলাকা দেওয়া নেই', 'No areas listed')}</p>)}
        </details> : <span><Icon name="map" size={14} />{L('রুট দেওয়া নেই', 'No route')}</span>}
        <span><Icon name="tasks" size={14} />{p.duties ? L(`${n(p.duties)}টি দায়িত্ব`, `${p.duties} duties`) : L('দায়িত্ব নেই', 'No duties')}</span>
      </div>
      {p.showAccounts && v.open.session_id && <div className="rt-ledger-status" aria-label={L('আমার জমার অবস্থা', 'My submission status')}>
        <div><small>{L('আজ জমা দেওয়ার সংখ্যা', 'Submissions today')}</small><b>{n(v.open.my_times)} / {n(v.open.max_times)}</b></div>
        <div><small>{L('গ্রহণের অপেক্ষায়', 'Awaiting acceptance')}</small><b data-rider-waiting>{n(waitingCount)}</b></div>
        <div><small>{L('ম্যানেজার গ্রহণ করেছেন', 'Accepted by manager')}</small><b data-rider-accepted>{n(acceptedCount)}</b></div>
      </div>}
      {jobs.length > 0 && <div className="rt-prog">
        <div className="rt-prog-h"><b>{L(`আজকের কাজ ${n(done)}/${n(jobs.length)}`, `Today ${done}/${jobs.length}`)}</b>
          <small>{pending.length ? L(`${n(pending.length)}টি বাকি`, `${pending.length} left`) : L('সব শেষ', 'All done')}</small></div>
        <div className="rt-bar" role="progressbar" aria-label={L('আজকের কাজের অগ্রগতি', "Today's progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span style={{ width: `${pct}%` }} /></div>
      </div>}
    </div>
    {cards.length ? <div className="rt-grid">{cards}</div>
      : <p className="rt-empty"><Icon name="check" size={16} />{L('আজ কোনো কাজ বাকি নেই', 'Nothing waiting today')}</p>}
  </section>
}
