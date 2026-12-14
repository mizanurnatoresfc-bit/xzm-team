// সহজ অনুমোদন কেন্দ্র (/app/approvals): totals, hub grouping, worker buckets, the no-duplicate resubmit rule and month figures.
// Run:  npm run test:approvals
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  BUCKET_OF, bucketsOf, byHub, canResubmit, dhakaDate, itemKey, monthTotals, prune, selectionTotal, todayDecisions,
} from '../src/lib/approvalCenter.ts'
import { linkAllowed } from '../src/lib/navAccess.ts'

const src = f => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')
const item = (kind, id, hub, amount) => ({ key: itemKey(kind, id), kind, id, hub_id: hub, who: 'x', code: null, book: 'b', what: 'w', amount, at: '2026-12-14T03:00:00Z', evidence: null, detail: [] })

test('selection total counts only picked items, splits rider and bill', () => {
  const items = [item('rider', '1', 'h1', 500), item('bill', '1', 'h1', 120.5), item('bill', '2', 'h2', 80)]
  const t = selectionTotal(items, new Set(['rider:1', 'bill:1', 'bill:999']))
  assert.deepEqual(t, { count: 2, amount: 620.5, riders: 1, bills: 1 })
  assert.equal(itemKey('rider', '1') === itemKey('bill', '1'), false, 'a rider line and a bill with the same id are different keys')
})

test('an over-limit expense the caller wrote is never part of a selection (someone else decides it)', () => {
  const items = [item('limit', 'x', 'h1', 1200), { ...item('limit', 'y', 'h1', 900), own: true }]
  assert.deepEqual(selectionTotal(items, new Set(['limit:x', 'limit:y'])), { count: 1, amount: 1200, riders: 0, bills: 1 })
})

test('prune drops keys decided elsewhere', () => {
  const items = [item('bill', 'a', 'h', 1)]
  assert.deepEqual([...prune(new Set(['bill:a', 'bill:gone']), items)], ['bill:a'])
})

test('byHub: most waiting first, amounts summed', () => {
  const r = byHub([item('bill', '1', 'h1', 10), item('bill', '2', 'h2', 5), item('rider', '3', 'h2', 7.25)])
  assert.deepEqual(r, [{ hub_id: 'h2', count: 2, amount: 12.25 }, { hub_id: 'h1', count: 1, amount: 10 }])
})

test('today decisions use the Dhaka calendar date', () => {
  // 2026-12-13T19:30Z is 01:30 on 14 Dec in Dhaka → today; 2026-12-13T17:00Z is 23:00 on 13 Dec → not today
  const rows = [
    { status: 'added', amount: 100, reviewed_at: '2026-12-13T19:30:00Z' },
    { status: 'rejected', amount: 40, reviewed_at: '2026-12-14T05:00:00Z' },
    { status: 'added', amount: 999, reviewed_at: '2026-12-13T17:00:00Z' },
    { status: 'withdrawn', amount: 5, reviewed_at: '2026-12-14T05:00:00Z' },
  ]
  assert.deepEqual(todayDecisions(rows, '2026-12-14'), { approved: 1, approvedAmount: 100, returned: 1, returnedAmount: 40 })
  assert.equal(dhakaDate('2026-12-13T18:00:00Z'), '2026-12-14')
  assert.equal(dhakaDate('nonsense'), '')
})

test('worker buckets: submitted → pending, added → approved, rejected → returned, withdrawn hidden', () => {
  assert.deepEqual(BUCKET_OF, { submitted: 'pending', added: 'approved', rejected: 'returned', withdrawn: null })
  const b = bucketsOf([
    { id: '1', status: 'submitted', created_at: '2026-12-01' }, { id: '2', status: 'added', created_at: '2026-12-02' },
    { id: '3', status: 'rejected', created_at: '2026-12-03' }, { id: '4', status: 'withdrawn', created_at: '2026-12-04' },
    { id: '5', created_at: '2026-12-05' },
  ])
  assert.deepEqual(b.pending.map(x => x.id), ['5', '1'])
  assert.deepEqual(b.approved.map(x => x.id), ['2'])
  assert.deepEqual(b.returned.map(x => x.id), ['3'])
})

test('a returned claim can be put up again only once (no duplicate entry)', () => {
  const back = { id: 'r', status: 'rejected', expense_name: 'রিকশা', amount: 60, bill_date: '2026-12-10', created_at: '2026-12-10T05:00Z' }
  assert.equal(canResubmit(back, [back]), true)
  const again = { ...back, id: 'n', status: 'submitted', created_at: '2026-12-11T05:00Z' }
  assert.equal(canResubmit(back, [back, again]), false, 'already put up again and waiting')
  assert.equal(canResubmit(back, [back, { ...again, status: 'added' }]), false, 'already put up again and approved')
  assert.equal(canResubmit(back, [back, { ...again, status: 'rejected' }]), true, 'the second try came back too: the first may still be fixed')
  assert.equal(canResubmit(back, [back, { ...again, amount: 70 }]), true, 'a different bill does not block it')
  assert.equal(canResubmit({ ...back, status: 'submitted' }, [back]), false, 'only returned ones')
})

test('month totals per day and per hub', () => {
  const rows = [
    { hub_id: 'a', hub_name: 'A', account_date: '2026-12-01', status: 'approved', amount: 1000, expense: 100, delivery: 10, pickup: 2 },
    { hub_id: 'b', hub_name: 'B', account_date: '2026-12-01', status: 'submitted', amount: 500, expense: 300, delivery: 4, pickup: 1 },
    { hub_id: 'a', hub_name: 'A', account_date: '2026-12-02', status: 'open', amount: 200, expense: 0, delivery: 1, pickup: 0 },
  ]
  const m = monthTotals(rows)
  assert.deepEqual(m.total, { amount: 1700, expense: 400, sheets: 3 })
  assert.deepEqual(m.days.map(d => [d.date, d.sheets, d.amount, d.approved]), [['2026-12-02', 1, 200, 0], ['2026-12-01', 2, 1500, 1]])
  assert.deepEqual(m.hubs.map(h => [h.hub_id, h.expense, h.waiting, h.approved]), [['b', 300, 1, 0], ['a', 100, 0, 1]])
})

test('the page opens for everybody; it reuses the existing approval functions and adds no new RPC', () => {
  assert.equal(linkAllowed('/app/approvals', { can: () => false, menu: ['/app'] }), true, 'a role limited to the home page still opens it')
  const page = src('pages/approvals/ApprovalCenter.tsx')
  for (const call of ['da.riderAccept(', 'da.expenseApprove(', 'da.pendingApprovals(', 'da.addClaim(', 'da.rejectClaim(', 'da.saveClaim(', 'da.myClaims(', 'da.list(']) assert.ok(page.includes(call), call)
  assert.equal(/supabase\.rpc\(/.test(page), false, 'no direct RPC: only the shared da.* calls')
  assert.equal(/\.(insert|update|upsert)\(|'\)\.delete\(/.test(page), false, 'no direct table writes')
  assert.ok(src('App.tsx').includes('path="/app/approvals"'))
})
