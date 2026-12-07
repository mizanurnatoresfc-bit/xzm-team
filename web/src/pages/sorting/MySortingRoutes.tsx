import { useState } from 'react'
import { Icon } from '../../components/Icon'
import { ROLE, sorting, type MyRoute } from '../../lib/sorting'
import { todayDhaka } from '../fleet/common'

const bn = (x: number) => x.toLocaleString('bn-BD')
const time = (value: string) => new Date(value).toLocaleTimeString('bn-BD', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit' })

/** আমার সর্টিং ডিউটি — an on-duty sorter / loader / supervisor sees their center's routes with today's load and starts
 *  the trip (sorting_dispatch_start, which already allows them). The trip itself then shows on the dispatch board. */
export function MySortingRoutes({ routes, onStarted }: { routes: MyRoute[]; onStarted: () => void }) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  if (!routes.length) return null
  async function start(r: MyRoute) {
    setBusy(r.route_id); setError('')
    try { await sorting.startDispatch(r.route_id, todayDhaka()); onStarted() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy('') }
  }
  return <section className="panel sort-mine" aria-label="আমার সর্টিং ডিউটি">
    <h3><Icon name="box" size={16} />আমার সর্টিং ডিউটি · {routes[0].center_name} · {ROLE[routes[0].my_role]?.[0] ?? routes[0].my_role}</h3>
    {error && <p className="da-error">{error}</p>}
    <ul className="nv-list">
      {routes.map(r => <li key={r.route_id}>
        <span><b>{r.route_name}</b> <small className="muted">{r.route_code} · {r.vehicle ?? 'গাড়ি নেই'}{r.driver ? ` · ${r.driver}` : ''}</small><br />
          <small>{r.loads > 0 ? `আজকের লোড: ${bn(r.parcels)} পার্সেল · ${bn(r.bags)} ব্যাগ · ${bn(r.hubs)} হাব` : 'আজ পাঠানোর মতো লোড নেই'}</small></span>
        {r.trip_id
          ? <small className="badge ok"> · {r.completed_at ? 'ট্রিপ শেষ' : `ছেড়েছে ${r.departed_at ? time(r.departed_at) : ''}`}</small>
          : r.loads > 0 && r.my_role !== 'loader' && <button type="button" className="sm" disabled={!!busy} onClick={() => void start(r)}>
              <Icon name="truck" size={14} />{busy === r.route_id ? 'ছাড়া হচ্ছে…' : 'গাড়ি ছাড়ুন'}</button>}
      </li>)}
    </ul>
  </section>
}
