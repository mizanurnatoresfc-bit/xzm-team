// SMART-ANDROID-RELEASE-03 Phase 3 — the Data Entry staff "hero": one glance at today's work.
// Pure functions over what the existing Smart Engine already returns (data_entry_ops_mine, data_entry_duty_mine,
// data_entry_shift_mine). Nothing here asks the database or invents a number: every value on screen comes from those answers,
// and a missing value stays missing ("—"), never a guess. Times are Asia/Dhaka.
export type Pair = [string, string]
const BN_DIGITS = '০১২৩৪৫৬৭৮৯'
const bn = (v: number | string) => String(v).replace(/[0-9]/g, x => BN_DIGITS[Number(x)])

export type HeroWorker = { entitled: number; completed: number; remaining: number; reported: number; excess: number; shortfall_by_others?: number; pin?: number | null }
export type HeroTotals = { allocated: number; completed: number; remaining: number; excess: number; unassigned: number | null }
export type HeroReport = { submitted_at: string; reviewed_at: string | null; returned_at: string | null; correct?: number | null; attempted?: number }
export type HeroRound = { slot: number; kind: 'scheduled' | 'extra'; opens_at: string; report: HeroReport | null }
export type HeroDuty = { id: string; title: string; status: 'open' | 'submitted' | 'verified' | 'returned' | 'cancelled'; due_at: string | null; overdue: boolean }
export type HeroTransfer = { id: string; parcels: number; status: string; mine: boolean; from_id: string | null; to_id: string; kind?: string }
/** An extra duty the head gave me in this shift (data_entry_shift_mine → hubs[].duties). */
export type HeroShiftDuty = { kind: string; minutes: number; completed_at: string | null; approved_at: string | null }

/* ---------------- progress ---------------- */

/** Today's verified progress against the parcels allocated to me. null when there is no allocation yet. */
export function heroProgress(w: Pick<HeroWorker, 'entitled' | 'completed' | 'excess'> | null | undefined) {
  if (!w || !(w.entitled > 0)) return null
  const pct = Math.max(0, Math.min(100, Math.round(w.completed / w.entitled * 100)))
  return { done: w.completed, target: w.entitled, pct, excess: Math.max(0, w.excess ?? 0), hit: w.completed >= w.entitled }
}

export const MILESTONES = [25, 50, 75, 100] as const
/** Which progress milestones are reached (a step badge for each quarter). */
export function milestones(pct: number | null | undefined) {
  return MILESTONES.map(m => ({ at: m, reached: pct != null && pct >= m }))
}

/** SVG ring numbers for a progress circle of radius r. */
export function ringDash(pct: number | null | undefined, r = 42) {
  const c = 2 * Math.PI * r
  const p = Math.max(0, Math.min(100, pct ?? 0))
  return { circumference: c, offset: c * (1 - p / 100) }
}

/* ---------------- badges (earned only from real events) ---------------- */

export type BadgeKey = 'first_report' | 'all_reports' | 'all_verified' | 'target_hit' | 'extra_help' | 'duties_done' | 'no_correction'
export const badgeNames: Record<BadgeKey, { icon: string; name: Pair; why: Pair }> = {
  first_report: { icon: '🚀', name: ['প্রথম রিপোর্ট', 'First report'], why: ['আজকের প্রথম রিপোর্ট জমা হয়েছে', 'Today’s first report is in'] },
  all_reports: { icon: '⏱️', name: ['সব রিপোর্ট জমা', 'Every report in'], why: ['এখন পর্যন্ত খোলা প্রতিটি রিপোর্ট জমা', 'Every round opened so far has a report'] },
  all_verified: { icon: '✅', name: ['সব যাচাইকৃত', 'All verified'], why: ['জমা দেওয়া সব রিপোর্ট যাচাই হয়েছে', 'Every submitted report is verified'] },
  no_correction: { icon: '🎯', name: ['নির্ভুল', 'Spot on'], why: ['আজ কোনো রিপোর্ট সংশোধনে ফেরত আসেনি', 'No report came back for correction today'] },
  target_hit: { icon: '🏆', name: ['টার্গেট পূর্ণ', 'Target done'], why: ['আজকের বরাদ্দের সব পার্সেল যাচাইকৃত সম্পন্ন', 'All allocated parcels are verified done'] },
  extra_help: { icon: '💪', name: ['বাড়তি কাজ', 'Extra work'], why: ['বরাদ্দের বেশি পার্সেল সম্পন্ন', 'More parcels done than allocated'] },
  duties_done: { icon: '🧩', name: ['সব দায়িত্ব শেষ', 'All duties done'], why: ['আজকের সব দায়িত্ব জমা বা যাচাইকৃত, কোনোটি দেরি নয়', 'Every duty today is submitted or verified, none overdue'] },
}

export function badges(input: { worker?: HeroWorker | null; rounds?: HeroRound[]; duties?: HeroDuty[]; now?: Date }) {
  const now = (input.now ?? new Date()).getTime()
  const opened = (input.rounds ?? []).filter(r => new Date(r.opens_at).getTime() <= now)
  const sent = opened.filter(r => r.report)
  const duties = (input.duties ?? []).filter(d => d.status !== 'cancelled')
  const p = heroProgress(input.worker)
  const earned: Record<BadgeKey, boolean> = {
    first_report: sent.length > 0,
    all_reports: opened.length > 0 && sent.length === opened.length,
    all_verified: sent.length > 0 && sent.every(r => r.report!.reviewed_at && !r.report!.returned_at),
    no_correction: sent.length > 0 && sent.every(r => !r.report!.returned_at),
    target_hit: !!p?.hit,
    extra_help: (input.worker?.excess ?? 0) > 0,
    duties_done: duties.length > 0 && duties.every(d => (d.status === 'submitted' || d.status === 'verified') && !d.overdue),
  }
  return (Object.keys(badgeNames) as BadgeKey[]).map(key => ({ key, earned: earned[key], ...badgeNames[key] }))
}

/** A level from today's earned badges and milestones — a game layer only; it never changes target, score or pay. */
export function dayLevel(earnedBadges: number, reachedMilestones: number) {
  const xp = earnedBadges * 10 + reachedMilestones * 15
  const level = 1 + Math.floor(xp / 30)
  return { xp, level, next: (level) * 30, into: xp - (level - 1) * 30 }
}

/* ---------------- parcel distribution ---------------- */

export type Segment = { key: 'done' | 'left' | 'others' | 'unassigned'; value: number; name: Pair }
/** How today's parcels of the hub are shared: my verified done, my remaining, colleagues', not yet allocated. */
export function distribution(w: HeroWorker | null | undefined, t: HeroTotals | null | undefined): { total: number; segments: Segment[] } | null {
  if (!w || !t) return null
  const done = Math.max(0, w.completed)
  const left = Math.max(0, w.remaining)
  const others = Math.max(0, (t.allocated ?? 0) - (w.entitled ?? 0))
  const unassigned = Math.max(0, t.unassigned ?? 0)
  const segments: Segment[] = [
    { key: 'done', value: done, name: ['আমার সম্পন্ন', 'My done'] },
    { key: 'left', value: left, name: ['আমার বাকি', 'My remaining'] },
    { key: 'others', value: others, name: ['সহকর্মীদের বরাদ্দ', 'Colleagues’ share'] },
    { key: 'unassigned', value: unassigned, name: ['বরাদ্দ হয়নি', 'Not allocated'] },
  ]
  const total = segments.reduce((s, x) => s + x.value, 0)
  return total > 0 ? { total, segments } : null
}

/* ---------------- duties ---------------- */

export function dutyGlance(duties: HeroDuty[] | null | undefined, now = new Date()) {
  const list = (duties ?? []).filter(d => d.status !== 'cancelled')
  const count = (s: HeroDuty['status']) => list.filter(d => d.status === s).length
  const todo = list.filter(d => d.status === 'open' || d.status === 'returned')
  const next = todo.filter(d => d.due_at).sort((a, b) => a.due_at!.localeCompare(b.due_at!))[0] ?? todo[0] ?? null
  const finished = count('submitted') + count('verified')
  return {
    total: list.length, open: count('open'), returned: count('returned'), submitted: count('submitted'), verified: count('verified'),
    overdue: list.filter(d => d.overdue).length, pct: list.length ? Math.round(finished / list.length * 100) : null,
    next, nextLate: !!(next?.due_at && new Date(next.due_at).getTime() < now.getTime()),
  }
}

/* ---------------- dynamic report timeline ---------------- */

export type TimelineKind = 'shift' | 'round_open' | 'report' | 'verified' | 'returned' | 'duty_due' | 'transfer'
export type TimelineEvent = { at: string; kind: TimelineKind; title: Pair; detail?: Pair; tone: 'ok' | 'warn' | 'bad' | 'info' | 'neutral'; when: 'past' | 'upcoming'; key: string }

/** Everything that happened (and is due) today, oldest first, with "upcoming" for what has not happened yet. */
export function timeline(input: { shiftOpenedAt?: string | null; rounds?: HeroRound[]; duties?: HeroDuty[]; transfers?: HeroTransfer[]; now?: Date }): TimelineEvent[] {
  const now = (input.now ?? new Date()).getTime()
  const when = (iso: string): TimelineEvent['when'] => new Date(iso).getTime() <= now ? 'past' : 'upcoming'
  const ev: TimelineEvent[] = []
  if (input.shiftOpenedAt) ev.push({ at: input.shiftOpenedAt, kind: 'shift', title: ['শিফট শুরু', 'Shift opened'], tone: 'info', when: when(input.shiftOpenedAt), key: 'shift' })
  const rounds = [...(input.rounds ?? [])].sort((a, b) => a.slot - b.slot)
  rounds.forEach((r, i) => {
    const name: Pair = r.kind === 'extra' ? ['অতিরিক্ত রিপোর্ট', 'Extra report'] : [`রিপোর্ট ${bn(i + 1)}`, `Report ${i + 1}`]
    const rep = r.report
    if (!rep) {
      const open = new Date(r.opens_at).getTime() <= now
      ev.push({ at: r.opens_at, kind: 'round_open', title: name, detail: open ? ['এখন জমা দিন', 'Due now'] : ['সময় হবে', 'Opens'], tone: open ? 'warn' : 'neutral', when: when(r.opens_at), key: `r${r.slot}` })
      return
    }
    ev.push({ at: rep.submitted_at, kind: 'report', title: name, detail: rep.attempted != null ? [`মোট এন্ট্রি ${bn(rep.attempted)}`, `Total entries ${rep.attempted}`] : undefined, tone: 'info', when: 'past', key: `s${r.slot}` })
    if (rep.returned_at) ev.push({ at: rep.returned_at, kind: 'returned', title: name, detail: ['সংশোধনে ফেরত', 'Returned for correction'], tone: 'bad', when: 'past', key: `x${r.slot}` })
    else if (rep.reviewed_at) ev.push({ at: rep.reviewed_at, kind: 'verified', title: name, detail: rep.correct != null ? [`যাচাইকৃত ${bn(rep.correct)}`, `Verified ${rep.correct}`] : ['যাচাইকৃত', 'Verified'], tone: 'ok', when: 'past', key: `v${r.slot}` })
  })
  for (const d of input.duties ?? []) {
    if (!d.due_at || d.status === 'cancelled') continue
    const done = d.status === 'submitted' || d.status === 'verified'
    ev.push({ at: d.due_at, kind: 'duty_due', title: [d.title, d.title], detail: done ? ['দায়িত্ব জমা', 'Duty handed in'] : d.overdue ? ['দেরি হয়েছে', 'Overdue'] : ['দায়িত্বের সময়', 'Duty due'],
      tone: done ? 'ok' : d.overdue ? 'bad' : 'warn', when: when(d.due_at), key: `d${d.id}` })
  }
  return ev.sort((a, b) => a.at.localeCompare(b.at) || a.key.localeCompare(b.key))
}

/** Index of the first upcoming event (where the "now" marker goes); events.length when everything is past. */
export function nowIndex(events: TimelineEvent[]) {
  const i = events.findIndex(e => e.when === 'upcoming')
  return i === -1 ? events.length : i
}

/** "সকাল ৯:৩০" / "রাত ১১:২৫" style clock in Asia/Dhaka (English: "11:25 PM"). */
export function dhakaClock(iso: string, lang: 'bn' | 'en' = 'bn') {
  const d = new Date(iso)
  if (lang === 'en') return d.toLocaleTimeString('en-US', { timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit' })
  const [h, m] = d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hour12: false }).split(':').map(Number)
  const part = h < 5 ? 'রাত' : h < 12 ? 'সকাল' : h < 15 ? 'দুপুর' : h < 17 ? 'বিকাল' : h < 19 ? 'সন্ধ্যা' : 'রাত'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return bn(`${part} ${h12}:${String(m).padStart(2, '0')}`)
}

/** Greeting by the Dhaka hour. */
export function greeting(now = new Date()): Pair {
  const h = Number(now.toLocaleString('en-US', { timeZone: 'Asia/Dhaka', hour: 'numeric', hour12: false })) % 24
  if (h < 5) return ['শুভ রাত্রি', 'Good night']
  if (h < 12) return ['শুভ সকাল', 'Good morning']
  if (h < 17) return ['শুভ অপরাহ্ন', 'Good afternoon']
  if (h < 20) return ['শুভ সন্ধ্যা', 'Good evening']
  return ['শুভ রাত্রি', 'Good night']
}

/* ---------------- extra work (XZM-SMART-RELEASE-04 Package B) ---------------- */

export const EXTRA_DUTY_NAMES: Record<string, Pair> = {
  extra_entry: ['অতিরিক্ত এন্ট্রি', 'Extra entry'], big_parcel: ['বিগ পার্সেল', 'Big parcels'], loading: ['গাড়ি লোড', 'Vehicle loading'],
  assist: ['সহকর্মীকে সহযোগিতা', 'Help a colleague'], senior: ['সিনিয়র দায়িত্ব', 'Senior duty'], training: ['প্রশিক্ষণ', 'Training'], other: ['অন্যান্য দায়িত্ব', 'Other duty'],
}
/** Everything I did beyond my allocation today, from the engine's own answers only. null when there is nothing extra at all.
 *  parcels: verified parcels above my allocation (ledger excess) · reports: extra report rounds (submitted / opened)
 *  helps: approved help / hand-over transfers whose receiver is me, and the parcels in them
 *  duties: the extra duties the head gave me in this shift, grouped by kind, with minutes and how many are done / approved. */
export function extraWork(input: { worker?: Pick<HeroWorker, 'excess'> | null; rounds?: HeroRound[] | null; transfers?: HeroTransfer[] | null; shiftDuties?: HeroShiftDuty[] | null; meId?: string | null }) {
  const parcels = Math.max(0, input.worker?.excess ?? 0)
  const extraRounds = (input.rounds ?? []).filter(r => r.kind === 'extra')
  const reports = { opened: extraRounds.length, submitted: extraRounds.filter(r => r.report).length }
  // work I took over from a colleague: an approved help or hand-over whose receiver is me (without my id the direction is unknown, so none)
  const helped = input.meId ? (input.transfers ?? []).filter(t => (t.kind === 'assist' || t.kind === 'handover') && t.status === 'approved' && t.to_id === input.meId) : []
  const helps = { count: helped.length, parcels: helped.reduce((a, t) => a + Math.max(0, t.parcels || 0), 0) }
  const by = new Map<string, { kind: string; count: number; minutes: number; done: number; approved: number }>()
  for (const d of input.shiftDuties ?? []) {
    const g = by.get(d.kind) ?? { kind: d.kind, count: 0, minutes: 0, done: 0, approved: 0 }
    g.count++; g.minutes += Math.max(0, d.minutes || 0); if (d.completed_at) g.done++; if (d.approved_at) g.approved++
    by.set(d.kind, g)
  }
  const duties = [...by.values()].sort((a, b) => b.minutes - a.minutes || a.kind.localeCompare(b.kind))
  const minutes = duties.reduce((a, d) => a + d.minutes, 0)
  if (!parcels && !reports.opened && !helps.count && !duties.length) return null
  return { parcels, reports, helps, duties, minutes, dutyDone: duties.reduce((a, d) => a + d.done, 0), dutyCount: duties.reduce((a, d) => a + d.count, 0) }
}
