import { useAuth } from '../../auth/AuthProvider'
import { usePrefs } from '../../lib/prefs'
import { resolveWorkHub, useWorkHub } from '../../lib/workHub'
import { useLiveLoad, wf, wfFriendly } from '../../lib/workforce'
import { useHubList } from '../workforce/shared'

/** খাতার অগ্রগতি — "X / Y জমা হয়েছে · Z যাচাই বাকি"
 *  Shown on top of HubRegisters so managers see how far each hub is from closing the day
 *  without having to drill into the review queue first. */
export function RegisterProgressStrip() {
  const { L, n } = usePrefs()
  const { session } = useAuth()
  const hubs = useHubList()
  const saved = useWorkHub(session?.user.id ?? '')
  const first = resolveWorkHub(hubs.data?.hubs ?? [], saved, null)
  const query = useLiveLoad(() => first ? wf.pendingQueueSummary(first.id) : Promise.resolve(null),
    [first?.id])
  const data = query.data
  if (!first || !data) return null
  const pct = data.total_staff ? Math.round((data.approved / data.total_staff) * 100) : 0
  return <section className="panel hub-register-progress" aria-live="polite">
    <div className="hub-progress-head">
      <h3>{L('আজকের অগ্রগতি', 'Today’s progress')} <span className="muted">· {first.name}</span></h3>
      {data.locked && <strong className="hub-locked-badge">{L('🔒 লক', '🔒 Locked')}</strong>}
    </div>
    <div className="hub-progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
      aria-label={L('অনুমোদিত', 'Approved')}><span style={{ width: `${pct}%` }} /></div>
    <p className="hub-progress-line">{L(`${n(data.approved)} / ${n(data.total_staff)} জনের পেন্ডিং অনুমোদিত`,
      `${data.approved} / ${data.total_staff} pending counts approved`)}</p>
    <dl className="hub-progress-stats">
      <div className="ok"><dd>{n(data.approved)}</dd><dt>{L('অনুমোদিত', 'Approved')}</dt></div>
      <div className="warn"><dd>{n(data.review_pending)}</dd><dt>{L('যাচাই বাকি', 'Review due')}</dt></div>
      <div className="bad"><dd>{n(data.not_submitted_count)}</dd><dt>{L('জমা হয়নি', 'Not submitted')}</dt></div>
      <div className="info"><dd>{n(data.returned)}</dd><dt>{L('ফেরত', 'Returned')}</dt></div>
    </dl>
    {Boolean(query.error) && <p role="alert">{wfFriendly(query.error)}</p>}
  </section>
}
