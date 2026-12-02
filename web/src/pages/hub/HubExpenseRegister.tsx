import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../auth/AuthProvider'
import { AppShell } from '../../components/AppShell'
import { todayDhaka } from '../../lib/dailyAccounts'
import {
  decideExpense, expenseBook, expenseError, getExpenseVoucher, saveExpenseCategory, saveExpenseRule, submitExpense,
  uploadExpenseVoucher, validExpenseFile, type Category, type Expense, type ExpenseBook, type ReviewLevel, type Rule, type Settings,
} from '../../lib/hubExpense'
import { usePrefs } from '../../lib/prefs'
import { bookPath } from '../../lib/registerBooks'
import { resolveWorkHub, useWorkHub } from '../../lib/workHub'
import { Field, useLoad } from '../accounts/ui'
import { Loading, useHubList } from '../workforce/shared'
import './hub-expense.css'

type Mode = 'day' | 'month' | 'settings'
const tabLabels = { day: 'দৈনিক খাতা', month: 'মাসিক খাতা', settings: 'জোনাল নিয়ন্ত্রণ' }
const statuses = { pending: 'অনুমোদনের অপেক্ষায়', approved: 'অনুমোদিত', returned: 'সংশোধনের জন্য ফেরত' }

export function HubExpenseRegister() {
  const { session, can } = useAuth()
  const [params] = useSearchParams()
  const hubs = useHubList()
  const workHub = useWorkHub(session?.user.id ?? '')
  const hub = resolveWorkHub(hubs.data?.hubs ?? [], workHub, params.get('hub'))
  return <AppShell title="হাবের খরচের খাতা" subtitle={hub?.name}>
    {hubs.error ? <p className="da-error" role="alert">{expenseError(hubs.error)}</p>
      : hubs.loading ? <Loading />
      : session && hub ? <Book key={hub.id} hub={hub.id} user={session.user.id}
        initialDate={params.get('d')} legacy={can('da.sheet.view')} />
      : <p className="notice">হেডার থেকে কাজের হাব বেছে নিন।</p>}
  </AppShell>
}

function Book({ hub, user, initialDate, legacy }: { hub: string; user: string; initialDate: string | null; legacy: boolean }) {
  const { n } = usePrefs()
  const today = todayDhaka()
  const [day, setDay] = useState(initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) && initialDate <= today ? initialDate : today)
  const [mode, setMode] = useState<Mode>('day')
  const [editing, setEditing] = useState<Expense | 'new' | null>(null)
  const [message, setMessage] = useState('')
  const book = useLoad(() => expenseBook(hub, day), [hub, day])

  function chooseDay(date: string) {
    setEditing(null)
    setDay(date)
    setMode('day')
  }

  function openMonth(month: string) {
    setEditing(null)
    setDay(month === today.slice(0, 7) ? today : month + '-01')
  }

  if (book.error) return <p className="da-error" role="alert">{expenseError(book.error)}</p>
  if (!book.data) return <Loading />
  const data = book.data
  const categories = data.categories.filter(category => category.allowed)
  const monthTotal = data.days.reduce((total, item) => total + Number(item.approved_amount), 0)
  const dayTotal = data.days.find(item => item.work_date === day)?.approved_amount ?? 0
  const legacyAt = mode === 'month' ? { month: day.slice(0, 7) } : { month: day.slice(0, 7), date: day }
  const modes: Mode[] = data.control ? ['day', 'month', 'settings'] : ['day', 'month']

  return <div className="expense-book">
    <nav className="expense-tabs" aria-label="খরচের খাতার বিভাগ">
      {modes.map(value => <button type="button" key={value} aria-pressed={value === mode}
        onClick={() => { setEditing(null); setMode(value) }}>{tabLabels[value]}</button>)}
    </nav>
    {message && <p className="notice" role="status">{message}</p>}
    {!data.open && <p className="notice">খরচ জমা ও অনুমোদন বর্তমানে বন্ধ আছে।</p>}
    {mode === 'settings' && data.settings
      ? <ExpenseSettings hub={hub} categories={data.categories} settings={data.settings} refresh={book.reload} />
      : <>
        <section className="panel expense-summary">
          <Field label={mode === 'month' ? 'মাস বাছুন' : 'তারিখ বাছুন'}>
            {mode === 'month'
              ? <input type="month" value={day.slice(0, 7)} max={today.slice(0, 7)} onChange={event => event.target.value && openMonth(event.target.value)} />
              : <input type="date" value={day} max={today} onChange={event => event.target.value && chooseDay(event.target.value)} />}
          </Field>
          <div className="expense-total">
            <span>অনুমোদিত খরচ</span>
            <strong>৳{n(Number(mode === 'month' ? monthTotal : dayTotal))}</strong>
          </div>
          {legacy && <Link to={bookPath('hub_expense', { hub, ...legacyAt })}>আগের হিসাবের আর্কাইভ</Link>}
        </section>
        {book.loading ? <Loading /> : mode === 'month'
          ? <MonthList data={data} chooseDay={chooseDay} />
          : <>
            {data.review && data.queue.length > 0 && <details className="panel expense-queue">
              <summary>অনুমোদনের জন্য অপেক্ষমাণ {n(data.queue.reduce((sum, item) => sum + item.pending, 0))}টি</summary>
              <ul>{data.queue.map(item => <li key={item.work_date}>
                <button onClick={() => chooseDay(item.work_date)}>{item.work_date} · {n(item.pending)}টি</button>
              </li>)}</ul>
            </details>}
            {data.open && day === today && categories.length > 0 && !editing &&
              <button className="btn primary expense-add" onClick={() => setEditing('new')}>খরচ জমা দিন</button>}
            {data.open && editing && <ExpenseForm key={editing === 'new' ? day : editing.id} hub={hub} user={user} day={day} categories={categories}
              entry={editing === 'new' ? null : editing} cancel={() => setEditing(null)}
              complete={async () => { setEditing(null); setMessage('ভাউচারসহ খরচ জমা হয়েছে।'); await book.reload() }} />}
            {!data.entries.length ? <p className="panel expense-empty">এই তারিখে কোনো খরচের এন্ট্রি নেই।</p>
              : <div className="expense-list">{data.entries.map(entry => <ExpenseCard key={entry.id} hub={hub} entry={entry} open={data.open}
                edit={categories.length ? () => setEditing(entry) : undefined} refresh={book.reload} />)}</div>}
          </>}
      </>}
  </div>
}

function MonthList({ data, chooseDay }: { data: ExpenseBook; chooseDay: (day: string) => void }) {
  const { n } = usePrefs()
  if (!data.days.length) return <p className="panel expense-empty">এই মাসে কোনো খরচের এন্ট্রি নেই।</p>
  return <ul className="expense-list expense-month">{data.days.map(day => <li key={day.work_date}>
    <button className="panel" onClick={() => chooseDay(day.work_date)}>
      <span><strong>{day.work_date}</strong><small>{n(day.entries)}টি এন্ট্রি · অপেক্ষমাণ {n(day.pending)} · ফেরত {n(day.returned)}</small></span>
      <strong>৳{n(Number(day.approved_amount))}</strong>
    </button>
  </li>)}</ul>
}

function ExpenseForm({ hub, user, day, categories, entry, cancel, complete }: {
  hub: string; user: string; day: string; categories: Category[]; entry: Expense | null
  cancel: () => void; complete: () => Promise<void>
}) {
  const [code, setCode] = useState(entry?.code ?? '')
  const [major, setMajor] = useState(entry?.major ?? false)
  const [uploads, setUploads] = useState<{ file: File; path?: string }[]>([])
  const [kept, setKept] = useState(entry?.vouchers ?? [])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const category = categories.find(item => item.code === code)
  const count = kept.length + uploads.length

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !category) return
    setError('')
    if (!count) { setError('অন্তত একটি ভাউচার আপলোড করুন।'); return }
    const form = new FormData(event.currentTarget)
    setBusy(true)
    try {
      const vouchers = [...kept]
      for (const [index, upload] of uploads.entries()) {
        const path = upload.path ?? await uploadExpenseVoucher(hub, user, upload.file)
        vouchers.push(path)
        setUploads(current => current.map((item, i) => i === index ? { ...item, path } : item))
      }
      await submitExpense(hub, day, code, Number(form.get('amount')), String(form.get('purpose')), vouchers, major, entry?.id ?? null)
      await complete()
    } catch (failure) {
      setError(expenseError(failure))
    } finally {
      setBusy(false)
    }
  }

  return <form className="panel expense-form" onSubmit={send}>
    <h2>{entry ? 'খরচ সংশোধন' : 'নতুন খরচ'}</h2>
    <fieldset disabled={busy}>
      <Field label="খরচের ক্যাটাগরি" hint={category?.note} required>
        <select required value={category ? code : ''} onChange={event => setCode(event.target.value)}>
          <option value="">ক্যাটাগরি বাছুন</option>
          {categories.map(c => <option key={c.code} value={c.code}>{c.bn} · {c.en}</option>)}
        </select>
      </Field>
      {code === 'repair' && <label className="expense-check"><input type="checkbox" checked={major}
        onChange={event => setMajor(event.target.checked)} /> বড় মেরামত</label>}
      <Field label="পরিমাণ (৳)" required>
        <input name="amount" type="number" min="0.01" max="9999999999.99" step="0.01" inputMode="decimal" required defaultValue={entry?.amount} />
      </Field>
      <Field label="খরচের উদ্দেশ্য" required>
        <textarea name="purpose" minLength={2} maxLength={500} required rows={2} defaultValue={entry?.purpose} />
      </Field>
      <Field label="ভাউচার আপলোড" required hint="সর্বোচ্চ ৫টি JPG, PNG, WebP বা PDF। প্রতি ফাইল ১০ MB পর্যন্ত।">
        <input aria-label="ভাউচার আপলোড" type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" disabled={count >= 5}
          onChange={event => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ''
            setError('')
            if (count + files.length > 5 || files.some(file => !validExpenseFile(file))) {
              setError('সঠিক ধরনের সর্বোচ্চ ৫টি ফাইল দিন। প্রতি ফাইল ১০ MB পর্যন্ত।')
              return
            }
            setUploads(previous => [...previous, ...files.map(file => ({ file }))])
          }} />
      </Field>
      {Boolean(count) && <ul className="expense-files">
        {kept.map((path, i) => <li key={path}>সংরক্ষিত ভাউচার {i + 1}
          <button type="button" onClick={() => setKept(items => items.filter(item => item !== path))}>সরান</button></li>)}
        {uploads.map((item, i) => <li key={i}>{item.file.name}
          <button type="button" onClick={() => setUploads(items => items.filter((_, index) => index !== i))}>সরান</button></li>)}
      </ul>}
      {error && <p className="da-error" role="alert">{error}</p>}
      <div className="expense-actions">
        <button type="submit" className="btn primary">{busy ? 'জমা হচ্ছে…' : 'জমা দিন'}</button>
        <button type="button" className="btn" onClick={cancel}>বাতিল</button>
      </div>
    </fieldset>
  </form>
}

function ExpenseCard({ hub, entry, open, edit, refresh }: {
  hub: string; entry: Expense; open: boolean; edit?: () => void; refresh: () => Promise<void>
}) {
  const { n } = usePrefs()
  const [returning, setReturning] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [voucher, setVoucher] = useState<{ url: string; label: string } | null>(null)

  async function decide(decision: 'approved' | 'returned') {
    if (busy) return
    if (decision === 'returned' && note.trim().length < 2) { setError('ফেরত দেওয়ার কারণ লিখুন।'); return }
    setBusy(true)
    setError('')
    try { await decideExpense(hub, entry.id, decision, note); await refresh() }
    catch (failure) { setError(expenseError(failure)) }
    finally { setBusy(false) }
  }

  async function showVoucher(path: string, label: string) {
    setError('')
    try { setVoucher({ url: await getExpenseVoucher(path), label }) }
    catch (failure) { setError(expenseError(failure)) }
  }

  return <article className="panel expense-entry">
    <header><div><h2>{entry.category_bn}</h2><small>{entry.author_name}</small></div><strong>৳{n(Number(entry.amount))}</strong></header>
    <p>{entry.purpose}</p>
    <div className="expense-actions">
      <span className="expense-status" data-status={entry.status}>{statuses[entry.status]}</span>
      {entry.status === 'pending' && <small>{entry.review_level === 'zonal' ? 'জোনাল ম্যানেজার' : 'হাব ম্যানেজার'}</small>}
    </div>
    {entry.review_note && <p className="notice">{entry.review_note}</p>}
    <div className="expense-actions">
      {entry.vouchers.map((path, i) => <button className="btn" key={path} onClick={() => void showVoucher(path, 'ভাউচার ' + n(i + 1))}>ভাউচার {n(i + 1)}</button>)}
      {voucher && <a className="btn" href={voucher.url} target="_blank" rel="noopener noreferrer">{voucher.label} খুলুন</a>}
    </div>
    {open && entry.own && entry.status === 'returned' && edit && <button className="btn" onClick={edit}>সংশোধন করুন</button>}
    {open && entry.decidable && <>
      {returning && <Field label="ফেরত দেওয়ার কারণ" required>
        <textarea value={note} maxLength={500} rows={2} onChange={event => setNote(event.target.value)} />
      </Field>}
      <div className="expense-actions">
        <button className="btn primary" disabled={busy} onClick={() => void decide('approved')}>অনুমোদন করুন</button>
        <button className="btn" disabled={busy} onClick={() => returning ? void decide('returned') : setReturning(true)}>সংশোধনের জন্য ফেরত</button>
      </div>
    </>}
    {error && <p className="da-error" role="alert">{error}</p>}
  </article>
}

function ExpenseSettings({ hub, categories, settings, refresh }: {
  hub: string; categories: Category[]; settings: Settings; refresh: () => Promise<void>
}) {
  const [editing, setEditing] = useState<string | null>(null)
  const selected = categories.find(category => category.code === editing)
  const [ruleCode, setRuleCode] = useState('')
  const [type, setType] = useState<Rule['subject_type']>('role')
  const [subject, setSubject] = useState('')
  const [effect, setEffect] = useState<Rule['effect'] | ''>('grant')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const ruleSubjects = type === 'role' ? settings.roles.map(role => ({ id: role.code, name: role.code })) : settings.people

  async function save(operation: () => Promise<unknown>) {
    if (busy) return
    setBusy(true); setError(''); setSaved('')
    try { await operation(); await refresh(); setSaved('পরিবর্তন সংরক্ষিত হয়েছে।') }
    catch (failure) { setError(expenseError(failure)) }
    finally { setBusy(false) }
  }

  return <div className="expense-settings">
    <section className="panel expense-form">
      <h2>ক্যাটাগরি ও অনুমোদনের সীমা</h2>
      <Field label="ক্যাটাগরি যোগ বা সম্পাদনা">
        <select value={editing ?? 'new'} onChange={event => setEditing(event.target.value === 'new' ? null : event.target.value)}>
          <option value="new">নতুন ক্যাটাগরি যোগ করুন</option>
          {categories.map(category => <option key={category.code} value={category.code}>
            {category.bn} · {category.active ? 'সক্রিয়' : 'নিষ্ক্রিয়'}
          </option>)}
        </select>
      </Field>
      <form key={editing ?? 'new'} onSubmit={event => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const limit = form.get('limit')
        void save(async () => {
          const code = await saveExpenseCategory(hub, {
            en: String(form.get('en')), bn: String(form.get('bn')), note: String(form.get('note')),
            active: form.has('active'), review_level: form.get('review') as ReviewLevel, manager_limit: limit ? Number(limit) : null,
          }, editing)
          setEditing(code)
        })
      }}>
        <fieldset disabled={busy}>
          <Field label="বাংলা নাম" required><input name="bn" defaultValue={selected?.bn} minLength={2} maxLength={120} required /></Field>
          <Field label="ইংরেজি নাম" required><input name="en" defaultValue={selected?.en} minLength={2} maxLength={120} required /></Field>
          <Field label="কোন খরচ এখানে জমা হবে"><textarea name="note" defaultValue={selected?.note} rows={2} maxLength={1000} /></Field>
          <Field label="অনুমোদনকারী">
            <select name="review" defaultValue={selected?.review_level ?? 'manager'}>
              <option value="manager">হাব ম্যানেজার</option><option value="zonal">জোনাল ম্যানেজার</option>
            </select>
          </Field>
          <Field label="ম্যানেজারের সীমা (৳)" hint="এই অঙ্কের বেশি খরচ জোনাল ম্যানেজারের কাছে যাবে।">
            <input name="limit" type="number" min="0.01" max="9999999999.99" step="0.01" defaultValue={selected?.manager_limit ?? ''} />
          </Field>
          <label className="expense-check"><input type="checkbox" name="active" defaultChecked={selected?.active ?? true} /> ক্যাটাগরি সক্রিয়</label>
          <button className="btn primary" type="submit">ক্যাটাগরি সংরক্ষণ করুন</button>
        </fieldset>
      </form>
    </section>
    <section className="panel expense-form">
      <h2>এই হাবের রোল ও ব্যক্তিভিত্তিক অনুমতি</h2>
      <p className="small muted">ব্যক্তির নিয়ম আগে, এরপর রোলের নিয়ম। নতুন ক্যাটাগরিতে জমার অনুমতি এখানে দিন।</p>
      <form onSubmit={event => { event.preventDefault(); void save(() => saveExpenseRule(hub, ruleCode, type, subject, effect || null)) }}>
        <fieldset disabled={busy}>
          <Field label="ক্যাটাগরি" required>
            <select required value={ruleCode} onChange={event => setRuleCode(event.target.value)}>
              <option value="">ক্যাটাগরি বাছুন</option>
              {categories.map(c => <option key={c.code} value={c.code}>{c.bn}</option>)}
            </select>
          </Field>
          <Field label="অনুমতির ধরন">
            <select value={type} onChange={event => { setType(event.target.value as Rule['subject_type']); setSubject('') }}>
              <option value="role">রোল</option><option value="person">ব্যক্তি</option>
            </select>
          </Field>
          <Field label={type === 'role' ? 'রোল বাছুন' : 'কর্মী বাছুন'} required>
            <select required value={subject} onChange={event => setSubject(event.target.value)}>
              <option value="">বাছুন</option>{ruleSubjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </Field>
          <Field label="জমার অনুমতি">
            <select value={effect} onChange={event => setEffect(event.target.value as typeof effect)}>
              <option value="grant">অনুমতি দিন</option><option value="deny">অনুমতি বন্ধ করুন</option><option value="">নিজস্ব নিয়ম সরান</option>
            </select>
          </Field>
          <button className="btn primary" type="submit">অনুমতি সংরক্ষণ করুন</button>
        </fieldset>
      </form>
      {ruleCode && <ul className="expense-files">{settings.rules.filter(rule => rule.code === ruleCode).map(rule => <li key={rule.subject_type + ':' + rule.subject}>
        {rule.subject_type === 'role' ? rule.subject : settings.people.find(person => person.id === rule.subject)?.name ?? 'আগের কর্মী'}
        {' · '}{rule.effect === 'grant' ? 'অনুমতি আছে' : 'অনুমতি বন্ধ'}
        <button type="button" disabled={busy} onClick={() => void save(() => saveExpenseRule(hub, ruleCode, rule.subject_type, rule.subject, null))}>নিয়ম সরান</button>
      </li>)}</ul>}
    </section>
    {error && <p className="da-error" role="alert">{error}</p>}
    {saved && <p className="notice" role="status">{saved}</p>}
  </div>
}
