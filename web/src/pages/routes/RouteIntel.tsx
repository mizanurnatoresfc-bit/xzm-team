// RP-SUPER-03 R01 — Smart Route Center: upload many parcel PDFs from a phone, see the hub's Digital Route Profile.
// Reuses: planPdf (text PDFs), planPdfOcr (scanned PDFs), routeAddress (normalise, aliases, duplicate and header checks),
// routeIntel (central dictionary, falls back to this browser), routeProfile (history, forecast, heat), OsmMap.
// The import history is the same browser store as the "Hub & rider PDFs" pane, so both screens show the same files.
import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import { Icon } from '../../components/Icon'
import { OsmMap, type MapCircle, type MapPin } from '../../components/OsmMap'
import type { PdfAreaRow, ParsedPdf } from '../../lib/planPdf'
import { usePrefs } from '../../lib/prefs'
import { classifyRows, pdfFingerprint, reconcile, withAliases, type AliasBook } from '../../lib/routeAddress'
import { central, mergeAliases, type CentralAlias } from '../../lib/routeIntel'
import { routePdfAreaMatcher } from '../../lib/routePdfAreas'
import { areaStats, dayAreas, oldPressure, ridersNeeded, routeLoads, todayDhaka, type AreaStat, type ImportFile } from '../../lib/routeProfile'
import { hasGps, placeName, type Place, type RouteHub } from '../../lib/routes'
import { usePlaces } from '../zonal/RoutePlaces'
import type { PaneCtx } from './panes'
import './route-intel.css'

type Stored = ImportFile & { warning: boolean; print?: string }
type Job = { key: string; file: File; state: 'reading' | 'ocr' | 'ready' | 'error' | 'saved'; pct: number; error?: string
  pdf?: ParsedPdf; rows?: Array<{ id: number; area: string | null; hint?: string }>; duplicate?: boolean }
const HEAT = ['#94a3b8', '#22c55e', '#eab308', '#f97316', '#dc2626']
const PERIOD = { 7: 'd7', 30: 'd30', 90: 'd90' } as const

export function RouteIntel({ c }: { c: PaneCtx }) {
  const { L } = usePrefs()
  const { session } = useAuth()
  const hubs = c.o?.hubs ?? []
  const hub = hubs.find(h => h.id === c.hub) ?? hubs[0]
  if (!hub || !session) return <p className="ri-empty">{L('এই জোনে কোনো হাব পাওয়া যায়নি।', 'No hubs are available in this zone.')}</p>
  return <HubIntel key={hub.id} c={c} hub={hub} account={session.user.id} />
}

function HubIntel({ c, hub, account }: { c: PaneCtx; hub: RouteHub; account: string }) {
  const { L, n, lang } = usePrefs()
  const catalog = usePlaces()
  const places = useMemo(() => catalog.places.filter(p => !p.hidden && hasGps(p)), [catalog.places])
  const byId = useMemo(() => new Map(places.map(p => [p.id, p])), [places])
  const storeKey = 'xzm.route-parcel-pdfs.v1:' + account + ':' + hub.id
  const read = <T,>(k: string, d: T): T => { try { const v = JSON.parse(localStorage.getItem(k) ?? 'null'); return v ?? d } catch { return d } }
  const [files, setFiles] = useState<Stored[]>(() => read(storeKey, [] as Stored[]))
  const local = useMemo(() => read<AliasBook>('xzm.route-aliases.v1:' + hub.id, {}), [hub.id])  // eslint-disable-line react-hooks/exhaustive-deps
  const [shared, setShared] = useState<CentralAlias[] | null>(null)
  useEffect(() => { void central.aliases(hub.id).then(setShared).catch(() => setShared(null)) }, [hub.id])
  const [jobs, setJobs] = useState<Job[]>([])
  const [period, setPeriod] = useState<7 | 30 | 90>(30)
  const [sheet, setSheet] = useState<string | null>(null)
  const editable = c.canEdit(hub.id)
  const today = todayDhaka()

  const stats = useMemo(() => areaStats(dayAreas(files), today), [files, today])
  const known = stats.filter(s => s.area)
  const unknown = stats.find(s => !s.area)
  const key = PERIOD[period]
  const total = stats.reduce((s, a) => s + a[key], 0)
  const pressure = oldPressure(files, today)
  const hubRoutes = c.routes.filter(r => r.hub_id === hub.id)
  const placeAt = (lat: number | null, lng: number | null) => places.find(p => p.lat === lat && p.lng === lng)?.id ?? null
  const loads = routeLoads(hubRoutes.map(r => ({ id: r.id, road_minutes: r.road_minutes, stops: r.stops.map(s => ({ place_id: placeAt(s.lat, s.lng) })) })), stats)
  const capacity: number | null = null   // verified per-rider capacity arrives with Release 02; until then no rider count is shown

  async function pick(list: File[]) {
    if (!list.length || !editable) return
    const fresh: Job[] = list.map(file => ({ key: crypto.randomUUID(), file, state: 'reading', pct: 0 }))
    setJobs(j => [...fresh, ...j])
    for (const job of fresh) await run(job)
  }
  function patch(k: string, p: Partial<Job>) { setJobs(j => j.map(x => x.key === k ? { ...x, ...p } : x)) }
  async function run(job: Job) {
    const rows: PdfAreaRow[] = []
    patch(job.key, { state: 'reading', pct: 0.1, error: undefined })
    try {
      let pdf: ParsedPdf
      try { pdf = await (await import('../../lib/planPdf')).readPlanPdf(job.file, rows) }
      catch (e) {
        if (!/no readable text/i.test(String((e as Error)?.message))) throw e
        patch(job.key, { state: 'ocr', pct: 0 })   // a scanned PDF: read it with OCR
        pdf = await (await import('../../lib/planPdfOcr')).readScannedPdf(job.file, rows, p => patch(job.key, { pct: p }))
      }
      if (pdf.kind === 'dispatch') throw new Error(L('এটা Dispatch শিট — রাইডার/ডেলিভারি লিস্ট দিন', 'This is a dispatch sheet — upload a delivery list'))
      const match = withAliases(routePdfAreaMatcher(places), mergeAliases(local, shared))
      const day = pdf.doc_date ?? today
      const duplicate = files.some(f => f.print === pdfFingerprint({ ...pdf, doc_date: day }))
      patch(job.key, { state: 'ready', pct: 1, pdf: { ...pdf, doc_date: day }, rows: classifyRows(rows, match), duplicate })
    } catch (e) { patch(job.key, { state: 'error', error: e instanceof Error ? e.message : String(e) }) }
  }
  function keep(job: Job) {
    if (!job.pdf || !job.rows || job.duplicate) return
    const check = reconcile(job.pdf)
    const entry: Stored = { id: crypto.randomUUID(), name: job.file.name, day: job.pdf.doc_date ?? today, rider: '', warning: !check.ok || job.pdf.warnings.includes('rows'),
      print: pdfFingerprint(job.pdf), check, rows: job.rows.map(r => r.area ? { id: r.id, area: r.area } : { id: r.id, area: null, hint: r.hint }) as ImportFile['rows'] }
    const next = [...files, entry]
    try { localStorage.setItem(storeKey, JSON.stringify(next)); setFiles(next); patch(job.key, { state: 'saved' }) }
    catch { patch(job.key, { state: 'error', error: L('এই ব্রাউজারে সেভ করা যায়নি', 'Could not save in this browser') }) }
  }

  const circles: MapCircle[] = known.flatMap(s => { const p = byId.get(s.area); return p && p.lat !== null && p.lng !== null && s[key] > 0
    ? [{ id: s.area, lat: p.lat, lng: p.lng, m: 150 + 120 * s.heat, color: HEAT[s.heat] }] : [] })
  const pins: MapPin[] = known.flatMap(s => { const p = byId.get(s.area); return p && p.lat !== null && p.lng !== null && s[key] > 0
    ? [{ id: s.area, lat: p.lat, lng: p.lng, label: `${placeName(p, lang)} · ${n(s[key])}`, small: true, color: HEAT[s.heat] }] : [] })
  const open = sheet ? stats.find(s => s.area === sheet) ?? null : null

  return <div className="ri">
    <section className="ri-up">
      <label className={`ri-drop${editable ? '' : ' off'}`}>
        <Icon name="upload" size={22} />
        <b>{L('PDF আপলোড', 'Upload PDFs')}</b>
        <small>{L('একসঙ্গে অনেকগুলো · স্ক্যান করা হলে OCR', 'Several at once · OCR for scans')}</small>
        <input type="file" accept=".pdf,application/pdf" multiple disabled={!editable || !catalog.data}
          onChange={e => { const l = Array.from(e.target.files ?? []); e.target.value = ''; void pick(l) }} />
      </label>
      {!editable && <p className="ri-note">{L('এই হাবে আপলোডের অনুমতি নেই — শুধু দেখা যাবে', 'You can view this hub, not upload')}</p>}
      {jobs.map(j => <div key={j.key} className={`ri-job s-${j.state}`}>
        <div className="ri-job-h"><b>{j.file.name}</b><span>{j.state === 'reading' ? L('পড়া হচ্ছে', 'Reading') : j.state === 'ocr' ? `OCR ${n(Math.round(j.pct * 100))}%`
          : j.state === 'ready' ? L('প্রিভিউ', 'Preview') : j.state === 'saved' ? L('সেভ হয়েছে', 'Saved') : L('সমস্যা', 'Problem')}</span></div>
        {(j.state === 'reading' || j.state === 'ocr') && <div className="ri-bar"><span style={{ width: `${Math.max(8, j.pct * 100)}%` }} /></div>}
        {j.state === 'error' && <p className="ri-err">{j.error} <button type="button" className="sm secondary" onClick={() => void run(j)}>{L('আবার চেষ্টা', 'Retry')}</button></p>}
        {j.state === 'ready' && j.pdf && j.rows && <Preview j={j} onKeep={() => keep(j)} />}
      </div>)}
    </section>

    <div className="ri-tabs" role="tablist">{([7, 30, 90] as const).map(p =>
      <button key={p} type="button" role="tab" aria-selected={period === p} className={period === p ? 'on' : ''} onClick={() => setPeriod(p)}>{L(`${n(p)} দিন`, `${p} days`)}</button>)}</div>
    <div className="ri-stats">
      <Stat v={n(total)} l={L('পার্সেল', 'Parcels')} />
      <Stat v={n(known.filter(s => s[key] > 0).length)} l={L('এলাকা', 'Areas')} />
      <Stat v={n(unknown?.[key] ?? 0)} l={L('অজানা ঠিকানা', 'Unknown')} tone={unknown?.[key] ? 'o' : undefined} onClick={() => c.go('pdfs')} />
      <Stat v={pressure === null ? '—' : `${n(pressure)}%`} l={L('পুরোনো পার্সেলের চাপ', 'Old parcel pressure')} tone={pressure !== null && pressure > 30 ? 'r' : undefined} />
    </div>

    {catalog.loading ? <div className="ri-sk" /> : catalog.error ? <p className="ri-err">{L('এলাকার তালিকা আসেনি', 'Area list did not load')} <button type="button" className="sm secondary" onClick={() => void catalog.reload()}>{L('আবার চেষ্টা', 'Retry')}</button></p>
      : circles.length ? <OsmMap pins={pins} circles={circles} height={260} onSelect={setSheet} /> : <p className="ri-empty">{L('মানচিত্রে দেখানোর মতো তথ্য এখনো নেই — PDF আপলোড করুন', 'Nothing to map yet — upload a PDF')}</p>}

    <h3 className="ri-h">{L('এলাকা অনুযায়ী পার্সেল', 'Parcels by area')}</h3>
    <div className="ri-list">{known.filter(s => s[key] > 0).slice(0, 40).map(s => { const p = byId.get(s.area)
      return <button key={s.area} type="button" className="ri-area" onClick={() => setSheet(s.area)}>
        <i style={{ background: HEAT[s.heat] }} /><b>{p ? placeName(p, lang) : '—'}</b>
        <span>{n(s[key])}{s.trend === 'up' ? ' ↑' : s.trend === 'down' ? ' ↓' : ''}</span></button> })}</div>

    <h3 className="ri-h">{L('রুট প্রোফাইল', 'Route profile')}</h3>
    <div className="ri-list">{loads.map(r => { const route = hubRoutes.find(x => x.id === r.route)!
      return <div key={r.route} className="ri-route"><b>{route.name}</b>
        <span>{L('এলাকা', 'Areas')} {n(r.areas)} · {L('৭ দিনে', '7 days')} {n(r.d7)} · {L('স্টপপ্রতি দিনে', 'Per stop/day')} {r.parcelsPerStop === null ? '—' : n(r.parcelsPerStop)}</span>
        <span>{L('আগামীকাল (পূর্বাভাস)', 'Tomorrow (forecast)')} {r.forecast === null ? L('তথ্য কম', 'too little data') : n(r.forecast)}
          {' · '}{L('সময়', 'Time')} {r.minutes === null ? '—' : `${n(r.minutes)} ${L('মিনিট', 'min')}`}
          {' · '}{L('রাইডার', 'Riders')} {ridersNeeded(r.forecast, capacity) ?? '—'}</span></div> })}
      {!loads.length && <p className="ri-empty">{L('এই হাবে এখনো কোনো রুট নেই', 'No routes at this hub yet')}</p>}</div>

    {open && <AreaSheet s={open} place={byId.get(open.area)} routes={hubRoutes.filter(r => r.stops.some(st => placeAt(st.lat, st.lng) === open.area)).map(r => r.name)} onClose={() => setSheet(null)} />}
  </div>
}

function Preview({ j, onKeep }: { j: Job; onKeep: () => void }) {
  const { L, n } = usePrefs()
  const r = reconcile(j.pdf!)
  const unknown = j.rows!.filter(x => !x.area).length
  return <div className="ri-prev">
    <span>{L('তারিখ', 'Date')} {j.pdf!.doc_date} · {L('পার্সেল', 'Parcels')} {n(r.unique)}{r.declared !== null ? ` / ${n(r.declared)}` : ''}</span>
    {r.declaredNew !== null && <span>{L('নতুন', 'New')} {n(r.declaredNew)} · {L('পুরোনো', 'Old')} {n(r.declaredOld ?? 0)}</span>}
    <span>{L('এলাকা মিলেছে', 'Matched')} {n(j.rows!.length - unknown)} · {L('যাচাই বাকি', 'To review')} {n(unknown)}</span>
    {!r.ok && <span className="ri-warn">{L('PDF-এর মোটের সঙ্গে মিলছে না', 'Does not match the PDF total')}</span>}
    {j.pdf!.warnings.includes('ocr') && <span className="ri-warn">{L('OCR দিয়ে পড়া — সংখ্যাগুলো মিলিয়ে নিন', 'Read by OCR — check the numbers')}</span>}
    {j.duplicate ? <span className="ri-warn">{L('এই PDF আগেই আপলোড হয়েছে', 'Already uploaded')}</span>
      : <button type="button" onClick={onKeep}><Icon name="check" size={16} />{L('সেভ করুন', 'Save')}</button>}
  </div>
}

function Stat({ v, l, tone, onClick }: { v: string; l: string; tone?: 'o' | 'r'; onClick?: () => void }) {
  const body = <><b>{v}</b><small>{l}</small></>
  return onClick ? <button type="button" className={`ri-stat${tone ? ' t-' + tone : ''}`} onClick={onClick}>{body}</button>
    : <div className={`ri-stat${tone ? ' t-' + tone : ''}`}>{body}</div>
}

function AreaSheet({ s, place, routes, onClose }: { s: AreaStat; place?: Place; routes: string[]; onClose: () => void }) {
  const { L, n, lang } = usePrefs()
  return <div className="ri-sheet-bg" onClick={onClose}>
    <div className="ri-sheet" role="dialog" aria-label={place ? placeName(place, lang) : ''} onClick={e => e.stopPropagation()}>
      <div className="ri-grip" />
      <h3>{place ? placeName(place, lang) : '—'}</h3>
      <div className="ri-stats">
        <Stat v={n(s.d7)} l={L('৭ দিন', '7 days')} /><Stat v={n(s.d30)} l={L('৩০ দিন', '30 days')} /><Stat v={n(s.d90)} l={L('৯০ দিন', '90 days')} />
        <Stat v={s.forecast === null ? '—' : n(s.forecast)} l={L('আগামীকাল', 'Tomorrow')} />
      </div>
      <p>{L('যে কয়দিন পার্সেল এসেছে', 'Days with parcels')}: {n(s.days)} · {L('গতি', 'Trend')}: {s.trend === 'up' ? L('বাড়ছে', 'rising') : s.trend === 'down' ? L('কমছে', 'falling') : s.trend === 'flat' ? L('স্থির', 'steady') : '—'}</p>
      <p>{L('রুট', 'Routes')}: {routes.length ? routes.join(', ') : L('কোনো রুটে নেই', 'on no route')}</p>
      <button type="button" className="secondary" onClick={onClose}>{L('বন্ধ', 'Close')}</button>
    </div>
  </div>
}
