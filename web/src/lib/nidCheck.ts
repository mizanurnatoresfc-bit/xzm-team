// EM-358 Phase 2 — signs that a card reading is wrong, checked on this phone before anyone relies on it.
// This is a plausibility check of the OCR suggestions, not an identity verification: it never says a card is genuine.
//   17-digit NID: its first four digits are the birth year (the 13-digit number with the year in front) → must match the date of birth
//   age far outside working age, or a date of birth in the future
//   the engine's own confidence is low, or no number was read at all

export type OcrWarn = 'nid_dob_mismatch' | 'age_low' | 'age_high' | 'low_confidence' | 'no_number'
type S = Partial<Record<'nid_number' | 'date_of_birth' | 'full_name' | 'full_name_bn' | 'permanent_address', { value: string } | undefined>>

const age = (dob: string, today: string) => {
  const [y, m, d] = dob.split('-').map(Number), [ty, tm, td] = today.split('-').map(Number)
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0)
}

export function ocrWarnings(s: S, o: { today: string; confidence?: number; minAge?: number; maxAge?: number; side?: 'front' | 'back' | 'both' }): OcrWarn[] {
  const out: OcrWarn[] = []
  const nid = s.nid_number?.value ?? '', dob = s.date_of_birth?.value ?? ''
  if (!nid && o.side !== 'back') out.push('no_number')
  if (nid.length === 17 && /^\d{4}-\d{2}-\d{2}$/.test(dob) && nid.slice(0, 4) !== dob.slice(0, 4)) out.push('nid_dob_mismatch')
  if (/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
    const a = age(dob, o.today)
    if (a < (o.minAge ?? 18)) out.push('age_low')
    else if (a > (o.maxAge ?? 70)) out.push('age_high')
  }
  if (o.confidence !== undefined && o.confidence < 55) out.push('low_confidence')
  return out
}

export const WARN_TEXT: Record<OcrWarn, readonly [string, string]> = {
  nid_dob_mismatch: ['এনআইডি নম্বরের প্রথম ৪ অঙ্ক আর জন্মসাল মেলেনি — দুটোই কার্ড দেখে মিলিয়ে নিন', 'The first 4 digits of the NID and the birth year differ — check both against the card'],
  age_low: ['পড়া জন্মতারিখে বয়স ১৮-র কম — কার্ড দেখে মিলিয়ে নিন', 'The date of birth read gives an age under 18 — check it'],
  age_high: ['পড়া জন্মতারিখে বয়স অনেক বেশি — কার্ড দেখে মিলিয়ে নিন', 'The date of birth read gives a very high age — check it'],
  low_confidence: ['ছবির লেখা পরিষ্কার পড়া যায়নি — প্রতিটি ঘর মিলিয়ে নিন, দরকারে আবার ছবি তুলুন', 'The text was hard to read — check every box, retake if needed'],
  no_number: ['কার্ড থেকে নম্বর পড়া যায়নি — নম্বরটি হাতে লিখুন', 'No number could be read — type it'],
}
