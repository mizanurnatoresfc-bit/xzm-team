// Small date helpers for the attendance pages (moved from the removed AbsenceApply form, #420).
import type { Lang } from '../../lib/prefs'

const WD = {
  bn: ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
}
/** dow 0 = Sunday … 6 = Saturday */
export const weekdayShort = (dow: number, lang: Lang) => WD[lang][((dow % 7) + 7) % 7]
const dateText = (iso: string, lang: Lang, o: Intl.DateTimeFormatOptions) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-GB', { timeZone: 'UTC', ...o })
/** "সোমবার, ১৭ নভেম্বর" */
export const longDate = (iso: string, lang: Lang) => dateText(iso, lang, { weekday: 'long', day: 'numeric', month: 'long' })
/** "১৭ নভেম্বর" */
export const shortDate = (iso: string, lang: Lang) => dateText(iso, lang, { day: 'numeric', month: 'long' })
/** A moment (timestamp) on the Dhaka clock: "১৭ নভেম্বর, সকাল ১০:১৫". */
export const stamp = (ts: string, lang: Lang) =>
  `${new Date(ts).toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'long' })}, ${clock(ts, lang)}`
/** The time of a timestamp on the Dhaka clock: "সকাল ১০:১৫" / "10:15 am" (no Latin AM / PM inside Bangla text). */
export const clock = (ts: string, lang: Lang) => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ts))
  const h = Number(p.find(x => x.type === 'hour')?.value) % 24, m = p.find(x => x.type === 'minute')?.value ?? '00'
  if (lang === 'en') return `${h % 12 || 12}:${m} ${h < 12 ? 'am' : 'pm'}`
  const part = h >= 4 && h < 12 ? 'সকাল' : h < 16 ? 'দুপুর' : h < 18 ? 'বিকেল' : h < 20 ? 'সন্ধ্যা' : 'রাত'
  return `${part} ${`${h % 12 || 12}:${m}`.replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[+d])}`
}

