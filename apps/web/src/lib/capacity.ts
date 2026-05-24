// Helpers for showing per-member / per-team capacity bars consistently.
// Real numbers come from the user's standup for today; when one
// hasn't been posted, we surface 0 rather than hide the bar so the
// row stays scannable. The `fromStandup` flag lets the UI mark the
// number as an estimate (muted styling) when we made it up.

export function capacityTone(pct: number): string {
  return pct >= 90 ? 'bg-capacity-full' : pct >= 70 ? 'bg-capacity-high' : 'bg-capacity-normal';
}

export function effectiveCapacity(
  standupCapacity: number | null | undefined,
): { capacity: number; fromStandup: boolean } {
  if (typeof standupCapacity === 'number') {
    return { capacity: standupCapacity, fromStandup: true };
  }
  return { capacity: 0, fromStandup: false };
}
