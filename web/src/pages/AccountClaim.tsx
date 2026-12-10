import { useEffect, useState, type FormEvent, type ReactElement } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { BrandMark, useBrandText } from '../components/Brand'
import { supabaseConfigured } from '../lib/supabase'
import { isDark, usePrefs } from '../lib/prefs'
import { accountClaim, ClaimError } from '../lib/accountInvite'
import { claimMessage, passwordProblem, phoneKey, sixDigits, tokenFromLink } from '../lib/accountInviteRules'
import '../login.css'
import '../account-invite.css'

/** REF-01a part 2 — the employee makes their OWN login from the invite link (no sign-in needed).
 *  1. mobile (must be the one on the invite) → a 6-digit code by SMS
 *  2. code + date of birth + own password → the new login; then sign in with Employee ID or mobile. */
export function AccountClaim() {
  const { L, lang, setLang, theme, setTheme } = usePrefs()
  const { name } = useBrandText()
  const { pathname, search, hash } = useLocation()
  const navigate = useNavigate()
  const linkedToken = new URLSearchParams(hash.slice(1)).get('t') ?? new URLSearchParams(search).get('t')
  const [link, setLink] = useState(linkedToken ?? '')
  const [openedWithLink] = useState(!!linkedToken)

  useEffect(() => {
    if (!linkedToken) return
    setLink(linkedToken)
    const query = new URLSearchParams(search)
    const fragment = new URLSearchParams(hash.slice(1))
    query.delete('t')
    fragment.delete('t')
    navigate({
      pathname,
      search: query.size ? '?' + query.toString() : '',
      hash: fragment.size ? '#' + fragment.toString() : '',
    }, { replace: true })
  }, [hash, linkedToken, navigate, pathname, search])
  const [phone, setPhone] = useState('')
  const [step, setStep] = useState<'phone' | 'code' | 'done'>('phone')
  const [code, setCode] = useState('')
  const [dob, setDob] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [wait, setWait] = useState(0)
  const [login, setLogin] = useState('')

  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait(w => w - 1), 1000); return () => clearTimeout(t) }, [wait])

  const token = tokenFromLink(link)
  const mobile = phoneKey(phone)
  const say = (e: unknown) => { const c = e instanceof ClaimError ? e.code : 'network'; const [bn, en] = claimMessage(c, e instanceof ClaimError ? e.left : null); setError(L(bn, en)) }

  async function sendCode(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault(); setError('')
    if (!token) { setError(L('লিংকটি ঠিক নেই। যিনি পাঠিয়েছেন তাঁর কাছ থেকে পুরো লিংক কপি করুন।', 'The link is not complete. Copy the whole link from the person who sent it.')); return }
    if (!mobile) { setError(L('সঠিক ১১ অঙ্কের মোবাইল নম্বর দিন (01XXXXXXXXX)।', 'Enter an 11-digit mobile (01XXXXXXXXX).')); return }
    setBusy(true)
    try { await accountClaim.start(token, mobile); setStep('code'); setWait(60); setCode('') }
    catch (e) { say(e) } finally { setBusy(false) }
  }

  async function finish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError('')
    if (code.length !== 6) { setError(L('SMS-এ পাওয়া ৬ অঙ্কের কোড লিখুন।', 'Type the 6-digit code from the SMS.')); return }
    const p = passwordProblem(pw, pw2)
    if (p) { setError(p === 'mismatch' ? L('দুটি পাসওয়ার্ড এক নয়।', 'The two passwords differ.') : p === 'long' ? L('পাসওয়ার্ড ৭২ অক্ষরের কম দিন।', 'Use fewer than 72 characters.') : L('পাসওয়ার্ড অন্তত ৬ অক্ষরের দিন।', 'Use at least 6 characters.')); return }
    setBusy(true)
    try { const r = await accountClaim.finish({ token: token!, phone: mobile!, code, dob, password: pw }); setLogin(r.login); setStep('done'); setPw(''); setPw2('') }
    catch (e) { say(e); if (e instanceof ClaimError && ['locked', 'invalid', 'taken'].includes(e.code)) setStep('phone') }
    finally { setBusy(false) }
  }

  const shell = (card: ReactElement) => <div className="lg-page">
    <div className="lg-bar">
      <button type="button" onClick={() => setLang(lang === 'bn' ? 'en' : 'bn')}><Icon name="globe" size={15} />{lang === 'bn' ? 'English' : 'বাংলা'}</button>
      <button type="button" aria-label={L('ডার্ক / লাইট মোড', 'Dark / light mode')} onClick={() => setTheme(isDark(theme) ? 'light' : 'dark')}><Icon name="sun" size={16} /></button>
    </div>
    <main className="lg-main">{card}</main>
  </div>
  const brand = <>
    <div className="lg-brand"><BrandMark size="large" /><strong>{name}</strong></div>
    <ol className="ac-steps" aria-label={L('ধাপ', 'Steps')}>
      {[L('মোবাইল', 'Mobile'), L('কোড ও পাসওয়ার্ড', 'Code & password'), L('সম্পন্ন', 'Done')].map((s, i) =>
        <li key={s} className={i === ['phone', 'code', 'done'].indexOf(step) ? 'on' : i < ['phone', 'code', 'done'].indexOf(step) ? 'past' : ''}>{s}</li>)}
    </ol>
  </>
  const err = error && <p className="da-error" role="alert">{error}</p>

  if (step === 'done') return shell(<div className="lg-card">
    {brand}
    <p className="lg-lead"><Icon name="check" size={20} /> {L('আপনার অ্যাকাউন্ট তৈরি হয়েছে।', 'Your account is ready.')}</p>
    <p className="notice">{L('লগইন পাতায় আপনার এমপ্লয়ি আইডি বা এই মোবাইল নম্বর এবং এইমাত্র দেওয়া পাসওয়ার্ড দিন।', 'On the sign-in page use your Employee ID or this mobile number and the password you just set.')}
      {login && <><br /><span className="muted small">{L('লগইন ইমেইল: ', 'Login e-mail: ')}{login}</span></>}</p>
    <Link className="lg-go ac-go-link" to="/staff/login">{L('সাইন ইন করুন', 'Sign in')}</Link>
  </div>)

  if (step === 'code') return shell(<form className="lg-card" onSubmit={finish}>
    {brand}
    <p className="lg-lead">{L(`${mobile}-এ ৬ অঙ্কের কোড পাঠানো হয়েছে (১০ মিনিট চালু)।`, `A 6-digit code was sent to ${mobile} (valid 10 minutes).`)}</p>
    <label className="lg-field"><span className="lg-ic"><Icon name="sms" size={20} /></span>
      <input className="lg-in ac-code" inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={e => setCode(sixDigits(e.target.value))}
        placeholder={L('৬ অঙ্কের কোড', '6-digit code')} aria-label={L('SMS কোড', 'SMS code')} /></label>
    <label className="lg-field"><span className="lg-ic"><Icon name="cal" size={20} /></span>
      <input className="lg-in" type="date" value={dob} onChange={e => setDob(e.target.value)} max={new Date().toISOString().slice(0, 10)}
        aria-label={L('জন্মতারিখ', 'Date of birth')} /></label>
    <p className="ac-hint">{L('জন্মতারিখ অফিসের রেকর্ডে থাকলে মিলতে হবে।', 'If your date of birth is on the office record, it must match.')}</p>
    <label className="lg-field"><span className="lg-ic"><Icon name="a_lock" size={20} /></span>
      <input className="lg-in has-eye" type={show ? 'text' : 'password'} autoComplete="new-password" required value={pw} onChange={e => setPw(e.target.value)}
        placeholder={L('নতুন পাসওয়ার্ড (অন্তত ৬ অক্ষর)', 'New password (6+ characters)')} aria-label={L('নতুন পাসওয়ার্ড', 'New password')} />
      <button type="button" className="lg-eye" onClick={() => setShow(s => !s)} aria-pressed={show} aria-label={show ? L('পাসওয়ার্ড লুকান', 'Hide password') : L('পাসওয়ার্ড দেখুন', 'Show password')}><Icon name="eye" size={22} /></button></label>
    <label className="lg-field"><span className="lg-ic"><Icon name="a_lock" size={20} /></span>
      <input className="lg-in" type={show ? 'text' : 'password'} autoComplete="new-password" required value={pw2} onChange={e => setPw2(e.target.value)}
        placeholder={L('পাসওয়ার্ড আবার', 'Password again')} aria-label={L('পাসওয়ার্ড আবার', 'Password again')} /></label>
    {err}
    <button className="lg-go" disabled={busy || !supabaseConfigured}>{busy ? L('তৈরি হচ্ছে…', 'Creating…') : L('অ্যাকাউন্ট তৈরি করুন', 'Create my account')}</button>
    <button type="button" className="secondary lg-back" disabled={busy || wait > 0} onClick={() => void sendCode()}>
      {wait > 0 ? L(`আবার কোড চান (${wait} সে.)`, `Send the code again (${wait}s)`) : L('আবার কোড চান', 'Send the code again')}</button>
    <p className="lg-note">{L('পাসওয়ার্ড শুধু আপনি জানবেন — যিনি লিংক পাঠিয়েছেন তিনিও না। কোড কাউকে বলবেন না।', 'Only you will know the password — not even the person who sent the link. Never share the code.')}</p>
  </form>)

  return shell(<form className="lg-card" onSubmit={sendCode}>
    {brand}
    <p className="lg-lead">{L('নিজের অ্যাকাউন্ট তৈরি করুন', 'Create your own account')}</p>
    {!openedWithLink && <label className="lg-field"><span className="lg-ic"><Icon name="key" size={20} /></span>
      <input className="lg-in" autoCapitalize="none" autoCorrect="off" spellCheck={false} required value={link} onChange={e => setLink(e.target.value)}
        placeholder={L('পাওয়া লিংক বা কোড পেস্ট করুন', 'Paste the link or token you received')} aria-label={L('invite লিংক', 'Invite link')} /></label>}
    <label className="lg-field"><span className="lg-ic"><Icon name="phone" size={20} /></span>
      <input className="lg-in" type="tel" inputMode="tel" autoComplete="tel" required value={phone} onChange={e => setPhone(e.target.value)}
        placeholder={L('আপনার মোবাইল নম্বর', 'Your mobile number')} aria-label={L('মোবাইল নম্বর', 'Mobile number')} /></label>
    <p className="ac-hint">{L('অফিসের রেকর্ডে যে নম্বর আছে সেটিই দিন — কোড সেখানেই যাবে।', 'Use the number on your office record — the code goes there.')}</p>
    {err}
    <button className="lg-go" disabled={busy || !supabaseConfigured}>{busy ? L('পাঠানো হচ্ছে…', 'Sending…') : L('কোড পাঠান', 'Send the code')}</button>
    <p className="lg-note">{L('আগে থেকেই অ্যাকাউন্ট আছে? ', 'Already have an account? ')}<Link to="/staff/login">{L('সাইন ইন', 'Sign in')}</Link></p>
  </form>)
}
