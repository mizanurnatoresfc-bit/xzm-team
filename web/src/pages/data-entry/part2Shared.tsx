import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { usePrefs } from '../../lib/prefs'
import { backgroundOk, supabase } from '../../lib/supabase'
import './data-entry.css'

/** Shared bits of the Part 02 screens (SmartLive, Duties, OwnOps). Kept apart from DataEntryShift so there is no import cycle. */
export async function rpc<T>(name: string, args: Record<string, unknown> = {}) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(error.message)
  return data as T
}
export const clock = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleTimeString('en-US', { timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit' }) : ''
export const errorText = (e: unknown) => e instanceof Error ? e.message : String(e)
export const numberOrNull = (data: FormData, key: string) => {
  const v = String(data.get(key) ?? '').trim()
  return v === '' ? null : Number(v)
}
export const text = (data: FormData, key: string) => String(data.get(key) ?? '').trim()

/** Reload every minute while mounted; the timer waits while the tab is hidden or the server is failing (lib/netGuard.ts). */
export function usePoll(reload: () => unknown, ms = 60_000) {
  useEffect(() => {
    const timer = window.setInterval(() => { if (backgroundOk()) void reload() }, ms)
    return () => window.clearInterval(timer)
  }, [reload, ms])
}

/** A form that cannot be sent twice: the button is disabled while the call runs, the answer or the error stays under it. */
export function Form2({ onSave, children, label, disabled = false, reset = false, tone }: {
  onSave: (data: FormData) => Promise<void>; children?: ReactNode; label: string; disabled?: boolean; reset?: boolean; tone?: 'danger' | 'secondary'
}) {
  const { L } = usePrefs()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const lock = useRef(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return                       // a second tap while the first is still travelling does nothing
    lock.current = true
    const form = event.currentTarget
    const data = new FormData(form)
    setBusy(true); setError(''); setSent(false)
    try { await onSave(data); setSent(true); if (reset) form.reset() }
    catch (e) { setError(errorText(e)) }
    finally { setBusy(false); lock.current = false }
  }
  return <form onSubmit={submit} className="de2-form">
    <fieldset className="data-entry-action" disabled={busy}>
      {children}
      <button type="submit" className={tone ?? ''} disabled={disabled || busy}>{busy ? L('পাঠানো হচ্ছে…', 'Sending…') : label}</button>
      {error && <p className="da-error" role="alert">{error}</p>}
      {sent && !error && <span role="status" className="de2-saved"> ✓ {L('সংরক্ষিত', 'Saved')}</span>}
    </fieldset>
  </form>
}

/** One-tap button with the same double-tap guard. */
export function ActButton({ onClick, children, tone, disabled }: { onClick: () => Promise<void>; children: ReactNode; tone?: 'danger' | 'secondary'; disabled?: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  async function run() {
    if (lock.current) return
    lock.current = true; setBusy(true); setError('')
    try { await onClick() } catch (e) { setError(errorText(e)) } finally { setBusy(false); lock.current = false }
  }
  return <>
    <button type="button" className={tone ?? ''} disabled={busy || disabled} onClick={() => void run()}>{children}</button>
    {error && <span className="da-error" role="alert"> {error}</span>}
  </>
}

export function Field2({ label, children }: { label: string; children: ReactNode }) {
  return <label className="data-entry-field">{label}{children}</label>
}
export function Num({ name, label, value, min = 0, max = 1000000, optional = false, step }: { name: string; label: string; value?: number | null; min?: number; max?: number; optional?: boolean; step?: string }) {
  return <Field2 label={label}><input type="number" inputMode="numeric" name={name} min={min} max={max} step={step} required={!optional} defaultValue={value ?? ''} /></Field2>
}

export function Chip({ tone = 'neutral', children }: { tone?: 'ok' | 'warn' | 'bad' | 'neutral' | 'info'; children: ReactNode }) {
  return <span className={`de2-chip de2-chip-${tone}`}>{children}</span>
}

/** DE-SET-01 "Settings and modes": one standing setting — a title, what is in force now, and the controls folded under it. */
export function SettingBlock({ id, title, now, children, open = false }: { id: string; title: string; now?: ReactNode; children: ReactNode; open?: boolean }) {
  return <details className="de-set" data-setting={id} open={open}>
    <summary><span className="de-set-title">{title}</span>{now != null && <span className="de-set-now">{now}</span>}</summary>
    <div className="de-set-body">{children}</div>
  </details>
}
