// A deterministic, synthetic Delivery List for the Android system picker smoke test.
// Keep these fake IDs in sync with the Maestro review check. No server requests or personal data.
import { writeFileSync } from 'node:fs'
import { deliveryListPdf } from '../../web/tests/fixtures/deliveryListPdf.mjs'

const out = process.argv[2]
if (!out) throw new Error('Usage: node android-route-pdf-fixture.mjs OUTPUT.PDF')
const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date())
const rows = [
  { id: 97100001, address: 'ZXMNEBULARIDGE' },
  { id: 97100002, address: 'ZXMNEBULARIDGE' },
  { id: 97100003, address: 'ZXMSYNTHETICOUTPOST' },
]
writeFileSync(out, deliveryListPdf({ date, hub: 'DEMO Hub', rows, declared: { new: 2, old: 1, total: 3 } }))
