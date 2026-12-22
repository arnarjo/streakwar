import { C } from '../theme';

export function medalOrRank(rank: number): string {
  if (rank === 1) return '🥇';
  if (rank === 2) return '🥈';
  if (rank === 3) return '🥉';
  return `#${rank}`;
}

/** Whether points and buttons need their own line for the name to fit. A second button takes about 60 dp more. */
export function stackRankRow(width: number, fontScale: number, twoButtons = false): boolean {
  return width / fontScale < (twoButtons ? 380 : 320);
}

export function rankColor(rank: number): string {
  if (rank === 1) return C.gold;
  if (rank === 2) return C.silver;
  if (rank === 3) return C.bronze;
  return C.muted;
}
