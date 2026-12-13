// EM-358: read-only application preview PDF. Canvas preserves Bangla shaping
// using the app fonts; no document URLs, network requests, or local persistence.
import { PAY_EXTRAS, cleanPhone, type NewIdForm } from './newId'
import { download } from './xlsx'

type Row = [string, string]
type Names = { hub: string; position: string; department: string; manager: string; blood: string; category: string }
const FONT = '"Hind Siliguri", "Noto Sans Bengali", system-ui, sans-serif'
const W = 1240, H = 1754, PAD = 76

export function applicationRows(f: NewIdForm, names: Names): Row[] {
  const digits = f.nid_number.replace(/[^0-9০-৯]/g, '')
  return [
    ['Identity type / পরিচয়পত্র', f.identity === 'nid' ? 'NID' : 'Birth certificate'],
    ['Identity number / পরিচয় নম্বর', digits ? '•••• ' + digits.slice(-4) : '—'],
    ['English name / নাম', f.full_name], ['Bangla name / বাংলা নাম', f.full_name_bn],
    ['Phone / মোবাইল', cleanPhone(f.mobile)], ['Alternative phone / বিকল্প ফোন', cleanPhone(f.alt_mobile)],
    ['Date of birth / জন্মতারিখ', f.date_of_birth], ['Blood group / রক্তের গ্রুপ', names.blood],
    ['Address / ঠিকানা', f.permanent_address], ['Hub / হাব', names.hub],
    ['Designation / পদবি', names.position], ['Category / ধরন', names.category],
    ['Department / বিভাগ', names.department], ['Reporting manager / রিপোর্টিং ম্যানেজার', names.manager],
    ['Joining date / যোগদান', f.joining_date], ['Email / ইমেইল', f.email],
    ['Reference / রেফারেন্স', [f.ref_name, f.ref_code].filter(Boolean).join(' · ')],
    ['Basic salary / মূল বেতন', f.basic], ['Conveyance / যাতায়াত', f.conveyance],
    ['Commission / কমিশন', f.commission],
    ...PAY_EXTRAS.map((x): Row => [x.head + ' / ' + x.bn, f.extras[x.key] ?? '']),
    ['Reason / কারণ', f.reason], ['Remarks / মন্তব্য', f.remarks],
  ]
}

function wrap(g: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = []
  for (const paragraph of (text || '—').split(/\r?\n/)) {
    let line = ''
    for (const word of paragraph.split(/\s+/)) {
      const next = line ? line + ' ' + word : word
      if (line && g.measureText(next).width > width) { out.push(line); line = word }
      else line = next
    }
    out.push(line || '—')
  }
  return out
}

// Each page is a JPEG XObject; offsets use ASCII string lengths and Blob byte sizes.
// Produces a real PDF file, not an HTML print dialog or renamed image.
export function jpegPagesPdf(images: Blob[]): Blob {
  if (!images.length) throw new Error('No PDF pages')
  const parts: BlobPart[] = []
  const offsets: number[] = [0]
  let length = 0
  const add = (part: string | Blob) => { parts.push(part); length += typeof part === 'string' ? part.length : part.size }
  const object = (id: number, body: (write: typeof add) => void) => {
    offsets[id] = length; add(id + ' 0 obj\n'); body(add); add('\nendobj\n')
  }
  add('%PDF-1.4\n')
  object(1, w => w('<< /Type /Catalog /Pages 2 0 R >>'))
  object(2, w => w('<< /Type /Pages /Count ' + images.length + ' /Kids [' + images.map((_, i) => (3 + i * 3) + ' 0 R').join(' ') + '] >>'))
  images.forEach((image, i) => {
    const page = 3 + i * 3, img = page + 1, stream = page + 2
    object(page, w => w('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 ' + img + ' 0 R >> >> /Contents ' + stream + ' 0 R >>'))
    object(img, w => { w('<< /Type /XObject /Subtype /Image /Width ' + W + ' /Height ' + H + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + image.size + ' >>\nstream\n'); w(image); w('\nendstream') })
    const draw = 'q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n'
    object(stream, w => w('<< /Length ' + draw.length + ' >>\nstream\n' + draw + 'endstream'))
  })
  const xref = length
  add('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n')
  for (let i = 1; i < offsets.length; i++) add(String(offsets[i]).padStart(10, '0') + ' 00000 n \n')
  add('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n')
  return new Blob(parts, { type: 'application/pdf' })
}

export async function downloadApplicationPdf(f: NewIdForm, names: Names) {
  await document.fonts?.ready
  const images: Blob[] = []
  const c = document.createElement('canvas'); c.width = W; c.height = H
  const g = c.getContext('2d')
  if (!g) throw new Error('PDF canvas unavailable')
  let y = 0
  const start = () => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H)
    g.fillStyle = '#166534'; g.font = '700 32px ' + FONT; g.fillText('XZM TEAM', PAD, 100)
    g.fillStyle = '#111827'; g.font = '700 36px ' + FONT; g.fillText('নতুন আইডি আবেদন / New ID application', PAD, 162, W - PAD * 2)
    g.font = '24px ' + FONT; g.fillText('খসড়া — অনুমোদিত আইডি নয় / Draft — not an approved ID', PAD, 210, W - PAD * 2)
    g.fillStyle = '#166534'; g.fillRect(PAD, 238, W - PAD * 2, 4)
    y = 290
  }
  const finish = async () => {
    g.fillStyle = '#475569'; g.font = '22px ' + FONT
    g.fillText('Confidential • Identity number masked • Page ' + (images.length + 1), PAD, H - 64, W - PAD * 2)
    const jpeg = await new Promise<Blob | null>(resolve => c.toBlob(resolve, 'image/jpeg', 0.92))
    if (!jpeg) throw new Error('PDF image could not be prepared')
    images.push(jpeg)
  }
  start()
  for (const [label, value] of applicationRows(f, names)) {
    g.font = '28px ' + FONT
    const lines = wrap(g, value, W - PAD * 2 - 16)
    for (let i = 0; i < lines.length; i++) {
      if (y + (i === 0 ? 82 : 42) > H - 120) { await finish(); start() }
      if (i === 0) {
        g.fillStyle = '#166534'; g.font = '700 24px ' + FONT
        g.fillText(label, PAD, y, W - PAD * 2); y += 38
      }
      g.fillStyle = '#111827'; g.font = '28px ' + FONT
      g.fillText(lines[i], PAD, y, W - PAD * 2 - 16); y += 38
    }
    y += 16
  }
  await finish()
  download(jpegPagesPdf(images), 'XZM-TEAM-new-id-application.pdf')
  c.width = 0; c.height = 0
}
