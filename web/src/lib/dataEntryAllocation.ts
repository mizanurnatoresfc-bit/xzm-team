export type AllocationMember = { id: string; name?: string }
export type AllocationBatch = { id: string; percent: number; members: Array<AllocationMember & { percent: number }> }
export type AllocationInput = { totalParcels: number; basicPoolPercent: number; presentMembers: AllocationMember[]; batches: AllocationBatch[] }
export type AllocationResult = { totalParcels: number; basicPoolParcels: number; performancePoolParcels: number; rows: Record<string, { basic: number; batch: number; total: number; batchId: string | null }>; batches: Record<string, number>; unassigned: number }

function splitByWeights(total: number, items: Array<{ id: string; weight: number }>) {
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('Parcel total must be a non-negative safe integer')
  if (items.some(item => !Number.isFinite(item.weight) || item.weight < 0)) throw new Error('Weights must be finite and non-negative')
  const weightTotal = items.reduce((sum, item) => sum + item.weight, 0)
  if (total === 0) return Object.fromEntries(items.map(item => [item.id, 0]))
  if (weightTotal <= 0) throw new Error('At least one positive allocation weight is required')
  const parts = items.map(item => { const exact = total * item.weight / weightTotal; return { id: item.id, value: Math.floor(exact), fraction: exact - Math.floor(exact) } })
  let remaining = total - parts.reduce((sum, part) => sum + part.value, 0)
  const order = [...parts].sort((a, b) => b.fraction - a.fraction || a.id.localeCompare(b.id))
  for (let i = 0; i < remaining; i++) order[i].value += 1
  return Object.fromEntries(parts.map(part => [part.id, part.value]))
}
function assertPercentTotal(label: string, values: number[]) {
  if (values.some(value => !Number.isFinite(value) || value < 0 || value > 100)) throw new Error(label + ' percentages must be between 0 and 100')
  if (Math.abs(values.reduce((sum, value) => sum + value, 0) - 100) > 0.000001) throw new Error(label + ' percentages must total 100')
}

/** Basic is an equal attendance-based pool; the remainder follows Batch and member percentages. */
export function allocateBasicAndBatches(input: AllocationInput): AllocationResult {
  const { totalParcels, basicPoolPercent, presentMembers, batches } = input
  if (!Number.isSafeInteger(totalParcels) || totalParcels < 0) throw new Error('Actual input must be a non-negative whole number')
  if (!Number.isFinite(basicPoolPercent) || basicPoolPercent < 0 || basicPoolPercent > 100) throw new Error('Basic pool percentage must be between 0 and 100')
  const ids = presentMembers.map(member => member.id)
  if (ids.some(id => !id) || new Set(ids).size !== ids.length) throw new Error('Present employee IDs must be unique and non-empty')
  const present = new Set(ids)
  const assigned = batches.flatMap(batch => batch.members.map(member => member.id))
  if (new Set(assigned).size !== assigned.length) throw new Error('An employee can belong to only one active batch per allocation')
  if (assigned.some(id => !present.has(id))) throw new Error('Only present employees may receive batch parcels')
  const basicPoolParcels = Math.floor(totalParcels * basicPoolPercent / 100)
  const performancePoolParcels = totalParcels - basicPoolParcels
  const basicShares = presentMembers.length ? splitByWeights(basicPoolParcels, presentMembers.map(member => ({ id: member.id, weight: 1 }))) : {}
  if (batches.length) {
    if (assigned.length !== presentMembers.length) throw new Error('Every present employee must belong to exactly one batch')
    assertPercentTotal('Batch', batches.map(batch => batch.percent))
    for (const batch of batches) { if (!batch.id || !batch.members.length) throw new Error('Each active batch needs an ID and at least one present member'); assertPercentTotal('Member in batch ' + batch.id, batch.members.map(member => member.percent)) }
  } else if (performancePoolParcels > 0 && presentMembers.length) {
    throw new Error('A batch configuration is required for the performance pool')
  }
  const batchShares = batches.length && performancePoolParcels ? splitByWeights(performancePoolParcels, batches.map(batch => ({ id: batch.id, weight: batch.percent }))) : Object.fromEntries(batches.map(batch => [batch.id, 0]))
  const rows: AllocationResult['rows'] = {}
  for (const member of presentMembers) rows[member.id] = { basic: basicShares[member.id] ?? 0, batch: 0, total: basicShares[member.id] ?? 0, batchId: null }
  const batchTotals: Record<string, number> = {}
  for (const batch of batches) {
    const batchTotal = batchShares[batch.id] ?? 0; batchTotals[batch.id] = batchTotal
    const memberShares = splitByWeights(batchTotal, batch.members.map(member => ({ id: member.id, weight: member.percent })))
    for (const member of batch.members) { const basic = basicShares[member.id] ?? 0; const batchParcels = memberShares[member.id] ?? 0; rows[member.id] = { basic, batch: batchParcels, total: basic + batchParcels, batchId: batch.id } }
  }
  const assignedTotal = Object.values(rows).reduce((sum, row) => sum + row.total, 0)
  return { totalParcels, basicPoolParcels, performancePoolParcels, rows, batches: batchTotals, unassigned: totalParcels - assignedTotal }
}

/** Learning signal only: yesterday + rolling seven-day average never create extra parcels. */
export function blendedPerformanceWeights(yesterday: Record<string, number>, sevenDayAverage: Record<string, number>, yesterdayWeight = 0.5) {
  if (!Number.isFinite(yesterdayWeight) || yesterdayWeight < 0 || yesterdayWeight > 1) throw new Error('Yesterday weight must be between 0 and 1')
  const ids = [...new Set([...Object.keys(yesterday), ...Object.keys(sevenDayAverage)])].sort()
  const scores = ids.map(id => { const y = yesterday[id] ?? 0; const avg = sevenDayAverage[id] ?? 0; if (![y, avg].every(value => Number.isFinite(value) && value >= 0)) throw new Error('Performance values must be finite and non-negative'); return { id, score: y * yesterdayWeight + avg * (1 - yesterdayWeight) } })
  const total = scores.reduce((sum, item) => sum + item.score, 0)
  return total === 0 ? Object.fromEntries(scores.map(item => [item.id, 0])) : Object.fromEntries(scores.map(item => [item.id, item.score / total * 100]))
}
export function boundedReportDelta(suggestedDelta: number, maxDelta = 20) {
  if (!Number.isFinite(suggestedDelta) || !Number.isFinite(maxDelta) || maxDelta < 0) throw new Error('Adjustment values must be finite and maxDelta non-negative')
  return Math.max(-maxDelta, Math.min(maxDelta, Math.trunc(suggestedDelta)))
}

export type ReportAdjustmentRow = { previous: number; delta: number; suggested: number }

/**
 * Normalize report-driven per-person changes into a zero-sum redistribution.
 * Every suggested value stays non-negative, each person's delta stays within
 * +/- maxDelta, and the sum of suggested parcels exactly equals the previous total.
 * Residual normalization is deterministic and round-robin by employee ID.
 */
export function normalizeReportAdjustments(
  previous: Record<string, number>,
  proposedDeltas: Record<string, number>,
  maxDelta = 20,
): Record<string, ReportAdjustmentRow> {
  if (!Number.isSafeInteger(maxDelta) || maxDelta < 0) throw new Error('maxDelta must be a non-negative safe integer')
  const ids = Object.keys(previous).sort()
  if (Object.keys(proposedDeltas).some(id => !Object.prototype.hasOwnProperty.call(previous, id))) {
    throw new Error('Report adjustments may only reference employees in the previous allocation')
  }
  for (const id of ids) {
    if (!Number.isSafeInteger(previous[id]) || previous[id] < 0) throw new Error('Previous allocations must be non-negative safe integers')
    const proposed = proposedDeltas[id] ?? 0
    if (!Number.isFinite(proposed)) throw new Error('Proposed report adjustments must be finite')
  }
  const deltas: Record<string, number> = {}
  for (const id of ids) {
    const proposed = Math.trunc(proposedDeltas[id] ?? 0)
    deltas[id] = Math.max(-Math.min(maxDelta, previous[id]), Math.min(maxDelta, proposed))
  }

  let residual = -ids.reduce((sum, id) => sum + deltas[id], 0)
  while (residual !== 0) {
    const direction = residual > 0 ? 1 : -1
    const eligible = ids.filter(id => direction > 0
      ? deltas[id] < maxDelta
      : deltas[id] > -Math.min(maxDelta, previous[id]))
    if (eligible.length === 0) throw new Error('Report adjustments cannot be reconciled within the configured bounds')
    for (const id of eligible) {
      if (residual === 0) break
      deltas[id] += direction
      residual -= direction
    }
  }

  return Object.fromEntries(ids.map(id => [id, {
    previous: previous[id],
    delta: deltas[id],
    suggested: previous[id] + deltas[id],
  }]))
}
