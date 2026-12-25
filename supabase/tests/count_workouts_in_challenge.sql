-- Self-check for count_workouts_in_challenge. Run it after the migration, never on production.
-- StreakWar-test has a constraint of its own, phone_test_manual_posts_only: manual workouts and copies of them, no health data.
-- Everything happens in one transaction that is rolled back; a failed assert stops it with a message.
begin;

insert into auth.users (id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', 'copy-check-a@example.invalid', '{"username":"copycheck_a"}'),
  ('00000000-0000-4000-8000-0000000000b2', 'authenticated', 'authenticated', 'copy-check-b@example.invalid', '{"username":"copycheck_b"}');
insert into public.fitness_challenges (id, name, created_by, is_public, status, start_date, end_date, scoring_modes) values
  ('00000000-0000-4000-8000-0000000000c1', 'Copy check friends', '00000000-0000-4000-8000-0000000000a1', false, 'active', current_date - 3, current_date + 3, '{workouts}'),
  ('00000000-0000-4000-8000-0000000000c2', 'Copy check public', null, true, 'active', current_date, current_date, '{workouts,steps}'),
  ('00000000-0000-4000-8000-0000000000c3', 'Copy check not joined', null, true, 'active', current_date, current_date, '{workouts}');
insert into public.challenge_participants (challenge_id, user_id) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000a1'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000b2');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}';
insert into public.workout_posts (id, user_id, challenge_id, activity_type, duration_minutes, steps, caption, media_url, media_type, workout_date) values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1', 'walk', 30, 2000, 'Only for friends', null, null, current_date),
  ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000a1', null, 'run', 30, null, 'Moves', null, null, current_date),
  ('00000000-0000-4000-8000-0000000000d3', '00000000-0000-4000-8000-0000000000a1', null, 'run', 30, null, 'Private photo', 'workout-media/00000000-0000-4000-8000-0000000000a1/x.jpg', 'photo', current_date),
  ('00000000-0000-4000-8000-0000000000d4', '00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1', 'walk', 30, null, null, null, null, current_date - 1);

do $$
declare
  me constant uuid := '00000000-0000-4000-8000-0000000000a1';
  friends constant uuid := '00000000-0000-4000-8000-0000000000c1';
  public_one constant uuid := '00000000-0000-4000-8000-0000000000c2';
  shared constant uuid := '00000000-0000-4000-8000-0000000000d1';
  personal constant uuid := '00000000-0000-4000-8000-0000000000d2';
  photo constant uuid := '00000000-0000-4000-8000-0000000000d3';
  yesterday constant uuid := '00000000-0000-4000-8000-0000000000d4';
  total integer := (select total_points from public.profiles where id = me);
  refused boolean := false;
begin
  assert public.count_workouts_in_challenge(array[shared, personal, photo], public_one) = 3, 'all three must count';
  assert public.count_workouts_in_challenge(array[shared, personal, photo], public_one) = 3, 'a retry must report the same';
  assert (select count(*) from public.workout_posts where challenge_id = public_one) = 3, 'a retry must not add rows';
  assert (select count(*) from public.workout_posts where challenge_id = public_one and (media_url is not null or caption is distinct from 'Moves') and parent_workout_id is null) = 0, 'only the personal workout without a photo moves';
  assert (select count(*) from public.workout_posts where parent_workout_id is not null and (caption is not null or media_url is not null)) = 0, 'copies must not carry a note or photo';
  assert (select challenge_id from public.workout_posts where id = personal) = public_one, 'the personal workout moves with its note';
  assert (select challenge_id from public.workout_posts where id = shared) = friends, 'the original stays in the friend challenge';
  assert (select score from public.challenge_participants where challenge_id = friends and user_id = me) = 2, 'friend score is unchanged';
  assert (select score from public.challenge_participants where challenge_id = public_one and user_id = me) = 5, 'three workouts and 2000 steps';
  assert (select total_points from public.profiles where id = me) = total, 'the personal total must not grow';

  assert public.count_workouts_in_challenge(array[yesterday], public_one) = 0, 'a workout outside the dates does not count';
  begin
    perform public.count_workouts_in_challenge(array[shared], '00000000-0000-4000-8000-0000000000c3');
  exception when insufficient_privilege then refused := true;
  end;
  assert refused, 'a challenge the user has not joined must be refused';

  update public.workout_posts set steps = 5000 where id = shared;
  assert (select steps from public.workout_posts where parent_workout_id = shared) = 5000, 'an edit must reach the copy';
  assert (select score from public.challenge_participants where challenge_id = public_one and user_id = me) = 8, 'an edit must rescore the copy';
end $$;

-- Another user cannot count somebody else's workout.
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000b2","role":"authenticated"}';
do $$ begin
  assert public.count_workouts_in_challenge(array['00000000-0000-4000-8000-0000000000d1'::uuid], '00000000-0000-4000-8000-0000000000c2') = 0, 'somebody else''s workout';
end $$;

set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}';
do $$
declare
  me constant uuid := '00000000-0000-4000-8000-0000000000a1';
  public_one constant uuid := '00000000-0000-4000-8000-0000000000c2';
begin
  -- Four originals and two copies so far. Five more make eleven rows but only nine originals.
  insert into public.workout_posts (user_id, activity_type, duration_minutes, workout_date)
    select me, 'run', 10, current_date from generate_series(1, 5);
  assert not exists (select 1 from public.user_achievements where user_id = me and achievement = 'workouts_10'), 'copies must not earn the ten-workout badge';
  insert into public.workout_posts (user_id, activity_type, duration_minutes, workout_date) values (me, 'run', 10, current_date);
  assert exists (select 1 from public.user_achievements where user_id = me and achievement = 'workouts_10'), 'the tenth original earns the badge';

  -- An edit still works after leaving the challenge that holds the copy.
  delete from public.challenge_participants where challenge_id = public_one and user_id = me;
  update public.workout_posts set steps = 6000 where id = '00000000-0000-4000-8000-0000000000d1';
  assert (select steps from public.workout_posts where parent_workout_id = '00000000-0000-4000-8000-0000000000d1') = 6000, 'edit after leaving';

  delete from public.workout_posts where id = '00000000-0000-4000-8000-0000000000d1';
  assert not exists (select 1 from public.workout_posts where parent_workout_id = '00000000-0000-4000-8000-0000000000d1'), 'deleting the original deletes the copy';
end $$;

rollback;
