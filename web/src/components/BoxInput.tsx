// One input for any profile box (Dynamic Employee Profile): text, long text, number, date, dropdown, several choices, yes/no.
// The value is always text; the server turns numbers, dates and choice labels into their real value (hr_hub_profile_save / pulse_answer).
// Photo, document and signature boxes are uploaded in the profile itself — they are not typed, so they show a short note instead.
import { UPLOAD_TYPES, type Option } from '../lib/extra'

export type BoxDef = { type: string; options?: Option[] | null; label?: string }

const optLabel = (o: Option, lang: string) => (lang === 'bn' && o.label_bn ? o.label_bn : o.label)

export function BoxInput({ box, value, onChange, lang = 'bn', id, label }: { box: BoxDef; value: string; onChange: (v: string) => void; lang?: string; id?: string; label?: string }) {
  const opts = box.options ?? []
  if (UPLOAD_TYPES.includes(box.type)) return <p className="muted small" id={id}>এই ঘরের ছবি বা ডকুমেন্ট প্রোফাইলের “ডকুমেন্ট” অংশ থেকে আপলোড করতে হয়।</p>
  if (box.type === 'dropdown') return <select id={id} aria-label={label} value={value} onChange={e => onChange(e.target.value)}><option value="">— বেছে নিন —</option>
    {opts.map(o => <option key={o.value} value={o.label}>{optLabel(o, lang)}</option>)}</select>
  if (box.type === 'multi_select') {
    const picked = value.split(',').map(x => x.trim()).filter(Boolean)
    const toggle = (l: string) => onChange((picked.includes(l) ? picked.filter(x => x !== l) : [...picked, l]).join(', '))
    return <div className="box-multi" role="group" aria-label={label}>{opts.map(o => <button key={o.value} type="button" className={`chip-toggle${picked.includes(o.label) ? ' on' : ''}`}
      aria-pressed={picked.includes(o.label)} onClick={() => toggle(o.label)}>{optLabel(o, lang)}</button>)}</div>
  }
  if (box.type === 'checkbox') return <div className="box-yn" role="group" aria-label={label}>
    <button type="button" className={value === 'true' ? 'on yes' : 'secondary'} aria-pressed={value === 'true'} onClick={() => onChange('true')}>হ্যাঁ</button>
    <button type="button" className={value === 'false' ? 'on no' : 'secondary'} aria-pressed={value === 'false'} onClick={() => onChange('false')}>না</button></div>
  if (box.type === 'textarea') return <textarea id={id} aria-label={label} rows={3} value={value} onChange={e => onChange(e.target.value)} />
  return <input id={id} aria-label={label} type={box.type === 'date' ? 'date' : 'text'} inputMode={box.type === 'number' ? 'decimal' : undefined}
    value={value} onChange={e => onChange(e.target.value)} />
}
