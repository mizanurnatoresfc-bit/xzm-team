// #383: the text a real engine gives for a photographed card is not clean. These are the shapes seen when the engine in
// web/tests/newId.browser.mjs (part 7) read the synthetic cards in tests/fixtures/nid — every value here is invented.
import test from 'node:test'
import assert from 'node:assert/strict'
import { extractNidText } from '../src/lib/nidTextParser.ts'
const today = '2026-12-12'
const values = (front, back = '') => Object.fromEntries(Object.entries(extractNidText(front, back, today).suggestions).map(([k, v]) => [k, v.value]))

test('smart card: label above the value, a stray mark from the photo edge before the Bangla name', () => {
  assert.deepEqual(values('গণপ্রজাতন্ত্রী বাংলাদেশ সরকার\nনাম\n| মোঃ নমুনা রহমান\nName\nMD NOMUNA RAHMAN\nপিতা\nমোঃ কল্পিত আলী\nDate of Birth 15 Mar 1992\nNID No. 123 456 7890'),
    { full_name_bn: 'মোঃ নমুনা রহমান', full_name: 'MD NOMUNA RAHMAN', date_of_birth: '1992-03-15', nid_number: '1234567890' })
})
test('stray marks at the ends of a labelled line are dropped; nothing inside a value is repaired', () => {
  assert.deepEqual(values('= নাম: মোছাঃ নমুনা খাতুন |\n_ Name: MST. NOMUNA KHATUN ~\n| Date of Birth: 02 Jan 1985 |\n» ID NO: 19856912345678901 «'),
    { full_name_bn: 'মোছাঃ নমুনা খাতুন', full_name: 'MST. NOMUNA KHATUN', date_of_birth: '1985-01-02', nid_number: '19856912345678901' })
  assert.deepEqual(values('NID No. 123 4S6 7890\nName: SAMPLE | PERSON'), {}, 'a wrong character inside the number or the name is not guessed')
})
test('a line of marks only between the label and its value is skipped', () => {
  assert.equal(values('নাম\n| —\nমোঃ নমুনা রহমান').full_name_bn, 'মোঃ নমুনা রহমান')
})
test('the address runs over the next lines, and stops at blood group, issue date and the machine-readable lines', () => {
  assert.equal(values('', 'এই কার্ডটি গণপ্রজাতন্ত্রী বাংলাদেশ সরকারের সম্পত্তি।\nঠিকানা: বাসা/হোল্ডিং: ১২, গ্রাম/রাস্তা: নমুনা পাড়া, ডাকঘর: নাটোর - ৬৪০০,\nনাটোর সদর, নাটোর\nরক্তের গ্রুপ / Blood Group: B+ জন্মস্থান: নাটোর\nমুদ্রণ: ০১ প্রদানের তারিখ: ১০ জানুয়ারি ২০১৮\nI<BGD1234567890<<<<<<').permanent_address,
    'বাসা/হোল্ডিং: ১২, গ্রাম/রাস্তা: নমুনা পাড়া, ডাকঘর: নাটোর - ৬৪০০, নাটোর সদর, নাটোর')
  assert.equal(values('', 'ঠিকানা: নমুনা গ্রাম, নাটোর\nI<BGD1234567890<<<<<<<<<<\n9203152M2801106BGD<<<4').permanent_address, 'নমুনা গ্রাম, নাটোর')
})
test('a date with a stray word after it is still the labelled date; a broken date is not', () => {
  assert.equal(values('Date of Birth 15 Mar 1992 |l').date_of_birth, '1992-03-15')
  assert.equal(values('Date of Birth 15 Mar 19 92').date_of_birth, undefined)
})
