// SMS gateway adapter for account-claim (REF-01a). Pure: no Deno, no network — sms.test.mjs runs it under Node.
//
// The Owner picks a provider later. Every setting is an Edge Function secret, so switching provider or format
// needs no code change and no redeploy of the app:
//
//   SMS_WEBHOOK_URL       required. Without it the gateway is "not configured" and account-claim answers 503.
//   SMS_FORMAT            json (default) | form | get
//                           json  POST application/json   {"<to>": "...", "<message>": "...", ...}
//                           form  POST x-www-form-urlencoded with the same fields
//                           get   GET  URL?<fields>       (most Bangladeshi bulk-SMS APIs)
//   SMS_WEBHOOK_TOKEN     optional. Sent as "Authorization: Bearer <token>" (json/form/get alike).
//   SMS_API_KEY           optional. Sent as a field named SMS_PARAM_KEY (default "api_key").
//   SMS_SENDER_ID         optional. Sent as a field named SMS_PARAM_SENDER (default "senderid").
//   SMS_PARAM_TO          field name for the number   (default "to")
//   SMS_PARAM_MESSAGE     field name for the text     (default "message")
//   SMS_NUMBER_STYLE      plus (default, +8801XXXXXXXXX) | 880 (8801XXXXXXXXX) | local (01XXXXXXXXX)
//   SMS_SUCCESS_TEXT      optional. Many providers answer HTTP 200 even on failure; when set, the reply body must
//                         also contain this text (e.g. "SUCCESS" or "\"response_code\":202") to count as sent.
//
// Secrets never reach the browser, the repo or a log line: the code is only in the SMS text.

export type SmsConfig = {
  url: string
  format: 'json' | 'form' | 'get'
  token?: string
  apiKey?: string
  senderId?: string
  paramTo: string
  paramMessage: string
  paramKey: string
  paramSender: string
  numberStyle: 'plus' | '880' | 'local'
  successText?: string
}

/** Reads the settings from an env getter (Deno.env.get in the function). null = SMS not configured. */
export function smsConfig(get: (name: string) => string | undefined): SmsConfig | null {
  const v = (n: string) => { const s = (get(n) ?? '').trim(); return s === '' ? undefined : s }
  const url = v('SMS_WEBHOOK_URL')
  if (!url || !/^https:\/\//i.test(url)) return null          // https only: the code must not travel in clear text
  const fmt = (v('SMS_FORMAT') ?? 'json').toLowerCase()
  const style = (v('SMS_NUMBER_STYLE') ?? 'plus').toLowerCase()
  return {
    url,
    format: fmt === 'form' || fmt === 'get' ? fmt : 'json',
    token: v('SMS_WEBHOOK_TOKEN'),
    apiKey: v('SMS_API_KEY'),
    senderId: v('SMS_SENDER_ID'),
    paramTo: v('SMS_PARAM_TO') ?? 'to',
    paramMessage: v('SMS_PARAM_MESSAGE') ?? 'message',
    paramKey: v('SMS_PARAM_KEY') ?? 'api_key',
    paramSender: v('SMS_PARAM_SENDER') ?? 'senderid',
    numberStyle: style === '880' || style === 'local' ? style : 'plus',
    successText: v('SMS_SUCCESS_TEXT'),
  }
}

/** Local 11-digit mobile (01XXXXXXXXX, as stored on the employee) in the provider's style. */
export function formatNumber(local: string, style: SmsConfig['numberStyle']): string {
  const d = local.replace(/\D/g, '').replace(/^(?:00)?880/, '0')
  if (style === 'local') return d
  if (style === '880') return '88' + d
  return '+88' + d
}

/** The HTTP request for one SMS. */
export function buildSmsRequest(cfg: SmsConfig, localPhone: string, text: string): { url: string; init: RequestInit } {
  const fields: Record<string, string> = {}
  if (cfg.apiKey) fields[cfg.paramKey] = cfg.apiKey
  if (cfg.senderId) fields[cfg.paramSender] = cfg.senderId
  fields[cfg.paramTo] = formatNumber(localPhone, cfg.numberStyle)
  fields[cfg.paramMessage] = text
  const headers: Record<string, string> = cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}

  if (cfg.format === 'get') {
    const u = new URL(cfg.url)
    for (const [k, val] of Object.entries(fields)) u.searchParams.set(k, val)
    return { url: u.toString(), init: { method: 'GET', headers } }
  }
  if (cfg.format === 'form') {
    return { url: cfg.url, init: { method: 'POST', headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString() } }
  }
  return { url: cfg.url, init: { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(fields) } }
}

/** Did the provider accept it? 2xx, and the success text when one is configured. */
export function smsAccepted(cfg: SmsConfig, status: number, body: string): boolean {
  if (status < 200 || status > 299) return false
  return cfg.successText ? body.includes(cfg.successText) : true
}
