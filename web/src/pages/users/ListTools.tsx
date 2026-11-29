import { useEffect, useMemo, useState } from 'react'
import { AppShell } from '../../components/AppShell'
import { useAuth } from '../../auth/AuthProvider'
import { usePrefs } from '../../lib/prefs'
import { roles as rolesApi } from '../../lib/roles'
import { EMPTY_CONFIG, TOOLS, TOOL_LABEL, TOOL_PAGES, listTools, type Off, type Tool, type ToolConfig } from '../../lib/listTools'
import { useLoad, useToast } from '../accounts/ui'

/**
 * সেটিংস → তালিকার টুল. One page for the three switches of every list (table / card / list view, select all, print, Excel, PDF):
 *   1. the master switch (the whole system), 2. one tick per role, 3. one tick per role on a chosen page.
 * Only what is switched OFF is saved, so a new page or role starts with everything on. The database applies the same rule
 * again before every print / Excel / PDF, so hiding a button is not the only guard. A page can only take away from what its role has.
 */
const CSS = `.lt{display:grid;grid-template-columns:minmax(0,1fr);gap:14px}
.lt-card{background:var(--surface,#fff);border:1px solid var(--border,#dbe3f0);border-radius:14px;padding:14px 16px}
.lt-card h2{margin:0 0 2px;font-size:1.05rem}.lt-card .sub{margin:0 0 12px;color:var(--muted,#64748b);font-size:.88rem}
.lt-sw{position:relative;display:inline-block;width:42px;height:24px;flex:none}
.lt-sw input{opacity:0;position:absolute;inset:0;width:100%;height:100%;margin:0;cursor:pointer;z-index:1}
.lt-sw i{position:absolute;inset:0;background:#cbd5e1;border-radius:99px;transition:background .15s}
.lt-sw i:after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:transform .15s;box-shadow:0 1px 2px #0003}
.lt-sw input:checked+i{background:var(--primary)}.lt-sw input:checked+i:after{transform:translateX(18px)}
.lt-sw input:focus-visible+i{outline:2px solid var(--primary);outline-offset:2px}
.lt-sw input:disabled{cursor:not-allowed}.lt-sw input:disabled+i{opacity:.45}
.lt-master{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px}
.lt-row{display:flex;align-items:center;justify-content:space-between;gap:10px;border:1px solid var(--border,#dbe3f0);border-radius:10px;padding:9px 12px;font-weight:600}
.lt-wrap{overflow-x:auto;border:1px solid var(--border,#dbe3f0);border-radius:10px}
.lt-mx{border-collapse:collapse;width:100%;min-width:600px}
.lt-mx th,.lt-mx td{padding:8px 10px;text-align:center;border-bottom:1px solid var(--border,#dbe3f0);white-space:nowrap}
.lt-mx th{background:var(--primary-50,#eaf1ff);font-size:.82rem}
.lt-mx th:first-child,.lt-mx td:first-child{text-align:left;position:sticky;left:0;background:var(--surface,#fff);font-weight:600;z-index:1}
.lt-mx th:first-child{background:var(--primary-50,#eaf1ff)}
.lt-mx tr:last-child td{border-bottom:0}
.lt-mx td.lt-lock{opacity:.45}
.lt-bar{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;margin-bottom:10px}
.lt-save{position:sticky;bottom:0;z-index:5;display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;background:var(--surface,#fff);border:1px solid var(--primary);border-radius:12px;padding:10px 14px;box-shadow:0 -2px 12px #0002}
@media(max-width:960px){.lt-save{bottom:calc(92px + env(safe-area-inset-bottom))}.lt-save>span:first-child{padding-left:44px}}`

const Sw = ({ on, set, label, off }: { on: boolean; set: (v: boolean) => void; label: string; off?: boolean }) =>
  <label className="lt-sw"><input type="checkbox" checked={on} disabled={off} aria-label={label} onChange={e => set(e.target.checked)} /><i /></label>

/** Switch one tool off (false) or back on (true) inside a list of switched-off tools, dropping empty entries. */
const flip = (o: Off | undefined, t: Tool, on: boolean): Off => {
  const next: Off = { ...(o ?? {}) }
  if (on) delete next[t]; else next[t] = false
  return next
}

export function ListTools() {
  const { can } = useAuth()
  const { L, lang } = usePrefs()
  const { toast, node } = useToast()
  const allowed = can('system.settings.configure')
  const loaded = useLoad(async () => allowed ? { cfg: await listTools.config(), roles: await rolesApi.list() } : null, [allowed])
  const [cfg, setCfg] = useState<ToolConfig>(EMPTY_CONFIG)
  const [saved, setSaved] = useState<ToolConfig>(EMPTY_CONFIG)
  const [page, setPage] = useState(TOOL_PAGES[0].id)
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  useEffect(() => { if (loaded.data) { setCfg(loaded.data.cfg); setSaved(loaded.data.cfg) } }, [loaded.data])
  const roleList = useMemo(() => (loaded.data?.roles ?? []).filter(r => !r.is_super && !r.archived_at && r.status === 'active'), [loaded.data])
  const dirty = JSON.stringify(cfg) !== JSON.stringify(saved)
  const lbl = (t: Tool) => L(TOOL_LABEL[t][0], TOOL_LABEL[t][1])
  const rname = (r: { name: string; name_bn: string | null }) => (lang === 'bn' && r.name_bn) || r.name

  const setMaster = (t: Tool, on: boolean) => setCfg(c => ({ ...c, master: flip(c.master, t, on) }))
  const setRole = (code: string, t: Tool, on: boolean) => setCfg(c => {
    const o = flip(c.roles[code], t, on); const roles = { ...c.roles, [code]: o }
    if (!Object.keys(o).length) delete roles[code]
    return { ...c, roles }
  })
  const setPageTool = (code: string, t: Tool, on: boolean) => setCfg(c => {
    const per = { ...(c.pages[page] ?? {}) }; const o = flip(per[code], t, on)
    if (Object.keys(o).length) per[code] = o; else delete per[code]
    const pages = { ...c.pages }
    if (Object.keys(per).length) pages[page] = per; else delete pages[page]
    return { ...c, pages }
  })
  async function save() {
    setErr(''); setBusy(true)
    try { await listTools.save(cfg); setSaved(cfg); toast(L('সেভ হয়েছে — সবাই পরের বার পেজ খুললে নতুন নিয়ম পাবেন', 'Saved — everyone gets the new rules the next time they open the page')) }
    catch (e) { setErr((e as { message?: string })?.message ?? L('সেভ করা যায়নি', 'Could not save')) }
    finally { setBusy(false) }
  }

  return <AppShell title={L('তালিকার টুল', 'List tools')} subtitle={L('টেবিল / কার্ড / তালিকা, সব সিলেক্ট, প্রিন্ট, Excel ও PDF — কে কোথায় পাবেন', 'Table / card / list, select all, print, Excel and PDF — who gets what, where')}>
    <style>{CSS}</style>{node}
    {!allowed ? <p className="muted">{L('এই পেজ শুধু সিস্টেম অ্যাডমিনের জন্য।', 'This page is for the system admin only.')}</p>
      : loaded.error ? <p className="da-error">{L('লোড করা যায়নি।', 'Could not load.')}</p>
      : !loaded.data ? <p className="muted">{L('লোড হচ্ছে…', 'Loading…')}</p>
      : <div className="lt">
        <section className="lt-card">
          <h2>{L('১. মাস্টার সুইচ — পুরো সিস্টেম', '1. Master switch — the whole system')}</h2>
          <p className="sub">{L('এখানে বন্ধ করলে কেউ পাবেন না (সিস্টেম অ্যাডমিন বাদে)।', 'Off here means nobody gets it (except the system admin).')}</p>
          <div className="lt-master">{TOOLS.map(t => <div key={t} className="lt-row">{lbl(t)}<Sw on={cfg.master[t] !== false} set={v => setMaster(t, v)} label={lbl(t)} /></div>)}</div>
        </section>

        <section className="lt-card">
          <h2>{L('২. রোল অনুযায়ী', '2. By role')}</h2>
          <p className="sub">{L('ধূসর ঘর = মাস্টার সুইচে বন্ধ। যাঁর একাধিক রোল, একটি রোলে চালু থাকলেই পাবেন।', 'Grey = off in the master switch. Someone with several roles gets a tool if any one role has it.')}</p>
          <div className="lt-wrap"><table className="lt-mx"><thead><tr><th>{L('রোল', 'Role')}</th>{TOOLS.map(t => <th key={t}>{lbl(t)}</th>)}</tr></thead>
            <tbody>{roleList.map(r => <tr key={r.id}><td>{rname(r)}</td>{TOOLS.map(t => {
              const master = cfg.master[t] !== false
              return <td key={t} className={master ? '' : 'lt-lock'}><Sw on={cfg.roles[r.code]?.[t] !== false} set={v => setRole(r.code, t, v)} label={`${rname(r)} — ${lbl(t)}`} off={!master} /></td> })}</tr>)}</tbody></table></div>
        </section>

        <section className="lt-card">
          <h2>{L('৩. পেজ অনুযায়ী', '3. By page')}</h2>
          <p className="sub">{L('কোনো পেজে আলাদা করে কিছু বন্ধ করতে। পেজ শুধু রোলের অনুমতি কমাতে পারে, বাড়াতে পারে না।', 'To switch something off on one page. A page can only take away from what the role has.')}</p>
          <div className="lt-bar"><label>{L('পেজ', 'Page')}{' '}<select value={page} onChange={e => setPage(e.target.value)}>
            {TOOL_PAGES.map(p => <option key={p.id} value={p.id}>{L(p.bn, p.en)}</option>)}</select></label>
            {cfg.pages[page] && <button type="button" className="secondary sm" onClick={() => setCfg(c => { const pages = { ...c.pages }; delete pages[page]; return { ...c, pages } })}>{L('এই পেজের পরিবর্তন মুছুন', 'Clear this page')}</button>}</div>
          <div className="lt-wrap"><table className="lt-mx"><thead><tr><th>{L('রোল', 'Role')}</th>{TOOLS.map(t => <th key={t}>{lbl(t)}</th>)}</tr></thead>
            <tbody>{roleList.map(r => <tr key={r.id}><td>{rname(r)}</td>{TOOLS.map(t => {
              const base = cfg.master[t] !== false && cfg.roles[r.code]?.[t] !== false
              return <td key={t} className={base ? '' : 'lt-lock'}><Sw on={base && cfg.pages[page]?.[r.code]?.[t] !== false} set={v => setPageTool(r.code, t, v)} label={`${rname(r)} — ${lbl(t)}`} off={!base} /></td> })}</tr>)}</tbody></table></div>
        </section>

        {err && <p className="da-error" role="alert">{err}</p>}
        {dirty && <div className="lt-save" role="region" aria-label={L('সেভ করা হয়নি', 'Unsaved changes')}>
          <span>{L('সেভ করা হয়নি এমন পরিবর্তন আছে', 'You have unsaved changes')}</span>
          <span><button type="button" className="secondary" disabled={busy} onClick={() => setCfg(saved)}>{L('ফেরান', 'Undo')}</button>{' '}
            <button type="button" disabled={busy} onClick={() => void save()}>{busy ? L('সেভ হচ্ছে…', 'Saving…') : L('সেভ করুন', 'Save')}</button></span>
        </div>}
      </div>}
  </AppShell>
}
