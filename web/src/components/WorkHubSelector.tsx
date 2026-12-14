import { useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { hubLabel, org, type Hub, type Zone } from '../lib/hr'
import { usePrefs } from '../lib/prefs'
import { isWorkHubBlocked, resolveWorkHub, saveWorkHub, useWorkHub } from '../lib/workHub'
import { hubAfterZoneChange, hubsInZone, zoneIdsOf } from '../lib/workScope'
import { cached } from '../lib/shellCache'
import './work-hub-selector.css'

export function WorkHubSelector() {
  const { session, grants, viewAs } = useAuth()
  const { L, lang } = usePrefs()
  const user = session?.user.id ?? ''
  const saved = useWorkHub(user)
  const [result, setResult] = useState<{ user: string; grants: typeof grants; hubs: Hub[]; zones: Zone[] }>()
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!user || viewAs) return
    let request = 0
    let active = true
    const load = () => {
      const id = ++request
      // The zone list only supplies zone names; if it fails the zone selector falls back to a numbered label.
      // Every page frame mounts this, and it asks again whenever the window gets focus: the two lists are kept 2 minutes
      // per person for this tab (P0 staging, 13 Dec 2026: 35,000 hub and 30,000 zone reads). A hub or zone saved on this
      // device, and any change of the person's permissions, forgets them at once.
      void Promise.all([
        cached(`hdr-hubs|${user}`, 120_000, () => org.hubs(), true),
        cached(`hdr-zones|${user}`, 120_000, () => org.zones(), true).catch(() => [] as Zone[]),
      ]).then(([hubs, zones]) => {
        if (!active || request !== id) return
        setResult({ user, grants, hubs: hubs.filter(hub => !hub.archived_at), zones })
        setFailed(false)
      }).catch(() => {
        if (!active || request !== id) return
        setResult(undefined)
        setFailed(true)
      })
    }
    load()
    window.addEventListener('focus', load)
    return () => {
      active = false
      window.removeEventListener('focus', load)
    }
  }, [user, grants, viewAs])

  const hubs = result?.user === user && result.grants === grants ? result.hubs : []
  const onlyHubId = hubs.length === 1 ? hubs[0].id : undefined
  useEffect(() => {
    // A role or hub assignment can change while this device still has a saved hub.
    if (user && !viewAs && onlyHubId && saved && saved !== onlyHubId) saveWorkHub(user, onlyHubId)
  }, [user, viewAs, onlyHubId, saved])

  if (!user || viewAs) return null
  if (!hubs.length) return failed ? <span role="status" className="small muted">{L('হাব লোড হয়নি', 'Hubs unavailable')}</span> : null
  const current = resolveWorkHub(hubs, saved)
  const label = L('কাজের হাব', 'Working hub')
  const zoneLabel = L('জোন', 'Zone')
  // Two or more zones: show a zone selector too. The zone is the zone of the working hub (never stored separately).
  const zoneIds = zoneIdsOf(hubs)
  const multiZone = zoneIds.length > 1
  const zone = current?.zone_id ?? zoneIds[0] ?? ''
  const shownHubs = multiZone ? hubsInZone(hubs, zone) : hubs
  const zoneName = (id: string, index: number) => {
    const z = result?.zones.find(item => item.id === id)
    return z ? (lang === 'bn' && z.name_bn ? z.name_bn : z.name) : L(`জোন ${index + 1}`, `Zone ${index + 1}`)
  }
  // A single assigned hub still needs the same visible working-scope marker; no extra query.
  if (onlyHubId && current) return <span className="work-scope" title={L('কাজের হাব', 'Working hub')}>
    <span className="work-hub-select" aria-label={label}>🟡 {hubLabel(current)}{zone ? ' · ' + zoneName(zone, Math.max(0, zoneIds.indexOf(zone))) : ''}</span>
  </span>
  function choose(id: string) {
    if (!id || !hubs.some(hub => hub.id === id)) return
    if (isWorkHubBlocked(user)) {
      setMessage(L('হাব বদলানোর আগে বর্তমান কাজ সেভ করুন।', 'Save your current work before switching hubs.'))
    } else if (!saveWorkHub(user, id)) {
      setMessage(L('এই ডিভাইসে হাব সেভ করা যায়নি।', 'Could not save the hub on this device.'))
    } else {
      setMessage('')
    }
  }

  return <>
    <span className={`work-scope${multiZone ? ' two' : ''}`}>
      {multiZone && <select className="work-zone-select" aria-label={zoneLabel} title={zoneName(zone, Math.max(0, zoneIds.indexOf(zone)))}
        value={zone} onChange={event => choose(hubAfterZoneChange(hubs, event.currentTarget.value, saved)?.id ?? '')}>
        {zoneIds.map((id, index) => <option key={id} value={id}>{id === zone ? '🟡 ' : ''}{zoneName(id, index)}</option>)}
      </select>}
      <select className="work-hub-select" aria-label={label} title={current ? hubLabel(current) : label}
        value={current?.id ?? ''} disabled={shownHubs.length === 1 && !!current}
        onChange={event => choose(event.currentTarget.value)}>
        {!current && <option value="" disabled>{label}</option>}
        {/* A small yellow mark shows the current hub, both in the closed control and in the opened list. */}
        {shownHubs.map(hub => <option key={hub.id} value={hub.id}>{hub.id === current?.id ? '🟡 ' : ''}{hubLabel(hub)}</option>)}
      </select>
    </span>
    {message && <div className="da-toast" role="status" onClick={() => setMessage('')}>{message}</div>}
  </>
}
