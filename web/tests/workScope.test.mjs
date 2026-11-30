import test from 'node:test'
import assert from 'node:assert/strict'
import { dataEntryHub, dataEntryZone, hubAfterZoneChange, hubsInZone, workZoneOf, zoneIdsOf } from '../src/lib/workScope.ts'

const hubs = [
  { id: 'h1', zone_id: 'z1' }, { id: 'h2', zone_id: 'z1' },
  { id: 'h3', zone_id: 'z2' }, { id: 'h4', zone_id: 'z2' },
  { id: 'h5', zone_id: null },
]

test('zones are listed once, in hub order, without empty zones', () => {
  assert.deepEqual(zoneIdsOf(hubs), ['z1', 'z2'])
  assert.deepEqual(zoneIdsOf([]), [])
})

test('hubsInZone filters, and keeps everything when there is no zone', () => {
  assert.deepEqual(hubsInZone(hubs, 'z2').map(h => h.id), ['h3', 'h4'])
  assert.equal(hubsInZone(hubs, null).length, 5)
})

test('the working zone is the zone of the saved hub, or of the first hub', () => {
  assert.equal(workZoneOf(hubs, 'h3'), 'z2')
  assert.equal(workZoneOf(hubs, ''), 'z1')
  assert.equal(workZoneOf(hubs, 'gone'), 'z1')
  assert.equal(workZoneOf([], 'h1'), null)
})

test('changing the zone keeps the saved hub if it is in that zone, else opens the first hub of the zone', () => {
  assert.equal(hubAfterZoneChange(hubs, 'z1', 'h2')?.id, 'h2')
  assert.equal(hubAfterZoneChange(hubs, 'z2', 'h2')?.id, 'h3')
  assert.equal(hubAfterZoneChange(hubs, 'zX', 'h2'), undefined)
})

test('Data Entry zone follows the header when manageable, else the first manageable zone', () => {
  const zones = [{ id: 'z1' }, { id: 'z2' }]
  assert.equal(dataEntryZone(zones, hubs, 'h4')?.id, 'z2')
  assert.equal(dataEntryZone([{ id: 'z1' }], hubs, 'h4')?.id, 'z1')
  assert.equal(dataEntryZone([], hubs, 'h4'), undefined)
})

test('Data Entry hub is the header hub; otherwise the first hub is shown and the page can say so', () => {
  const list = [{ id: 'h1' }, { id: 'h2' }]
  assert.deepEqual(dataEntryHub(list, 'h2'), { hub: list[1], exact: true })
  assert.deepEqual(dataEntryHub(list, 'h9'), { hub: list[0], exact: false })
  assert.deepEqual(dataEntryHub(list, ''), { hub: list[0], exact: true })
  assert.deepEqual(dataEntryHub([], 'h1'), { hub: undefined, exact: false })
})
