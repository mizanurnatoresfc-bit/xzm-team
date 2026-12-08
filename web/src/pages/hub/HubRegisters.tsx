import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../auth/AuthProvider'
import { AppShell } from '../../components/AppShell'
import { Icon } from '../../components/Icon'
import { ATTENDANCE_HUB, ATTENDANCE_ZONE, linkAllowed } from '../../lib/navAccess'
import { usePrefs } from '../../lib/prefs'
import { ManagerPendingCard } from './ManagerPendingCard'
import { StaffPendingCard } from './StaffPendingCard'
import { MyHubRegisterMonth } from './MyHubRegisterMonth'
import { ComingSoonNote, RegisterSwitchPanel } from './RegisterSwitch'
import { useRegisterSwitches, type SwitchKind } from '../../lib/registerSwitches'
import { RegisterProgressStrip } from './RegisterProgressStrip'
import { bookPath } from '../../lib/registerBooks'
import './hub-registers.css'

type BookLink = readonly [to: string, label: string, role: 'primary' | 'secondary', icon: string]
type Book = {
  key: string; kind: SwitchKind; icon: string; title: string; status: 'live' | 'legacy' | 'coming'
  links: ReadonlyArray<BookLink>; pending?: boolean
  /** filled from the hub daily accounts sheet; no writing page of its own */
  source?: boolean
}

export function HubRegisters() {
  const { L } = usePrefs()
  const access = useAuth()
  const [showQueue, setShowQueue] = useState(false)
  const [showPending, setShowPending] = useState(false)
  const [showMonth, setShowMonth] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const sw = useRegisterSwitches()
  const zone = ATTENDANCE_ZONE.some(access.can)
  const hub = ATTENDANCE_HUB.some(access.can)
  const canManage = access.can('ops.staff_daily.view')
  const operations = zone ? '/app/attendance?view=zone&tab=ops' :
    hub && access.can('ops.staff_daily.view') ? '/app/attendance?view=hub&tab=ops' : '/app/staff'
  const dailyAccountsPath = '/app/accounts/daily'
  const canWriteDelivery = access.can('da.sheet.create') && linkAllowed(dailyAccountsPath, access)
  const baseBooks: ReadonlyArray<Book> = [
    {
      key: 'delivery', kind: 'delivery_cash', icon: 'truck', title: L('ডেলিভারি ও টাকা খাতা', 'Delivery and cash register'), status: 'live',
      links: [
        ...(canWriteDelivery ? [[dailyAccountsPath, L('দৈনিক হিসাব শীটে লিখুন', 'Enter in the daily accounts sheet'), 'primary', 'edit'] as BookLink] : []),
        [bookPath('delivery_cash'), L('খাতা দেখুন (আর্কাইভ)', 'View the register (archive)'), canWriteDelivery ? 'secondary' : 'primary', 'ledger'],
      ],
      source: true,
    },
    {
      key: 'pickup', kind: 'pickup_return', icon: 'box', title: L('পিকআপ ও মার্চেন্ট ফেরত খাতা', 'Pickup and merchant return register'), status: 'live',
      links: [
        ['/app/hub-registers/pickup-return', L('খাতা লিখুন', 'Open the register'), 'primary', 'edit'],
        [operations, L('দিনের বিস্তারিত এন্ট্রি', 'Daily entries (detail)'), 'secondary', 'doc'],
      ],
    },
    {
      key: 'pending', kind: 'pending_return', icon: 'swap', title: L('পেন্ডিং ও রিটার্ন খাতা', 'Pending and return register'), status: 'legacy',
      links: [[operations, L('ডেলিভারি রিটার্নের এন্ট্রি', 'Delivery return entries'), 'primary', 'swap']],
      pending: true,
    },
    {
      key: 'attendance', kind: 'attendance', icon: 'table', title: L('হাজিরা খাতা', 'Attendance register'), status: 'live',
      links: [
        ...(access.can('hr.attendance.view') ? [['/app/hub-registers/attendance', L('খাতা লিখুন', 'Open the register'), 'primary', 'edit'] as BookLink] : []),
        [zone ? '/app/attendance?view=zone&tab=final' : hub ? '/app/attendance?view=hub&tab=final' : '/app/attendance?view=me',
          zone || hub ? L('দিনের হাজিরা (বিস্তারিত)', 'Daily attendance (full)') : L('আমার মাসিক হাজিরা', 'My monthly attendance'), 'secondary', 'usercheck'],
        ...(access.can('hr.attendance.view') ? [['/app/attendance?view=hub&tab=month', L('হাবের মাসিক হাজিরা', 'Monthly hub attendance'), 'secondary', 'cal'] as BookLink] : []),
        ...(access.can('hr.attendance.view') ? [['/app/registers?book=attendance', L('হাজিরা আর্কাইভ', 'Attendance archive'), 'secondary', 'ledger'] as BookLink] : []),
      ],
    },
    {
      key: 'expense', kind: 'hub_expense', icon: 'receipt', title: L('হাবের খরচের খাতা', 'Hub expense register'), status: 'live',
      links: [[bookPath('hub_expense'), L('খাতা দেখুন (আর্কাইভ)', 'View the register (archive)'), 'primary', 'ledger']],
      source: true,
    },
  ]

  // The global switch decides: off = "coming soon" with no links (the same words as the register's own page); on = the book's own status.
  const books: ReadonlyArray<Book> = baseBooks.map(book => sw.switches[book.kind] ? book
    : { ...book, status: 'coming' as const, links: [], pending: false })
  const switchOn = (book: Book) => sw.switches[book.kind]
  const accessUnavailable = !!access.session && !access.loading && !access.grants.length
  const switchesUnavailable = sw.ready && !sw.available

  async function retryAccess() {
    setRetrying(true)
    await Promise.allSettled([access.refreshGrants(), sw.reload()])
    setRetrying(false)
  }

  return <AppShell title={L('খাতা লেখা', 'Write registers')}>
    {canManage && <RegisterProgressStrip />}
    {access.can('system.settings.configure') && <RegisterSwitchPanel switches={sw.switches} available={sw.available} onChange={sw.apply} />}
    {(accessUnavailable || switchesUnavailable) && <section className="panel">
      <p role="status">{accessUnavailable
        ? L('খাতার জন্য আপনার রোলের অনুমতি পাওয়া যায়নি।', 'Register permissions for your role could not be found.')
        : L('খাতার বর্তমান চালু বা বন্ধ অবস্থা লোড হয়নি।', 'The current register settings could not be loaded.')}</p>
      <button type="button" className="secondary" disabled={retrying} onClick={() => void retryAccess()}>
        {retrying ? L('লোড হচ্ছে…', 'Loading…') : L('আবার লোড করুন', 'Reload register access')}
      </button>
    </section>}
    {!sw.ready ? <p role="status" className="muted">{L('লোড হচ্ছে…', 'Loading…')}</p> : <div className="hub-register-grid">
      {[...books].sort((a, b) => Number(a.status === 'coming') - Number(b.status === 'coming')).map(book => {
        const links = book.links.filter(([to]) => linkAllowed(to, access))
        // A book that has links but none this person may open is hidden. A book with no links at all (off, or no writing page yet) stays visible.
        if (book.links.length > 0 && !links.length) return null
        const statusLabel = switchesUnavailable ? L('অবস্থা অজানা', 'Status unavailable')
          : book.status === 'live' ? L('চালু', 'Live')
          : book.status === 'coming' ? L('শীঘ্রই', 'Soon')
          : L('চালু', 'Live')
        return <section key={book.key} className={`panel hub-register-card hub-reg-${book.status}`}>
          <header className="hub-reg-head">
            <span className="hub-reg-icon" aria-hidden="true"><Icon name={book.icon} size={22} /></span>
            <h2>{book.title}</h2>
            <span className={`hub-reg-chip tone-${book.status === 'live' ? 'ok' : book.status === 'coming' ? 'info' : 'muted'}`}>{statusLabel}</span>
          </header>
          {'pending' in book && book.pending && <>
            <button type="button" className="secondary hub-reg-expand" aria-expanded={showPending} onClick={() => setShowPending(value => !value)}>
              <Icon name="upload" size={18} />
              <span>{L('আমার পেন্ডিং জমা', 'Submit my pending count')}</span>
              <Icon name="chev" size={14} className="hub-reg-arrow" />
            </button>
            {showPending && <StaffPendingCard />}
            {access.can('ops.staff_daily.view') && <>
              <button type="button" className="secondary hub-reg-expand" aria-expanded={showQueue} onClick={() => setShowQueue(value => !value)}>
                <Icon name="checkall" size={18} />
                <span>{L('হাবের পেন্ডিং যাচাই', 'Review hub pending counts')}</span>
                <Icon name="chev" size={14} className="hub-reg-arrow" />
              </button>
              {showQueue && <ManagerPendingCard />}
            </>}
          </>}
          {!switchesUnavailable && book.status === 'coming' && <ComingSoonNote />}
          {book.status !== 'coming' && 'source' in book && book.source &&
            <p className="muted hub-coming-note">{L('এই খাতার সংখ্যা হাবের দৈনিক হিসাব শীট থেকে আসে।',
              'This register is filled from the hub daily accounts sheet.')}</p>}
          {book.status !== 'coming' && book.links.length === 0 && switchOn(book) &&
            <p className="muted hub-coming-note">{L('খাতা চালু আছে — লেখার পাতা এখনো যুক্ত হয়নি।', 'The register is on — its writing page is not added yet.')}</p>}
          <div className="hub-reg-links">
            {links.map(([to, label, role, icon]) => <Link key={to} to={to}
              className={`hub-register-link hub-reg-${role}`}>
              <Icon name={icon} size={18} />
              <span>{label}</span>
              <Icon name="chev" size={14} className="hub-reg-arrow" />
            </Link>)}
          </div>
        </section>
      })}
    </div>}
    <div className="hub-register-month">
      <button type="button" className="secondary" aria-expanded={showMonth} onClick={() => setShowMonth(value => !value)}>
        <Icon name="cal" size={16} />{L('আমার মাসের কাজের হিসাব', 'My monthly work entries')}
      </button>
      {showMonth && <MyHubRegisterMonth />}
    </div>
  </AppShell>
}
