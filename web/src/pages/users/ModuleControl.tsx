import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { askConfirm } from '../../components/ask'
import { AppShell } from '../../components/AppShell'
import { RELEASE_STAGES, routeModules, type ModuleRelease, type ReleasePlatform } from '../../lib/moduleRelease'
import { releaseSnapshot, useRelease } from '../../lib/releaseAccess'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthProvider'
import './module-control.css'

type Choice = { id: string; name: string; code?: string }
type Evidence = { pr: number; commit_sha: string; test_run: number; test_result: string; deployment: string }
type Entry = { id: string; parent: string | null; revision: number; config: ModuleRelease; evidence: Evidence | null; verified: boolean }
type Catalog = { modules: Entry[]; roles: Choice[]; hubs: Choice[] }
type Audit = { id: number; actor: string; created_at: string; before_config: ModuleRelease; after_config: ModuleRelease; rollback_of: number | null }
type Recent = { id: number; module: string; created_at: string; actor: string; actor_name: string; before_stage: string; after_stage: string; enabled: boolean; rollback_of: number | null }
type Limited = { id: string; web_only: boolean; android_only: boolean; roles: boolean; hubs: boolean; users: boolean }
type Health = { modules: number; stages: Record<string, number>; off: string[]; limited: Limited[]; recent: Recent[]; guard_gaps: string[]; demo_hub: boolean; checked_at: string }
type Filter = 'all' | 'off' | 'limited'

const repo = 'https://github.com/mizanurnatoresfc-bit/xzm-team'
const stageLabels: Record<ModuleRelease['stage'], string> = {
  planning: 'পরিকল্পনা · Planning', development: 'ডেভেলপমেন্ট · Development',
  testing: 'পরীক্ষা · Testing', ready: 'রিলিজ-রেডি · Release Ready',
  published: 'প্রকাশিত · Published', maintenance: 'রক্ষণাবেক্ষণ · Maintenance',
  disabled: 'বন্ধ · Disabled',
}
// What the server (private.release_rule) actually does for each stage. Only Published opens a module for everyone;
// Testing and Release Ready open it only on a DEMO hub when DEMO Hub testing is on. Nobody bypasses this, Super Admin included.
const stageHelp: Record<ModuleRelease['stage'], string> = {
  planning: 'সবার জন্য বন্ধ। Closed for everyone; page, API and RPC refuse.',
  development: 'সবার জন্য বন্ধ (সুপার অ্যাডমিনও)। Closed for everyone, Super Admin included; use Testing + DEMO Hub to try it.',
  testing: 'শুধু DEMO হাবে, “DEMO Hub testing” চালু থাকলে। Open only on the DEMO hub when DEMO Hub testing is on, for the allowed roles.',
  ready: 'যাচাই করা CI প্রমাণ লাগবে; খোলা থাকে শুধু DEMO হাবে। Needs verified CI evidence; still DEMO hub only.',
  published: 'যাদের রোল-পারমিশন আছে তাদের জন্য চালু। Open to every allowed role, hub and platform below.',
  maintenance: 'সাময়িক বন্ধ; ব্যবহারকারী “মডিউল চালু নেই” দেখেন। Temporarily closed; users see “module not available”.',
  disabled: 'সম্পূর্ণ বন্ধ; Direct URL, API ও RPC 42501 দেয়। Fully blocked; direct URL, API and RPC refuse with 42501.',
}
const isOn = (config: ModuleRelease) => config.enabled && config.stage === 'published'

function errorText(error: unknown) {
  return error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error)
}

export default function ModuleControl() {
  const { viewAs, setViewAs } = useAuth()
  const release = useRelease()
  const [catalog, setCatalog] = useState<Catalog>()
  const [health, setHealth] = useState<Health>()
  const [selected, setSelected] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [error, setError] = useState('')
  const [quickError, setQuickError] = useState('')
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let active = true
    void supabase.rpc('module_release_admin').then(({ data, error: failure }) => {
      if (!active) return
      if (failure) setError(failure.message)
      else {
        setError('')
        setCatalog(data as Catalog)
        setSelected(value => value || (data as Catalog).modules[0]?.id || '')
      }
    })
    // System Health is optional: an older database without the RPC still shows the controls.
    void supabase.rpc('module_release_health').then(({ data, error: failure }) => {
      if (active && !failure && data && typeof data === 'object' && !Array.isArray(data)) setHealth(data as Health)
    })
    return () => { active = false }
  }, [reload])
  const limited = useMemo(() => new Map(health?.limited?.map(item => [item.id, item]) ?? []), [health])
  const entry = catalog?.modules.find(module => module.id === selected)
  const needle = query.trim().toLowerCase()
  const matches = catalog?.modules.filter(module => (module.id.includes(needle)
      || Object.entries(routeModules).some(([path, id]) => id === module.id && path.includes(needle)))
    && (filter === 'all' || (filter === 'off' ? !isOn(module.config) : limited.has(module.id) || module.config.platforms.length < 2)))

  async function quickToggle(module: Entry) {
    setQuickError('')
    const turnOff = isOn(module.config)
    if (turnOff && !await askConfirm(`“${module.id}” এখনই বন্ধ করবেন? পাতা, API ও RPC সবার জন্য বন্ধ হবে।`, { ok: 'বন্ধ করুন · Turn off' })) return
    const next = turnOff ? { ...module.config, stage: 'disabled' as const, enabled: false } : { ...module.config, stage: 'published' as const, enabled: true }
    const { error: failure } = await supabase.rpc('module_release_save', { p_module: module.id, p_revision: module.revision, p_config: next, p_rollback: null })
    if (failure) setQuickError(module.id + ': ' + failure.message)
    release.refresh()
    setReload(value => value + 1)
  }

  return <AppShell title="সিস্টেম নিয়ন্ত্রণ কেন্দ্র" subtitle="System Control Center">
    {error && <p role="alert" className="da-error">{error} <button onClick={() => setReload(n => n + 1)}>আবার চেষ্টা করুন</button></p>}
    {viewAs && <button onClick={() => setViewAs(null)}>সুপার অ্যাডমিনে ফিরুন</button>}
    {!catalog && !error && <p role="status">লোড হচ্ছে…</p>}
    {health && <HealthCard health={health} onPick={id => { setSelected(id); setFilter('all'); setQuery('') }} />}
    {catalog && <section className="panel scc-list">
      <h2>মডিউল · Modules</h2>
      <label className="scc-search">মডিউল খুঁজুন · Search <input type="search" value={query} placeholder="data-entry, /app/routes…"
        onChange={event => setQuery(event.target.value)} /></label>
      <div className="scc-chips" role="group" aria-label="Filter">
        {([['all', 'সব · All'], ['off', 'বন্ধ · Off'], ['limited', 'সীমিত · Limited']] as const).map(([key, label]) =>
          <button key={key} type="button" aria-pressed={filter === key} className={filter === key ? 'on' : ''} onClick={() => setFilter(key)}>{label}</button>)}
      </div>
      {quickError && <p role="alert" className="da-error">{quickError}</p>}
      <label className="scc-select">মডিউল <select value={selected} onChange={event => setSelected(event.target.value)}>
        {entry && !matches?.includes(entry) && <option value={entry.id}>{entry.id}</option>}
        {matches?.map(module => <option key={module.id} value={module.id}>{module.id}</option>)}
      </select></label>
      <ul className="scc-cards">
        {matches?.slice(0, 60).map(module => {
          const on = isOn(module.config)
          const scope = limited.get(module.id)
          return <li key={module.id} className={module.id === selected ? 'sel' : ''}>
            <button type="button" className="scc-card-main" onClick={() => setSelected(module.id)} aria-current={module.id === selected}>
              <b>{module.id}</b>
              <span className={'scc-stage scc-' + module.config.stage}>{stageLabels[module.config.stage]}{!module.config.enabled && ' · OFF'}</span>
              {(scope || module.config.platforms.length < 2) && <span className="scc-scope">
                {module.config.platforms.length === 1 && (module.config.platforms[0] === 'web' ? 'Web only' : 'Android only')}
                {scope?.roles && ' · roles'}{scope?.hubs && ' · hubs'}{scope?.users && ' · users'}
              </span>}
            </button>
            <label className="scc-switch" title={on ? 'Turn off' : 'Turn on'}>
              <input type="checkbox" role="switch" checked={on} aria-label={`${module.id} ${on ? 'ON' : 'OFF'}`} onChange={() => void quickToggle(module)} />
              <span>{on ? 'ON' : 'OFF'}</span>
            </label>
          </li>
        })}
      </ul>
      {(matches?.length ?? 0) > 60 && <p className="hint">আরও {(matches?.length ?? 0) - 60}টি — খুঁজে নিন · Refine the search to see more.</p>}
      <p className="scc-links"><Link to="/app/menu">Menu Editor</Link> · <Link to="/app/menu-roles">Role permissions</Link> · <Link to="/app/role-dashboards">Role dashboard</Link></p>
    </section>}
    {entry && catalog && <ModuleSettings key={entry.id + ':' + entry.revision} entry={entry} catalog={catalog}
      names={new Map(health?.recent?.map(item => [item.actor, item.actor_name]) ?? [])}
      onSaved={() => setReload(value => value + 1)} />}
  </AppShell>
}

function HealthCard({ health, onPick }: { health: Health; onPick: (id: string) => void }) {
  const gaps = health.guard_gaps ?? []
  return <section className="panel scc-health" aria-label="System Health">
    <h2>সিস্টেম হেলথ · System Health</h2>
    <div className="scc-stats">
      <div><b>{health.modules}</b><span>মোট মডিউল · Modules</span></div>
      <div><b>{health.stages?.published ?? 0}</b><span>প্রকাশিত · Published</span></div>
      <div className={health.off?.length ? 'warn' : ''}><b>{health.off?.length ?? 0}</b><span>বন্ধ/অপ্রকাশিত · Off</span></div>
      <div><b>{health.limited?.length ?? 0}</b><span>সীমিত · Limited</span></div>
    </div>
    {gaps.length
      ? <p role="alert" className="da-error">⚠ {gaps.length}টি API-তে রিলিজ গার্ড নেই · RPCs without release guard: {gaps.join(', ')}</p>
      : <p className="scc-ok">✓ সব API-তে রিলিজ গার্ড আছে · Every guarded API still checks release policy</p>}
    {!health.demo_hub && <p className="da-warn">DEMO হাব নেই — Testing স্টেজ কাজ করবে না · No active DEMO hub; the Testing stage opens nothing.</p>}
    {!!health.off?.length && <details><summary>বন্ধ মডিউল · Off modules ({health.off.length})</summary>
      <p className="scc-taglist">{health.off.map(id => <button key={id} type="button" onClick={() => onPick(id)}>{id}</button>)}</p></details>}
    <details><summary>সাম্প্রতিক পরিবর্তন · Recent changes ({health.recent?.length ?? 0})</summary>
      <ul className="scc-audit">{health.recent?.map(item => <li key={item.id}>
        <button type="button" className="link" onClick={() => onPick(item.module)}>{item.module}</button>
        {' · '}{item.before_stage} → {item.after_stage}{item.enabled === false && ' (OFF)'}{item.rollback_of && ' · rollback'}
        <br /><small>{item.actor_name} · <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time></small>
      </li>)}</ul>
    </details>
  </section>
}

function ModuleSettings({ entry, catalog, names, onSaved }: { entry: Entry; catalog: Catalog; names: Map<string, string>; onSaved: () => void }) {
  const release = useRelease()
  const [config, setConfig] = useState<ModuleRelease>(() => entry.config.stage === 'ready' && !entry.verified
    ? { ...entry.config, stage: 'testing' }
    : entry.config)
  const [history, setHistory] = useState<Audit[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [role, setRole] = useState('')
  const [hub, setHub] = useState('')
  const [platform, setPlatform] = useState<ReleasePlatform>('web')
  const [preview, setPreview] = useState<string>()
  const [user, setUser] = useState('')
  const paths = Object.entries(routeModules).filter(([, id]) => id === entry.id).map(([path]) => path)
  const children = catalog.modules.filter(module => module.parent === entry.id).length

  useEffect(() => {
    let active = true
    void supabase.rpc('module_release_history', { p_module: entry.id }).then(({ data, error: failure }) => {
      if (!active) return
      if (failure) setError(failure.message)
      else setHistory(data as Audit[])
    })
    return () => { active = false }
  }, [entry.id])

  async function save(next: ModuleRelease, rollback?: number) {
    setBusy(true)
    setError('')
    setPreview(undefined)
    try {
      const { error: failure } = await supabase.rpc('module_release_save', {
        p_module: entry.id, p_revision: entry.revision, p_config: next, p_rollback: rollback ?? null,
      })
      if (failure) throw failure
      release.refresh()
      onSaved()
    } catch (failure) {
      setError(errorText(failure))
      setBusy(false)
    }
  }

  async function previewSaved() {
    setPreview(undefined)
    setError('')
    try {
      const snapshot = await releaseSnapshot(platform, hub || null, role || null)
      setPreview(snapshot[entry.id]?.allowed ? 'Release policy allows access' : 'Release policy blocks access')
    } catch (failure) { setError(errorText(failure)) }
  }

  const evidence = entry.evidence
  const platformChoice = config.platforms.length === 2 ? 'both' : config.platforms[0] ?? 'none'
  return <>
    <section className="panel scc-settings">
      <h2>{entry.id}</h2>
      <p className="scc-paths">{paths.join(' · ') || 'Function / API'}</p>
      {entry.parent && <p>Dependency · নির্ভরশীল: <b>{entry.parent}</b> — বন্ধ থাকলে এটিও বন্ধ · closed when the parent is closed</p>}
      {children > 0 && <p className="hint">{children}টি সাব-মডিউল এটির উপর নির্ভরশীল · {children} sub-modules follow this one.</p>}
      <p>Saved status · {entry.config.stage === 'ready' && !entry.verified ? 'Verification required' : stageLabels[entry.config.stage]}</p>
      {evidence ? <p>
        <a href={repo + '/pull/' + evidence.pr}>PR #{evidence.pr}</a> · <a href={repo + '/commit/' + evidence.commit_sha}>{evidence.commit_sha.slice(0, 8)}</a>
        {' · '}<a href={repo + '/actions/runs/' + evidence.test_run}>Tests {evidence.test_result}</a> · Deployment {evidence.deployment}
      </p> : <p className="hint">Verification evidence pending</p>}
      {error && <p role="alert" className="da-error">{error}</p>}
      <form onSubmit={event => { event.preventDefault(); void save(config) }}>
        <fieldset disabled={busy}>
          <label className="scc-field">Status · অবস্থা <select value={config.stage} onChange={event => setConfig({ ...config, stage: event.target.value as ModuleRelease['stage'] })}>
            {RELEASE_STAGES.map(stage => <option key={stage} value={stage} disabled={stage === 'ready' && !entry.verified}>{stageLabels[stage]}</option>)}
          </select></label>
          <p className="hint">{stageHelp[config.stage]}</p>
          <label className="scc-check"><input type="checkbox" checked={config.enabled} onChange={event => setConfig({ ...config, enabled: event.target.checked })} /> Enabled · চালু</label>
          <label className="scc-check"><input type="checkbox" checked={config.demo} onChange={event => setConfig({ ...config, demo: event.target.checked })} /> DEMO Hub testing</label>
          <fieldset>
            <legend>Platforms · প্ল্যাটফর্ম</legend>
            <div className="scc-chips" role="radiogroup" aria-label="Platform scope">
              {([['both', 'Web + Android', ['web', 'android']], ['web', 'শুধু Web · Web only', ['web']], ['android', 'শুধু Android · Android only', ['android']]] as const).map(([key, label, value]) =>
                <button key={key} type="button" role="radio" aria-checked={platformChoice === key} className={platformChoice === key ? 'on' : ''}
                  onClick={() => setConfig({ ...config, platforms: [...value] })}>{label}</button>)}
            </div>
            {(['web', 'android'] as const).map(item => <label key={item} className="scc-check">
              <input type="checkbox" checked={config.platforms.includes(item)} onChange={event => setConfig({
                ...config, platforms: event.target.checked ? [...config.platforms, item] : config.platforms.filter(value => value !== item),
              })} /> {item}{' '}
            </label>)}
            {config.platforms.length === 0 && <p role="alert" className="da-warn">কোনো প্ল্যাটফর্ম নেই — মডিউল সবখানে বন্ধ · No platform: closed everywhere.</p>}
            {config.platforms.length === 1 && <p role="alert" className="da-warn">
              ⚠ Web-only / Android-only gates the pages on the chosen platform. Direct APIs (RPC, RLS) cannot prove which app is calling,
              so they refuse this module on both platforms until both are selected again. See <code>docs/project-control/audits/PRIORITY_01_PLATFORM_COUPLING_CONTRACT.md</code>.
            </p>}
          </fieldset>
          <label className="scc-field">Menu order · মেনু ক্রম <input type="number" min="-99999999" max="99999999" value={config.menu_order ?? ''}
            onChange={event => setConfig({ ...config, menu_order: event.target.value === '' ? null : event.target.valueAsNumber })} /></label>
          <ScopePicker label="Allowed roles" choices={catalog.roles} value={config.roles} onChange={roles => setConfig({ ...config, roles })} />
          <ScopePicker label="Allowed hubs" choices={catalog.hubs} value={config.hubs} onChange={hubs => setConfig({ ...config, hubs })} />
          <fieldset>
            <legend>User exceptions · ব্যক্তিগত ব্যতিক্রম</legend>
            <label className="scc-field">User UUID <input value={user} onChange={event => setUser(event.target.value.trim())} /></label>
            <button type="button" disabled={!user} onClick={() => { setConfig({ ...config, users: { ...config.users, [user]: true } }); setUser('') }}>Allow</button>{' '}
            <button type="button" disabled={!user} onClick={() => { setConfig({ ...config, users: { ...config.users, [user]: false } }); setUser('') }}>Deny</button>
            {Object.entries(config.users).map(([id, allowed]) => <div key={id} className="scc-user">{id} · {allowed ? 'Allow' : 'Deny'}{' '}
              <button type="button" onClick={() => setConfig({ ...config, users: Object.fromEntries(Object.entries(config.users).filter(([key]) => key !== id)) })}>Remove</button>
            </div>)}
          </fieldset>
          <div className="scc-actions">
            <button type="submit">Save</button>
            {entry.config.stage === 'published'
              ? <button type="button" className="secondary" onClick={() => void save({ ...entry.config, stage: 'development' })}>Unpublish</button>
              : <button type="button" className="secondary" onClick={() => void save({ ...entry.config, stage: 'published' })}>Publish</button>}
            <button type="button" className="danger"
              disabled={entry.config.stage === 'disabled' && !entry.config.enabled}
              onClick={async () => {
                if (await askConfirm('এই মডিউল সঙ্গে সঙ্গে বন্ধ করবেন? Direct URL, API ও RPC সব 42501 দিয়ে বন্ধ হবে।',
                    { ok: 'জরুরি বন্ধ' })) {
                  await save({ ...entry.config, stage: 'disabled', enabled: false })
                }
              }}>জরুরি বন্ধ · Emergency Disable</button>
          </div>
        </fieldset>
      </form>
    </section>
    <section className="panel scc-preview">
      <h2>Saved release policy preview · রোল প্রিভিউ</h2>
      <label className="scc-field">Role <select aria-label="Role" value={role} onChange={event => { setRole(event.target.value); setPreview(undefined) }}>
        <option value="">My roles</option>{catalog.roles.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
      </select></label>
      <label className="scc-field">Hub <select aria-label="Hub" value={hub} onChange={event => { setHub(event.target.value); setPreview(undefined) }}>
        <option value="">Default scope</option>{catalog.hubs.map(choice => <option key={choice.id} value={choice.id}>{choice.name} ({choice.code})</option>)}
      </select></label>
      <label className="scc-field">Platform <select aria-label="Platform" value={platform} onChange={event => { setPlatform(event.target.value as ReleasePlatform); setPreview(undefined) }}>
        <option value="web">Web</option><option value="android">Android</option>
      </select></label>
      <button onClick={() => void previewSaved()}>Preview</button>
      {preview && <p role="status">{preview}. Existing role permissions also apply.</p>}
    </section>
    <section className="panel scc-history">
      <h2>Release history · পরিবর্তনের ইতিহাস</h2>
      {!history.length && <p>No configuration changes recorded.</p>}
      <ul className="scc-audit">{history.map(record => <li key={record.id}>
        <time dateTime={record.created_at}>{new Date(record.created_at).toLocaleString()}</time>
        {' · '}{stageLabels[record.before_config.stage]} → {stageLabels[record.after_config.stage]} · {names.get(record.actor) ?? record.actor}
        {record.rollback_of && <> · Restored before change {record.rollback_of}</>}{' '}
        <button disabled={busy} onClick={async () => {
          if (await askConfirm('Restore the configuration from before this change?', { ok: 'Restore' })) {
            await save(config, record.id)
          }
        }}>Restore previous configuration</button>
      </li>)}</ul>
    </section>
  </>
}

function ScopePicker({ label, choices, value, onChange }: {
  label: string; choices: Choice[]; value: string[] | null; onChange: (ids: string[] | null) => void
}) {
  return <fieldset><legend>{label}</legend>
    <label className="scc-check"><input type="checkbox" checked={value === null} onChange={event => onChange(event.target.checked ? null : [])} /> All</label>
    {value !== null && <select multiple aria-label={label} value={value} className="scc-multi"
      onChange={event => onChange(Array.from(event.target.selectedOptions, option => option.value))}>
      {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.name}{choice.code ? ' (' + choice.code + ')' : ''}</option>)}
      {value.filter(id => !choices.some(choice => choice.id === id)).map(id => <option key={id} value={id}>{id}</option>)}
    </select>}
  </fieldset>
}
