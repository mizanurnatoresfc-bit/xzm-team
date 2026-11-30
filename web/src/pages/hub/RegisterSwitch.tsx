import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AppShell } from '../../components/AppShell'
import { Icon } from '../../components/Icon'
import { usePrefs } from '../../lib/prefs'
import { SWITCH_KINDS, setSwitch, type SwitchKind, type Switches } from '../../lib/registerSwitches'
import { wfFriendly } from '../../lib/workforce'
import { Loading } from '../workforce/shared'
import './hub-registers.css'

/** The one "coming soon" sentence — the same words on the card and on the register's own page. */
export function ComingSoonNote() {
  const { L } = usePrefs()
  return <p className="muted hub-coming-note">{L('এই খাতা শীঘ্রই এখানে লেখা যাবে।', 'This register will be written here soon.')}</p>
}

/** The register's own page while its switch is off: the same words as the card, and a way back. */
export function RegisterComingSoon({ title, ready }: { title: string; ready: boolean }) {
  const { L } = usePrefs()
  return <AppShell title={title}>
    {!ready ? <Loading /> : <section className="panel hub-coming-page">
      <span className="hub-reg-chip tone-info">{L('শীঘ্রই', 'Soon')}</span>
      <h2>{title}</h2>
      <ComingSoonNote />
      <Link to="/app/hub-registers" className="hub-register-link hub-reg-secondary"><Icon name="back" size={14} />{L('খাতা লেখা পাতায় ফিরুন', 'Back to the registers')}</Link>
    </section>}
  </AppShell>
}

const NAMES: Record<SwitchKind, [string, string]> = {
  delivery_cash: ['ডেলিভারি ও টাকা খাতা', 'Delivery and cash register'],
  pickup_return: ['পিকআপ ও মার্চেন্ট ফেরত খাতা', 'Pickup and merchant return register'],
  pending_return: ['পেন্ডিং ও রিটার্ন খাতা', 'Pending and return register'],
  attendance: ['হাজিরা খাতা', 'Attendance register'],
  hub_expense: ['হাবের খরচের খাতা', 'Hub expense register'],
}

/** For a person who holds system.settings.configure: one switch per register, the same for every hub. */
export function RegisterSwitchPanel({ switches, available, onChange }: { switches: Switches; available: boolean; onChange: (next: Switches) => void }) {
  const { L } = usePrefs()
  const [busy, setBusy] = useState<SwitchKind | null>(null)
  const [error, setError] = useState('')
  async function flip(kind: SwitchKind) {
    if (busy) return
    setBusy(kind); setError('')
    try { onChange(await setSwitch(kind, !switches[kind])) }
    catch (e) { setError(wfFriendly(e)) }
    finally { setBusy(null) }
  }
  return <details className="panel hub-switch-panel">
    <summary><Icon name="gear" size={16} />{L('খাতার সুইচ (চালু / শীঘ্রই)', 'Register switches (live / soon)')}</summary>
    <p className="muted small">{L('এখানকার সুইচ সব হাবের জন্য একসাথে কাজ করে। বন্ধ করলে কার্ডে ও খাতার নিজের পাতায় "শীঘ্রই" দেখাবে।',
      'A switch works for every hub at once. When off, the card and the register’s own page say "soon".')}</p>
    {!available && <p className="da-error" role="alert">{L('সুইচ এখনো এই ডেটাবেসে চালু হয়নি (নতুন আপডেট বাকি)। আগের মতোই চলছে।',
      'The switches are not on this database yet (the update is pending). Everything works as before.')}</p>}
    <ul className="hub-switch-list">
      {SWITCH_KINDS.map(kind => <li key={kind}>
        <label>
          <input type="checkbox" role="switch" checked={switches[kind]} disabled={!available || busy !== null}
            aria-checked={switches[kind]} onChange={() => void flip(kind)} />
          <span className="hub-switch-name">{L(...NAMES[kind])}</span>
          <span className={`hub-reg-chip tone-${switches[kind] ? 'ok' : 'info'}`}>{switches[kind] ? L('চালু', 'Live') : L('শীঘ্রই', 'Soon')}</span>
        </label>
      </li>)}
    </ul>
    {error && <p className="da-error" role="alert">{error}</p>}
  </details>
}
