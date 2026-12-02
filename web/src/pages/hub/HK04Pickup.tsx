// HK-04 — পিকআপ ও মার্চেন্ট রিটার্ন খাতা (writing + main register page), /app/hub-registers/pickup-return.
// One page for three kinds of people, decided by the database and shown by what each holds:
//   rider        → "my" panel: four boxes + a note + one button (assigned riders only)
//   hub manager  → the day (dashboard, approve / correct / send back / write for a rider), the month, older days, the duty list
//   zonal manager→ also every hub at a glance, the report time of each hub, opening a closed day with a reason
// The hub is the one chosen in the header (the small yellow chip); there is NO hub or zone selector in the page itself.
// Everything is Bangladesh time. There is no separate "Final Submit": approval — or the manager writing and saving — puts the numbers on the register.
import { useSearchParams } from 'react-router-dom'
import { AppShell } from '../../components/AppShell'
import { Icon } from '../../components/Icon'
import { useAuth } from '../../auth/AuthProvider'
import { usePrefs } from '../../lib/prefs'
import { todayDhaka } from '../../lib/dailyAccounts'
import { wfFriendly } from '../../lib/workforce'
import { resolveWorkHub, saveWorkHub, useWorkHub } from '../../lib/workHub'
import { useRegisterSwitches } from '../../lib/registerSwitches'
import { RegisterComingSoon } from './RegisterSwitch'
import { ChipTabs, Loading, monthStart, useHubList } from '../workforce/shared'
import { RiderPanel } from './HK04Rider'
import { ManagerDay } from './HK04Manager'
import { MonthView, OldView } from './HK04Register'
import { DutyView, HubsView } from './HK04Zonal'
import '../registers/registers.css'
import './hk04.css'

type Tab = 'day' | 'month' | 'old' | 'hubs' | 'duty'
const ISO = /^\d{4}-\d{2}-\d{2}$/

export function HK04Pickup() {
  const { L, lang, n } = usePrefs()
  const { session, can } = useAuth()
  const user = session?.user.id ?? ''
  const [sp, setSp] = useSearchParams()
  const hubsQ = useHubList()
  const sw = useRegisterSwitches()
  const saved = useWorkHub(user)
  const list = hubsQ.data?.hubs ?? []
  const hub = resolveWorkHub(list, saved, null)
  const today = todayDhaka()
  const askedDate = sp.get('date') ?? ''
  const date = ISO.test(askedDate) && askedDate <= today ? askedDate : today
  const askedMonth = (sp.get('month') ?? '').slice(0, 7)
  const month = /^\d{4}-\d{2}$/.test(askedMonth) && `${askedMonth}-01` <= today ? `${askedMonth}-01` : monthStart(today)
  const mayView = can('ops.staff_daily.view')
  const zonal = can('hr.attendance.configure') && mayView
  const asked = sp.get('tab')
  const tab: Tab = mayView && (asked === 'month' || asked === 'old' || asked === 'duty' || (asked === 'hubs' && zonal)) ? asked : 'day'
  const go = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(sp)
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k) }
    setSp(next, { replace: true })
  }
  const dayTo = (d: string) => go({ tab: null, date: d === today ? null : d })

  if (!sw.ready || !sw.switches.pickup_return) return <RegisterComingSoon ready={sw.ready} title={L('পিকআপ ও মার্চেন্ট রিটার্ন খাতা', 'Pickup and merchant return register')} />

  return <AppShell title={L('পিকআপ ও মার্চেন্ট রিটার্ন খাতা', 'Pickup and merchant return register')}
    subtitle={hub ? <span className="hk4-hubchip" title={L('কাজের হাব — হেডার থেকে বদলান', 'Working hub — change it in the header')}><Icon name="hub" size={12} />{hub.name}</span> : undefined}>
    {hubsQ.error ? <p className="da-error" role="alert">{wfFriendly(hubsQ.error)}</p>
      : !hubsQ.data ? <Loading />
      : !hub ? <p className="notice" role="status">{list.length ? L('হেডার থেকে কাজের হাব বেছে নিন।', 'Choose a working hub in the header.') : L('আপনার দেখার মতো কোনো হাব নেই।', 'There is no hub you can see.')}</p>
      : <>
        {/* Hub + date banner — makes the working hub obvious even when the subtitle chip wraps on narrow screens */}
        <div className="hk4-banner" role="group" aria-label={L('কাজের হাব', 'Working hub')}>
          <span className="hk4-banner-hub"><Icon name="hub" size={14} />{hub.name}</span>
          <span className="hk4-banner-date">{date === today ? L('আজ', 'Today') : date}</span>
        </div>
        {/* the person's own panel — shown only to a rider assigned to this register at this hub */}
        <RiderPanel key={`${hub.id}:${date}`} hub={hub.id} date={date} today={today} lang={lang} n={n} L={L}
          fallback={!mayView ? <p className="notice" role="status">{L('এই হাবের পিকআপ ও মার্চেন্ট রিটার্ন খাতায় আপনাকে দায়িত্ব দেওয়া হয়নি। দায়িত্ব পেতে ম্যানেজারকে বলুন।', 'You are not assigned to this register at this hub. Ask your manager.')}</p> : null} />

        {mayView && <>
          <ChipTabs<Tab> label={L('খাতার অংশ', 'Parts of the register')} value={tab} onChange={t => go({ tab: t === 'day' ? null : t })}
            tabs={[{ key: 'day', label: L('দৈনিক', 'Daily') }, { key: 'month', label: L('মাসিক', 'Monthly') }, { key: 'old', label: L('পুরোনো', 'Older days') },
              ...(zonal ? [{ key: 'hubs' as const, label: L('সব হাব', 'All hubs') }] : []), { key: 'duty', label: L('দায়িত্ব', 'Duty') }]} />
          {tab === 'day' && <ManagerDay key={`${hub.id}:${date}`} hub={hub.id} date={date} today={today} onDate={dayTo} lang={lang} n={n} L={L} />}
          {tab === 'month' && <MonthView key={`${hub.id}:${month}`} hub={hub.id} month={month} today={today} lang={lang} n={n} L={L} onMonth={m => go({ tab: 'month', month: m.slice(0, 7) })} onDay={dayTo} />}
          {tab === 'old' && <OldView hub={hub.id} today={today} lang={lang} n={n} L={L} onDay={dayTo} onMonth={m => go({ tab: 'month', month: m.slice(0, 7) })} />}
          {tab === 'hubs' && <HubsView date={date} today={today} lang={lang} n={n} L={L} onDate={d => go({ date: d === today ? null : d })}
            onOpenHub={id => { if (saveWorkHub(user, id)) go({ tab: null }) }} />}
          {tab === 'duty' && <DutyView key={hub.id} hub={hub.id} lang={lang} L={L} />}
        </>}
      </>}
  </AppShell>
}
