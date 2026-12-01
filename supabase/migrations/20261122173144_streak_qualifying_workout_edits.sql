-- A workout that gains enough duration or walking steps on edit qualifies the same way as a new workout.
create or replace function public.update_streak_on_workout()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not ((new.activity_type <> 'ganga' and coalesce(new.duration_minutes, 0) >= 20)
    or (new.activity_type in ('ganga', 'walk') and coalesce(new.steps, 0) >= 7500)) then
    return new;
  end if;

  if tg_op = 'UPDATE' and (
    (old.activity_type <> 'ganga' and coalesce(old.duration_minutes, 0) >= 20)
    or (old.activity_type in ('ganga', 'walk') and coalesce(old.steps, 0) >= 7500)
  ) then
    return new;
  end if;

  perform streakwar_private.record_streak_activity(new.user_id, new.workout_date::date);
  return new;
end;
$$;

drop trigger if exists on_step_update_streak on public.workout_posts;
create trigger on_workout_edit_streak
after update of duration_minutes, steps, activity_type on public.workout_posts
for each row execute function public.update_streak_on_workout();
