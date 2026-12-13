// EM-358 Phase 2 — the picture just taken, shown before it is kept: the tidied picture (card cut out and laid flat, or the passport-size
// photo), what is wrong with it if anything, and Use · Retake (camera / gallery) · Turn · Keep uncut. Nothing here uploads; the caller does.
import { useEffect } from 'react'
import { usePrefs } from '../lib/prefs'
import { ISSUE_TEXT, type Prepared } from '../lib/paperImage'
import { Icon } from './Icon'
import { Modal } from '../pages/accounts/ui'

export type PaperCheckState = { type: string; label: string; original: File; prepared: Prepared; turns: number; crop: boolean; photo: boolean }

export function PaperCheck({ s, busy, onUse, onTurn, onUncut, onRetake, onClose }: {
  s: PaperCheckState; busy: boolean; onUse: () => void; onTurn: () => void; onUncut: () => void; onRetake: (f: File | undefined) => void; onClose: () => void }) {
  const { L } = usePrefs()
  // the preview is a link to a picture in this page's memory: let it go when the dialog closes or the picture changes
  useEffect(() => () => URL.revokeObjectURL(s.prepared.preview), [s.prepared.preview])
  const issues = s.prepared.issues
  const retake = (camera: boolean) => <label className={`btn-file${camera ? '' : ' ghost'}${busy ? ' busy' : ''}`}>
    <input type="file" accept={camera ? 'image/*' : 'image/jpeg,image/png,image/webp'} {...(camera ? { capture: (s.photo ? 'user' : 'environment') as 'user' | 'environment' } : {})} disabled={busy}
      onChange={e => { onRetake(e.target.files?.[0]); e.target.value = '' }} aria-label={`${s.label} — ${camera ? 'camera' : 'gallery'}`} />
    <Icon name={camera ? 'camera' : 'upload'} size={16} />{camera ? L('আবার তুলুন', 'Retake') : L('অন্য ছবি', 'Another picture')}</label>
  return <Modal title={s.label} onClose={onClose} actions={<>
    {retake(true)}{retake(false)}
    <button type="button" data-autofocus disabled={busy} className={issues.length ? 'secondary' : undefined} onClick={onUse}>
      <Icon name="check" size={16} />{issues.length ? L('তবুও এটিই রাখুন', 'Use it anyway') : L('এই ছবিটি রাখুন', 'Use this picture')}</button></>}>
    <div className={`paper-check${s.photo ? ' photo' : ''}`}>
      <img src={s.prepared.preview} alt={s.label} />
    </div>
    {issues.length > 0
      ? <ul className="da-error paper-check-issues" role="alert">{issues.map(i => <li key={i}>{L(...ISSUE_TEXT[i])}</li>)}</ul>
      : <p className="ok-text small" role="status">✓ {L('ছবি পরিষ্কার', 'The picture is clear')}</p>}
    <p className="muted small">{s.photo
      ? L('পাসপোর্ট সাইজ (৩৫ × ৪৫ মিমি) করে ছোট করা হয়েছে। মুখ মাঝখানে না থাকলে আবার তুলুন।', 'Cut to passport size (35 × 45 mm) and made smaller. Retake if the face is not in the middle.')
      : s.prepared.cropped ? L('কার্ডের বাইরের অংশ কেটে সোজা করা হয়েছে। ভুল কাটা হলে “কাটা ছাড়া” চাপুন।', 'The card was cut out and straightened. If the cut is wrong, press "Keep uncut".')
        : L('পুরো ছবিটি রাখা হবে।', 'The whole picture is kept.')}{' '}
      {L('ছবিটি এই ফোনেই ঠিক করা হয়েছে।', 'This was done on this phone.')}</p>
    <div className="paper-check-tools">
      <button type="button" className="secondary sm" disabled={busy} onClick={onTurn}><Icon name="swap" size={14} />{L('ঘুরান ↻', 'Turn ↻')}</button>
      {!s.photo && s.crop && s.prepared.cropped && <button type="button" className="secondary sm" disabled={busy} onClick={onUncut}>{L('কাটা ছাড়া', 'Keep uncut')}</button>}
      {busy && <span className="muted small" role="status">{L('কাজ চলছে…', 'Working…')}</span>}
    </div>
  </Modal>
}
