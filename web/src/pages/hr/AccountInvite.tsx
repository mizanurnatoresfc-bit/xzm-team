import { useState, type FormEvent } from 'react'
import { Capacitor } from '@capacitor/core'
import { AppShell } from '../../components/AppShell'
import { Icon } from '../../components/Icon'
import { Field } from '../accounts/ui'
import { usePrefs } from '../../lib/prefs'
import { HrError } from '../../lib/hr'
import { accountInvite, type Invite, type InviteState } from '../../lib/accountInvite'
import { claimLink, inviteMessage, phoneKey } from '../../lib/accountInviteRules'
import '../../account-invite.css'

/** REF-01a — prepare a one-time account link for an employee who has no login yet.
 *  The referrer, the person's own hub manager or HR may prepare it; the mobile must be the one on the record.
 *  The employee opens the link, proves the mobile with an SMS code and sets their OWN password. */
export function AccountInvite() {
  const { L, lang } = usePrefs()
  const [code, setCode] = useState('')
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [made, setMade] = useState<Invite | null>(null)
  const [state, setState] = useState<InviteState | null>(null)
  const [copied, setCopied] = useState(false)

  const fail = (e: unknown) => { const [bn, en] = inviteMessage(e instanceof HrError ? e.code : undefined, e instanceof Error ? e.message : ''); setError(L(bn, en)) }
  const when = (iso: string) => new Date(iso).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-GB', { timeZone: 'Asia/Dhaka', dateStyle: 'medium', timeStyle: 'short' })
  const link = made ? (Capacitor.isNativePlatform() ? made.token : claimLink(location.origin, made.token)) : ''
  const text = made ? L(`${made.full_name}, XZM-TEAM-এ আপনার নিজের অ্যাকাউন্ট তৈরি করুন: ${link} — আপনার মোবাইলে কোড যাবে, পাসওয়ার্ড শুধু আপনি দেবেন। লিংক ৭ দিন চালু।`,
    `${made.full_name}, create your own XZM-TEAM account: ${link} — a code goes to your mobile, and only you set the password. The link works for 7 days.`) : ''

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setCopied(false)
    const m = phoneKey(phone)
    if (!code.trim()) { setError(L('এমপ্লয়ি আইডি লিখুন।', 'Type the Employee ID.')); return }
    if (!m) { setError(L('সঠিক ১১ অঙ্কের মোবাইল নম্বর দিন (01XXXXXXXXX)।', 'Enter an 11-digit mobile (01XXXXXXXXX).')); return }
    setBusy(true)
    try { const r = await accountInvite.create(code.trim(), m); setMade(r); setState(null) } catch (e) { fail(e) } finally { setBusy(false) }
  }
  async function refresh() { if (!made) return; setError(''); try { setState(await accountInvite.status(made.token)) } catch (e) { fail(e) } }
  async function revoke() {
    if (!made) return
    const why = window.prompt(L('কেন বাতিল করছেন? (ঐচ্ছিক)', 'Why cancel? (optional)')) ?? null
    if (why === null) return
    setError('')
    try { await accountInvite.revoke(made.token, why); setState(await accountInvite.status(made.token)) } catch (e) { fail(e) }
  }
  async function copy() { try { await navigator.clipboard.writeText(text); setCopied(true) } catch { setCopied(false) } }
  async function share() { try { await navigator.share({ title: 'XZM-TEAM', text }) } catch { /* cancelled */ } }

  const stateLabel = (s: InviteState['state']) => ({ open: L('খোলা — এখনো ব্যবহার হয়নি', 'Open — not used yet'), claimed: L('অ্যাকাউন্ট তৈরি হয়েছে', 'Account created'),
    revoked: L('বাতিল', 'Cancelled'), expired: L('মেয়াদ শেষ', 'Expired') })[s]

  return <AppShell title={L('অ্যাকাউন্ট লিংক', 'Account link')}
    subtitle={L('যাঁর এখনো লগইন নেই, তাঁর জন্য এককালীন লিংক — তিনি নিজে মোবাইল যাচাই করে নিজের পাসওয়ার্ড দেবেন।', 'A one-time link for someone without a login — they verify their own mobile and set their own password.')}>
    <section className="panel ai-panel">
      <form className="ai-form" onSubmit={create}>
        <Field label={L('এমপ্লয়ি আইডি', 'Employee ID')} required>
          <input value={code} onChange={e => setCode(e.target.value)} autoCapitalize="characters" autoCorrect="off" spellCheck={false} inputMode="text" placeholder="1234" /></Field>
        <Field label={L('মোবাইল (কর্মীর রেকর্ডের নম্বর)', 'Mobile (the one on the record)')} required>
          <input type="tel" inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="01XXXXXXXXX" /></Field>
        <button className="ai-go" disabled={busy}><Icon name="userplus" size={18} />{busy ? L('তৈরি হচ্ছে…', 'Preparing…') : L('লিংক তৈরি করুন', 'Prepare the link')}</button>
      </form>
      {error && <p className="da-error" role="alert">{error}</p>}
      <p className="muted small">{L('নতুন লিংক তৈরি করলে আগের খোলা লিংক বাতিল হয়। যাঁর আগে থেকেই লগইন আছে তাঁর জন্য লিংক হয় না, আর এখানে কারো পাসওয়ার্ড বদলানো যায় না।',
        'A new link cancels the earlier open one. No link for someone who already has a login, and no one’s password can be changed here.')}</p>
    </section>

    {made && <section className="panel ai-result" aria-live="polite">
      <h3><Icon name="check" size={18} /> {made.full_name} <span className="muted">· {made.employee_code}</span></h3>
      <p className="small">{L('মোবাইল', 'Mobile')}: <strong>{made.phone}</strong> · {L('চালু থাকবে', 'Valid until')}: <strong>{when(made.expires_at)}</strong></p>
      <p className="notice small">{L('লিংকটি এখনই পাঠিয়ে দিন — এই পাতা বন্ধ করলে আর দেখা যাবে না (নিরাপত্তার জন্য সংরক্ষিত হয় না)।',
        'Send the link now — once this page is closed it cannot be shown again (it is not stored, for safety).')}</p>
      <div className="ai-link"><code>{link}</code></div>
      <div className="ai-actions">
        {'share' in navigator && <button type="button" onClick={() => void share()}><Icon name="out" size={16} />{L('শেয়ার', 'Share')}</button>}
        <a className="btn-ghost" href={`https://wa.me/88${made.phone}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"><Icon name="wa" size={16} />WhatsApp</a>
        <a className="btn-ghost" href={`sms:${made.phone}?body=${encodeURIComponent(text)}`}><Icon name="sms" size={16} />SMS</a>
        <button type="button" className="secondary" onClick={() => void copy()}><Icon name="doc" size={16} />{copied ? L('কপি হয়েছে', 'Copied') : L('কপি', 'Copy')}</button>
      </div>
      <div className="ai-actions">
        <button type="button" className="secondary" onClick={() => void refresh()}><Icon name="clock" size={16} />{L('অবস্থা দেখুন', 'Check status')}</button>
        <button type="button" className="secondary danger" onClick={() => void revoke()}><Icon name="x" size={16} />{L('বাতিল করুন', 'Cancel the link')}</button>
      </div>
      {state && <p className={`ai-state ai-${state.state}`}>{stateLabel(state.state)}</p>}
    </section>}
  </AppShell>
}
