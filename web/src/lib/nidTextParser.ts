// EM-358: conservative extraction from locally recognized text, NOT an OCR engine or NID verification.
// Never log or persist raw recognition text. Every extracted field requires human confirmation.
export type NidField = 'nid_number' | 'full_name' | 'full_name_bn' | 'date_of_birth' | 'permanent_address'
export type NidSuggestion = { value: string; source: 'front' | 'back' }
export type NidTextResult = { suggestions: Partial<Record<NidField, NidSuggestion>>; conflicts: NidField[] }
const digits = (s: string) => s.replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
const clean = (s: string) => s.normalize('NFC').replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '').replace(/[ \t]+/g, ' ').trim()
const labels: Array<[NidField, RegExp]> = [
  ['nid_number', /^(?:NID(?:\s*(?:NO\.?|NUMBER))?|ID\s*NO\.?|জাতীয়\s*পরিচয়পত্র\s*নম্বর|জাতীয়\s*পরিচয়পত্র\s*নম্বর|আইডি\s*নং)\s*[:ঃ.\-]?\s*(.*)$/i],
  ['date_of_birth', /^(?:DATE\s*OF\s*BIRTH|DOB|জন্ম\s*তারিখ)\s*[:ঃ.\-]?\s*(.*)$/i],
  ['full_name', /^(?:NAME(?:\s*\(ENGLISH\))?)\s*[:ঃ.\-]?\s*(.*)$/i],
  ['full_name_bn', /^(?:নাম)\s*[:ঃ.\-]?\s*(.*)$/],
  ['permanent_address', /^(?:PERMANENT\s*ADDRESS|ADDRESS|স্থায়ী\s*ঠিকানা|স্থায়ী\s*ঠিকানা|ঠিকানা)\s*[:ঃ.\-]?\s*(.*)$/i],
]
const stop = /^(?:পিতা|মাতা|স্বামী|FATHER|MOTHER|HUSBAND|BLOOD\s*GROUP|রক্তের\s*গ্রুপ|PLACE\s*OF\s*BIRTH|জন্মস্থান|ISSUE\s*DATE|প্রদানের\s*তারিখ|SIGNATURE|স্বাক্ষর|GOVERNMENT|গণপ্রজাতন্ত্রী|এই\s*কার্ড|THIS\s*CARD|QR\s*CODE|BARCODE|CARD\s*NO)/i
const matchLabel = (line: string) => {
  for (const [field, pattern] of labels) {
    const m = pattern.exec(line)
    if (m) return { field, value: m[1].trim() }
  }
  return undefined
}
function date(raw: string, today: string): string {
  const s = digits(raw).trim()
  const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec']
  const bn = ['জানুয়ারি','ফেব্রুয়ারি','মার্চ','এপ্রিল','মে','জুন','জুলাই','আগস্ট','সেপ্টেম্বর','অক্টোবর','নভেম্বর','ডিসেম্বর']
  let y = 0, m = 0, d = 0
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s)
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s)
  const named = /^(\d{1,2})[ \-]+([\p{L}\p{M}]+)[ \-]+(\d{4})$/u.exec(s)
  if (iso) { y = Number(iso[1]); m = Number(iso[2]); d = Number(iso[3]) }
  else if (dmy) { d = Number(dmy[1]); m = Number(dmy[2]); y = Number(dmy[3]) }
  else if (named) {
    d = Number(named[1]); y = Number(named[3])
    const word = named[2].toLowerCase()
    m = /^[a-z]{3,9}$/.test(word) ? months.indexOf(word.slice(0,3))+1 : bn.findIndex(x=>x.normalize('NFC')===word)+1
  }
  if (y < 1900 || m < 1 || m > 12 || d < 1 || d > 31) return ''
  const dt = new Date(Date.UTC(y,m-1,d))
  if (dt.getUTCFullYear()!==y || dt.getUTCMonth()!==m-1 || dt.getUTCDate()!==d) return ''
  const result = dt.toISOString().slice(0,10)
  return result <= today ? result : ''
}
function validated(field: NidField, raw: string, today: string): string {
  const s = clean(raw)
  if (field === 'nid_number') {
    const n = digits(s).replace(/[ \-]/g,'')
    return /^(?:\d{10}|\d{13}|\d{17})$/.test(n) ? n : ''
  }
  if (field === 'date_of_birth') return date(s,today)
  if (field === 'full_name') return /^[A-Za-z][A-Za-z .'\-]{1,119}$/.test(s) ? s : ''
  if (field === 'full_name_bn') return /[\u0980-\u09FF]/.test(s) && /^[\p{L}\p{M} .:\-'’]+$/u.test(s) && s.length <= 120 ? s : ''
  return s.length >= 5 && s.length <= 500 && /[\p{L}]/u.test(s) ? s : ''
}
export function extractNidText(front: string, back: string, today: string): NidTextResult {
  const suggestions: NidTextResult['suggestions'] = {}, conflicts = new Set<NidField>()
  for (const [source, text] of [['front',front],['back',back]] as const) {
    const lines = text.slice(0,20000).split(/\r?\n/).map(clean).filter(Boolean)
    for (let i=0;i<lines.length;i++) {
      const hit = matchLabel(lines[i])
      if (!hit) continue
      const {field} = hit
      let raw = hit.value
      if (!raw && i+1<lines.length && !matchLabel(lines[i+1]) && !stop.test(lines[i+1])) raw = lines[++i]
      // Only explicitly labeled address; avoid inferring unlabeled address or unrelated fields.
      const value = validated(field,raw,today)
      if (!value || conflicts.has(field)) continue
      const previous = suggestions[field]
      if (previous && previous.value.toLowerCase() !== value.toLowerCase()) { delete suggestions[field]; conflicts.add(field) }
      else if (!previous) suggestions[field] = {value,source}
    }
  }
  return { suggestions, conflicts: [...conflicts] }
}
