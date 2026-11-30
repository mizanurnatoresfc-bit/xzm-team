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
import { RegisterProgressStrip } from './RegisterProgressStrip'
import './hub-registers.css'

type BookLink = readonly [string, string, 'primary' | 'secondary']
type Book = {
  key: string; icon: string; title: string; status: 'live' | 'legacy' | 'coming'
  links: ReadonlyArray<BookLink>; pending?: boolean
}

export function HubRegisters() {
  const { L } = usePrefs()
  const access = useAuth()
  const [showQueue, setShowQueue] = useState(false)
  const [showPending, setShowPending] = useState(false)
  const [showMonth, setShowMonth] = useState(false)
  const zone = ATTENDANCE_ZONE.some(access.can)
  const hub = ATTENDANCE_HUB.some(access.can)
  const canManage = access.can('ops.staff_daily.view')
  const operations = zone ? '/app/attendance?view=zone&tab=ops' :
    hub && access.can('ops.staff_daily.view') ? '/app/attendance?view=hub&tab=ops' : '/app/staff'
  const books: ReadonlyArray<Book> = [
    {
      key: 'delivery', icon: 'truck', title: L('ডেলিভারি ও টাকা খাতা', 'Delivery and cash register'), status: 'legacy',
      links: [
        ['/app/accounts/mine', L('আমার ডেলিভারির হিসাব', 'My delivery accounts'), 'primary'],
        ['/app/accounts/daily', L('হাবের দৈনিক হিসাব', 'Hub daily accounts'), 'secondary'],
      ],
    },
    {
      key: 'pickup', icon: 'box', title: L('পিকআপ ও মার্চেন্ট ফেরত খাতা', 'Pickup and merchant return register'), status: 'live',
      links: [
        ['/app/hub-registers/pickup-return', L('খাতা লিখুন', 'Open the register'), 'primary'],
        [operations, L('পুরোনো এন্ট্রি পেজ', 'Older entries page'), 'secondary'],
      ],
    },
    {
      key: 'pending', icon: 'back', title: L('পেন্ডিং ও রিটার্ন খাতা', 'Pending and return register'), status: 'legacy',
      links: [[operations, L('ডেলিভারি রিটার্নের এন্ট্রি', 'Delivery return entries'), 'primary']],
      pending: true,
    },
    {
      key: 'attendance', icon: 'table', title: L('হাজিরা খাতা', 'Attendance register'), status: 'live',
      links: [
        ...(access.can('hr.attendance.view') ? [['/app/hub-registers/attendance', L('খাতা লিখুন', 'Open the register'), 'primary'] as BookLink] : []),
        [zone ? '/app/attendance?view=zone&tab=final' : hub ? '/app/attendance?view=hub&tab=final' : '/app/attendance?view=me',
          zone || hub ? L('দিনের হাজিরা (বিস্তারিত)', 'Daily attendance (full)') : L('আমার মাসিক হাজিরা', 'My monthly attendance'), 'secondary'],
        ...(access.can('hr.attendance.view') ? [['/app/attendance?view=hub&tab=month', L('হাবের মাসিক হাজিরা', 'Monthly hub attendance'), 'secondary'] as BookLink] : []),
        ...(access.can('hr.attendance.view') ? [['/app/registers?book=attendance', L('পুরোনো হাজিরা (আর্কাইভ)', 'Old attendance (archive)'), 'secondary'] as BookLink] : []),
      ],
    },
    {
      key: 'expense', icon: 'receipt', title: L('হাবের খরচের খাতা', 'Hub expense register'), status: 'legacy',
      links: [
        ['/app/accounts/center?tab=expenses', L('হাবের খরচ ও ভাউচার', 'Hub expenses and vouchers'), 'primary'],
        ['/app/accounts/mine?bill=1', L('নিজের খরচ জমা দিন', 'Submit my expense'), 'secondary'],
      ],
    },
  ]

  return <AppShell title={L('খাতা লেখা', 'Write registers')}>
    {canManage && <RegisterProgressStrip />}
    <div className="hub-register-grid">
      {books.map(book => {
        const links = book.links.filter(([to]) => linkAllowed(to, access))
        if (!links.length) return null
        const statusLabel = book.status === 'live' ? L('চালু', 'Live')
          : book.status === 'coming' ? L('শীঘ্রই', 'Soon')
          : L('পুরোনো ফ্লো', 'Legacy flow')
        return <section key={book.key} className={`panel hub-register-card hub-reg-${book.status}`}>
          <header className="hub-reg-head">
            <span className="hub-reg-icon" aria-hidden="true"><Icon name={book.icon} size={22} /></span>
            <h2>{book.title}</h2>
            <span className={`hub-reg-chip tone-${book.status === 'live' ? 'ok' : book.status === 'coming' ? 'info' : 'muted'}`}>{statusLabel}</span>
          </header>
          {'pending' in book && book.pending && <>
            <button type="button" className="secondary hub-reg-expand" aria-expanded={showPending} onClick={() => setShowPending(value => !value)}>
              <Icon name="edit" size={16} />{L('আমার পেন্ডিং জমা', 'Submit my pending count')}
            </button>
            {showPending && <StaffPendingCard />}
            {access.can('ops.staff_daily.view') && <>
              <button type="button" className="secondary hub-reg-expand" aria-expanded={showQueue} onClick={() => setShowQueue(value => !value)}>
                <Icon name="check" size={16} />{L('হাবের পেন্ডিং যাচাই', 'Review hub pending counts')}
              </button>
              {showQueue && <ManagerPendingCard />}
            </>}
          </>}
          <div className="hub-reg-links">
            {links.map(([to, label, role]) => <Link key={to} to={to}
              className={`hub-register-link hub-reg-${role}`}>
              {role === 'primary' && <Icon name="chev" size={14} />}
              <span>{label}</span>
            </Link>)}
          </div>
        </section>
      })}
    </div>
    <div className="hub-register-month">
      <button type="button" className="secondary" aria-expanded={showMonth} onClick={() => setShowMonth(value => !value)}>
        <Icon name="cal" size={16} />{L('আমার মাসের কাজের হিসাব', 'My monthly work entries')}
      </button>
      {showMonth && <MyHubRegisterMonth />}
    </div>
  </AppShell>
}
