export const WORKOUT_CHEERS = ['Nice work!', 'Keep it up!', 'Strong finish!', "You've got this!"] as const;
export type WorkoutCheer = typeof WORKOUT_CHEERS[number];

export function isWorkoutCheer(content: string): content is WorkoutCheer {
  return WORKOUT_CHEERS.some(cheer => cheer === content);
}
