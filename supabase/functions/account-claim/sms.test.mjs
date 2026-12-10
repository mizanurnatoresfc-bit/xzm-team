// Node test for the SMS adapter (no network): node --test --experimental-strip-types supabase/functions/account-claim/sms.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { smsConfig, formatNumber, buildSmsRequest, smsAccepted } from './sms.ts'

const env = (o) => (n) => o[n]

test('no URL, blank URL or plain http = not configured (account-claim answers 503)', () => {
  assert.equal(smsConfig(env({})), null)
  assert.equal(smsConfig(env({ SMS_WEBHOOK_URL: '  ' })), null)
  assert.equal(smsConfig(env({ SMS_WEBHOOK_URL: 'http://sms.example/send' })), null)
})

test('defaults keep the original JSON webhook contract', () => {
  const cfg = smsConfig(env({ SMS_WEBHOOK_URL: 'https://sms.example/send', SMS_WEBHOOK_TOKEN: 't0k' }))
  const { url, init } = buildSmsRequest(cfg, '01712345678', 'code 123456')
  assert.equal(url, 'https://sms.example/send')
  assert.equal(init.method, 'POST')
  assert.equal(init.headers.authorization, 'Bearer t0k')
  assert.equal(init.headers['content-type'], 'application/json')
  assert.deepEqual(JSON.parse(init.body), { to: '+8801712345678', message: 'code 123456' })
})

test('GET style provider: api key, sender id, own field names, 880 numbers', () => {
  const cfg = smsConfig(env({ SMS_WEBHOOK_URL: 'https://bulk.example/api?type=unicode', SMS_FORMAT: 'GET',
    SMS_API_KEY: 'k', SMS_SENDER_ID: 'XZM TEAM', SMS_PARAM_TO: 'number', SMS_PARAM_MESSAGE: 'msg', SMS_NUMBER_STYLE: '880' }))
  const { url, init } = buildSmsRequest(cfg, '01712345678', 'কোড ১২৩')
  const u = new URL(url)
  assert.equal(init.method, 'GET')
  assert.equal(init.body, undefined)
  assert.equal(u.searchParams.get('type'), 'unicode')
  assert.equal(u.searchParams.get('api_key'), 'k')
  assert.equal(u.searchParams.get('senderid'), 'XZM TEAM')
  assert.equal(u.searchParams.get('number'), '8801712345678')
  assert.equal(u.searchParams.get('msg'), 'কোড ১২৩')
  assert.equal(init.headers.authorization, undefined)
})

test('form style provider and local numbers', () => {
  const cfg = smsConfig(env({ SMS_WEBHOOK_URL: 'https://f.example/s', SMS_FORMAT: 'form', SMS_NUMBER_STYLE: 'local' }))
  const { init } = buildSmsRequest(cfg, '+8801712345678', 'x')
  assert.equal(init.headers['content-type'], 'application/x-www-form-urlencoded')
  assert.equal(new URLSearchParams(init.body).get('to'), '01712345678')
})

test('unknown format/style fall back to safe defaults', () => {
  const cfg = smsConfig(env({ SMS_WEBHOOK_URL: 'https://x.example', SMS_FORMAT: 'xml', SMS_NUMBER_STYLE: '?' }))
  assert.equal(cfg.format, 'json')
  assert.equal(cfg.numberStyle, 'plus')
})

test('number formats', () => {
  assert.equal(formatNumber('01712345678', 'plus'), '+8801712345678')
  assert.equal(formatNumber('8801712345678', 'local'), '01712345678')
  assert.equal(formatNumber('008801712345678', '880'), '8801712345678')
})

test('success needs 2xx, and the success text when configured', () => {
  const plain = smsConfig(env({ SMS_WEBHOOK_URL: 'https://x.example' }))
  assert.equal(smsAccepted(plain, 200, ''), true)
  assert.equal(smsAccepted(plain, 500, 'SUCCESS'), false)
  const strict = smsConfig(env({ SMS_WEBHOOK_URL: 'https://x.example', SMS_SUCCESS_TEXT: '"response_code":202' }))
  assert.equal(smsAccepted(strict, 200, '{"response_code":202}'), true)
  assert.equal(smsAccepted(strict, 200, '{"response_code":1007,"error":"low balance"}'), false)
})
