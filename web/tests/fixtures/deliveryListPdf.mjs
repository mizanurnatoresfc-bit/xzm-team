// An anonymised Steadfast "Delivery List Information" PDF, written byte by byte (no PDF library), for browser and staging tests.
// Laid out like the real export: a summary page (date, hub, New / Old / Grand Total), then pages of rows with the parcel id
// in the ID column and the address under CUSTOMER DETAILS. Only made-up ids and public place names go in; no name or phone
// of a real customer.
//
// Bangla text: a browser-printed PDF breaks Bangla into shaped glyphs that read back as garbage, so here every Bangla
// code point U+0980–U+09FF is written as one byte 0x80–0xFF of a Helvetica font whose ToUnicode map gives that code point back.
// The page shows placeholder glyphs; the text layer (what the app reads) is exact Unicode in logical order.

const esc = s => s.replace(/[\\()]/g, m => '\\' + m)
function encode(text) {
  let out = ''
  for (const ch of text.normalize('NFD')) {
    const c = ch.codePointAt(0)
    if (c >= 0x980 && c <= 0x9ff) out += String.fromCharCode(0x80 + (c - 0x980))
    else if (c >= 0x20 && c < 0x7f) out += ch
    else out += '?'
  }
  return out
}
const BN = /[ঀ-৿]/

/** pages: arrays of { s, x, y } in PDF points (A4, origin bottom-left). Returns the PDF bytes. */
export function pdfFromItems(pages) {
  const objs = []
  const add = body => { objs.push(body); return objs.length }
  const cmap = ['/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap', '/CMapName /XzmBn def', '/CMapType 2 def',
    '1 begincodespacerange <00> <FF> endcodespacerange', '128 beginbfchar',
    ...Array.from({ length: 128 }, (_, k) => `<${(0x80 + k).toString(16)}> <${(0x980 + k).toString(16).padStart(4, '0')}>`),
    'endbfchar', 'endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end'].join('\n')
  const catalog = add(null), pagesObj = add(null)
  const fA = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  const toU = add(`<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`)
  // every code 0x80–0xFF draws a plain glyph (an undefined glyph name makes a reader drop the character)
  const fB = add(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [128 ${'/o '.repeat(128)}] >> /ToUnicode ${toU} 0 R >>`)
  const kids = []
  for (const items of pages) {
    const ops = items.map(i => `BT /${BN.test(i.s) ? 'F2' : 'F1'} 8 Tf 1 0 0 1 ${i.x} ${i.y} Tm (${esc(encode(i.s))}) Tj ET`).join('\n')
    const bytes = Buffer.from(ops, 'latin1')
    const content = add(`<< /Length ${bytes.length} >>\nstream\n${ops}\nendstream`)
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fA} 0 R /F2 ${fB} 0 R >> >> /Contents ${content} 0 R >>`))
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'
  const offsets = []
  objs.forEach((body, i) => { offsets.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${body}\nendobj\n` })
  const xref = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** A delivery list: rows = [{ id, address }]; declared = { new, old, total } as the header says (may differ from the rows). */
export function deliveryListPdf({ date, hub, rows, declared, perPage = 20, repeatAcrossBreak = true }) {
  const [y, m, d] = date.split('-').map(Number)
  const summary = [
    { s: 'Delivery List Information', x: 40, y: 800 },
    { s: `Date: ${MONTH[m - 1]} ${d}, ${y} Hub: ${hub} Assigned By: Demo`, x: 40, y: 790 },
    { s: `Total Parcels ( New ): ${declared.new} Total Parcels ( Old from other lists ): ${declared.old} Grand Total: ${declared.total}`, x: 40, y: 780 },
  ]
  const head = [{ s: 'ID', x: 46, y: 700 }, { s: 'MERCHANT DETAILS', x: 122, y: 700 }, { s: 'INVOICE', x: 266, y: 700 }, { s: 'CUSTOMER DETAILS', x: 414, y: 700 }]
  const pages = [summary]
  for (let start = 0; start < rows.length; start += perPage) {
    // the real export sometimes repeats the last row of a page at the top of the next one: the app must count it once
    const from = repeatAcrossBreak && start > 0 ? start - 1 : start
    const list = rows.slice(from, start + perPage)
    pages.push([...head, ...list.flatMap((r, i) => [
      { s: '#' + r.id, x: 46, y: 680 - i * 30 },
      { s: 'Demo Merchant', x: 122, y: 680 - i * 30 },
      { s: r.address, x: 414, y: 666 - i * 30 },
    ])])
  }
  return pdfFromItems(pages)
}
