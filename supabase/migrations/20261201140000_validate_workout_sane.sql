-- Validate the bounds added NOT VALID in 20261130120000. Prod was validated by hand on 30.11.2026,
-- so this is a no-op there; it makes a rebuilt database end up with the same validated constraints.
alter table public.workout_posts validate constraint workout_steps_sane;
alter table public.workout_posts validate constraint workout_distance_sane;
alter table public.workout_posts validate constraint workout_duration_sane;
