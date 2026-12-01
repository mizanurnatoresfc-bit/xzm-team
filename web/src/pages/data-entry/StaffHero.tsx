// SMART-ANDROID-RELEASE-03 Phase 3 — Data Entry staff panel, Smart Native Android hero.
// One card per hub on top of "আজকের ডাটা এন্ট্রি": avatar and greeting, an animated progress ring of verified parcels against
// today's allocation, milestone steps and badges earned from real events, the hub's parcel distribution, duties at a glance,
// and a live report timeline. It reads only what the panel already loaded from the Smart Engine (data_entry_shift_mine,
// data_entry_ops_mine, data_entry_duty_mine) — no new call, no write, no backend change. Follows UI_UX_ANDROID_STANDARD §02–§04, §11.
import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import { MyFace } from '../../components/MyAvatar'
import { usePrefs } from '../../lib/prefs'
import { useMyPhoto } from '../../lib/myPhoto'
import { levelNames, type EntryLevel } from '../../lib/dataEntryOps'
import {
  EXTRA_DUTY_NAMES, badges, dayLevel, dhakaClock, distribution, dutyGlance, extraWork, greeting, heroProgress, milestones, nowIndex, ringDash, timeline,
  type HeroDuty, type HeroRound, type HeroShiftDuty, type HeroTotals, type HeroTransfer, type HeroWorker,
} from '../../lib/dataEntryHero'
import './staff-hero.css'

export type HeroHub = { id: string; name: string; day: string; running: boolean; attendance: string | null; level?: EntryLevel | null; shift_opened_at?: string | null; duties?: HeroShiftDuty[] }
export type HeroOps = { mine: (HeroWorker & { member_id?: string }) | null; totals: HeroTotals; rounds: HeroRound[]; transfers: HeroTransfer[] } | null

const attendanceText: Record<string, [string, string]> = {
  present: ['উপস্থিত', 'Present'], late: ['দেরিতে উপস্থিত', 'Late'], half_day: ['অর্ধদিবস', 'Half day'],
  absent: ['অনুপস্থিত', 'Absent'], leave: ['ছুটি', 'Leave'], off: ['অফ ডে', 'Off day'], pending: ['হাজিরা বাকি', 'Attendance pending'],
}

/** Animate a number from 0 to its value once (instant when the person asked for less motion). */
function useCountUp(value: number | null) {
  const [shown, setShown] = useState(value ?? 0)
  const from = useRef(0)
  useEffect(() => {
    if (value == null) return
    const reduce = document.documentElement.dataset.motion === 'reduce' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduce) { setShown(value); from.current = value; return }
    const start = performance.now(), a = from.current, b = value, ms = 700
    let raf = 0
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms)
      setShown(Math.round(a + (b - a) * (1 - Math.pow(1 - k, 3))))
      if (k < 1) raf = requestAnimationFrame(step); else from.current = b
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value])
  return value == null ? null : shown
}

function Ring({ pct, label, sub }: { pct: number | null; label: string; sub: string }) {
  const r = 42
  const { circumference, offset } = ringDash(pct, r)
  const [drawn, setDrawn] = useState(circumference)          // start empty, then grow to the real value
  useEffect(() => { const id = requestAnimationFrame(() => setDrawn(offset)); return () => cancelAnimationFrame(id) }, [offset])
  const shown = useCountUp(pct)
  return <div className="sh-ring" role="img" aria-label={`${label}: ${pct == null ? '—' : pct + '%'}`}>
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <circle className="sh-ring-bg" cx="50" cy="50" r={r} />
      <circle className={'sh-ring-fg' + (pct != null && pct >= 100 ? ' done' : '')} cx="50" cy="50" r={r}
        strokeDasharray={circumference} strokeDashoffset={drawn} />
    </svg>
    <div className="sh-ring-text"><b>{shown == null ? '—' : `${shown}%`}</b><small>{sub}</small></div>
  </div>
}

export function StaffHero({ hub, ops, duties }: { hub: HeroHub; ops: HeroOps; duties: HeroDuty[] }) {
  const { L, n, lang } = usePrefs()
  const { session } = useAuth()
  const photo = useMyPhoto()
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 60_000); return () => window.clearInterval(t) }, [])
  const [picked, setPicked] = useState<string | null>(null)
  const [allEvents, setAllEvents] = useState(false)

  const name = (session?.user.user_metadata?.full_name as string | undefined) || ''
  const mine = ops?.mine ?? null
  const progress = heroProgress(mine)
  const steps = milestones(progress?.pct)
  const earned = badges({ worker: mine, rounds: ops?.rounds, duties, now })
  const got = earned.filter(b => b.earned)
  const lvl = dayLevel(got.length, steps.filter(s => s.reached).length)
  const share = distribution(mine, ops?.totals)
  const duty = dutyGlance(duties, now)
  const extra = extraWork({ worker: mine, rounds: ops?.rounds, transfers: ops?.transfers, shiftDuties: hub.duties, meId: mine?.member_id ?? null })
  const events = timeline({ shiftOpenedAt: hub.shift_opened_at, rounds: ops?.rounds, duties, transfers: ops?.transfers, now })
  const at = nowIndex(events)
  // on a phone: the two events before "now" and the three after, unless the person opens the whole day
  const visible = allEvents ? events : events.slice(Math.max(0, at - 2), at + 3)
  const firstShown = allEvents ? 0 : Math.max(0, at - 2)
  const doneCount = useCountUp(progress?.done ?? null)
  const badge = earned.find(b => b.key === picked)

  return <section className="sh-hero" aria-label={L('আজকের সংক্ষিপ্ত চিত্র', 'Today at a glance')}>
    <header className="sh-head">
      <span className="sh-av"><MyFace photo={photo} title={name || undefined} /></span>
      <div className="sh-who">
        <small>{L(...greeting(now))}{name ? ',' : ''}</small>
        <b>{name || L('আমার ডাটা এন্ট্রি', 'My data entry')}</b>
        <div className="sh-chips">
          <span className={'sh-chip ' + (hub.running ? 'ok' : 'neutral')}>{hub.running ? L('শিফট চলছে', 'Shift on') : L('শিফট বন্ধ', 'Shift closed')}</span>
          {hub.attendance && <span className={'sh-chip ' + (['present', 'late', 'half_day'].includes(hub.attendance) ? 'ok' : hub.attendance === 'pending' ? 'warn' : 'neutral')}>
            {attendanceText[hub.attendance] ? L(...attendanceText[hub.attendance]) : hub.attendance}</span>}
          {hub.level && <span className="sh-chip info">{L(...levelNames[hub.level])}</span>}
          <span className="sh-chip neutral">{hub.name}</span>
        </div>
      </div>
    </header>

    <div className="sh-main">
      <Ring pct={progress?.pct ?? null} label={L('যাচাইকৃত অগ্রগতি', 'Verified progress')}
        sub={progress ? `${n(doneCount ?? 0)}/${n(progress.target)}` : L('বরাদ্দের অপেক্ষায়', 'Awaiting allocation')} />
      <div className="sh-stats">
        <div><small>{L('আজকের বরাদ্দ', 'Allocated today')}</small><b>{mine ? n(mine.entitled) : '—'}</b></div>
        <div><small>{L('যাচাইকৃত সম্পন্ন', 'Verified done')}</small><b className="ok">{mine ? n(mine.completed) : '—'}</b></div>
        <div><small>{L('বাকি', 'Remaining')}</small><b className={mine && mine.remaining > 0 ? 'warn' : ''}>{mine ? n(mine.remaining) : '—'}</b></div>
        <div><small>{L('জমা এন্ট্রি', 'Reported')}</small><b>{mine ? n(mine.reported) : '—'}</b></div>
        {!!progress?.excess && <div><small>{L('বাড়তি সম্পন্ন', 'Extra done')}</small><b className="ok">+{n(progress.excess)}</b></div>}
        {!!mine?.shortfall_by_others && <div><small>{L('অন্যের কারণে কম পেয়েছেন', 'Less because of others')}</small><b>{n(mine.shortfall_by_others)}</b></div>}
      </div>
    </div>

    <div className="sh-steps" aria-label={L('অগ্রগতির ধাপ', 'Progress steps')}>
      {steps.map(s => <span key={s.at} className={'sh-step' + (s.reached ? ' on' : '')} aria-label={`${n(s.at)}% ${s.reached ? L('পূর্ণ', 'reached') : L('বাকি', 'to go')}`}>{n(s.at)}%</span>)}
    </div>

    <div className="sh-game">
      <div className="sh-xp">
        <span>🎮 {L('আজকের ধাপ', 'Day stage')} <b>{n(lvl.level)}</b></span>
        <span className="sh-xp-bar" role="progressbar" aria-valuemin={0} aria-valuemax={30} aria-valuenow={lvl.into} aria-label={L('পরের ধাপ পর্যন্ত', 'To the next stage')}>
          <span style={{ width: `${Math.round(lvl.into / 30 * 100)}%` }} /></span>
        <small>{n(lvl.xp)} XP</small>
      </div>
      <div className="sh-badges" role="list">
        {earned.map(b => <button type="button" role="listitem" key={b.key} className={'sh-badge' + (b.earned ? ' on' : '')}
          aria-pressed={picked === b.key} onClick={() => setPicked(p => p === b.key ? null : b.key)}
          aria-label={`${L(...b.name)} — ${b.earned ? L('অর্জিত', 'earned') : L('এখনো নয়', 'not yet')}`}>
          <span aria-hidden="true">{b.icon}</span><small>{L(...b.name)}</small></button>)}
      </div>
      {badge && <p className="sh-badge-why" role="status">{badge.icon} {L(...badge.why)} — {badge.earned ? L('অর্জিত ✓', 'earned ✓') : L('এখনো অর্জিত হয়নি', 'not earned yet')}</p>}
      <p className="sh-note">{L('ধাপ ও ব্যাজ শুধু উৎসাহের জন্য — টার্গেট, স্কোর বা বেতন বদলায় না।', 'Stages and badges are encouragement only — they never change target, score or pay.')}</p>
    </div>

    {share && <section className="sh-card" aria-label={L('হাবের পার্সেল বণ্টন', 'Hub parcel distribution')}>
      <h4>{L('পার্সেল বণ্টন', 'Parcel distribution')} <small>{L('মোট', 'Total')} {n(share.total)}</small></h4>
      <div className="sh-dist" aria-hidden="true">
        {share.segments.filter(s => s.value > 0).map(s => <span key={s.key} className={'sh-seg ' + s.key} style={{ flexGrow: s.value }} />)}
      </div>
      <ul className="sh-legend">
        {share.segments.map(s => <li key={s.key}><i className={'sh-dot ' + s.key} />{L(...s.name)} <b>{n(s.value)}</b></li>)}
      </ul>
      {!!ops?.transfers.filter(t => t.mine).length && <p className="sh-note">{L('আমার সাথে জড়িত বদলি', 'Transfers involving me')}: <b>{n(ops.transfers.filter(t => t.mine).length)}</b></p>}
    </section>}

    <section className="sh-card" aria-label={L('আজকের দায়িত্ব', 'Today’s duties')}>
      <h4>{L('দায়িত্ব', 'Duties')} {duty.pct != null && <small>{n(duty.pct)}% {L('সম্পন্ন', 'done')}</small>}</h4>
      {duty.total ? <>
        <div className="sh-duty">
          <span className="ok">{L('যাচাইকৃত', 'Verified')} <b>{n(duty.verified)}</b></span>
          <span className="info">{L('জমা', 'Handed in')} <b>{n(duty.submitted)}</b></span>
          <span className="warn">{L('করতে হবে', 'To do')} <b>{n(duty.open)}</b></span>
          {!!duty.returned && <span className="bad">{L('ফেরত', 'Returned')} <b>{n(duty.returned)}</b></span>}
          {!!duty.overdue && <span className="bad">{L('দেরি', 'Overdue')} <b>{n(duty.overdue)}</b></span>}
        </div>
        {duty.next && <p className={'sh-next' + (duty.nextLate ? ' late' : '')}>{L('পরের দায়িত্ব', 'Next duty')}: <b>{duty.next.title}</b>
          {duty.next.due_at && <> · {dhakaClock(duty.next.due_at, lang)}</>}</p>}
      </> : <p className="sh-note">{L('আজ কোনো দায়িত্ব দেওয়া হয়নি।', 'No duty assigned today.')}</p>}
    </section>

    {extra && <section className="sh-card sh-extra" aria-label={L('আজকের অতিরিক্ত কাজ', 'Today’s extra work')}>
      <h4>💪 {L('অতিরিক্ত কাজ', 'Extra work')} {extra.minutes > 0 && <small>{n(extra.minutes)} {L('মিনিট', 'min')}</small>}</h4>
      <div className="sh-duty">
        {extra.parcels > 0 && <span className="ok">{L('বরাদ্দের বেশি পার্সেল', 'Parcels above allocation')} <b>+{n(extra.parcels)}</b></span>}
        {extra.reports.opened > 0 && <span className="info">{L('অতিরিক্ত রিপোর্ট', 'Extra reports')} <b>{n(extra.reports.submitted)}/{n(extra.reports.opened)}</b></span>}
        {extra.helps.count > 0 && <span className="ok">{L('সহকর্মীর কাজ নিয়েছি', 'Took over from colleagues')} <b>{n(extra.helps.parcels)}</b></span>}
        {extra.dutyCount > 0 && <span className={extra.dutyDone < extra.dutyCount ? 'warn' : 'ok'}>{L('অতিরিক্ত দায়িত্ব', 'Extra duties')} <b>{n(extra.dutyDone)}/{n(extra.dutyCount)}</b></span>}
      </div>
      {extra.duties.length > 0 && <ul className="sh-extra-list">
        {extra.duties.map(d => <li key={d.kind}><span>{L(...(EXTRA_DUTY_NAMES[d.kind] ?? [d.kind, d.kind]))}</span>
          <small>{n(d.count)} · {n(d.minutes)} {L('মিনিট', 'min')}{d.approved ? ` · ${L('অনুমোদিত', 'approved')} ${n(d.approved)}` : ''}</small></li>)}
      </ul>}
    </section>}
    <section className="sh-card" aria-label={L('আজকের রিপোর্ট টাইমলাইন', 'Today’s report timeline')}>
      <h4>{L('রিপোর্ট টাইমলাইন', 'Report timeline')} <small>{dhakaClock(now.toISOString(), lang)}</small></h4>
      {events.length ? <ol className="sh-tl">
        {visible.map((e, i) => <li key={e.key} className={`sh-ev ${e.tone} ${e.when}`}>
          {firstShown + i === at && <span className="sh-now" aria-label={L('এখন', 'Now')}>{L('এখন', 'Now')}</span>}
          <time dateTime={e.at}>{dhakaClock(e.at, lang)}</time>
          <span className="sh-ev-body"><b>{L(...e.title)}</b>{e.detail && <small>{L(...e.detail)}</small>}</span>
        </li>)}
        {!allEvents && at >= firstShown + visible.length && at === events.length && <li className="sh-ev now-end"><span className="sh-now">{L('এখন', 'Now')}</span></li>}
      </ol> : <p className="sh-note">{L('আজ এখনো কোনো রিপোর্ট বা দায়িত্বের সময় নেই।', 'Nothing on today’s timeline yet.')}</p>}
      {events.length > visible.length || allEvents ? <button type="button" className="link sh-more" onClick={() => setAllEvents(v => !v)}>
        {allEvents ? L('সংক্ষেপে দেখুন', 'Show less') : L(`সারাদিন দেখুন (${n(events.length)})`, `Whole day (${events.length})`)}</button> : null}
    </section>
  </section>
}
