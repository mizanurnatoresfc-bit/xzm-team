// OCR for payment screenshots, bills, parcel labels and NID cards. Runs in the browser with Tesseract.js, loaded on first use.
// The result is only a proposal: the form shows it, a person checks it and ticks "I have checked",
// and the database refuses to submit a sheet while any OCR value is unchecked.
import type { OcrResult, Template, Category } from './dailyAccounts'

// #383: the engine, its worker, the WASM core and the Bangla + English models are part of this site (/ocr/<versions>/, copied from the
// pinned npm packages by vite.config.ts). Nothing is fetched from a CDN at run time, and no picture or text leaves the phone.
type Job = { data: { text: string; confidence: number } }
type TessWorker = { recognize: (img: File | Blob) => Promise<Job>; terminate: () => Promise<unknown> }
type Tess = { createWorker: (langs: string[], oem: number, opts: Record<string, unknown>) => Promise<TessWorker> }

/** Which part failed, so the page can say it and offer the right way out: the engine files, the wait, or the picture. */
export type OcrFailure = 'engine' | 'timeout' | 'image'
export class OcrError extends Error {
  kind: OcrFailure
  constructor(kind: OcrFailure, message: string) { super(message); this.name = 'OcrError'; this.kind = kind }
}
/** 'engine' = getting the reader ready (first use downloads about 8 MB once, then the phone keeps it); 'read' = reading the picture. */
export type OcrStage = 'engine' | 'read'

export const OCR_DIR = typeof __OCR_DIR__ === 'string' ? __OCR_DIR__ : '/ocr'
const ENGINE_WAIT_MS = 120_000, READ_WAIT_MS = 120_000, IDLE_MS = 90_000
const ENGINE_STEPS: Record<string, [number, number]> = {
  'loading tesseract core': [0, 0.35], 'initializing tesseract': [0.35, 0.4], 'loading language traineddata': [0.4, 0.9], 'initializing api': [0.9, 1],
}

let loading: Promise<Tess> | null = null
export function loadTesseract(): Promise<Tess> {
  const w = window as unknown as { Tesseract?: Tess }
  if (w.Tesseract) return Promise.resolve(w.Tesseract)
  loading ??= import('tesseract.js').then(m => ((m as { default?: unknown }).default ?? m) as unknown as Tess).catch(e => { loading = null; throw e })
  return loading
}

let engine: { key: string; worker: Promise<TessWorker> } | null = null
let report: ((p: number, stage: OcrStage) => void) | undefined
let idle = 0
let busy = 0   // readings in hand: the idle timer of a warm-up never stops an engine that is reading
let queue: Promise<unknown> = Promise.resolve()

/** Lets go of the engine (about 100 MB of memory on a phone). The next reading starts it again from the phone's own copy. */
export function stopOcr() {
  window.clearTimeout(idle)
  const old = engine; engine = null
  void old?.worker.then(w => w.terminate()).catch(() => undefined)
}

function waitFor<T>(p: Promise<T>, ms: number, fail: () => OcrError): Promise<T> {
  return new Promise<T>((ok, no) => {
    const t = window.setTimeout(() => no(fail()), ms)
    p.then(v => { window.clearTimeout(t); ok(v) }, e => { window.clearTimeout(t); no(e) })
  })
}

function workerFor(langs: string[]): Promise<TessWorker> {
  const key = langs.join('+')
  if (engine?.key === key) return engine.worker
  stopOcr()
  const worker = new Promise<TessWorker>((ok, no) => {
    loadTesseract().then(T => T.createWorker(langs, 1, {
      workerPath: `${OCR_DIR}/worker.min.js`, corePath: OCR_DIR, langPath: OCR_DIR, workerBlobURL: false,
      logger: (m: { status: string; progress: number }) => {
        if (m.status === 'recognizing text') report?.(m.progress, 'read')
        else { const s = ENGINE_STEPS[m.status]; if (s) report?.(s[0] + (s[1] - s[0]) * (m.progress || 0), 'engine') }
      },
      errorHandler: (e: unknown) => no(e),
    })).then(ok, no)
  })
  engine = { key, worker }
  return worker
}

async function recognize(file: File | Blob, langs: string[], onProgress?: (p: number, stage: OcrStage) => void): Promise<Job> {
  window.clearTimeout(idle)
  busy++
  report = onProgress
  onProgress?.(0, 'engine')
  let w: TessWorker
  try {
    w = await waitFor(workerFor(langs), ENGINE_WAIT_MS, () => new OcrError('engine', 'OCR টুল লোড হতে বেশি সময় লাগছে — ইন্টারনেট দেখে আবার চেষ্টা করুন।'))
  } catch (e) {
    busy--
    stopOcr()
    throw e instanceof OcrError ? e : new OcrError('engine', 'OCR টুল লোড করা যায়নি — ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন।')
  }
  try {
    onProgress?.(0, 'read')
    return await waitFor(w.recognize(file), READ_WAIT_MS, () => new OcrError('timeout', 'ছবি পড়তে বেশি সময় লাগছে — আবার চেষ্টা করুন।'))
  } catch (e) {
    stopOcr()   // a worker that hung or broke is not used again
    throw e instanceof OcrError ? e : new OcrError('image', 'এই ছবিটি পড়া যায়নি — পরিষ্কার ছবি দিয়ে আবার চেষ্টা করুন।')
  } finally {
    busy--
    report = undefined
    if (engine) idle = window.setTimeout(stopOcr, IDLE_MS)
  }
}

/** Starts the engine before the first picture (New ID, step 1): its files — about 6 MB the first time, the phone's own copy after
 *  that — load while the card is being photographed instead of after. Quiet: a failure here shows nothing, the reading itself
 *  starts the engine again and reports. Skipped when the phone asks to save data. Unused, the engine is let go like after a reading. */
export function warmOcr(languages: string) {   // the same languages, in the same order, as the reading that follows: another set is another engine
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return
  const langs = languages.split('+').map(s => s.trim()).filter(Boolean)
  if (engine?.key === langs.join('+')) return
  window.clearTimeout(idle)
  const w = workerFor(langs)
  w.then(() => { if (engine?.worker === w && !busy) idle = window.setTimeout(stopOcr, IDLE_MS) },
    () => { if (engine?.worker === w && !busy) stopOcr() })
}

/** Reads the text of a picture on this device. One reading at a time; the engine is kept for the next picture (front, then back). */
export async function readImage(file: File, languages = 'eng+ben', onProgress?: (p: number, stage: OcrStage) => void) {
  if (!file.type.startsWith('image/')) throw new OcrError('image', 'OCR শুধু ছবিতে চলে (JPG/PNG)। পিডিএফ হলে তথ্য নিজে লিখুন।')
  const langs = languages.split('+').map(s => s.trim()).filter(Boolean)
  const job = queue.then(() => recognize(file, langs.length ? langs : ['eng'], onProgress))
  queue = job.catch(() => undefined)
  const { data } = await job
  return { text: data.text, confidence: Math.round(data.confidence) }
}

const toLatin = (s: string) => s.replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
const money = (s: string) => Number(s.replace(/,/g, ''))

export function findAmount(t: string): number | null {
  const labeled = t.match(/(?:amount|total|tk\.?|taka|৳|bdt|টাকা|মোট|পরিমাণ)\s*[:=]?\s*(?:tk\.?|৳|bdt)?\s*([\d,]+(?:\.\d{1,2})?)/i)
  if (labeled) return money(labeled[1])
  const all = [...t.matchAll(/(?:৳|tk\.?|bdt)\s*([\d,]+(?:\.\d{1,2})?)/gi)].map(m => money(m[1]))
  return all.length ? Math.max(...all) : null
}
function findDate(t: string): string | null {
  let m = t.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = t.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  const mon = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
  m = t.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*,?\s+(\d{4})/)
  if (m && mon.includes(m[2].toLowerCase())) return `${m[3]}-${String(mon.indexOf(m[2].toLowerCase()) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return null
}

// The main site's payment page, and bKash / Nagad / Rocket / bank screenshots.
export function parsePayment(raw: string, confidence: number): OcrResult {
  const t = toLatin(raw)
  // Payment ID: the main site writes it as "Payment SFC-33223762"; older slips use MP-000123.
  const pay = t.match(/\bpayment\s+([A-Z]{2,5}[-\s]?\d{4,})\b/i)
    || t.match(/(?:payment\s*(?:id|no\.?|ref(?:erence)?)|পেমেন্ট\s*আইডি)\s*[:#]?\s*([A-Z]{0,5}-?\d{4,})/i)
    || t.match(/\b((?:MP|SFC)-\d{3,})\b/i)
  // Transaction: "transaction #52655971" on the main site, "TrxID 9F2K..." on the wallets.
  const txn = t.match(/(?:transaction|trx\s*id|txn\s*id|ট্রানজেকশন\s*আইডি)\s*[:#]?\s*([A-Z0-9]{5,20})/i)
  // Who took the cash: "Paid 14 Nov 2026, 11:28 AM to AFRIN by Maruful OSD".
  const payee = t.match(/\bpaid\b[^\n]*?\bto\s+([A-Za-z0-9&.\- ]{2,40}?)\s+by\b/i)
    || t.match(/(?:collects the cash|code goes to)[^A-Za-z0-9]*([A-Za-z0-9&.\- ]{2,40})/i)
  const byWhom = t.match(/\bpaid\b[^\n]*?\bby\s+([A-Za-z0-9&.\- ]{2,40})/i)
  const booked = t.match(/booked from\s+([A-Za-z0-9&. ]{2,40})/i)
  const clean = (x: string) => x.replace(/\s+/g, ' ').replace(/^[-.\s]+|[-.,\s]+$/g, '').trim()
  // the date the cash actually went out beats the date the payment was created
  const paidOn = t.match(/\bpaid\s+(\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{4}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})/i)
  return {
    transaction_id: txn ? txn[1].toUpperCase() : null,
    payment_ref: pay ? clean(pay[1]).replace(/\s/g, '-').toUpperCase() : null,
    payee: payee ? clean(payee[1]) : null,
    paid_by: byWhom ? clean(byWhom[1]) : null,
    account: booked ? clean(booked[1]) : null,
    amount: findAmount(t), payment_date: (paidOn && findDate(paidOn[1])) || findDate(t),
    confidence, text: raw.slice(0, 2000),
  }
}

// Bills and memos. Expense name and category come from the templates' keywords where possible.
export function parseBill(raw: string, confidence: number, templates: Template[], categories: Category[]): OcrResult {
  const t = toLatin(raw)
  const low = t.toLowerCase()
  const bill = t.match(/(?:bill|memo|invoice|cash\s*memo|বিল|মেমো|ইনভয়েস)\s*(?:no\.?|number|নং|নম্বর)?\s*[:#]?\s*([A-Z0-9/-]{2,20})/i)
  const ref = t.match(/(?:ref(?:erence)?|রেফ(?:ারেন্স)?)\s*(?:no\.?|নং)?\s*[:#]?\s*([A-Z0-9/-]{2,20})/i)
  const tpl = templates.find(x => x.status === 'active' && x.keywords.some(k => k && low.includes(k.toLowerCase())))
  const cat = tpl?.category ?? categories.find(c => low.includes(c.en.toLowerCase()) || (c.bn && raw.includes(c.bn)))?.code ?? null
  const firstLine = raw.split('\n').map(s => s.trim()).find(s => s.length > 3 && /[A-Za-zঀ-৿]/.test(s)) ?? null
  return { expense_name: tpl?.name ?? firstLine, template_id: tpl?.id ?? null, category: cat, bill_no: bill ? bill[1] : null,
           reference_no: ref ? ref[1] : null, amount: findAmount(t), bill_date: findDate(t), confidence, text: raw.slice(0, 2000) }
}

// ---- Parcel labels: read the parcel ID from a label screenshot or photo, so nobody has to type it. ----
/** ID-looking pieces of text, the most likely first. Phone numbers and dates are left out. */
export function labelIds(raw: string): string[] {
  const t = toLatin(raw).toUpperCase()
  const out: string[] = []
  const add = (s: string) => {
    const v = s.replace(/^[-#:.\s]+|[-.\s]+$/g, '')
    if (v.length < 6 || v.length > 24 || !/\d{4}/.test(v)) return
    if (/^(?:\+?88)?01[3-9]\d{8}$/.test(v) || /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}$/.test(v)) return
    if (!out.includes(v)) out.push(v)
  }
  for (const m of t.matchAll(/(?:PARCEL|CONSIGNMENT|TRACKING|INVOICE|ORDER|\bCN|\bID)\s*(?:ID|NO\.?|NUMBER|CODE)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{5,23})/g)) add(m[1])
  for (const m of t.matchAll(/\b[A-Z]{0,6}-?\d{6,}[A-Z0-9]*\b/g)) add(m[0])
  return out.slice(0, 5)
}

type Detector = { detect: (src: ImageBitmapSource) => Promise<Array<{ rawValue: string }>> }
/** Barcode / QR first (instant, where the browser can do it), then the printed text. Empty list = nothing readable. */
export async function readLabel(file: File, onProgress?: (p: number) => void): Promise<string[]> {
  const Ctor = (window as unknown as { BarcodeDetector?: new () => Detector }).BarcodeDetector
  if (Ctor && typeof createImageBitmap === 'function') {
    try {
      const codes = await new Ctor().detect(await createImageBitmap(file))
      const ids = codes.map(c => c.rawValue.trim()).flatMap(v => /^[\w-]{4,40}$/.test(v) ? [v.toUpperCase()] : labelIds(v))
      if (ids.length) return [...new Set(ids)].slice(0, 5)
    } catch { /* fall through to reading the text */ }
  }
  const { text } = await readImage(file, 'eng', onProgress)
  return labelIds(text)
}
