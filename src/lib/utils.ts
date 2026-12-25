export function formatChallengeInvite(name: string, code: string): string {
  return `Join “${name}” on StreakWar!\n\nOpen Challenges, tap Join with code, and enter ${code}.`;
}

// Daily step summaries are activity totals, separate from individual workout sessions.
export const WORKOUT_SESSION_FILTER = 'external_activity_id.is.null,external_activity_id.not.like.steps\\_%';

/** "1 pt", "12 pts" — en-US grouping to match the rest of the UI. */
export function formatPts(n: number | null | undefined): string {
  const v = n ?? 0;
  return `${v.toLocaleString('en-US')} ${v === 1 ? 'pt' : 'pts'}`;
}

export function getInitials(name?: string | null): string {
  if (!name?.trim()) return '?';
  return name.trim().split(/\s+/).map(w => w[0] ?? '').filter(Boolean).join('').slice(0, 2).toUpperCase();
}

/**
 * Estimates global points for the weekly recap using the global leaderboard formula.
 */
export function calculatePoints(workout: {
  steps?: number | null;
  distance_km?: number | null;
  duration_minutes?: number | null;
}): number {
  return (
    1 // base point per workout
    + Math.floor((workout.steps ?? 0) / 1000)
    + Math.floor(workout.distance_km ?? 0)
    + Math.floor((workout.duration_minutes ?? 0) / 30)
  );
}
