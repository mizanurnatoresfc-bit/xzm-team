// How a time of day is said on the attendance register (HK-02): "সকাল ৯:০২ মিনিটে" — the Bangladesh clock, 12-hour, with the part of the day.
// Pure functions (no React, no database) so the wording is tested on its own.

/** Hour (0-23) and minute of an instant on the Asia/Dhaka clock. */
export function dhakaClock(iso: string): { h: number; m: number } | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)
  const h = Number(parts.find(p => p.type === 'hour')?.value)
  const m = Number(parts.find(p => p.type === 'minute')?.value)
  return Number.isFinite(h) && Number.isFinite(m) ? { h, m } : null
}

/** The part of the day in Bangla: ভোর 4–5, সকাল 6–11, দুপুর 12–15, বিকাল 16–17, সন্ধ্যা 18–19, রাত 20–3. */
export function dayPart(h: number): { bn: string; en: string } {
  if (h >= 4 && h < 6) return { bn: 'ভোর', en: 'dawn' }
  if (h >= 6 && h < 12) return { bn: 'সকাল', en: 'morning' }
  if (h >= 12 && h < 16) return { bn: 'দুপুর', en: 'afternoon' }
  if (h >= 16 && h < 18) return { bn: 'বিকাল', en: 'late afternoon' }
  if (h >= 18 && h < 20) return { bn: 'সন্ধ্যা', en: 'evening' }
  return { bn: 'রাত', en: 'night' }
}

const bnDigits = (s: string) => s.replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[+d])

/** "সকাল ৯:০২ মিনিটে" / "9:02 in the morning" from an 'HH:MM' clock string. */
export function clockWords(hhmm: string, lang: 'bn' | 'en'): string {
  const [hs, ms] = hhmm.split(':')
  const h = Number(hs), m = Number(ms)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm
  const h12 = h % 12 === 0 ? 12 : h % 12
  const mm = String(m).padStart(2, '0')
  const part = dayPart(h)
  return lang === 'bn' ? `${part.bn} ${bnDigits(`${h12}:${mm}`)} মিনিটে` : `${h12}:${mm} ${h < 12 ? 'am' : 'pm'}`
}

/** The same from an instant (the server time of the person's own online mark). */
export function arrivalWords(iso: string, lang: 'bn' | 'en'): string | null {
  const c = dhakaClock(iso)
  return c ? clockWords(`${String(c.h).padStart(2, '0')}:${String(c.m).padStart(2, '0')}`, lang) : null
}

/** 'HH:MM' on the Dhaka clock (what a late line stores as its arrival time). */
export function dhakaHHMM(iso: string): string | null {
  const c = dhakaClock(iso)
  return c ? `${String(c.h).padStart(2, '0')}:${String(c.m).padStart(2, '0')}` : null
}

/** "৯:১০" for a stored 'HH:MM' limit — the plain clock in the page's digits. */
export function clockShort(hhmm: string | null | undefined, lang: 'bn' | 'en'): string {
  if (!hhmm) return '—'
  const [hs, ms] = hhmm.split(':')
  const h12 = Number(hs) % 12 === 0 ? 12 : Number(hs) % 12
  const t = `${h12}:${ms}`
  return lang === 'bn' ? bnDigits(t) : t
}
