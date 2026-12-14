import { useEffect, useState } from 'react'
import { Icon } from './Icon'
import { Field, Modal } from '../pages/accounts/ui'
import { pulse, pulseFriendly, type MyPulse } from '../lib/pulse'
import { BoxInput } from './BoxInput'
import { usePrefs } from '../lib/prefs'
import { cached, dropCached } from '../lib/shellCache'

/**
 * The zonal manager's question pops up when the app opens. "পরে দেব" hides it until the app is opened again;
 * once answered it never comes back. Loaded once per session, not on every page change.
 */
const LATER = 'xzm_pulse_later'
const later = (): string[] => { try { return JSON.parse(sessionStorage.getItem(LATER) || '[]') } catch { return [] } }
const putLater = (ids: string[]) => { try { sessionStorage.setItem(LATER, JSON.stringify(ids)) } catch { /* private mode */ } }
let cache: { user: string; list: Promise<MyPulse[]> } | null = null

export function PulsePopup({ user }: { user: string }) {
  const [list, setList] = useState<MyPulse[]>([])
  const [answer, setAnswer] = useState<'yes' | 'no' | null>(null)
  const [note, setNote] = useState('')
  const [val, setVal] = useState('')
  const { lang } = usePrefs()
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  useEffect(() => {
    if (!user) return
    // one question per page view, shared by everything that asks (memory only: a full page load asks again); an answer forgets it
    if (!cache || cache.user !== user) cache = { user, list: cached(`pulse|${user}`, 300_000, () => pulse.mine()).catch(() => []) }
    let live = true
    void cache.list.then(l => { if (live) setList((l ?? []).filter(q => !later().includes(q.id))) })
    return () => { live = false }
  }, [user])
  const q = list[0]
  if (!q) return null
  const next = (id: string) => { setList(l => l.filter(x => x.id !== id)); setAnswer(null); setNote(''); setVal(''); setErr(''); dropCached(`pulse|${user}`)
    if (cache) cache = { ...cache, list: cache.list.then(l => l.filter(x => x.id !== id)) } }
  const isField = q.kind === 'field' && !!q.field
  const fieldName = q.field ? (lang === 'bn' && q.field.label_bn ? q.field.label_bn : q.field.label) : ''
  async function send() {
    if (isField) {
      if (!val.trim()) return setErr('ঘরটি পূরণ করুন')
      setBusy(true); setErr('')
      try { await pulse.answerField(q.id, val.trim()); next(q.id) } catch (e) { setErr(pulseFriendly(e)) } finally { setBusy(false) }
      return
    }
    if (q.kind !== 'text' && !answer) return setErr('হ্যাঁ বা না বাছুন')
    if (q.kind === 'text' && !note.trim()) return setErr('উত্তর লিখুন')
    setBusy(true); setErr('')
    try { await pulse.answer(q.id, q.kind === 'text' ? null : answer, note.trim() || null); next(q.id) }
    catch (e) { setErr(pulseFriendly(e)) } finally { setBusy(false) }
  }
  function postpone() { putLater([...later(), q.id]); next(q.id) }
  const must = !!q.required
  return <Modal title={isField ? 'আপনার প্রোফাইলের তথ্য দিন' : 'জোনাল ম্যানেজারের প্রশ্ন'} onClose={must ? () => undefined : postpone}
    actions={<>{!must && <button className="secondary" onClick={postpone}>পরে দেব</button>}
      <button disabled={busy} onClick={() => void send()}>{busy ? 'পাঠানো হচ্ছে…' : 'পাঠান'}</button></>}>
    <div className="pulse-q">
      <span className="pulse-ic"><Icon name="alert" size={20} /></span>
      <div><b>{q.title}</b>{q.body && <p className="pre-wrap">{q.body}</p>}
        <small className="muted">{[q.from, list.length > 1 ? `আরও ${list.length - 1}টি প্রশ্ন বাকি` : null].filter(Boolean).join(' · ')}</small></div>
    </div>
    {isField && q.field && <Field label={fieldName} required={must} hint="এই তথ্য আপনার প্রোফাইলে একবার সেভ হবে — পরে আর কেউ আবার চাইবে না।">
      <BoxInput box={{ type: q.field.type, options: q.field.options }} value={val} onChange={v => { setVal(v); setErr('') }} lang={lang} label={fieldName} /></Field>}
    {!isField && q.kind !== 'text' && <div className="pulse-yn">
      <button type="button" className={answer === 'yes' ? 'on yes' : 'secondary'} aria-pressed={answer === 'yes'} onClick={() => setAnswer('yes')}><Icon name="check" size={20} />হ্যাঁ</button>
      <button type="button" className={answer === 'no' ? 'on no' : 'secondary'} aria-pressed={answer === 'no'} onClick={() => setAnswer('no')}><Icon name="x" size={20} />না</button>
    </div>}
    {!isField && q.kind !== 'yes_no' && <Field label={q.kind === 'text' ? 'আপনার উত্তর' : 'মন্তব্য (ইচ্ছা হলে)'}>
      <textarea rows={3} value={note} onChange={e => setNote(e.target.value)} autoFocus={q.kind === 'text'} /></Field>}
    {err && <p className="da-error" role="alert">{err}</p>}
  </Modal>
}
