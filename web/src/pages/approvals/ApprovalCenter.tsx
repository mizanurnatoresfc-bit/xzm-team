// সহজ অনুমোদন কেন্দ্র (/app/approvals) — one page, three tabs, for the phone first:
//  * অনুমোদন (Hub Manager / Zonal): everything waiting from every khata in one list — rider money lines sent into my khata and
//    staff expense bills of my hubs — with the evidence, the details and the total, big Approve / Return buttons, and select-many.
//    Today's approved and returned, hub-wise waiting, sheets waiting for verification, and the other approvals as links.
//  * আমার জমা (everybody): put up an expense with a photo, see Pending / Approved / Returned, read why it came back, put it up again.
//  * হিসাব (Manager / Zonal): this month's daily sheets per day and per hub (read-only).
// No new table, RPC or permission: it calls the functions the khata pages already use, and the database decides everything again.
// Flow kept as it was: staff claim → manager takes it into today's khata (da_claim_add) → that hub's daily sheet → accounts.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../auth/AuthProvider'
import { Icon } from '../../components/Icon'
import { da, dateBn, num, todayDhaka, type Category, type Claim, type DaHub, type PendingExpense, type SessionRow } from '../../lib/dailyAccounts'
import { dashboard } from '../../lib/dashboard'
import { myEmployeeId } from '../../lib/myEmployee'
import { usePrefs } from '../../lib/prefs'
import { shrinkImage } from '../../lib/shrinkImage'
import { backgroundOk, supabase } from '../../lib/supabase'
import { useWorkHub } from '../../lib/workHub'
import {
  BUCKET_WORD, bucketsOf, byHub, canResubmit, itemKey, monthTotals, prune, selectionTotal, todayDecisions,
  type Bucket, type ClaimStatus, type Decided, type Item,
} from '../../lib/approvalCenter'
import { AccountsShell, ErrorNote, useLoad } from '../accounts/ui'
import './approval-center.css'

type Tab = 'approve' | 'mine' | 'report'
type RiderRow = { id: string; session_id: string; hub_id: string; rider_name: string; employee_code: string; pickup_qty: number
  delivery_qty: number; amount: number; seq: number; office_deposit: boolean; created_at: string; remarks: string | null }
type BillRow = { id: string; no: number; hub_id: string; employee_code: string | null; employee_name: string | null; kind: 'transport' | 'employee'
  expense_name: string; category: string; amount: number; bill_date: string; bill_no: string | null; attachment_path: string | null
  remarks: string | null; reference_name: string | null; created_at: string }

const fail = (r: { error: unknown }) => { if (r.error) throw r.error }

export function ApprovalCenter() {
  const { L } = usePrefs()
  const hubs = useLoad(() => da.myHubs(), [])
  const list = hubs.data ?? []
  // hub manager (writes the khata) or the zone's approver (verifies sheets, decides over-limit expenses)
  const manager = list.some(h => h.can_submit || h.can_verify)
  const zonal = list.some(h => h.can_verify) || new Set(list.map(h => h.zone_id)).size > 1 || list.length > 3
  const [params, setParams] = useSearchParams()
  const asked = params.get('tab') as Tab | null
  const tab: Tab = asked === 'mine' || (asked === 'report' && manager) || (asked === 'approve' && manager) ? asked : manager ? 'approve' : 'mine'
  const go = (t: Tab) => setParams(p => { const n = new URLSearchParams(p); n.set('tab', t); return n }, { replace: true })
  const settings = useLoad(() => da.settings().catch(() => null), [])
  const cats: Category[] = settings.data?.['da.expense_categories'] ?? []

  return <AccountsShell title={L('সহজ অনুমোদন কেন্দ্র', 'Easy approval centre')}
    subtitle={zonal ? L('সব হাবের খাতা ও অনুমোদন এক জায়গায়', 'Every hub’s khata and approvals in one place')
      : manager ? L('হাবের সব খাতার অনুমোদন এক জায়গায়', 'All khata approvals of your hub in one place')
        : L('খরচ জমা দিন, অবস্থা দেখুন', 'Put up expenses and follow them')}>
    <div className="apc">
      <ErrorNote error={hubs.error} />
      {(manager || hubs.loading) && <nav className="apc-tabs" aria-label={L('অংশ', 'Sections')}>
        {manager && <button type="button" className={tab === 'approve' ? 'on' : ''} onClick={() => go('approve')}><Icon name="checkall" size={20} />{L('অনুমোদন', 'Approve')}</button>}
        <button type="button" className={tab === 'mine' ? 'on' : ''} onClick={() => go('mine')}><Icon name="receipt" size={20} />{L('আমার জমা', 'My submissions')}</button>
        {manager && <button type="button" className={tab === 'report' ? 'on' : ''} onClick={() => go('report')}><Icon name="chart" size={20} />{L('হিসাব', 'Accounts')}</button>}
      </nav>}
      {hubs.loading && !hubs.data ? <p className="muted">{L('লোড হচ্ছে…', 'Loading…')}</p>
        : tab === 'approve' && manager ? <ApproveTab hubs={list} zonal={zonal} cats={cats} />
          : tab === 'report' && manager ? <ReportTab hubs={list} />
            : <MineTab cats={cats} />}
    </div>
  </AccountsShell>
}

// ------------------------------------------------------------------------------------------------------------------
// অনুমোদন
// ------------------------------------------------------------------------------------------------------------------
function ApproveTab({ hubs, zonal, cats }: { hubs: DaHub[]; zonal: boolean; cats: Category[] }) {
  const { L, n, lang } = usePrefs()
  const tk = (x: number | string) => '৳' + num(x, lang)
  const { session, can } = useAuth()
  const uid = session?.user.id ?? ''
  const today = todayDhaka()
  const work = useWorkHub(uid)
  const hubName = useMemo(() => new Map(hubs.map(h => [h.hub_id, h.name])), [hubs])
  const catName = (code: string) => cats.find(c => c.code === code)?.bn ?? code
  const canVerify = hubs.some(h => h.can_verify)

  const d = useLoad(async () => {
    if (!uid) return null
    const since = new Date(Date.parse(today + 'T00:00:00+06:00')).toISOString()
    const [riders, bills, decided, ridersDone, other, sheets, limits] = await Promise.all([
      supabase.from('da_rider_lines')
        .select('id, session_id, hub_id, rider_name, employee_code, pickup_qty, delivery_qty, amount, seq, office_deposit, created_at, remarks')
        .eq('created_by', uid).eq('source', 'rider').is('accepted_at', null).is('removed_at', null).order('created_at').limit(300)
        .then(r => { fail(r); return (r.data ?? []) as RiderRow[] }),
      supabase.from('da_expense_claims')
        .select('id, no, hub_id, employee_code, employee_name, kind, expense_name, category, amount, bill_date, bill_no, attachment_path, remarks, reference_name, created_at')
        .eq('status', 'submitted').order('created_at').limit(300)
        .then(r => { fail(r); return (r.data ?? []) as BillRow[] }),
      supabase.from('da_expense_claims').select('status, amount, reviewed_at').in('status', ['added', 'rejected']).gte('reviewed_at', since).limit(1000)
        .then(r => { fail(r); return (r.data ?? []) as Decided[] }),
      supabase.from('da_rider_lines').select('amount, accepted_at, removed_at').eq('created_by', uid).eq('source', 'rider')
        .or(`accepted_at.gte.${since},removed_at.gte.${since}`).limit(1000)
        .then(r => { fail(r); return (r.data ?? []) as Array<{ amount: number; accepted_at: string | null; removed_at: string | null }> }),
      dashboard.approvals(can).catch(() => ({ apps: -1, leave: -1, sheets: -1, hrreq: -1 })),
      canVerify ? da.list(addDaysIso(today, -31), today, null, null, 'submitted').catch(() => [] as SessionRow[]) : Promise.resolve([] as SessionRow[]),
      canVerify ? da.pendingApprovals() : Promise.resolve([] as PendingExpense[]),
    ])
    return { riders, bills, decided, ridersDone, other, sheets, limits }
  }, [uid, today, canVerify])

  // riders and staff keep sending through the day: look again every two minutes while the page is on screen
  useEffect(() => { const t = window.setInterval(() => { if (backgroundOk()) void d.reload() }, 120000); return () => window.clearInterval(t) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const items: Item[] = useMemo(() => {
    const v = d.data
    if (!v) return []
    const r: Item[] = v.riders.map(x => ({ key: itemKey('rider', x.id), kind: 'rider', id: x.id, hub_id: x.hub_id, session_id: x.session_id,
      who: x.rider_name, code: x.employee_code, book: L('ডেলিভারি ও টাকা খাতা', 'Delivery & cash'),
      what: `${n(x.pickup_qty)} ${L('পিকআপ', 'pickup')} · ${n(x.delivery_qty)} ${L('ডেলিভারি', 'delivery')}${x.office_deposit ? L(' · অফিসে জমা', ' · at office') : ''}`,
      amount: Number(x.amount), at: x.created_at, evidence: null,
      detail: [[L('কততম বার', 'Time'), n(x.seq)], ...(x.remarks ? [[L('মন্তব্য', 'Note'), x.remarks] as [string, string]] : [])] }))
    const b: Item[] = v.bills.map(x => ({ key: itemKey('bill', x.id), kind: 'bill', id: x.id, hub_id: x.hub_id,
      who: x.employee_name ?? '—', code: x.employee_code, book: L('হাবের খরচের খাতা', 'Hub expense'),
      what: `${catName(x.category)} · ${x.expense_name}`, amount: Number(x.amount), at: x.created_at, evidence: x.attachment_path,
      detail: ([
        [L('বিলের তারিখ', 'Bill date'), dateBn(x.bill_date)],
        [L('ধরন', 'Type'), x.kind === 'transport' ? L('যাতায়াত', 'Transport') : L('কর্মীর খরচ', 'Staff expense')],
        [L('বিল নম্বর', 'Bill no.'), x.bill_no ?? ''], [L('রেফারেন্স', 'Reference'), x.reference_name ?? ''],
        [L('মন্তব্য', 'Note'), x.remarks ?? ''], [L('জমা নম্বর', 'Claim no.'), n(x.no)],
      ] as Array<[string, string]>).filter(([, val]) => val) }))
    const x: Item[] = v.limits.map(e => ({ key: itemKey('limit', e.id), kind: 'limit', id: e.id, hub_id: e.hub_id, session_id: e.session_id,
      who: e.by_name ?? '—', code: e.by_code, book: L('সীমার বেশি খরচ', 'Over the limit'),
      what: `${catName(e.category)} · ${e.name}`, amount: Number(e.amount), at: e.created_at, evidence: e.attachment_path ?? e.claim_file,
      own: e.mine,
      detail: ([
        [L('খাতার তারিখ', 'Sheet date'), dateBn(e.date)],
        [L('লেখকের সীমা', 'Writer’s limit'), e.limit == null ? '' : tk(e.limit)],
        [L('কার জন্য', 'For'), e.employee ?? ''], [L('রেফারেন্স', 'Reference'), e.reference ?? ''],
        [L('ভাউচার', 'Voucher'), e.voucher ?? ''], [L('মন্তব্য', 'Note'), e.remarks ?? ''],
      ] as Array<[string, string]>).filter(([, val]) => val) }))
    return [...r, ...b, ...x].sort((a, z) => a.at.localeCompare(z.at))
  }, [d.data, cats]) // eslint-disable-line react-hooks/exhaustive-deps

  const [hubPick, setHubPick] = useState<string>('')
  const shown = hubPick ? items.filter(i => i.hub_id === hubPick) : items
  const [picked, setPicked] = useState<Set<string>>(new Set())
  useEffect(() => { setPicked(p => prune(p, items)) }, [items])
  const sel = selectionTotal(shown, picked)
  const [confirm, setConfirm] = useState<'approve' | 'return' | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [err, setErr] = useState<unknown>(null)
  const [done, setDone] = useState('')
  useEffect(() => { if (!done) return; const t = window.setTimeout(() => setDone(''), 4000); return () => window.clearTimeout(t) }, [done])

  /** Today's khata of the hub (opened now if nobody has); asked once per hub per batch. */
  const sheets = useRef(new Map<string, string>())
  async function sheetOf(hub: string) {
    const known = sheets.current.get(hub)
    if (known) return known
    const r = await supabase.from('da_sessions').select('id').eq('hub_id', hub).eq('account_date', today).maybeSingle()
    const id = (r.data as { id: string } | null)?.id ?? await da.start(hub, today)
    sheets.current.set(hub, id)
    return id
  }
  async function decide(list: Item[], approve: boolean, why: string) {
    setBusy(true); setErr(null); sheets.current.clear()
    let ok = 0
    try {
      for (const it of list) {
        setProgress(`${n(ok + 1)}/${n(list.length)}`)
        if (it.kind === 'rider') await da.riderAccept(it.id, approve, approve ? null : why)
        else if (it.kind === 'limit') await da.expenseApprove(it.id, approve, approve ? null : why)
        else if (approve) await da.addClaim(it.id, await sheetOf(it.hub_id))
        else await da.rejectClaim(it.id, why)
        ok++
      }
      setDone(approve ? L(`${n(ok)}টি অনুমোদিত — খাতায় উঠেছে`, `${ok} approved — in the khata`) : L(`${n(ok)}টি ফেরত দেওয়া হয়েছে`, `${ok} returned`))
      setConfirm(null); setReason(''); setPicked(new Set())
    } catch (e) {
      setErr(e)
      if (ok) setDone(L(`${n(ok)}টি হয়েছে, বাকিগুলো হয়নি — নিচের লেখা দেখুন`, `${ok} done, the rest stopped — see the message`))
    } finally {
      setProgress(''); setBusy(false); await d.reload().catch(() => undefined)
    }
  }

  if (d.error) return <section className="panel"><ErrorNote error={d.error} />
    <button type="button" className="secondary apc-big" onClick={() => void d.reload()}>{L('আবার চেষ্টা করুন', 'Retry')}</button></section>
  const v = d.data
  if (!v) return <p className="muted">{L('লোড হচ্ছে…', 'Loading…')}</p>

  const t = todayDecisions(v.decided, today)
  const rAcc = v.ridersDone.filter(x => x.accepted_at && x.accepted_at >= todayStartIso(today))
  const rBack = v.ridersDone.filter(x => x.removed_at && x.removed_at >= todayStartIso(today))
  const waitingAmount = items.reduce((a, i) => a + i.amount, 0)
  const perHub = byHub(items)
  const others: Array<[string, number, string, string]> = ([
    ['/app/accounts/daily', v.other.sheets, L('হিসাব খাতা যাচাই', 'Daily sheets to check'), 'ledger'],
    ['/app/employee/requests?tab=list', v.other.hrreq, L('কর্মী ব্যবস্থাপনা রিকুয়েস্ট', 'Employee requests'), 'users'],
  ] as Array<[string, number, string, string]>).filter(r => r[1] > 0)
  const pickable = shown.filter(i => !i.own)
  const allOn = pickable.length > 0 && pickable.every(i => picked.has(i.key))
  const toggle = (k: string) => setPicked(p => { const x = new Set(p); if (x.has(k)) x.delete(k); else x.add(k); return x })
  const chosen = shown.filter(i => picked.has(i.key) && !i.own)

  return <>
    <section className="apc-kpis" aria-label={L('আজকের চিত্র', 'Today')}>
      <Kpi tone="warn" icon="clock" label={L('অপেক্ষায়', 'Waiting')} count={n(items.length)} amount={`${tk(round(waitingAmount))}`} />
      <Kpi tone="ok" icon="check" label={L('আজ অনুমোদিত', 'Approved today')} count={n(t.approved + rAcc.length)}
        amount={`${tk(round(t.approvedAmount + rAcc.reduce((a, x) => a + Number(x.amount), 0)))}`} />
      <Kpi tone="bad" icon="back" label={L('আজ ফেরত', 'Returned today')} count={n(t.returned + rBack.length)}
        amount={`${tk(round(t.returnedAmount + rBack.reduce((a, x) => a + Number(x.amount), 0)))}`} />
    </section>

    {(zonal || perHub.length > 1) && <div className="apc-hubs" role="group" aria-label={L('হাব অনুযায়ী', 'By hub')}>
      <button type="button" className={!hubPick ? 'on' : ''} onClick={() => setHubPick('')}>{L('সব হাব', 'All hubs')} <b>{n(items.length)}</b></button>
      {perHub.map(h => <button key={h.hub_id} type="button" className={`${hubPick === h.hub_id ? 'on' : ''}${h.hub_id === work ? ' is-current' : ''}`}
        onClick={() => setHubPick(h.hub_id)} title={h.hub_id === work ? L('আপনার বর্তমান হাব', 'Your current hub') : undefined}>
        {hubName.get(h.hub_id) ?? '—'} <b>{n(h.count)}</b><small>{tk(round(h.amount))}</small></button>)}
    </div>}

    <ErrorNote error={err} />
    {done && <p className="apc-done" role="status"><Icon name="check" size={18} />{done}</p>}

    {shown.length === 0 ? <div className="apc-clear"><Icon name="check" size={28} /><b>{L('সব পরিষ্কার — কিছু অপেক্ষায় নেই', 'All clear — nothing waiting')}</b></div> : <>
      <div className="apc-selall">
        <label><input type="checkbox" checked={allOn} onChange={() => setPicked(allOn ? new Set() : new Set(pickable.map(i => i.key)))} />
          {L(`সব বাছাই (${n(pickable.length)}টি)`, `Select all (${pickable.length})`)}</label>
        <span className="muted small">{L('একটি একটি করে, বা কয়েকটি বেছে একসাথে', 'One by one, or pick several together')}</span>
      </div>
      <ul className="apc-list">{shown.map(it => <ItemCard key={it.key} it={it} hub={hubName.get(it.hub_id) ?? ''} showHub={perHub.length > 1}
        current={it.hub_id === work} picked={picked.has(it.key)} onPick={() => toggle(it.key)} busy={busy}
        onApprove={() => void decide([it], true, '')} onReturn={why => void decide([it], false, why)} />)}</ul>
    </>}

    {sel.count > 0 && <div className="apc-bar" role="region" aria-label={L('বাছাই করা', 'Selected')}>
      {confirm ? <div className="apc-confirm">
        <b>{confirm === 'approve' ? L('অনুমোদনের আগে যাচাই করুন', 'Check before approving') : L('ফেরত দেওয়ার কারণ', 'Reason for returning')}</b>
        <ul>{chosen.slice(0, 6).map(i => <li key={i.key}><span>{i.who} · {i.what}</span><b>{tk(i.amount)}</b></li>)}
          {chosen.length > 6 && <li className="muted">{L(`আরও ${n(chosen.length - 6)}টি`, `${chosen.length - 6} more`)}</li>}</ul>
        <p className="apc-sum">{L('মোট', 'Total')} {n(sel.count)}{L('টি', '')} · <b>{tk(sel.amount)}</b>
          {sel.riders > 0 && sel.bills > 0 && <small> ({L(`রাইডার ${n(sel.riders)} · খরচ ${n(sel.bills)}`, `rider ${sel.riders} · bills ${sel.bills}`)})</small>}</p>
        {confirm === 'return' && <input autoFocus className="apc-reason" placeholder={L('কেন ফেরত — কর্মী এটা দেখবেন', 'Why — the worker sees this')} value={reason} onChange={e => setReason(e.target.value)} />}
        <div className="apc-acts">
          <button type="button" className="secondary apc-big" disabled={busy} onClick={() => { setConfirm(null); setReason('') }}>{L('থাক', 'Cancel')}</button>
          {confirm === 'approve'
            ? <button type="button" className="apc-big apc-ok" disabled={busy} onClick={() => void decide(chosen, true, '')}>
              <Icon name="check" size={20} />{busy ? `${L('হচ্ছে', 'Working')} ${progress}` : L(`হ্যাঁ, অনুমোদন · ${tk(sel.amount)}`, `Yes, approve · ৳${sel.amount}`)}</button>
            : <button type="button" className="apc-big apc-no" disabled={busy || !reason.trim()} onClick={() => void decide(chosen, false, reason.trim())}>
              <Icon name="back" size={20} />{busy ? `${L('হচ্ছে', 'Working')} ${progress}` : L('ফেরত দিন', 'Return')}</button>}
        </div>
      </div> : <div className="apc-acts">
        <span className="apc-sel"><b>{n(sel.count)}{L('টি', '')}</b> · {tk(sel.amount)}</span>
        <button type="button" className="apc-big apc-no" disabled={busy} onClick={() => setConfirm('return')}><Icon name="back" size={20} />{L('ফেরত', 'Return')}</button>
        <button type="button" className="apc-big apc-ok" disabled={busy} onClick={() => setConfirm('approve')}><Icon name="check" size={20} />{L('অনুমোদন', 'Approve')}</button>
      </div>}
    </div>}

    {v.sheets.length > 0 && <section className="panel apc-sec">
      <h2>{L('ম্যানেজারের জমা দেওয়া খাতা — যাচাই বাকি', 'Sheets submitted by managers — to verify')} <span className="ap-total">{n(v.sheets.length)}</span></h2>
      <ul className="apc-sheets">{(hubPick ? v.sheets.filter(s => s.hub_id === hubPick) : v.sheets).slice(0, 30).map(s => <li key={s.id}>
        <Link to={`/app/accounts/daily/${s.id}`} className={s.hub_id === work ? 'is-current' : ''}>
          <span><b>{s.hub_name}</b><small>{dateBn(s.account_date)} · {s.submitted_by_name ?? ''}</small></span>
          <span className="r"><b>{tk(round(Number(s.amount)))}</b><small>{L('খরচ', 'Exp.')} {tk(round(Number(s.expense)))}</small></span>
          <Icon name="chev" size={18} /></Link></li>)}</ul>
      <p className="muted small">{L('খুলে যাচাই করুন — অনুমোদন, সংশোধনের জন্য ফেরত ও মন্তব্য খাতার পাতাতেই।', 'Open to verify — approve, return for correction and comment on the sheet page.')}</p>
    </section>}

    {others.length > 0 && <section className="panel apc-sec"><h2>{L('অন্যান্য অনুমোদন', 'Other approvals')}</h2>
      <div className="ap-list">{others.map(([to, c, label, ic]) => <Link key={to} to={to} className="ap-row">
        <span className="hrq-ic t-o"><Icon name={ic} size={16} /></span><span className="ap-t">{label}</span><span className="ap-c on">{n(c)}</span></Link>)}</div>
    </section>}
  </>
}

function Kpi({ tone, icon, label, count, amount }: { tone: string; icon: string; label: string; count: string; amount: string }) {
  return <div className={`apc-kpi t-${tone}`}><Icon name={icon} size={20} /><b>{count}</b><span>{label}</span><small>{amount}</small></div>
}

function ItemCard({ it, hub, showHub, current, picked, onPick, busy, onApprove, onReturn }: {
  it: Item; hub: string; showHub: boolean; current: boolean; picked: boolean; onPick: () => void; busy: boolean
  onApprove: () => void; onReturn: (why: string) => void
}) {
  const { L, n, lang } = usePrefs()
  const tk = (x: number | string) => '৳' + num(x, lang)
  const [open, setOpen] = useState(false)
  const [back, setBack] = useState(false)
  const [why, setWhy] = useState('')
  const [img, setImg] = useState<{ url: string; pdf: boolean } | null>(null)
  const [imgErr, setImgErr] = useState<unknown>(null)
  async function showEvidence() {
    if (!it.evidence) return
    setImgErr(null)
    try { setImg({ url: await da.fileUrl(it.evidence), pdf: /\.pdf$/i.test(it.evidence) }) } catch (e) { setImgErr(e) }
  }
  return <li className={`apc-item${picked ? ' picked' : ''}`} data-kind={it.kind}>
    <label className="apc-pick">{!it.own && <input type="checkbox" checked={picked} onChange={onPick} aria-label={L('বাছাই', 'Select')} />}</label>
    <div className="apc-body">
      <div className="apc-top">
        <span className="apc-who"><b>{it.who}</b><small>{it.code ? `#${n(it.code)}` : ''}{showHub && hub ? <> · <span className={current ? 'hub-mark' : ''}>{hub}</span></> : ''}</small></span>
        <b className="apc-amt">{tk(it.amount)}</b>
      </div>
      <div className="apc-what"><span className="apc-book">{it.book}</span> {it.what}</div>
      <div className="apc-links">
        {it.evidence ? <button type="button" className="link" onClick={() => void (img ? setImg(null) : showEvidence())}><Icon name="image" size={16} />{img ? L('প্রমাণ বন্ধ', 'Hide proof') : L('প্রমাণ দেখুন', 'See proof')}</button>
          : it.kind !== 'rider' ? <span className="muted small">{L('ছবি/মেমো নেই', 'No photo/memo')}</span> : null}
        {it.detail.length > 0 && <button type="button" className="link" onClick={() => setOpen(o => !o)}><Icon name="eye" size={16} />{open ? L('কম দেখুন', 'Less') : L('বিস্তারিত', 'Details')}</button>}
      </div>
      {open && <dl className="apc-detail">{it.detail.map(([k, val]) => <div key={k}><dt>{k}</dt><dd>{val}</dd></div>)}</dl>}
      <ErrorNote error={imgErr} />
      {img && (img.pdf ? <a href={img.url} target="_blank" rel="noopener noreferrer" className="btn-link">{L('পিডিএফ খুলুন', 'Open PDF')}</a>
        : <a href={img.url} target="_blank" rel="noopener noreferrer"><img className="apc-img" src={img.url} alt={L('বিলের ছবি', 'Bill photo')} loading="lazy" /></a>)}
      {it.own ? <p className="muted small apc-own">{L('এটি আপনার নিজের লেখা — জোনের অন্য অনুমোদনকারী সিদ্ধান্ত দেবেন।', 'You wrote this — another approver of the zone decides it.')}</p>
        : back ? <div className="apc-backbox">
        <input autoFocus placeholder={L('ফেরতের কারণ লিখুন', 'Write the reason')} value={why} onChange={e => setWhy(e.target.value)} />
        <div className="apc-acts">
          <button type="button" className="secondary apc-big" onClick={() => { setBack(false); setWhy('') }}>{L('থাক', 'Cancel')}</button>
          <button type="button" className="apc-big apc-no" disabled={busy || !why.trim()} onClick={() => onReturn(why.trim())}><Icon name="back" size={20} />{L('ফেরত দিন', 'Return')}</button>
        </div></div>
        : <div className="apc-acts">
          <button type="button" className="apc-big apc-no" disabled={busy} onClick={() => setBack(true)}><Icon name="back" size={20} />{L('ফেরত', 'Return')}</button>
          <button type="button" className="apc-big apc-ok" disabled={busy} onClick={onApprove}><Icon name="check" size={20} />{L('অনুমোদন', 'Approve')}</button>
        </div>}
    </div>
  </li>
}

// ------------------------------------------------------------------------------------------------------------------
// আমার জমা
// ------------------------------------------------------------------------------------------------------------------
type Draft = { from?: string; category: string; name: string; amount: string; date: string; remarks: string; path: string | null; file: File | null }

function MineTab({ cats }: { cats: Category[] }) {
  const { L, n, lang } = usePrefs()
  const tk = (x: number | string) => '৳' + num(x, lang)
  const today = todayDhaka()
  const claims = useLoad(() => da.myClaims(60), [])
  const rows = (claims.data ?? []) as Array<Claim & { status?: ClaimStatus }>
  const b = bucketsOf(rows)
  const [view, setView] = useState<Bucket>('pending')
  const [d, setD] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const [done, setDone] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const catName = (code: string) => cats.find(c => c.code === code)?.bn ?? code
  // a returned claim waiting for a fix opens first, so the worker sees why
  useEffect(() => { if (claims.data && !b.pending.length && b.returned.some(c => canResubmit(c, rows))) setView('returned') }, [claims.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const open = (x: Draft) => { setErr(null); setD(x); window.setTimeout(() => box.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 30) }
  const blank = (): Draft => ({ category: '', name: '', amount: '', date: today, remarks: '', path: null, file: null })
  async function save() {
    if (!d) return
    setBusy(true); setErr(null)
    try {
      let path = d.path
      if (d.file) {
        const emp = await myEmployeeId()
        if (!emp) throw new Error(L('আপনার কর্মী আইডি পাওয়া যায়নি।', 'Your staff record was not found.'))
        const f = await shrinkImage(d.file)
        if (!['image/jpeg', 'image/png', 'application/pdf'].includes(f.type)) throw new Error(L('ছবি (JPG/PNG) বা পিডিএফ দিন।', 'Give a JPG/PNG photo or a PDF.'))
        if (f.size > 10 * 1024 * 1024) throw new Error(L('ফাইলটি ১০ MB-এর বেশি।', 'The file is over 10 MB.'))
        const p = `claims/${emp}/${crypto.randomUUID()}-${f.name.replace(/[^\w.\-ঀ-৿]+/g, '_').slice(-60)}`
        const up = await supabase.storage.from('da-evidence').upload(p, f, { upsert: false, contentType: f.type })
        if (up.error) throw up.error
        path = p
      }
      const cat = cats.find(c => c.code === d.category)
      await da.saveClaim({ name: d.name.trim() || cat?.bn || d.category, category: d.category, amount: +d.amount, date: d.date,
        kind: TRANSPORT.has(d.category) ? 'transport' : 'employee', path, remarks: d.remarks.trim() || null })
      setD(null); setView('pending')
      setDone(d.from ? L('আবার জমা হয়েছে — ম্যানেজার দেখবেন', 'Put up again — the manager will see it') : L('জমা হয়েছে — ম্যানেজার দেখবেন', 'Submitted — the manager will see it'))
      await claims.reload()
    } catch (e) { setErr(e) } finally { setBusy(false) }
  }

  const listNow = b[view]
  return <>
    <section className="apc-quick" aria-label={L('দ্রুত কাজ', 'Quick actions')}>
      <button type="button" className="apc-tile t-o" onClick={() => open(blank())}><Icon name="receipt" size={28} /><b>{L('খরচ জমা', 'Put up expense')}</b></button>
      <Link className="apc-tile t-g" to="/app/attendance?view=me"><Icon name="usercheck" size={28} /><b>{L('হাজিরা', 'Attendance')}</b></Link>
      <Link className="apc-tile t-b" to="/app/hub-registers"><Icon name="form" size={28} /><b>{L('দৈনিক রিপোর্ট', 'Daily report')}</b></Link>
    </section>
    {done && <p className="apc-done" role="status"><Icon name="check" size={18} />{done}</p>}

    <div ref={box}>{d && <section className="panel apc-form">
      <h2>{d.from ? L('ঠিক করে আবার জমা দিন', 'Fix and put up again') : L('নিজের খরচ জমা দিন', 'Put up your expense')}</h2>
      <label className="apc-f"><span>{L('খরচের খাত *', 'Category *')}</span>
        <select value={d.category} onChange={e => setD({ ...d, category: e.target.value })}>
          <option value="">{L('— বেছে নিন —', '— choose —')}</option>
          {cats.map(c => <option key={c.code} value={c.code}>{c.bn}</option>)}</select></label>
      <label className="apc-f"><span>{L('টাকা *', 'Amount *')}</span>
        <input type="number" inputMode="decimal" min={1} value={d.amount} onChange={e => setD({ ...d, amount: e.target.value })} placeholder="০" /></label>
      <label className="apc-f"><span>{L('কী বাবদ', 'What for')}</span>
        <input value={d.name} onChange={e => setD({ ...d, name: e.target.value })} placeholder={L('যেমন: রিকশা ভাড়া হাব → মার্চেন্ট', 'e.g. rickshaw hub → merchant')} /></label>
      <label className="apc-f"><span>{L('বিলের তারিখ', 'Bill date')}</span>
        <input type="date" max={today} value={d.date} onChange={e => setD({ ...d, date: e.target.value })} /></label>
      <label className="apc-f apc-photo"><span><Icon name="camera" size={18} /> {L('বিল/মেমোর ছবি', 'Photo of bill/memo')}</span>
        <input type="file" accept="image/*,application/pdf" capture="environment" onChange={e => setD({ ...d, file: e.target.files?.[0] ?? null })} />
        {d.path && !d.file && <small className="muted">{L('আগের ছবিটি সাথে যাবে — নতুন দিলে সেটা যাবে', 'The earlier photo goes with it unless you add a new one')}</small>}</label>
      <label className="apc-f"><span>{L('মন্তব্য', 'Note')}</span>
        <input value={d.remarks} onChange={e => setD({ ...d, remarks: e.target.value })} /></label>
      <ErrorNote error={err} />
      <div className="apc-acts">
        <button type="button" className="secondary apc-big" disabled={busy} onClick={() => setD(null)}>{L('বাতিল', 'Cancel')}</button>
        <button type="button" className="apc-big apc-ok" disabled={busy || !d.category || !(+d.amount > 0) || !d.date}
          onClick={() => void save()}><Icon name="upload" size={20} />{busy ? L('জমা হচ্ছে…', 'Sending…') : L('জমা দিন', 'Submit')}</button>
      </div>
    </section>}</div>

    <nav className="apc-buckets" aria-label={L('অবস্থা', 'Status')}>
      {(['pending', 'approved', 'returned'] as Bucket[]).map(k => <button key={k} type="button" className={`t-${BUCKET_WORD[k].tone}${view === k ? ' on' : ''}`} onClick={() => setView(k)}>
        <b>{n(b[k].length)}</b><span>{L(BUCKET_WORD[k].bn, BUCKET_WORD[k].en)}</span></button>)}
    </nav>
    <ErrorNote error={claims.error} />
    {claims.loading && !claims.data ? <p className="muted">{L('লোড হচ্ছে…', 'Loading…')}</p>
      : listNow.length === 0 ? <p className="muted apc-empty">{view === 'pending' ? L('কিছু অপেক্ষায় নেই।', 'Nothing waiting.') : view === 'approved' ? L('৬০ দিনে কোনো অনুমোদিত খরচ নেই।', 'No approved expense in 60 days.') : L('কিছু ফেরত আসেনি।', 'Nothing came back.')}</p>
        : <ul className="apc-mine">{listNow.map(c => <li key={c.id} className={`t-${BUCKET_WORD[view].tone}`}>
          <div className="apc-top"><span className="apc-who"><b>{catName(c.category)}</b><small>{c.expense_name} · {dateBn(c.bill_date)}</small></span><b className="apc-amt">{tk(Number(c.amount))}</b></div>
          {view === 'returned' && <p className="apc-why"><b>{L('ফেরতের কারণ:', 'Why it came back:')}</b> {c.review_note ?? '—'}</p>}
          {view === 'approved' && <p className="muted small">{L('হাবের খাতায় উঠেছে', 'Taken into the hub khata')}{c.review_note ? ` · ${c.review_note}` : ''}</p>}
          {view === 'pending' && <p className="muted small">{L('ম্যানেজারের অনুমোদনের অপেক্ষায়', 'Waiting for the manager')}{c.attachment_path ? L(' · ছবি আছে', ' · photo attached') : ''}</p>}
          {view === 'returned' && (canResubmit(c, rows)
            ? <button type="button" className="apc-big apc-ok" onClick={() => open({ from: c.id, category: c.category, name: c.expense_name, amount: String(c.amount),
              date: c.bill_date, remarks: c.remarks ?? '', path: c.attachment_path, file: null })}><Icon name="upload" size={20} />{L('ঠিক করে আবার জমা দিন', 'Fix and put up again')}</button>
            : <p className="muted small">{L('এটি আবার জমা দেওয়া হয়েছে।', 'This has been put up again.')}</p>)}
        </li>)}</ul>}
    <p className="muted small apc-foot"><Link to="/app/accounts/mine">{L('আমার পুরো হিসাব →', 'All my accounts →')}</Link></p>
  </>
}

/** Categories that are travel (the old “যাতায়াত” kind): kept so the manager's sheet still splits transport from staff costs. */
const TRANSPORT = new Set(['transport', 'conveyance', 'fuel', 'vehicle_parts', 'penalties', 'toll'])

// ------------------------------------------------------------------------------------------------------------------
// হিসাব — দৈনিক ও মাসিক
// ------------------------------------------------------------------------------------------------------------------
function ReportTab({ hubs }: { hubs: DaHub[] }) {
  const { L, n, lang } = usePrefs()
  const tk = (x: number | string) => '৳' + num(x, lang)
  const { session } = useAuth()
  const work = useWorkHub(session?.user.id ?? '')
  const today = todayDhaka()
  const [month, setMonth] = useState(today.slice(0, 7))
  const from = month + '-01', to = month === today.slice(0, 7) ? today : lastDay(month)
  const [hub, setHub] = useState('')
  const rows = useLoad(() => da.list(from, to, hub || null, null, null), [from, to, hub])
  const m = monthTotals(rows.data ?? [])
  const todays = (rows.data ?? []).filter(r => r.account_date === today)
  const tToday = monthTotals(todays).total
  return <>
    <div className="apc-filters">
      <label className="apc-f"><span>{L('মাস', 'Month')}</span><input type="month" max={today.slice(0, 7)} value={month} onChange={e => e.target.value && setMonth(e.target.value)} /></label>
      {hubs.length > 1 && <label className="apc-f"><span>{L('হাব', 'Hub')}</span><select value={hub} onChange={e => setHub(e.target.value)}>
        <option value="">{L('সব হাব', 'All hubs')}</option>{hubs.map(h => <option key={h.hub_id} value={h.hub_id}>{h.name}{h.hub_id === work ? ' ★' : ''}</option>)}</select></label>}
    </div>
    <ErrorNote error={rows.error} />
    <section className="apc-kpis">
      {month === today.slice(0, 7) && <Kpi tone="info" icon="cal" label={L('আজ', 'Today')} count={`${tk(tToday.amount)}`} amount={`${L('খরচ', 'Exp.')} ${tk(tToday.expense)}`} />}
      <Kpi tone="ok" icon="ledger" label={L('মাসের টাকা', 'Month cash')} count={`${tk(m.total.amount)}`} amount={`${n(m.total.sheets)} ${L('খাতা', 'sheets')}`} />
      <Kpi tone="warn" icon="receipt" label={L('মাসের খরচ', 'Month expense')} count={`${tk(m.total.expense)}`} amount={`${n(m.days.length)} ${L('দিন', 'days')}`} />
    </section>
    {rows.loading && !rows.data ? <p className="muted">{L('লোড হচ্ছে…', 'Loading…')}</p> : <>
      {m.hubs.length > 1 && <section className="panel apc-sec"><h2>{L('হাবভিত্তিক', 'By hub')}</h2>
        <div className="da-table-wrap"><table className="da-table"><thead><tr><th>{L('হাব', 'Hub')}</th><th className="r">{L('খাতা', 'Sheets')}</th><th className="r">{L('টাকা', 'Cash')}</th><th className="r">{L('খরচ', 'Expense')}</th><th className="r">{L('যাচাই বাকি', 'To verify')}</th></tr></thead>
          <tbody>{m.hubs.map(h => <tr key={h.hub_id} className={h.hub_id === work ? 'is-current' : ''}><td data-l={L('হাব', 'Hub')}><b>{h.hub_name}</b></td><td data-l={L('খাতা', 'Sheets')} className="r">{n(h.sheets)}</td>
            <td data-l={L('টাকা', 'Cash')} className="r">{tk(h.amount)}</td><td data-l={L('খরচ', 'Expense')} className="r">{tk(h.expense)}</td><td data-l={L('যাচাই বাকি', 'To verify')} className="r">{n(h.waiting)}</td></tr>)}</tbody></table></div></section>}
      <section className="panel apc-sec"><h2>{L('দৈনিক', 'Daily')}</h2>
        {m.days.length === 0 ? <p className="muted">{L('এই মাসে কোনো খাতা নেই।', 'No sheets this month.')}</p>
          : <div className="da-table-wrap"><table className="da-table"><thead><tr><th>{L('তারিখ', 'Date')}</th><th className="r">{L('খাতা', 'Sheets')}</th><th className="r">{L('ডেলিভারি', 'Delivery')}</th><th className="r">{L('টাকা', 'Cash')}</th><th className="r">{L('খরচ', 'Expense')}</th><th className="r">{L('অনুমোদিত', 'Approved')}</th></tr></thead>
            <tbody>{m.days.map(x => <tr key={x.date}><td data-l={L('তারিখ', 'Date')}>{dateBn(x.date)}</td><td data-l={L('খাতা', 'Sheets')} className="r">{n(x.sheets)}</td><td data-l={L('ডেলিভারি', 'Delivery')} className="r">{n(x.delivery)}</td>
              <td data-l={L('টাকা', 'Cash')} className="r">{tk(x.amount)}</td><td data-l={L('খরচ', 'Expense')} className="r">{tk(x.expense)}</td><td data-l={L('অনুমোদিত', 'Approved')} className="r">{n(x.approved)}/{n(x.sheets)}</td></tr>)}</tbody></table></div>}
      </section></>}
    <p className="muted small apc-foot"><Link to="/app/accounts/daily">{L('হিসাব খাতার পুরো পাতা →', 'Full daily accounts page →')}</Link></p>
  </>
}

// small date helpers (Dhaka calendar dates as YYYY-MM-DD)
const round = (x: number) => Math.round(x * 100) / 100
const todayStartIso = (day: string) => new Date(Date.parse(day + 'T00:00:00+06:00')).toISOString()
function addDaysIso(day: string, k: number) { const t = new Date(day + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + k); return t.toISOString().slice(0, 10) }
function lastDay(month: string) { const [y, mm] = month.split('-').map(Number); return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10) }
