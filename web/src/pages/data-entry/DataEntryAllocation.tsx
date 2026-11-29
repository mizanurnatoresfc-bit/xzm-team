import { useState } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import { AppShell } from '../../components/AppShell'
import { usePrefs } from '../../lib/prefs'
import {
  allocateBasicAndBatches,
  normalizeReportAdjustments,
  type AllocationBatch,
  type AllocationMember,
  type AllocationResult,
  type ReportAdjustmentRow,
} from '../../lib/dataEntryAllocation'
import './data-entry.css'

type DemoWorker = { id: string; name: string; batchId: string; memberPercent: number; present: boolean }
type DemoBatch = { id: string; name: string; percent: number }

const initialWorkers: DemoWorker[] = [
  { id: 'worker-1', name: 'কর্মী ১', batchId: 'batch-a', memberPercent: 60, present: true },
  { id: 'worker-2', name: 'কর্মী ২', batchId: 'batch-a', memberPercent: 40, present: true },
  { id: 'worker-3', name: 'কর্মী ৩', batchId: 'batch-b', memberPercent: 55, present: true },
  { id: 'worker-4', name: 'কর্মী ৪', batchId: 'batch-b', memberPercent: 45, present: true },
]

/**
 * A local-only allocation workbench. It deliberately does not call Supabase or persist data.
 * The live allocation RPC and approval flow must be added only with the dedicated server permission.
 */
export function DataEntryAllocation() {
  const { L, n } = usePrefs()
  const { can, viewAs } = useAuth()
  const [totalParcels, setTotalParcels] = useState(500)
  const [basicPoolPercent, setBasicPoolPercent] = useState(30)
  const [batches, setBatches] = useState<DemoBatch[]>([
    { id: 'batch-a', name: 'Batch A', percent: 60 },
    { id: 'batch-b', name: 'Batch B', percent: 40 },
  ])
  const [workers, setWorkers] = useState<DemoWorker[]>(initialWorkers)
  const [reportDeltas, setReportDeltas] = useState<Record<string, number>>({})
  const [nextWorker, setNextWorker] = useState(5)
  const [nextBatch, setNextBatch] = useState(3)

  if (!can('data_entry.allocation.manage')) {
    return <AppShell title={L('Basic + Batch বণ্টন', 'Basic + Batch allocation')}>
      <p role="alert">{L('এই পরীক্ষামূলক পাতা ব্যবহারের অনুমতি নেই।', 'You do not have permission to open this allocation preview.')}</p>
    </AppShell>
  }

  const present = workers.filter(worker => worker.present)
  const allocationBatches: AllocationBatch[] = batches.map(batch => ({
    id: batch.id,
    percent: batch.percent,
    members: present.filter(worker => worker.batchId === batch.id).map(worker => ({
      id: worker.id,
      name: worker.name,
      percent: worker.memberPercent,
    })),
  }))
  let allocation: AllocationResult | null = null
  let suggestions: Record<string, ReportAdjustmentRow> = {}
  let failure = ''
  try {
    allocation = allocateBasicAndBatches({
      totalParcels,
      basicPoolPercent,
      presentMembers: present.map(worker => ({ id: worker.id, name: worker.name } as AllocationMember)),
      batches: allocationBatches,
    })
    suggestions = normalizeReportAdjustments(
      Object.fromEntries(Object.entries(allocation.rows).map(([id, row]) => [id, row.total])),
      reportDeltas,
      20,
    )
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  }

  const updateWorker = (id: string, patch: Partial<DemoWorker>) =>
    setWorkers(current => current.map(worker => worker.id === id ? { ...worker, ...patch } : worker))
  const updateBatch = (id: string, patch: Partial<DemoBatch>) =>
    setBatches(current => current.map(batch => batch.id === id ? { ...batch, ...patch } : batch))
  const assignedTotal = allocation
    ? Object.values(allocation.rows).reduce((sum, row) => sum + row.total, 0)
    : 0
  const suggestedTotal = Object.values(suggestions).reduce((sum, row) => sum + row.suggested, 0)

  return <AppShell title={L('Basic + Batch বণ্টন', 'Basic + Batch allocation')}>
    <section className="panel data-entry-panel">
      <div className="data-entry-allocation-notice" role="status">
        <strong>{L('শুধু প্রিভিউ — কোনো তথ্য সংরক্ষণ হয় না', 'Preview only — nothing is saved')}</strong>
        <p>{L('এখানে নমুনা কর্মী দিয়ে হিসাব পরীক্ষা করুন। ৫০০ পার্সেল, Basic ৩০% এবং Batch A/B ৬০/৪০% শুধু উদাহরণ—অনুমোদিত সেটিং নয়। লাইভ ডাটা বা Supabase RPC ব্যবহার করা হচ্ছে না।', 'Test the calculation with sample workers. The 500 parcels, 30% Basic, and 60/40 Batch A/B values are examples only, not approved settings. No live data or Supabase RPCs are used.')}</p>
      </div>
      {viewAs && <p>{L('রোল প্রিভিউ চলছে। এটি বাস্তব অনুমোদন নয়।', 'Role preview is active. This is not a real approval.')}</p>}
      <div className="data-entry-allocation-grid">
        <label className="data-entry-field">
          {L('আজকের প্রকৃত ইনপুট (পার্সেল)', 'Today’s actual input (parcels)')}
          <input type="number" min={0} max={10000000} step={1} value={totalParcels}
            onChange={event => setTotalParcels(Number(event.currentTarget.value))} />
        </label>
        <label className="data-entry-field">
          {L('Basic Pool (%)', 'Basic pool (%)')}
          <input type="number" min={0} max={100} step={0.01} value={basicPoolPercent}
            onChange={event => setBasicPoolPercent(Number(event.currentTarget.value))} />
        </label>
      </div>
      <p className="data-entry-note">{L('Basic অংশ শুধু উপস্থিত কর্মীদের মধ্যে সমান ভাগ হবে। বাকি অংশ Batch % এবং Batch-এর ভেতরের কর্মী % অনুযায়ী ভাগ হবে।', 'The Basic pool is split equally among present workers. The remaining pool follows each Batch percentage and its member percentages.')}</p>
    </section>

    <section className="panel data-entry-panel">
      <h2>{L('Batch সেটিংস', 'Batch settings')}</h2>
      {batches.map(batch => {
        const members = present.filter(worker => worker.batchId === batch.id)
        const memberTotal = members.reduce((sum, worker) => sum + worker.memberPercent, 0)
        return <section className="data-entry-allocation-batch" key={batch.id}>
          <div className="data-entry-allocation-grid">
            <label className="data-entry-field">{L('Batch নাম', 'Batch name')}
              <input value={batch.name} maxLength={40}
                onChange={event => updateBatch(batch.id, { name: event.currentTarget.value })} />
            </label>
            <label className="data-entry-field">{L('Batch বণ্টন (%)', 'Batch allocation (%)')}
              <input type="number" min={0} max={100} step={0.01} value={batch.percent}
                onChange={event => updateBatch(batch.id, { percent: Number(event.currentTarget.value) })} />
            </label>
          </div>
          <p className="data-entry-note">{L('এই Batch-এ উপস্থিত কর্মী', 'Present workers in this Batch')}: {n(members.length)} · {L('কর্মী % যোগফল', 'Member % total')}: {n(memberTotal)}%</p>
          {members.length === 0 && <p className="da-error">{L('এই Batch-এ অন্তত একজন উপস্থিত কর্মী রাখুন অথবা কর্মীকে অন্য Batch-এ দিন।', 'Keep at least one present worker in this Batch or move the worker to another Batch.')}</p>}
        </section>
      })}
      <button type="button" className="secondary" onClick={() => {
        const id = 'batch-' + nextBatch
        setBatches(current => [...current, { id, name: 'Batch ' + String.fromCharCode(64 + nextBatch), percent: 0 }])
        setNextBatch(value => value + 1)
      }}>{L('নতুন Batch যোগ করুন', 'Add a Batch')}</button>
      <p className="data-entry-note">{L('সব সক্রিয় Batch-এর শতাংশ যোগফল ১০০% হতে হবে।', 'Active Batch percentages must total 100%.')}</p>
    </section>

    <section className="panel data-entry-panel">
      <h2>{L('কর্মী ও হাজিরা', 'Workers and attendance')}</h2>
      {workers.map(worker => <div className="data-entry-allocation-worker" key={worker.id}>
        <label className="data-entry-field">{L('কর্মীর নাম', 'Worker name')}
          <input value={worker.name} maxLength={80}
            onChange={event => updateWorker(worker.id, { name: event.currentTarget.value })} />
        </label>
        <label className="data-entry-check">
          <input type="checkbox" checked={worker.present}
            onChange={event => updateWorker(worker.id, { present: event.currentTarget.checked })} />
          {L('আজ উপস্থিত', 'Present today')}
        </label>
        <label className="data-entry-field">{L('Batch', 'Batch')}
          <select value={worker.batchId} onChange={event => updateWorker(worker.id, { batchId: event.currentTarget.value })}>
            {batches.map(batch => <option key={batch.id} value={batch.id}>{batch.name}</option>)}
          </select>
        </label>
        <label className="data-entry-field">{L('Batch-এর ভেতরে কর্মী %', 'Member % within Batch')}
          <input type="number" min={0} max={100} step={0.01} value={worker.memberPercent}
            onChange={event => updateWorker(worker.id, { memberPercent: Number(event.currentTarget.value) })} />
        </label>
        <button type="button" className="secondary" onClick={() => {
          setWorkers(current => current.filter(item => item.id !== worker.id))
          setReportDeltas(current => { const next = { ...current }; delete next[worker.id]; return next })
        }}>
          {L('বাদ দিন', 'Remove')}
        </button>
        {allocation?.rows[worker.id] && <p className="data-entry-note">
          {L('Basic', 'Basic')}: {n(allocation.rows[worker.id].basic)} · {L('Batch', 'Batch')}: {n(allocation.rows[worker.id].batch)} · {L('মোট', 'Total')}: <strong>{n(allocation.rows[worker.id].total)}</strong>
        </p>}
        {!worker.present && <p className="data-entry-note">{L('অনুপস্থিত — বণ্টনে অন্তর্ভুক্ত নয়।', 'Absent — excluded from allocation.')}</p>}
      </div>)}
      <button type="button" className="secondary" onClick={() => {
        const id = 'worker-' + nextWorker
        setWorkers(current => [...current, { id, name: 'নতুন কর্মী', batchId: batches[0]?.id ?? '', memberPercent: 0, present: true }])
        setNextWorker(value => value + 1)
      }}>{L('কর্মী যোগ করুন', 'Add worker')}</button>
    </section>

    <section className="panel data-entry-panel">
      <h2>{L('হিসাব ও রিপোর্টভিত্তিক প্রস্তাব', 'Allocation and report-based suggestion')}</h2>
      {failure && <p className="da-error" role="alert">{failure}</p>}
      {allocation && <>
        <div className="data-entry-metrics">
          <div><dt>{L('Basic Pool', 'Basic pool')}</dt><dd>{n(allocation.basicPoolParcels)}</dd></div>
          <div><dt>{L('Batch Pool', 'Batch pool')}</dt><dd>{n(allocation.performancePoolParcels)}</dd></div>
          <div><dt>{L('বরাদ্দ', 'Assigned')}</dt><dd>{n(assignedTotal)}</dd></div>
          <div><dt>{L('অবণ্টিত', 'Unassigned')}</dt><dd>{n(allocation.unassigned)}</dd></div>
        </div>
        <p>{L('প্রকৃত ইনপুট', 'Actual input')}: <strong>{n(totalParcels)}</strong> · {L('বর্তমান বরাদ্দ যোগফল', 'Current allocation total')}: <strong>{n(assignedTotal)}</strong></p>
        <h3>{L('রিপোর্টের প্রস্তাবিত পরিবর্তন (প্রতি কর্মী সর্বোচ্চ ±২০)', 'Proposed report adjustments (maximum ±20 per worker)')}</h3>
        {present.map(worker => {
          const row = suggestions[worker.id]
          return <div className="data-entry-allocation-worker" key={worker.id}>
            <strong>{worker.name}</strong>
            <div className="data-entry-allocation-grid">
              <label className="data-entry-field">{L('রিপোর্টের প্রস্তাবিত পরিবর্তন', 'Proposed report adjustment')}
                <input type="number" min={-20} max={20} step={1} value={reportDeltas[worker.id] ?? 0}
                  onChange={event => setReportDeltas(current => ({ ...current, [worker.id]: Number(event.currentTarget.value) }))} />
              </label>
              <div><span>{L('আগের', 'Previous')}: </span><strong>{n(row?.previous ?? 0)}</strong></div>
              <div><span>{L('নতুন প্রস্তাব', 'New suggestion')}: </span><strong>{n(row?.suggested ?? 0)}</strong></div>
            </div>
          </div>
        })}
        <p>{L('রিপোর্ট পরিবর্তনগুলো শূন্য-যোগফলে সমন্বয় করা হয়। তাই মোট পার্সেল অপরিবর্তিত থাকে এবং কোনো কর্মীর বরাদ্দ শূন্যের নিচে যায় না।', 'Report adjustments are normalized to zero-sum: total parcels stay unchanged and no worker allocation drops below zero.')}</p>
        <p><strong>{L('প্রস্তাবিত মোট', 'Suggested total')}: {n(suggestedTotal)}</strong></p>
      </>}
      <p className="data-entry-note">{L('এই প্রিভিউতে রিপোর্টের পরিবর্তন হাতে দেওয়া নমুনা ইনপুট। বাস্তব রিপোর্ট থেকে স্বয়ংক্রিয় শেখা, অনুমোদন, অডিট লগ এবং সংরক্ষণ এখনো সংযুক্ত নয়।', 'Report adjustments here are manually entered sample values. Automatic learning from real reports, approval, audit logging, and persistence are not connected yet.')}</p>
    </section>
  </AppShell>
}
