// REF-01a — the pure rules behind the account link and claim screens.
import test from 'node:test'
import assert from 'node:assert/strict'
import { claimLink, claimMessage, inviteMessage, passwordProblem, phoneKey, sixDigits, tokenFromLink, tokenKey } from '../src/lib/accountInviteRules.ts'

const T = 'a'.repeat(24) + '0123456789abcdef01234567'

test('phoneKey: one canonical form, same rule as the database', () => {
  assert.equal(phoneKey('01711000921'), '01711000921')
  assert.equal(phoneKey('+880 1711-000921'), '01711000921')
  assert.equal(phoneKey('8801711000921'), '01711000921')
  assert.equal(phoneKey('০১৭১১০০০৯২১'), '01711000921')
  assert.equal(phoneKey('01211000921'), null, 'not a mobile prefix')
  assert.equal(phoneKey('0171100092'), null, 'short')
  assert.equal(phoneKey('abcd'), null)
})

test('token from a link or bare, nothing else', () => {
  assert.equal(tokenKey(T.toUpperCase()), T)
  const link = claimLink('https://xzmteam.com', T)
  assert.equal(new URL(link).search, '', 'new claim links keep the token in the fragment')
  assert.equal(tokenFromLink(link), T)
  assert.equal(tokenFromLink(`https://x/account/claim?x=1&t=${T}`), T)
  assert.equal(tokenFromLink(T), T)
  assert.equal(tokenFromLink('https://x/account/claim?t=abc'), null)
  assert.equal(tokenKey(T + '0'), null)
})

test('password and code', () => {
  assert.equal(passwordProblem('12345', '12345'), 'short')
  assert.equal(passwordProblem('x'.repeat(73), 'x'.repeat(73)), 'long')
  assert.equal(passwordProblem('secret1', 'secret2'), 'mismatch')
  assert.equal(passwordProblem('secret1', 'secret1'), null)
  assert.equal(sixDigits('১২৩ ৪৫৬৭'), '123456')
})

test('every claim error has Bangla and English; tries left are shown', () => {
  for (const c of ['invalid', 'taken', 'busy', 'wait', 'too_many', 'rate_limited', 'code_wrong', 'code_expired', 'locked', 'weak_password', 'sms_not_configured', 'sms_failed', 'network', '???']) {
    const [bn, en] = claimMessage(c); assert.ok(bn && en, c)
  }
  assert.match(claimMessage('code_wrong', 3)[1], /3 tries left/)
  // an anonymous caller is never told WHY a token is no good
  assert.doesNotMatch(claimMessage('invalid')[1], /expired only|wrong phone only/)
})

test('invite errors map to plain answers', () => {
  assert.match(inviteMessage('42501', 'No mobile on record: HR must add it first')[1], /HR must add/)
  assert.match(inviteMessage('42501', 'No employee with this ID that you may prepare')[1], /may not prepare/)
  assert.match(inviteMessage('22023', 'The phone must be the mobile on the employee\'s record')[1], /on the employee’s record/)
  assert.match(inviteMessage('55000', 'This employee already has a login')[1], /already has an account/)
})
