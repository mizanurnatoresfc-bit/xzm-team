import test from 'node:test'
import assert from 'node:assert/strict'
import { extractNidText } from '../src/lib/nidTextParser.ts'
const today='2026-12-10'
const parse=(a,b='')=>extractNidText(a,b,today)
const values=r=>Object.fromEntries(Object.entries(r.suggestions).map(([k,v])=>[k,v.value]))
test('explicit Bangla and English labels, front and back',()=>{
  const r=parse('নাম: নমুনা ব্যক্তি\nName: Sample Person\nNID No: ১২৩৪৫৬৭৮৯০\nDate of Birth: 02 Jan 1997','ঠিকানা: নমুনা এলাকা, নাটোর')
  assert.deepEqual(values(r),{full_name_bn:'নমুনা ব্যক্তি',full_name:'Sample Person',nid_number:'1234567890',date_of_birth:'1997-01-02',permanent_address:'নমুনা এলাকা, নাটোর'})
  assert.equal(r.suggestions.permanent_address.source,'back')
})
// a labelled parent goes to the parent's own box (owner request, 13 Dec 2026) and never to the person's name or number
test('unlabeled digits or names do not become suggestions',()=>assert.deepEqual(values(parse('1234567890\nSample Person\nFather: Other Person')),{father_name:'Other Person'}))
test('conflicting front and back IDs require manual review',()=>{
  const r=parse('NID: 1234567890','NID: 0987654321')
  assert.deepEqual(r.conflicts,['nid_number']); assert.equal(r.suggestions.nid_number,undefined)
})
test('same ID in both sides is accepted once',()=>assert.equal(values(parse('NID: ১২৩৪৫৬৭৮৯০','NID: 12345 67890')).nid_number,'1234567890'))
test('invalid and future dates rejected',()=>{
  for(const v of ['31/02/1990','29/02/2001','11/12/2026','1990-13-01','01/01/90']) assert.equal(values(parse('DOB: '+v)).date_of_birth,undefined)
})
test('leap day and Bangla digits',()=>assert.equal(values(parse('জন্ম তারিখ: ২৯/০২/২০০০')).date_of_birth,'2000-02-29'))
test('label on its own line reads the next line only',()=>assert.equal(values(parse('Name:\nSample Person')).full_name,'Sample Person'))
test('parent label is not a name suggestion',()=>assert.equal(values(parse('Name:\nFather: Other Person')).full_name,undefined))
test('reject corrupted number; do not guess letters as digits',()=>assert.equal(values(parse('NID: 12345O7890')).nid_number,undefined))
test('valid 13 and 17 digit IDs preserve leading digits',()=>{
  for(const n of ['0123456789012','01234567890123456']) assert.equal(values(parse('NID: '+n)).nid_number,n)
})
test('conflicting duplicate label on same side is not silently selected',()=>assert.deepEqual(parse('DOB: 1990-01-01\nDOB: 1990-02-01').conflicts,['date_of_birth']))
test('no extrapolated address from other lines',()=>assert.equal(values(parse('','Place of Birth: Natore')).permanent_address,undefined))
