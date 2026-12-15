// EM-358: conservative extraction from locally recognized text, NOT an OCR engine or NID verification.
// Never log or persist raw recognition text. Every extracted field requires human confirmation.
export type NidField = 'nid_number' | 'full_name' | 'full_name_bn' | 'father_name' | 'mother_name' | 'date_of_birth' | 'permanent_address'
export type NidSuggestion = { value: string; source: 'front' | 'back' }
export type NidTextResult = { suggestions: Partial<Record<NidField, NidSuggestion>>; conflicts: NidField[] }
const digits = (s: string) => s.replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
const clean = (s: string) => s.normalize('NFC').replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '').replace(/[ \t]+/g, ' ').trim()
// #383: a photographed card gives stray marks at the ends of a line (the photo's edge, the hologram, the card's border: "| মোঃ ...").
// They are dropped from the two ends only; nothing inside a value is guessed or repaired.
const edge = (s: string) => clean(s).replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N}\p{M}.),]+$/u, '')
const BN = /[\u0980-\u09FF]/
/** A Bangla name with a stray non-Bangla piece before or after it (never in the middle) loses that piece. */
const bnEdges = (s: string) => { const w = s.split(' '); while (w.length && !BN.test(w[0])) w.shift(); while (w.length && !BN.test(w[w.length - 1])) w.pop(); return w.join(' ') }
const labels: Array<[NidField, RegExp]> = [
  ['nid_number', /^(?:NID(?:\s*(?:NO\.?|NUMBER))?|ID\s*NO\.?|এনআইডি\s*(?:নং|নম্বর)?|জাতীয়\s*পরিচয়পত্র\s*নম্বর|জাতীয়\s*পরিচয়পত্র\s*নম্বর|আইডি\s*নং)\s*[:ঃ.\-]?\s*(.*)$/i],
  ['date_of_birth', /^(?:DATE\s*OF\s*BIRTH|DOB|জন্ম\s*তারিখ)\s*[:ঃ.\-]?\s*(.*)$/i],
  ['full_name', /^(?:NAME(?:\s*\(ENGLISH\))?)\s*[:ঃ.\-]?\s*(.*)$/i],
  ['full_name_bn', /^(?:নাম)\s*[:ঃ.\-]?\s*(.*)$/],
  // the card prints the parents' names in Bangla ("পিতা", "মাতা"); only these two labels are read — a husband's or wife's name is not a parent
  // the label must end there: a name that only begins with the same letters ("মাতাব্বর …") is a value, not a label
  ['father_name', /^(?:পিতা(?:র\s*নাম)?|FATHER(?:'?S)?(?:\s*NAME)?)(?![\p{L}\p{M}])\s*[:ঃ.\-]?\s*(.*)$/iu],
  ['mother_name', /^(?:মাতা(?:র\s*নাম)?|MOTHER(?:'?S)?(?:\s*NAME)?)(?![\p{L}\p{M}])\s*[:ঃ.\-]?\s*(.*)$/iu],
  ['permanent_address', /^(?:PERMANENT\s*ADDRESS|ADDRESS|স্থায়ী\s*ঠিকানা|স্থায়ী\s*ঠিকানা|ঠিকানা)\s*[:ঃ.\-]?\s*(.*)$/i],
]
// (the parents' lines are labels of their own above, so they end a value the same way)
const stop = /^(?:স্বামী|স্ত্রী|মুদ্রণ|HUSBAND|BLOOD\s*GROUP|রক্তের\s*গ্রুপ|PLACE\s*OF\s*BIRTH|জন্মস্থান|ISSUE\s*DATE|প্রদানের\s*তারিখ|SIGNATURE|স্বাক্ষর|GOVERNMENT|গণপ্রজাতন্ত্রী|এই\s*কার্ড|THIS\s*CARD|QR\s*CODE|BARCODE|CARD\s*NO)/i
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
  let s = edge(raw).replace(/,+$/, '')
  if (field === 'full_name_bn') s = bnEdges(s)
  if (field === 'date_of_birth') {
    // the date itself, when a stray mark or word follows it on the line
    const d = /(?<![\d০-৯])(?:[\d০-৯]{4}[-/.][\d০-৯]{1,2}[-/.][\d০-৯]{1,2}|[\d০-৯]{1,2}[-/.][\d০-৯]{1,2}[-/.][\d০-৯]{4}|[\d০-৯]{1,2}[ \-]+[\p{L}\p{M}]+[ \-]+[\d০-৯]{4})(?![\d০-৯])/u.exec(s)
    return d && d[0].length >= s.length - 12 ? date(d[0], today) : date(s, today)
  }
  if (field === 'nid_number') {
    const n = digits(s).replace(/[ \-]/g,'')
    return /^(?:\d{10}|\d{13}|\d{17})$/.test(n) ? n : ''
  }
  if (field === 'full_name') return /^[A-Za-z][A-Za-z .'\-]{1,119}$/.test(s) ? s : ''
  if (field === 'full_name_bn') return /[\u0980-\u09FF]/.test(s) && /^[\p{L}\p{M} .:\-'’]+$/u.test(s) && s.length <= 120 ? s : ''
  if (field === 'father_name' || field === 'mother_name') {
    if (BN.test(s)) { s = bnEdges(s); return /^[\p{L}\p{M} .:\-'’]+$/u.test(s) && s.length >= 2 && s.length <= 120 ? s : '' }
    return /^[A-Za-z][A-Za-z .'\-]{1,119}$/.test(s) ? s : ''
  }
  return s.length >= 5 && s.length <= 500 && /[\p{L}]/u.test(s) ? s : ''
}
export function extractNidText(front: string, back: string, today: string): NidTextResult {
  const suggestions: NidTextResult['suggestions'] = {}, conflicts = new Set<NidField>()
  for (const [source, text] of [['front',front],['back',back]] as const) {
    const lines = text.slice(0,20000).split(/\r?\n/).map(edge).filter(Boolean)
    for (let i=0;i<lines.length;i++) {
      const hit = matchLabel(lines[i])
      if (!hit) continue
      const {field} = hit
      let raw = hit.value
      if (!raw && i+1<lines.length && !matchLabel(lines[i+1]) && !stop.test(lines[i+1])) raw = lines[++i]
      // Only explicitly labeled address; avoid inferring unlabeled address or unrelated fields.
      // The printed address runs over two or three lines on the card: the lines right under the label belong to it, up to the next label.
      if (field === 'permanent_address' && raw) {
        for (let k = 0; k < 3 && i+1 < lines.length && !matchLabel(lines[i+1]) && !stop.test(lines[i+1]) && !/<<|^[A-Z0-9<]{12,}$/.test(lines[i+1]) && lines[i+1].length <= 120; k++) raw += ' ' + lines[++i]
      }
      const value = validated(field,raw,today)
      if (!value || conflicts.has(field)) continue
      const previous = suggestions[field]
      if (previous && previous.value.toLowerCase() !== value.toLowerCase()) { delete suggestions[field]; conflicts.add(field) }
      else if (!previous) suggestions[field] = {value,source}
    }
  }
  return { suggestions, conflicts: [...conflicts] }
}
