-- A workout logged by hand can count in several challenges, like a synced one already does.
-- The app calls this only after the user chose it, because the other members will see the workout.
-- Copies carry exercise numbers only. The note and the photo stay on the original.
create function public.count_workouts_in_challenge(p_workout_ids uuid[], p_challenge_id uuid)
returns integer language sql volatile security invoker set search_path = '' as $$
  -- A personal workout without a photo moves into the challenge, as it did before.
  update public.workout_posts
  set challenge_id = p_challenge_id
  where id = any(p_workout_ids) and user_id = (select auth.uid()) and source = 'manual'
    and parent_workout_id is null and challenge_id is null and media_url is null;

  -- workout_posts_dedup makes the key unique, so a retry cannot count a workout twice. The challenge
  -- is part of the key because deleting two challenges would otherwise leave two equal keys behind.
  insert into public.workout_posts (
    user_id, challenge_id, activity_type, duration_minutes, distance_km, calories, steps,
    workout_date, posted_at, source, external_activity_id, parent_workout_id
  )
  select w.user_id, c.id, w.activity_type, w.duration_minutes, w.distance_km, w.calories, w.steps,
    w.workout_date, w.posted_at, w.source, w.id || ':' || c.id, w.id
  from public.workout_posts w
  join public.fitness_challenges c on c.id = p_challenge_id and w.workout_date between c.start_date and c.end_date
  where w.id = any(p_workout_ids) and w.user_id = (select auth.uid()) and w.source = 'manual'
    and w.parent_workout_id is null and w.challenge_id is distinct from c.id
  on conflict do nothing;

  -- How many of the requested workouts count in the challenge now.
  select count(distinct coalesce(w.parent_workout_id, w.id))::integer
  from public.workout_posts w
  where w.challenge_id = p_challenge_id and w.user_id = (select auth.uid())
    and coalesce(w.parent_workout_id, w.id) = any(p_workout_ids);
$$;
revoke execute on function public.count_workouts_in_challenge(uuid[], uuid) from public, anon;
grant execute on function public.count_workouts_in_challenge(uuid[], uuid) to authenticated;

-- Older app versions edit only the original, so the database keeps the copies in step.
-- Security definer: the edit must also succeed after the user has left one of the challenges.
create function streakwar_private.sync_workout_copies()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.workout_posts
  set activity_type = new.activity_type, duration_minutes = new.duration_minutes, distance_km = new.distance_km,
    calories = new.calories, steps = new.steps, workout_date = new.workout_date
  where parent_workout_id = new.id;
  return null;
end;
$$;
revoke execute on function streakwar_private.sync_workout_copies() from public, anon, authenticated;

create trigger sync_workout_copies
after update of activity_type, duration_minutes, distance_km, calories, steps, workout_date on public.workout_posts
for each row when (new.source = 'manual' and new.parent_workout_id is null)
execute function streakwar_private.sync_workout_copies();

-- Copies must not earn workout or step badges a second time. Only the two parent_workout_id filters are new.
create or replace function public.check_achievements_on_workout()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_workout_count integer;
  v_total_points  integer;
  v_streak        integer;
  v_total_steps   bigint;
begin
  -- Fetch current stats
  select count(*)         into v_workout_count from workout_posts where user_id = new.user_id and parent_workout_id is null;
  select total_points     into v_total_points  from profiles       where id      = new.user_id;
  select current_streak   into v_streak        from user_streaks   where user_id = new.user_id;
  select coalesce(sum(steps), 0)
                          into v_total_steps   from workout_posts where user_id = new.user_id and steps is not null and parent_workout_id is null;

  -- First workout ever
  if v_workout_count = 1 then
    insert into user_achievements (user_id, achievement)
    values (new.user_id, 'first_workout') on conflict do nothing;
  end if;

  -- Workout count milestones
  if v_workout_count >= 10  then insert into user_achievements (user_id, achievement) values (new.user_id, 'workouts_10')  on conflict do nothing; end if;
  if v_workout_count >= 50  then insert into user_achievements (user_id, achievement) values (new.user_id, 'workouts_50')  on conflict do nothing; end if;
  if v_workout_count >= 100 then insert into user_achievements (user_id, achievement) values (new.user_id, 'workouts_100') on conflict do nothing; end if;

  -- Points milestones
  if v_total_points >= 100  then insert into user_achievements (user_id, achievement) values (new.user_id, 'pts_100')  on conflict do nothing; end if;
  if v_total_points >= 500  then insert into user_achievements (user_id, achievement) values (new.user_id, 'pts_500')  on conflict do nothing; end if;
  if v_total_points >= 1000 then insert into user_achievements (user_id, achievement) values (new.user_id, 'pts_1000') on conflict do nothing; end if;
  if v_total_points >= 5000 then insert into user_achievements (user_id, achievement) values (new.user_id, 'pts_5000') on conflict do nothing; end if;

  -- Streak milestones
  if v_streak >= 3   then insert into user_achievements (user_id, achievement) values (new.user_id, 'streak_3')   on conflict do nothing; end if;
  if v_streak >= 7   then insert into user_achievements (user_id, achievement) values (new.user_id, 'streak_7')   on conflict do nothing; end if;
  if v_streak >= 14  then insert into user_achievements (user_id, achievement) values (new.user_id, 'streak_14')  on conflict do nothing; end if;
  if v_streak >= 30  then insert into user_achievements (user_id, achievement) values (new.user_id, 'streak_30')  on conflict do nothing; end if;
  if v_streak >= 100 then insert into user_achievements (user_id, achievement) values (new.user_id, 'streak_100') on conflict do nothing; end if;

  -- Steps milestone
  if v_total_steps >= 100000 then insert into user_achievements (user_id, achievement) values (new.user_id, 'steps_100k') on conflict do nothing; end if;

  return new;
end;
$$;
