// Shared helpers for the workspace capacity model.
//
// Source of truth is the server query `org.capacities` — it walks
// every open ticket in the org once, splits the score across each
// ticket's assignees, and returns a per-user capacity %. Pages then
// look up their own members against the returned map.

export function capacityTone(pct: number): string {
  return pct >= 90 ? 'bg-capacity-full' : pct >= 70 ? 'bg-capacity-high' : 'bg-capacity-normal';
}

export interface MemberCapacity {
  userId: string;
  openPoints: number;
  capacityPct: number;
}

export type CapacityMap = Map<string, { capacityPct: number; openPoints: number }>;

export function toCapacityMap(members: readonly MemberCapacity[] | undefined): CapacityMap {
  const map: CapacityMap = new Map();
  for (const m of members ?? []) {
    map.set(m.userId, { capacityPct: m.capacityPct, openPoints: m.openPoints });
  }
  return map;
}

export function capacityFor(
  caps: CapacityMap,
  member: { id: string; availability: string },
): { capacityPct: number; openPoints: number } {
  // ON_LEAVE members are shown as 0 regardless of any stale ticket
  // assignments — they're not picking work up while away.
  if (member.availability === 'ON_LEAVE') return { capacityPct: 0, openPoints: 0 };
  return caps.get(member.id) ?? { capacityPct: 0, openPoints: 0 };
}

/**
 * Team capacity = arithmetic mean of member capacities, skipping
 * ON_LEAVE members so a single absentee doesn't drag the team's
 * number down. Returns null when no eligible members exist.
 */
export function teamCapacityPct(
  members: ReadonlyArray<{ id: string; availability: string }>,
  caps: CapacityMap,
): number | null {
  const eligible = members.filter((m) => m.availability !== 'ON_LEAVE');
  if (eligible.length === 0) return null;
  const sum = eligible.reduce((acc, m) => acc + capacityFor(caps, m).capacityPct, 0);
  return Math.round(sum / eligible.length);
}
