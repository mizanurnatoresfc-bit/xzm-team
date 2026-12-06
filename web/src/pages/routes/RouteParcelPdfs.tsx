import { useMemo, useState } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import { usePrefs } from '../../lib/prefs'
import { resolveWorkHub, useWorkHub } from '../../lib/workHub'
import { org, hrFriendly } from '../../lib/hr'
import { hubApi } from '../../lib/hub'
import { scopeHubs } from '../../lib/lifecycle'
import { routePdfAreaMatcher } from '../../lib/routePdfAreas'
import { applyAlias, classifyRows, learnAlias, pdfFingerprint, reconcile, withAliases, type AliasBook, type Reconcile } from '../../lib/routeAddress'
import { hasGps, placeName, type RouteHub } from '../../lib/routes'
import { placeToStop, usePlaces } from '../zonal/RoutePlaces'
import { useLoad } from '../accounts/ui'
import type { PaneCtx } from './panes'

// hint: privacy-safe words of an address still waiting for review (no name, phone or long numbers); dropped once matched
type Parcel = { id: number; area: string | null; hint?: string }
type Import = { id: string; name: string; day: string; rider: string; rows: Parcel[]; warning: boolean; print?: string; check?: Reconcile }

const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '')
const keyOf = (day: string, id: number) => day + ':' + id

function uniqueParcels(files: Import[]) {
  const rows = new Map<string, Parcel>()
  for (const file of files) {
    for (const row of file.rows) {
      const key = keyOf(file.day, row.id)
      if (!rows.get(key)?.area || row.area) rows.set(key, row)
    }
  }
  return rows
}

export function RouteParcelPdfs({ c }: { c: PaneCtx }) {
  const { session } = useAuth()
  const { L } = usePrefs()
  const catalog = usePlaces()
  if (!session) return null
  if (!c.o) return <OwnHubPdf c={c} account={session.user.id} catalog={catalog} />
  const hubs = c.o.hubs
  if (!hubs.length) return <p>{L('এই জোনে কোনো হাব পাওয়া যায়নি।', 'No hubs are available in this zone.')}</p>
  return <div>
    {hubs.filter(hub => !c.hub || c.hub === hub.id).map(hub =>
      <HubPdfPanel key={session.user.id + ':' + hub.id} c={c} hub={hub} account={session.user.id} catalog={catalog} editable={c.canEdit(hub.id)} />)}
  </div>
}

function OwnHubPdf({ c, account, catalog }: { c: PaneCtx; account: string; catalog: ReturnType<typeof usePlaces> }) {
  const { grants } = useAuth()
  const { L } = usePrefs()
  const preferred = useWorkHub(account)
  const locations = useLoad(() => org.hubs(), [account])
  const active = (locations.data ?? []).filter(hub => !hub.archived_at && hub.status === 'active')
  const writable = scopeHubs(grants, active, 'ops.route.edit')
  const readable = scopeHubs(grants, active, 'ops.route.view')
  const available = active.filter(hub => readable.includes(hub) || writable.includes(hub))
  const selected = available.length === 1 ? available[0] : resolveWorkHub(available, preferred)
  const team = useLoad(async () => {
    if (!selected) return null
    const [people, positions] = await Promise.all([hubApi.team(selected.id, 'active'), org.positions()])
    const riders = new Set(positions.filter(position => /rider|রাইডার|delivery/i.test(
      [position.code, position.name, position.name_bn].join(' '),
    )).map(position => position.id))
    return { hub: selected.id, staff: people.map(person => ({
      id: person.id, name: person.full_name, code: person.employee_code, rider: !!person.position_id && riders.has(person.position_id), routes: 0,
    })) }
  }, [selected?.id])
  if (locations.error || team.error) return <p className="da-error">{hrFriendly(locations.error ?? team.error)}</p>
  if (!locations.data || (selected && team.data?.hub !== selected.id)) return <p className="muted">{L('লোড হচ্ছে…', 'Loading…')}</p>
  if (!available.length) return <p className="notice">{L('এই কাজের জন্য কোনো হাবে অনুমতি নেই।', 'No hub is available for this task.')}</p>
  if (!selected || !team.data) return <p className="notice">{L('হেডার থেকে কাজের হাব বেছে নিন।', 'Choose your working hub in the header.')}</p>
  return <HubPdfPanel key={account + ':' + selected.id} c={c} account={account} catalog={catalog} editable={writable.includes(selected)}
    hub={{ id: selected.id, code: selected.code, name: selected.name, lat: null, lng: null, staff: team.data.staff }} />
}

function HubPdfPanel({ c, hub, account, catalog, editable }: { c: PaneCtx; hub: RouteHub; account: string; catalog: ReturnType<typeof usePlaces>; editable: boolean }) {
  const { L, n, lang } = usePrefs()
  const places = useMemo(() => catalog.places.filter(place => !place.hidden && hasGps(place)), [catalog.places])
  const byId = useMemo(() => new Map(places.map(place => [place.id, place])), [places])
  const storeKey = 'xzm.route-parcel-pdfs.v1:' + account + ':' + hub.id
  const [files, setFiles] = useState<Import[]>(() => {
    try { const saved = JSON.parse(localStorage.getItem(storeKey) ?? '[]'); return Array.isArray(saved) ? saved : [] }
    catch { return [] }
  })
  // Learned area aliases of this hub: written only when a manager or zonal manager saves a correction below.
  const aliasKey = 'xzm.route-aliases.v2:' + account + ':' + hub.id
  const [aliases, setAliases] = useState<AliasBook>(() => {
    try { const saved = JSON.parse(localStorage.getItem(aliasKey) ?? '{}'); return saved && typeof saved === 'object' ? saved : {} }
    catch { return {} }
  })
  const [fallback, setFallback] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [messages, setMessages] = useState<string[]>([])
  const [reviewFile, setReviewFile] = useState('')
  const [reviewArea, setReviewArea] = useState('')
  const [reviewParcel, setReviewParcel] = useState('')
  const [search, setSearch] = useState('')
  // the words to learn from this correction (the row's hint by default; a manager can shorten it to the village name)
  const [phrase, setPhrase] = useState('')
  const historyKey = storeKey + ':corrections'
  const [history, setHistory] = useState<Array<{ at: string; parcel: string; area: string; affected: number }>>(() => {
    try { const value = JSON.parse(localStorage.getItem(historyKey) ?? '[]'); return Array.isArray(value) ? value : [] } catch { return [] }
  })
  const [undo, setUndo] = useState<{ files: Import[]; aliases: AliasBook } | null>(null)
  function recordCorrection(parcel: string, area: string, affected: number) {
    const next = [...history, { at: new Date().toISOString(), parcel, area, affected }].slice(-100)
    try { localStorage.setItem(historyKey, JSON.stringify(next)); setHistory(next) }
    catch { setMessages(old => [...old, L('সংশোধনের ইতিহাস রাখা যায়নি।', 'Could not save correction history.')]) }
  }
  const filtered = files.filter(file => (!from || file.day >= from) && (!to || file.day <= to))
  const inbound = filtered.filter(file => !file.rider)
  const assigned = uniqueParcels(filtered.filter(file => file.rider))
  const incoming = uniqueParcels(inbound)
  const incomingDays = new Set(inbound.map(file => file.day))
  const reportDays = from && to && from <= to
    ? Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1 : null
  const found = [...incoming.keys()].filter(key => assigned.has(key)).length
  const areas = new Map<string, number>()
  for (const row of incoming.values()) if (row.area) areas.set(row.area, (areas.get(row.area) ?? 0) + 1)
  const hubRoutes = c.routes.filter(route => route.hub_id === hub.id)
  const review = files.find(file => file.id === reviewFile)

  function save(next: Import[]) {
    try {
      localStorage.setItem(storeKey, JSON.stringify(next))
      setFiles(next)
    } catch {
      setMessages(old => [...old, L('এই ব্রাউজারে ইতিহাস সেভ করা যায়নি।', 'Could not save history in this browser.')])
    }
  }

  async function upload(selected: File[], rider: string) {
    if (!selected.length || !editable || busy) return
    setBusy(true)
    setMessages([])
    const errors: string[] = []
    const added: Import[] = []
    const match = withAliases(routePdfAreaMatcher(places), aliases)
    const seen = new Set(files.map(file => file.print).filter(Boolean))
    try {
      const { readPlanPdf } = await import('../../lib/planPdf')
      for (const file of selected) {
        try {
          const rows: import('../../lib/planPdf').PdfAreaRow[] = []
          const pdf = await readPlanPdf(file, rows)
          if ((pdf.kind === 'dispatch') === Boolean(rider)) {
            throw new Error(L('এই আপলোডের জন্য ভুল ধরনের PDF।', 'Wrong PDF type for this upload.'))
          }
          if (pdf.hub_text && !normalize(pdf.hub_text).includes(normalize(hub.name)) &&
            !normalize(hub.name).includes(normalize(pdf.hub_text))) {
            throw new Error(L('PDF-এর হাব নির্বাচিত হাবের সঙ্গে মিলছে না।', 'PDF hub does not match the selected hub.'))
          }
          const day = pdf.doc_date || fallback
          if (!day) throw new Error(L('PDF-এর তারিখ পাওয়া যায়নি। বিকল্প তারিখ বাছুন।', 'PDF date missing. Select a fallback date.'))
          const print = pdfFingerprint({ ...pdf, doc_date: day })
          if (seen.has(print)) throw new Error(L('এই PDF আগেই আপলোড হয়েছে।', 'This PDF was already uploaded.'))
          seen.add(print)
          const check = reconcile(pdf)
          added.push({ id: crypto.randomUUID(), name: file.name, day, rider, warning: !check.ok || pdf.warnings.includes('rows'), print, check,
            rows: classifyRows(rows, match).map(row => row.area ? { id: row.id, area: row.area } : { id: row.id, area: null, hint: row.hint }) })
        } catch (error) {
          errors.push(file.name + ' · ' + (error instanceof Error ? error.message : String(error)))
        }
      }
      setMessages(errors)
      if (added.length) { save([...files, ...added]); setUndo(null) }
    } catch (error) {
      setMessages([error instanceof Error ? error.message : String(error)])
    } finally { setBusy(false) }
  }

  function picker(label: string, rider = '') {
    return <label className="rm-pdf-file small">{label}
      <input type="file" aria-label={label} accept=".pdf,application/pdf" multiple disabled={!editable || busy || !catalog.data}
        onChange={event => { const selected = Array.from(event.target.files ?? []); event.target.value = ''; void upload(selected, rider) }} />
    </label>
  }

  return <section className="panel rm-pdf">
    <h2>{hub.name}</h2>
    <p className="small">{L('আমদানির ইতিহাস এই অ্যাকাউন্টের জন্য এই ব্রাউজারে থাকে। PDF ফাইল রাখা হয় না; অমিল ঠিকানার ছোট অংশে ব্যক্তিগত তথ্য থাকতে পারে। বিশ্বস্ত ডিভাইস ব্যবহার করুন।',
      'Import history stays in this browser for this account. PDF files are discarded; short unmatched address hints may contain personal information. Use a trusted device.')}</p>
    {picker(L('ইনকামিং PDF আপলোড', 'Upload incoming PDFs'))}
    <div className="rt-bar">
      <label>{L('বিকল্প PDF তারিখ', 'Fallback PDF date')} <input type="date" value={fallback} onChange={e => setFallback(e.target.value)} /></label>
      <label>{L('রিপোর্ট শুরু', 'Report from')} <input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
      <label>{L('রিপোর্ট শেষ', 'Report through')} <input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
    </div>
    {Boolean(catalog.error) && <button className="secondary sm" onClick={() => void catalog.reload()}>{L('এলাকার তালিকা আবার লোড করুন', 'Reload area catalog')}</button>}
    {catalog.loading && <p role="status">{L('এলাকার তালিকা লোড হচ্ছে…', 'Loading area catalog…')}</p>}
    {busy && <p role="status">{L('PDF পড়া হচ্ছে…', 'Reading PDFs…')}</p>}
    {messages.map((message, i) => <p key={i} role="alert" className="da-error">{message}</p>)}
    <dl className="rt-bar">
      <div><dt>{L('PDF পাওয়া দিন', 'Days with incoming PDFs')}</dt><dd>{n(incomingDays.size)}</dd></div>
      {reportDays !== null && <div><dt>{L('ইনকামিং PDF নেই এমন দিন', 'Days without incoming PDFs')}</dt><dd>{n(reportDays - incomingDays.size)}</dd></div>}
      <div><dt>{L('ইনকামিং', 'Incoming')}</dt><dd>{n(incoming.size)}</dd></div>
      <div><dt>{L('দৈনিক গড়', 'Daily average')}</dt><dd>{incomingDays.size ? n(Math.round(incoming.size / incomingDays.size)) : '—'}</dd></div>
      <div><dt>{L('রাইডারকে বরাদ্দ মিলেছে', 'Incoming matched to rider')}</dt><dd>{n(found)}</dd></div>
      <div><dt>{L('বরাদ্দের PDF মিলেনি', 'No rider PDF match')}</dt><dd>{n(incoming.size - found)}</dd></div>
      <div><dt>{L('এলাকা যাচাই বাকি', 'Area review pending')}</dt><dd>{n([...incoming.values()].filter(row => !row.area).length)}</dd></div>
    </dl>
    <h3>{L('ইনকামিং এলাকা', 'Incoming areas')}</h3>
    <ul>{[...areas].map(([id, count]) => {
      const place = byId.get(id)
      if (!place) return null
      const routes = hubRoutes.filter(route => route.stops.some(stop => stop.lat === place.lat && stop.lng === place.lng))
      return <li key={id}>{placeName(place, lang)} · {n(count)} · {routes.length ? routes.map(route =>
        [route.name, ...route.riders.map(rider => rider.name)].join(' / ')).join(', ') : L('মিলে যাওয়া রুট নেই', 'No matching route')}</li>
    })}</ul>
    <h3>{L('রাইডার PDF ও লোড', 'Rider PDFs and load')}</h3>
    {hub.staff.filter(staff => staff.rider).map(rider => {
      const reports = filtered.filter(file => file.rider === rider.id)
      const rows = uniqueParcels(reports)
      const daily = new Map<string, number>()
      for (const key of rows.keys()) {
        const day = key.split(':')[0]
        daily.set(day, (daily.get(day) ?? 0) + 1)
      }
      const days = daily.size
      const peak = [...daily.values()].reduce((highest, count) => Math.max(highest, count), 0)
      const riderAreas = new Set([...rows.values()].flatMap(row => row.area ? [row.area] : []))
      const stops = [...riderAreas].flatMap(id => {
        const place = byId.get(id)
        return place ? [placeToStop(place, lang)] : []
      })
      const limit = c.o?.rules.max_stops ?? 0
      return <div key={rider.id} className="rt-card">
        <strong>{rider.name}</strong>
        {picker(L('রাইডারের PDF যোগ করুন', 'Add rider PDFs'), rider.id)}
        <p>{L('অ্যাসাইন', 'Assigned')} {n(rows.size)} · {L('দিন', 'Days')} {n(days)} · {L('দৈনিক গড় লোড', 'Average daily load')} {days ? n(Math.round(rows.size / days)) : '—'}
          {' · '}{L('সর্বোচ্চ দৈনিক লোড', 'Peak daily load')} {days ? n(peak) : '—'}
          {' · '}{L('PDF-এ দেখা হাবের ইনকামিং এলাকার অংশ', 'Share of observed incoming areas')} {areas.size ? n(Math.round(100 * [...riderAreas].filter(id => areas.has(id)).length / areas.size)) + '%' : '—'}</p>
        {c.o && <button type="button" className="secondary sm" disabled={!editable || !stops.length}
          onClick={() => c.edit({ hub_id: hub.id, name: rider.name, stops: stops.slice(0, limit) })}>{L('রুটের খসড়া খুলুন', 'Open route draft')}</button>}
        {c.o && stops.length > limit && <p>{L('খসড়ায় প্রথম', 'Draft includes the first')} {n(limit)} {L('স্টপ থাকবে।', 'stops.')}</p>}
      </div>
    })}
    <h3>{L('আপলোড ইতিহাস', 'Upload history')}</h3>
    <ul className="rm-pdf-history">{[...filtered].reverse().map(file => <li key={file.id} data-file={file.name}>{file.day} · {file.name} · {L('পড়া', 'Read')} {n(file.rows.length)}
      {file.check && file.check.declared !== null && <> · {L('ঘোষিত', 'Declared')} {n(file.check.declared)}</>}
      {file.check?.declaredNew != null && <> · {L('নতুন', 'New')} {n(file.check.declaredNew)} · {L('পুরোনো', 'Old')} {n(file.check.declaredOld ?? 0)}</>}
      {file.warning && file.check?.diff ? <> ({file.check.diff > 0 ? '+' : '−'}{n(Math.abs(file.check.diff))})</> : null}
      {file.warning && <> · {L('PDF-এর ঘোষিত সংখ্যায় গরমিল', 'Declared count mismatch')}</>}
      {' · '}{L('অমিল ঠিকানা', 'Unmatched')} {n(file.rows.filter(row => !row.area).length)}
      {' '}<button className="secondary sm" type="button" disabled={!editable || busy} onClick={() => {
        setReviewFile(file.id); setReviewParcel(''); setReviewArea(''); setSearch(''); setPhrase('')
      }}>{L('এলাকা যাচাই', 'Review areas')}</button></li>)}</ul>
    {history.length > 0 && <details><summary>{L('সংশোধনের ইতিহাস', 'Correction history')}</summary>
      <ul>{[...history].reverse().map((entry, i) => <li key={i}>{new Date(entry.at).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' })} · {entry.area === 'undo' ? L('ফেরানো হয়েছে', 'Undone') : (byId.has(entry.area) ? placeName(byId.get(entry.area)!, lang) : entry.area)} · {n(entry.affected)}</li>)}</ul>
    </details>}
    {undo && editable && <button type="button" disabled={busy} onClick={() => {
      try {
        localStorage.setItem(aliasKey, JSON.stringify(undo.aliases))
        localStorage.setItem(storeKey, JSON.stringify(undo.files))
        setAliases(undo.aliases); setFiles(undo.files); setUndo(null); recordCorrection('', 'undo', 0)
      } catch { setMessages([L('সংশোধন ফেরানো যায়নি।', 'Could not undo correction.')]) }
    }}>{L('শেষ সংশোধন ফেরান', 'Undo last correction')}</button>}
    {review && editable && <div className="rt-card">
      <h4>{review.name}</h4>
      <p className="small">{L(`যাচাই বাকি ${n(review.rows.filter(row => !row.area).length)} · শেখা নাম ${n(Object.keys(aliases).length)}`,
        `Waiting ${review.rows.filter(row => !row.area).length} · learned names ${Object.keys(aliases).length}`)}</p>
      <label>{L('অমিল পার্সেল আইডি', 'Unmatched parcel ID')}
        <select value={reviewParcel} onChange={e => { setReviewParcel(e.target.value); setPhrase(review.rows.find(row => String(row.id) === e.target.value)?.hint ?? '') }}>
          <option value="">—</option>
          {review.rows.filter(row => !row.area).map(row => <option key={row.id} value={row.id}>{row.hint ? `${row.hint} · ${row.id}` : row.id}</option>)}
        </select>
      </label>
      <label>{L('যে নাম শেখানো হবে (ছোট করে গ্রাম/বাজারের নাম রাখুন)', 'Words to learn (shorten to the village or market name)')}
        <input value={phrase} onChange={e => setPhrase(e.target.value)} maxLength={60} /></label>
      <label>{L('এলাকার নাম লিখুন', 'Search area name')} <input value={search} onChange={e => { setSearch(e.target.value); setReviewArea('') }} /></label>
      <label>{L('এলাকা বাছুন', 'Pick area')}
        <select value={reviewArea} onChange={e => setReviewArea(e.target.value)}>
          <option value="">—</option>
          {search.trim() && places.filter(place => [place.name, place.name_bn].some(name => normalize(name ?? '').includes(normalize(search))))
            .slice(0, 50).map(place => <option key={place.id} value={place.id}>{placeName(place, lang)}</option>)}
        </select>
      </label>
      <button type="button" disabled={busy || !reviewParcel || !reviewArea} onClick={() => {
        // the approved correction becomes an alias of this hub, and every waiting row it explains is matched too
        const words = phrase.trim() || review.rows.find(row => String(row.id) === reviewParcel)?.hint || ''
        const learned = words ? learnAlias(aliases, words, reviewArea) : aliases
        const affected = files.flatMap(file => file.rows).filter(row => !row.area && row.hint && applyAlias([{ ...row, state: 'unknown' }], learned)[0].area).length
        if (!window.confirm(L(`সম্ভাব্য মিল ${n(affected)}টি। নির্বাচিত এলাকায় সংশোধন নিশ্চিত করবেন?`, `Potential matches: ${affected}. Confirm correction?`))) return
        setUndo({ files, aliases })
        if (learned !== aliases) { try { localStorage.setItem(aliasKey, JSON.stringify(learned)); setAliases(learned) } catch { /* private window */ } }
        save(files.map(file => {
          const rows = file.id === review.id ? file.rows.map(row => String(row.id) === reviewParcel ? { id: row.id, area: reviewArea } : row) : file.rows
          return { ...file, rows: applyAlias(rows.map(row => ({ ...row, state: row.area ? 'matched' as const : 'unknown' as const })), learned)
            .map(row => row.area ? { id: row.id, area: row.area } : { id: row.id, area: null, hint: row.hint }) }
        }))
        recordCorrection(reviewParcel, reviewArea, affected)
        setReviewParcel(''); setPhrase('')
      }}>{L('এলাকা সেভ করুন', 'Save area')}</button>
    </div>}
  </section>
}
