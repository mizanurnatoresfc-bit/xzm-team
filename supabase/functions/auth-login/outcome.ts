// What the Auth service's answer to a password sign-in means. Kept apart from index.ts so the rule can be tested
// without a server (auth-login.test.mjs).
//
//   'ok'           a session came back
//   'refused'      the Auth service looked at the e-mail and password and said no (HTTP 4xx): a failed sign-in,
//                  it is counted and after N of them the account is locked
//   'unavailable'  the Auth service did not judge the password at all: no answer, a network error, HTTP 5xx
//                  (502/503/504 from the gateway, 500 "context canceled" when the database is slow), 408, or 429.
//                  This says nothing about the password, so it must never be counted as a failed sign-in.
//
// Before this rule every answer without a session was counted. When the database was slow the Auth service timed
// out, each timeout was written to login_events as a failed password ("Gateway Timeout"), and five of them locked a
// correct account for 30 minutes (staging, 11-14 Dec 2026: 15 such rows on the DEMO accounts).
export type SignInOutcome = 'ok' | 'refused' | 'unavailable'

export function signInOutcome(hasSession: boolean, error: { status?: number } | null | undefined): SignInOutcome {
  if (!error) return hasSession ? 'ok' : 'unavailable'
  const status = Number(error.status)
  if (status >= 400 && status < 500 && status !== 408 && status !== 429) return 'refused'
  return 'unavailable'
}
