import { useMemo, useState } from 'react'
import { Icon } from '../../components/Icon'
import { todayDhaka } from '../../lib/dailyAccounts'
import { usePrefs } from '../../lib/prefs'
import { BOOKS, type Book, type BookKind } from '../../lib/registerBooks'
import { hk, type DashBook, type DashKpi } from '../../lib/registers'
import { wfFriendly } from '../../lib/workforce'
import { useLoad } from '../accounts/ui'
import { fmtLong, Loading } from '../workforce/shared'

/** HK-01 Dashboard — six KPIs per খাতা for one day.  Click any number to see the names behind it.
 *  Read-only; data comes from hk_register_dashboard (STABLE SECURITY DEFINER). Mobile-first by default. */
export function RegisterDashboard({ hub, books }: { hub: string; books: Book[] }) {
  const { L, lang } = usePrefs()
  const today = todayDhaka()
  const [date, setDate] = useState<string>(today)
  const dash = useLoad(() => hk.dashboard(hub, date), [hub, date])
  const byKind = useMemo(() => new Map((dash.data?.books ?? []).map(b => [b.kind, b])), [dash.data])

  return <section className="panel hk-dash" aria-label={L('হাবের খাতার সারাংশ', "Hub register dashboard")}>
    <header className="hk-dash-head">
      <h2><Icon name="chart" size={20} />{L('হাবের খাতার সারাংশ', "Today's register summary")}</h2>
      <label className="hk-dash-date">
        <span className="visually-hidden">{L('তারিখ', 'Date')}</span>
        <input type="date" value={date} max={today} onChange={e => setDate(e.target.value || today)} aria-label={L('তারিখ বদলান', 'Change date')} />
      </label>
    </header>
    <p className="muted small">{fmtLong(date, lang)}</p>
    {dash.error ? <p className="da-error" role="alert">{wfFriendly(dash.error)}</p>
      : dash.loading && !dash.data ? <Loading />
      : <div className="hk-dash-books">{books.map(b => <BookTiles key={b.kind} book={b} data={byKind.get(b.kind)} />)}</div>}
  </section>
}

const KPI_META: Array<{ k: DashKpi; bn: string; en: string; tone: string }> = [
  { k: 'total_assigned', bn: 'মোট দায়িত্বপ্রাপ্ত', en: 'Total assigned',     tone: 'neutral' },
  { k: 'submitted',      bn: 'জমা দিয়েছে',          en: 'Submitted',          tone: 'ok' },
  { k: 'pending',        bn: 'জমা বাকি',             en: 'Pending',            tone: 'warn' },
  { k: 'manager_wrote',  bn: 'ম্যানেজার লিখেছেন',    en: 'Manager wrote',      tone: 'info' },
  { k: 'approved',       bn: 'অনুমোদন করেছেন',       en: 'Approved',           tone: 'ok' },
  { k: 'returned',       bn: 'সংশোধনে ফেরত',         en: 'Returned',           tone: 'bad' },
]

function BookTiles({ book, data }: { book: Book; data: DashBook | undefined }) {
  const { L, n } = usePrefs()
  const [open, setOpen] = useState<DashKpi | null>(null)
  if (!data) return null
  if (!data.can_view) {
    return <section className="panel hk-dash-book no-access" aria-label={L(book.bn, book.en)}>
      <h3><Icon name={book.icon} size={18} />{L(book.bn, book.en)}</h3>
      <p className="muted small">{L('এই খাতা দেখার অনুমতি আপনার নেই।', 'You may not read this register.')}</p>
    </section>
  }
  return <section className="panel hk-dash-book" aria-label={L(book.bn, book.en)}>
    <h3><Icon name={book.icon} size={18} />{L(book.bn, book.en)}</h3>
    <div className="hk-kpis" role="group" aria-label={L('ছয়টি সংখ্যা — ক্লিক করলে নাম দেখাবে', 'Six KPIs — click to see names')}>
      {KPI_META.map(m => {
        const v = data.counts[m.k]
        const names = data.names[m.k] ?? []
        const disabled = v == null || v === 0
        const isOpen = open === m.k
        return <div key={m.k} className={`hk-kpi tone-${m.tone}${isOpen ? ' on' : ''}`}>
          <button type="button" className="hk-kpi-btn" aria-expanded={isOpen} aria-controls={`kpi-${book.kind}-${m.k}`}
            disabled={disabled} onClick={() => setOpen(isOpen ? null : m.k)}>
            <span className="hk-kpi-label">{L(m.bn, m.en)}</span>
            <strong className="hk-kpi-value">{v == null ? '—' : n(v)}</strong>
          </button>
          {isOpen && <div id={`kpi-${book.kind}-${m.k}`} className="hk-kpi-names" role="region" aria-live="polite">
            {names.length === 0
              ? <p className="muted small">{L('কেউ নেই।', 'Nobody.')}</p>
              : <ul>{names.map(p => <li key={p.employee_id}>{p.name}{p.is_backup ? <span className="muted small"> ({L('ব্যাকআপ', 'backup')})</span> : null}</li>)}</ul>}
          </div>}
        </div>
      })}
    </div>
  </section>
}

export const _kpiMeta = KPI_META
export type { BookKind }
