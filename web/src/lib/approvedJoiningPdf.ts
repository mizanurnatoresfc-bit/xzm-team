// EM-358: local A4 PDF of an existing approved joining record. No new database read or write.
import type { RecordFile } from './lifecycle'

const W = 1190, H = 1684, M = 76
const FONT = '"Hind Siliguri", "Noto Sans Bengali", system-ui, sans-serif'

// Use browser text shaping for Bangla. Each page is a JPEG, embedded in a real PDF.
// No external service, font download, personal metadata or browser storage.
function wrap(g: CanvasRenderingContext2D, value: string, width: number): string[] {
  const lines: string[] = []
  for (const paragraph of value.split(/\r?\n/)) {
    let line = ''
    for (const word of paragraph.split(/\s+/)) {
      if (!word) continue
      const next = line ? line + ' ' + word : word
      if (g.measureText(next).width <= width) { line = next; continue }
      if (line) lines.push(line)
      line = ''
      // Break exceptionally long unspaced values without dropping characters.
      for (const ch of Array.from(word)) {
        if (line && g.measureText(line + ch).width > width) { lines.push(line); line = '' }
        line += ch
      }
    }
    lines.push(line)
  }
  return lines
}

export function jpegPagesPdf(pages: Blob[]): Blob {
  if (!pages.length) throw new Error('No PDF pages')
  const parts: BlobPart[] = []
  const offsets: number[] = [0]
  let length = 0
  const add = (s: string | Blob) => { parts.push(s); length += typeof s === 'string' ? new TextEncoder().encode(s).length : s.size }
  const obj = (id: number, value: string) => { offsets[id] = length; add(id + ' 0 obj\n' + value + '\nendobj\n') }
  add('%PDF-1.4\n')
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  obj(2, '<< /Type /Pages /Count ' + pages.length + ' /Kids [' + pages.map((_, i) => (3+i*3)+' 0 R').join(' ') + '] >>')
  pages.forEach((jpeg, i) => {
    const p = 3+i*3, image = p+1, stream = p+2
    obj(p, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 '+image+' 0 R >> >> /Contents '+stream+' 0 R >>')
    offsets[image] = length
    add(image+' 0 obj\n<< /Type /XObject /Subtype /Image /Width '+W+' /Height '+H+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpeg.size+' >>\nstream\n')
    add(jpeg); add('\nendstream\nendobj\n')
    const draw = 'q\n595 0 0 842 0 0 cm\n/Im0 Do\nQ\n'
    obj(stream, '<< /Length '+draw.length+' >>\nstream\n'+draw+'endstream')
  })
  const xref = length
  add('xref\n0 '+offsets.length+'\n0000000000 65535 f \n')
  for (const offset of offsets.slice(1)) add(String(offset).padStart(10,'0')+' 00000 n \n')
  add('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n')
  return new Blob(parts, { type: 'application/pdf' })
}

export async function approvedJoiningPdf(record: RecordFile): Promise<Blob> {
  if (record.kind !== 'joining') throw new Error('Expected approved joining record')
  try { await document.fonts?.ready } catch { /* use device fonts */ }
  const pages: Blob[] = []
  const c = document.createElement('canvas'); c.width = W; c.height = H
  const g = c.getContext('2d')
  if (!g) throw new Error('PDF canvas unavailable')
  let y = 0
  function start() {
    g!.fillStyle = '#fff'; g!.fillRect(0, 0, W, H)
    g!.fillStyle = '#14532d'; g!.font = 'bold 38px '+FONT
    g!.fillText('XZM TEAM', M, M+35)
    g!.fillStyle = '#111827'; g!.font = 'bold 32px '+FONT
    g!.fillText('অনুমোদিত নতুন আইডি / Approved New ID', M, M+95)
    g!.fillStyle = '#475569'; g!.font = '24px '+FONT
    g!.fillText('Confidential · Approved joining record · Page '+(pages.length+1), M, M+145)
    g!.fillStyle = '#15803d'; g!.fillRect(M,M+170,W-2*M,4)
    y = M+210
  }
  async function finish() {
    const blob = await new Promise<Blob | null>(resolve => c.toBlob(resolve, 'image/jpeg', 0.92))
    if (!blob) throw new Error('PDF image creation failed')
    pages.push(blob)
  }
  try {
    start()
    const fields: Array<[string, string]> = [
      ['Record no.',record.record_no], ['Official ID',record.employee_code ?? '—'],
      ['Approved date',record.action_date],
      ...record.heads.map((h,i): [string,string] => [h, String(record.cells[i] ?? '—')]).filter(([h]) => h.trim() !== ''),
    ]
    for (const [label,value] of fields) {
      g.font = 'bold 26px '+FONT
      const labels = wrap(g,label,W-2*M-24)
      g.font = '30px '+FONT
      const values = wrap(g,value,W-2*M-24)
      for (const [lines,bold] of [[labels,true],[values,false]] as const) {
        for (const line of lines) {
          if (y+52 > H-M) { await finish(); start() }
          g.font = (bold ? 'bold 26px ' : '30px ')+FONT
          g.fillStyle = bold ? '#475569' : '#111827'
          g.fillText(line,M+12,y); y += 44
        }
      }
      y += 20
      if (y < H-M) { g.fillStyle = '#e2e8f0'; g.fillRect(M,y-8,W-2*M,2) }
      y += 22
    }
    await finish()
    return jpegPagesPdf(pages)
  } finally { c.width = 0; c.height = 0 }
}
