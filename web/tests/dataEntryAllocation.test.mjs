import test from 'node:test'
import assert from 'node:assert/strict'
import { allocateBasicAndBatches, blendedPerformanceWeights, boundedReportDelta, normalizeReportAdjustments } from '../src/lib/dataEntryAllocation.ts'
const people = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
const batches = [{ id: 'senior', percent: 60, members: [{ id: 'a', percent: 60 }, { id: 'b', percent: 40 }] }, { id: 'basic', percent: 40, members: [{ id: 'c', percent: 100 }] }]
test('Basic pool is equal by attendance; remaining actual input follows Batch and member percentages', () => {
 const result = allocateBasicAndBatches({ totalParcels: 500, basicPoolPercent: 20, presentMembers: people, batches })
 assert.equal(result.basicPoolParcels, 100); assert.equal(result.performancePoolParcels, 400)
 assert.deepEqual(result.rows, { a: { basic: 34, batch: 144, total: 178, batchId: 'senior' }, b: { basic: 33, batch: 96, total: 129, batchId: 'senior' }, c: { basic: 33, batch: 160, total: 193, batchId: 'basic' } })
 assert.equal(Object.values(result.rows).reduce((sum, row) => sum + row.total, 0), 500); assert.equal(result.unassigned, 0)
})
test('Only present staff receive parcels; absent staff are excluded from both pools', () => {
 const result = allocateBasicAndBatches({ totalParcels: 10, basicPoolPercent: 30, presentMembers: [{ id: 'a' }, { id: 'b' }], batches: [{ id: 'one', percent: 100, members: [{ id: 'a', percent: 100 }, { id: 'b', percent: 0 }] }] })
 assert.equal(result.rows.a.basic + result.rows.b.basic, 3); assert.equal(result.rows.a.total + result.rows.b.total, 10); assert.equal(result.rows.b.batch, 0)
})
test('Yesterday and seven-day learning yields normalized suggested weights only', () => {
 const weights = blendedPerformanceWeights({ a: 40, b: 20 }, { a: 30, b: 30 })
 assert.ok(Math.abs(weights.a + weights.b - 100) < 1e-9); assert.equal(weights.a, 58.333333333333336); assert.ok(Math.abs(weights.b - 41.666666666666664) < 1e-10)
})
test('Report adjustment is bounded to plus or minus twenty parcels', () => { assert.equal(boundedReportDelta(35), 20); assert.equal(boundedReportDelta(-28), -20); assert.equal(boundedReportDelta(12), 12) })
test('Invalid percentages, duplicate membership, and missing batch membership fail closed', () => {
 assert.throws(() => allocateBasicAndBatches({ totalParcels: 100, basicPoolPercent: 30, presentMembers: people, batches: [{ ...batches[0], percent: 80 }, { ...batches[1], percent: 40 }] }))
 assert.throws(() => allocateBasicAndBatches({ totalParcels: 100, basicPoolPercent: 30, presentMembers: people, batches: [{ id: 'one', percent: 80, members: [{ id: 'a', percent: 100 }, { id: 'a', percent: 0 }] }, { id: 'two', percent: 20, members: [{ id: 'b', percent: 100 }, { id: 'c', percent: 100 }] }] }))
 assert.throws(() => allocateBasicAndBatches({ totalParcels: 100, basicPoolPercent: 30, presentMembers: people, batches: [{ id: 'one', percent: 100, members: [{ id: 'a', percent: 100 }, { id: 'b', percent: 100 }] }] }))
})
test('Zero attendance leaves the whole actual input unassigned', () => { const result = allocateBasicAndBatches({ totalParcels: 250, basicPoolPercent: 20, presentMembers: [], batches: [] }); assert.equal(result.unassigned, 250) })
test('Basic-only allocation supports 100 percent Basic without batch membership', () => {
 const result = allocateBasicAndBatches({ totalParcels: 11, basicPoolPercent: 100, presentMembers: people, batches: [] })
 assert.equal(Object.keys(result.rows).length, 3)
 assert.equal(Object.values(result.rows).reduce((sum, row) => sum + row.total, 0), 11)
 assert.ok(Object.values(result.rows).every(row => row.batch === 0 && row.batchId === null))
 assert.equal(result.unassigned, 0)
})
test('Zero performance history returns zero weights without NaN', () => {
 const weights = blendedPerformanceWeights({ a: 0, b: 0 }, { a: 0, b: 0 })
 assert.deepEqual(weights, { a: 0, b: 0 })
})
test('Negative and non-finite performance inputs fail closed', () => {
 assert.throws(() => blendedPerformanceWeights({ a: -1 }, {}))
 assert.throws(() => blendedPerformanceWeights({ a: Number.NaN }, {}))
 assert.throws(() => boundedReportDelta(Number.POSITIVE_INFINITY))
})
test('Large parcel totals reconcile exactly after deterministic rounding', () => {
 const result = allocateBasicAndBatches({ totalParcels: 100003, basicPoolPercent: 17.5, presentMembers: people, batches })
 assert.equal(Object.values(result.rows).reduce((sum, row) => sum + row.total, 0), 100003)
 assert.equal(result.unassigned, 0)
})

test('Report adjustment rejects invalid maximum bounds', () => {
 assert.throws(() => boundedReportDelta(5, -1))
 assert.throws(() => boundedReportDelta(5, Number.NaN))
})


test('Report-driven suggestions are zero-sum, bounded, non-negative, and deterministic', () => {
 const result = normalizeReportAdjustments({ a: 100, b: 100, c: 50 }, { a: 35, b: -4, c: 0 })
 assert.deepEqual(result, {
  a: { previous: 100, delta: 14, suggested: 114 },
  b: { previous: 100, delta: -9, suggested: 91 },
  c: { previous: 50, delta: -5, suggested: 45 },
 })
 assert.equal(Object.values(result).reduce((sum, row) => sum + row.previous, 0), Object.values(result).reduce((sum, row) => sum + row.suggested, 0))
 assert.ok(Object.values(result).every(row => Math.abs(row.delta) <= 20 && row.suggested >= 0))
})
test('Report normalization respects zero floor and redistributes without inventing parcels', () => {
 const result = normalizeReportAdjustments({ a: 0, b: 100 }, { a: 20, b: 0 })
 assert.equal(result.a.suggested + result.b.suggested, 100)
 assert.ok(result.a.suggested >= 0 && result.b.suggested >= 0)
 assert.ok(Math.abs(result.a.delta) <= 20 && Math.abs(result.b.delta) <= 20)
})
test('Report normalization rejects unknown employees, invalid prior allocations, and invalid bounds', () => {
 assert.throws(() => normalizeReportAdjustments({ a: 10 }, { b: 1 }))
 assert.throws(() => normalizeReportAdjustments({ a: -1 }, {}))
 assert.throws(() => normalizeReportAdjustments({ a: 10 }, { a: Number.NaN }))
 assert.throws(() => normalizeReportAdjustments({ a: 10 }, {}, 1.5))
})
test('Report normalization with one employee removes unsupported net changes', () => {
 const result = normalizeReportAdjustments({ a: 10 }, { a: 20 })
 assert.deepEqual(result, { a: { previous: 10, delta: 0, suggested: 10 } })
})
