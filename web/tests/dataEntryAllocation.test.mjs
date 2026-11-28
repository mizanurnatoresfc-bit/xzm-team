import test from 'node:test'
import assert from 'node:assert/strict'
import { allocateBasicAndBatches, blendedPerformanceWeights, boundedReportDelta } from '../src/lib/dataEntryAllocation.ts'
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
 assert.ok(Math.abs(weights.a + weights.b - 100) < 1e-9); assert.equal(weights.a, 58.333333333333336); assert.equal(weights.b, 41.666666666666664)
})
test('Report adjustment is bounded to plus or minus twenty parcels', () => { assert.equal(boundedReportDelta(35), 20); assert.equal(boundedReportDelta(-28), -20); assert.equal(boundedReportDelta(12), 12) })
test('Invalid percentages, duplicate membership, and missing batch membership fail closed', () => {
 assert.throws(() => allocateBasicAndBatches({ totalParcels: 100, basicPoolPercent: 30, presentMembers: people, batches }))
 assert.throws(() => allocateBasicAndBatches({ totalParcels: 100, basicPoolPercent: 30, presentMembers: people, batches: [{ id: 'one', percent: 80, members: [{ id: 'a', percent: 100 }, { id: 'a', percent: 0 }] }, { id: 'two', percent: 20, members: [{ id: 'b', percent: 100 }, { id: 'c', percent: 100 }] }] }))
 assert.throws(() => allocateBasicAndBatches({ totalParcels: 100, basicPoolPercent: 30, presentMembers: people, batches: [{ id: 'one', percent: 100, members: [{ id: 'a', percent: 100 }, { id: 'b', percent: 100 }] }] }))
})
test('Zero attendance leaves the whole actual input unassigned', () => { const result = allocateBasicAndBatches({ totalParcels: 250, basicPoolPercent: 20, presentMembers: [], batches: [] }); assert.equal(result.unassigned, 250) })