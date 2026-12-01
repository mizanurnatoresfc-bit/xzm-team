// RP-SUPER-03 R01 — OCR fallback for a scanned (image-only) Steadfast delivery list.
// Each page is drawn in the browser and read with the existing Tesseract loader (lib/ocr.ts); nothing leaves the device.
// From the text it takes only what the import needs: parcel ids, the header totals, the date and the hub, and per parcel
// the words after its id on the same line (turned into a privacy-safe area hint by routeAddress before anything is kept).
// The result is marked with the warning 'ocr', so the screens ask a person to check it.
import type { ParsedPdf, PdfAreaRow } from './planPdf'

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const BN = '০১২৩৪৫৬৭৮৯'
const ascii = (s: string) => s.replace(/[০-৯]/g, d => String(BN.indexOf(d)))

/** Pure: OCR text of all pages → a parsed delivery list (exported for tests). */
export function parseOcrText(text: string, areaRows: PdfAreaRow[]): ParsedPdf {
  const t = ascii(text)
  const ids: number[] = []
  for (const line of t.split(/\r?\n/)) {
    const m = line.match(/#?\s?(\d{8,12})\b(.*)$/)
    if (!m) continue
    const id = Number(m[1])
    if (ids.includes(id)) continue
    ids.push(id)
    areaRows.push({ id, text: m[2].trim() })
  }
  if (!ids.length) throw new Error('No parcel rows found in the scanned list')
  const num = (re: RegExp) => { const m = t.match(re); return m ? Number(m[1]) : null }
  const declared = num(/Grand\s*Total\s*:?\s*(\d+)/i)
  const declaredNew = num(/\(\s*New\s*\)\s*:?\s*(\d+)/i)
  const declaredOld = num(/Old[^:\n]{0,30}:\s*(\d+)/i)
  const date = t.match(/Date\s*:?\s*([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})/)
  const mi = date ? MONTHS.indexOf(date[1].slice(0, 3).toLowerCase()) : -1
  const hub = t.match(/Hub\s*:?\s*(.+?)\s+Assigned/i)?.[1] ?? null
  const counts: Record<string, number> = { parcels: ids.length }
  if (declared !== null) counts.declared_parcels = declared
  if (declaredNew !== null) counts.declared_new = declaredNew
  if (declaredOld !== null) counts.declared_old = declaredOld
  return { kind: 'update_list', doc_no: '', doc_date: mi >= 0 ? `${date![3]}-${String(mi + 1).padStart(2, '0')}-${date![2].padStart(2, '0')}` : null,
    hub_text: hub, from_text: null, rider_code: null, rider_name: null, counts, parcel_ids: ids,
    warnings: ['ocr', ...(declared !== null && declared !== ids.length ? ['rows'] : [])] }
}

/** Browser: draw each page, OCR it (Bangla + English), then parse. `onProgress` gets 0..1. */
export async function readScannedPdf(file: File, areaRows: PdfAreaRow[], onProgress?: (p: number) => void): Promise<ParsedPdf> {
  const pdfjs = await import('pdfjs-dist')
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const { loadTesseract } = await import('./ocr')
  const tess = await loadTesseract()
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise
  try {
    if (doc.numPages > 30) throw new Error('The scanned file has too many pages')
    let text = ''
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n)
      const view = page.getViewport({ scale: 2 })
      const canvas = document.createElement('canvas')
      canvas.width = view.width; canvas.height = view.height
      await page.render({ canvasContext: canvas.getContext('2d')!, viewport: view }).promise
      const blob = await new Promise<Blob>((ok, no) => canvas.toBlob(b => b ? ok(b) : no(new Error('Page could not be drawn')), 'image/png'))
      const r = await tess.recognize(blob, 'eng+ben', { logger: m => { if (m.status === 'recognizing text') onProgress?.((n - 1 + m.progress) / doc.numPages) } })
      text += r.data.text + '\n'
    }
    return parseOcrText(text, areaRows)
  } finally { void doc.destroy() }
}
