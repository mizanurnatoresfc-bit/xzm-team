// Working Zone + Hub, chosen once in the app header (WorkHubSelector). No React in here, so node can test it.
//
// The saved value is only the working HUB (lib/workHub.ts). The zone is never stored on its own: it is the zone
// of the working hub, so the two selectors can never disagree.

export type ScopeHub = { id: string; zone_id: string | null }
export type ScopeZone = { id: string }

/** Distinct zone ids in the order the hubs are listed. */
export function zoneIdsOf(hubs: readonly ScopeHub[]): string[] {
  const seen: string[] = []
  for (const hub of hubs) if (hub.zone_id && !seen.includes(hub.zone_id)) seen.push(hub.zone_id)
  return seen
}

export function hubsInZone<H extends ScopeHub>(hubs: readonly H[], zone: string | null | undefined): H[] {
  return zone ? hubs.filter(hub => hub.zone_id === zone) : [...hubs]
}

/** Zone of the saved working hub, or of the first hub when nothing (valid) is saved. */
export function workZoneOf(hubs: readonly ScopeHub[], savedHub: string): string | null {
  const hit = savedHub ? hubs.find(hub => hub.id === savedHub) : undefined
  return (hit ?? hubs[0])?.zone_id ?? null
}

/** The hub to open after the zone selector changes: the saved hub if it is already in that zone, else the zone's first hub. */
export function hubAfterZoneChange<H extends ScopeHub>(hubs: readonly H[], zone: string, savedHub: string): H | undefined {
  const inZone = hubsInZone(hubs, zone)
  return inZone.find(hub => hub.id === savedHub) ?? inZone[0]
}

/**
 * Data Entry pages follow the header. `zones` are the zones this person may manage; `hubs` are all hubs the header lists.
 * The zone is the working hub's zone when that zone is manageable, otherwise the first manageable zone.
 */
export function dataEntryZone(zones: readonly ScopeZone[], hubs: readonly ScopeHub[], savedHub: string): ScopeZone | undefined {
  const own = workZoneOf(hubs, savedHub)
  return zones.find(zone => zone.id === own) ?? zones[0]
}

/**
 * The hub a Data Entry page shows, taken from the header's working hub. `exact` is false when the working hub is not
 * one of `hubs` (for example a hub of another zone) and the first hub is shown instead, so the page can say so in plain text.
 */
export function dataEntryHub<H extends { id: string }>(hubs: readonly H[], savedHub: string): { hub: H | undefined; exact: boolean } {
  const hit = savedHub ? hubs.find(hub => hub.id === savedHub) : undefined
  return hit ? { hub: hit, exact: true } : { hub: hubs[0], exact: !savedHub && hubs.length > 0 }
}
