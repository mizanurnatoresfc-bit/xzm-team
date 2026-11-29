// Phone card of one person in the staff list: exactly three lines.
//  1. avatar (tap = mark the card for bulk actions) · name · status · ⋮ menu
//  2. employee ID · hub
//  3. phone · position · call · WhatsApp · edit (opens the profile)
// The page decides what the ⋮ menu holds (it already knows the person's permissions); the menu is left out when it is empty.
import { Icon } from '../../components/Icon'
import { RowMenu, type RowMenuItem } from '../../components/RowMenu'
import { localNumber, waLink } from '../../components/Contact'
import { Badge } from '../accounts/ui'
import { EMP_STATUS, type Employee, type EmployeeStatus } from '../../lib/hr'
import './staff-compact-card.css'

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(w => Array.from(w)[0] ?? '').join('').toUpperCase()
const tone = (name: string) => ['g', 'b', 'o'][Array.from(name).reduce((a, c) => a + (c.codePointAt(0) ?? 0), 0) % 3]

export function StaffCompactCard({ emp, hub, position, items, marked, canMark, onToggle, onEdit }: {
  emp: Employee; hub: string; position: string; items: RowMenuItem[]
  marked: boolean; canMark: boolean; onToggle: () => void; onEdit: () => void
}) {
  const [statusLabel, statusTone] = EMP_STATUS[emp.status as EmployeeStatus] ?? [emp.status, 'neutral' as const]
  const phone = emp.mobile?.trim() || ''
  const num = phone ? localNumber(phone) : ''
  const stop = (e: React.MouseEvent) => e.stopPropagation()
  const avatar = marked ? <Icon name="check" size={18} /> : initials(emp.full_name)
  return <>
    <div className="sc-l1">
      {canMark
        ? <button type="button" className={`sc-av t-${tone(emp.full_name)}`} aria-pressed={marked} aria-label={`${emp.full_name} — বাছাই`} title="বাছাই" onClick={e => { e.stopPropagation(); onToggle() }}>{avatar}</button>
        : <span className={`sc-av t-${tone(emp.full_name)}`} aria-hidden="true">{avatar}</span>}
      <b className="sc-name" title={emp.full_name}>{emp.full_name}</b>
      <span className="sc-st"><Badge tone={statusTone}>{statusLabel}</Badge></span>
      {items.length > 0 ? <span className="sc-more" onClick={stop}><RowMenu label={`${emp.full_name} — কাজ`} items={items} /></span> : <span className="sc-more gap" aria-hidden="true" />}
    </div>
    <div className="sc-l2">
      {emp.employee_code ? <b>{emp.employee_code}</b> : <span className="sc-noid">আইডি বাকি</span>}
      <span className="sc-dot" aria-hidden="true">•</span>
      <span className="sc-hub" title={hub}>{hub || '—'}</span>
    </div>
    <div className="sc-l3" onClick={stop}>
      {phone ? <a className="sc-ph" href={`tel:${num}`}>{phone}</a> : <span className="sc-ph muted">—</span>}
      <span className="sc-role">{position ? <span title={position}>{position}</span> : <span className="none">পদ নেই</span>}</span>
      <span className="sc-act">
        {phone
          ? <a className="sc-b call" href={`tel:${num}`} aria-label={`কল ${phone}`} title="কল"><Icon name="phone" size={15} /></a>
          : <span className="sc-b call dis" aria-hidden="true"><Icon name="phone" size={15} /></span>}
        {phone
          ? <a className="sc-b wa" href={waLink(phone)} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${phone}`} title="WhatsApp"><Icon name="wa" size={16} /></a>
          : <span className="sc-b wa dis" aria-hidden="true"><Icon name="wa" size={16} /></span>}
        <button type="button" className="sc-b edit" aria-label={`${emp.full_name} — প্রোফাইল / Edit`} title="প্রোফাইল / Edit" onClick={onEdit}><Icon name="edit" size={15} /></button>
      </span>
    </div>
  </>
}
