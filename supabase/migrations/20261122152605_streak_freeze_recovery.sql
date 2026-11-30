-- Keep the pre-gap count even if the nightly job or a synced workout starts a new streak.
create table streakwar_private.streak_recovery_candidates (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  last_active_date date not null,
  streak_days integer not null check (streak_days > 0),
  resumed_on date
);

alter table streakwar_private.streak_recovery_candidates enable row level security;
revoke all on streakwar_private.streak_recovery_candidates from public, anon, authenticated;

-- Recover recent resets from before this migration when their workout history is available.
with recently_reset as (
  select user_id, last_active_date, longest_streak from public.user_streaks
  where current_streak = 0 and longest_streak > 0
    and last_active_date between (now() at time zone 'UTC')::date - 4 and (now() at time zone 'UTC')::date - 1
), covered_days as (
  select r.user_id, w.workout_date as covered_date, true as qualified
  from recently_reset r join public.workout_posts w on w.user_id = r.user_id and w.workout_date <= r.last_active_date
  where (w.activity_type <> 'ganga' and coalesce(w.duration_minutes, 0) >= 20)
    or (w.activity_type in ('ganga', 'walk') and coalesce(w.steps, 0) >= 7500)
  union all
  select r.user_id, f.freeze_date, false
  from recently_reset r join public.streak_freeze_uses f on f.user_id = r.user_id and f.freeze_date <= r.last_active_date
), ordered_days as (
  select user_id, covered_date, bool_or(qualified) as qualified,
    row_number() over (partition by user_id order by covered_date desc) as day_index
  from covered_days group by user_id, covered_date
)
insert into streakwar_private.streak_recovery_candidates (user_id, last_active_date, streak_days)
select r.user_id, r.last_active_date, least(r.longest_streak, count(*) filter (where d.qualified))::integer
from recently_reset r join ordered_days d on d.user_id = r.user_id
  and r.last_active_date - d.covered_date = d.day_index - 1
group by r.user_id, r.last_active_date, r.longest_streak
having count(*) filter (where d.qualified) > 0;

create function streakwar_private.remember_streak_gap()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.current_streak > 0 and old.last_active_date >= (now() at time zone 'UTC')::date - 4
    and ((new.current_streak = 0 and new.last_active_date = old.last_active_date)
      or (new.current_streak = 1 and new.last_active_date > old.last_active_date + 1)) then
    insert into streakwar_private.streak_recovery_candidates as candidate
      (user_id, last_active_date, streak_days, resumed_on)
    values (old.user_id, old.last_active_date, old.current_streak,
      case when new.current_streak > 0 then new.last_active_date end)
    on conflict (user_id) do update set last_active_date = excluded.last_active_date,
      streak_days = excluded.streak_days, resumed_on = excluded.resumed_on
    where candidate.last_active_date < excluded.last_active_date;
  elsif old.current_streak = 0 and new.current_streak > 0 then
    update streakwar_private.streak_recovery_candidates
    set resumed_on = new.last_active_date
    where user_id = old.user_id and resumed_on is null and new.last_active_date > last_active_date;
  end if;
  return new;
end;
$$;

create trigger remember_streak_gap before update of current_streak, last_active_date on public.user_streaks
  for each row execute function streakwar_private.remember_streak_gap();

create function streakwar_private.streak_freeze_offer(p_today date, p_include_alpha boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_streak public.user_streaks%rowtype;
  v_candidate streakwar_private.streak_recovery_candidates%rowtype;
  v_alpha text;
  v_credits integer;
  v_streak_days integer;
  v_first date;
  v_last date;
  v_days integer;
  v_kind text;
begin
  -- Device calendar dates can differ by one day from UTC.
  if v_user is null or p_today is null or abs(p_today - (now() at time zone 'UTC')::date) > 1 then
    return null;
  end if;

  select case when is_pro and (pro_expires_at is null or pro_expires_at > now())
    then streak_freeze_credits else 0 end into v_credits from public.profiles where id = v_user;
  if not found then return null; end if;
  if p_include_alpha then v_alpha := streakwar_private.alpha_tester_fingerprint(); end if;
  if v_alpha is not null and not exists (
    select 1 from streakwar_private.alpha_pro_freezes_used where email_sha256 = v_alpha
  ) then v_credits := coalesce(v_credits, 0) + 1; end if;
  if coalesce(v_credits, 0) <= 0 then return null; end if;

  select * into v_streak from public.user_streaks where user_id = v_user;
  select * into v_candidate from streakwar_private.streak_recovery_candidates where user_id = v_user;

  if p_today - v_candidate.last_active_date between 2 and 3
    and (v_candidate.resumed_on is null or (v_candidate.resumed_on <= p_today and v_streak.current_streak > 0)) then
    v_first := v_candidate.last_active_date + 1;
    v_last := least(p_today - 1, v_candidate.resumed_on - 1);
    v_streak_days := v_candidate.streak_days;
  end if;
  if (v_first is null or v_last < v_first) and v_streak.current_streak > 0
    and p_today - v_streak.last_active_date between 2 and 3 then
    v_first := v_streak.last_active_date + 1;
    v_last := p_today - 1;
    v_streak_days := v_streak.current_streak;
  end if;
  v_days := v_last - v_first + 1;
  if v_days between 1 and 2 and v_credits >= v_days then
    v_kind := 'recover';
  elsif v_streak.current_streak > 0 and v_streak.last_active_date = p_today - 1 then
    v_kind := 'protect';
    v_first := p_today;
    v_last := p_today;
    v_days := 1;
    v_streak_days := v_streak.current_streak;
  else
    return null;
  end if;

  if exists (select 1 from public.streak_freeze_uses where user_id = v_user
    and freeze_date between v_first and v_last) then return null; end if;
  return jsonb_build_object('kind', v_kind, 'days', v_days, 'streakDays', v_streak_days,
    'credits', v_credits, 'firstDate', v_first, 'lastDate', v_last);
end;
$$;

create function streakwar_private.apply_streak_freeze(
  p_today date, p_first_date date, p_last_date date, p_include_alpha boolean
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_offer jsonb;
  v_streak public.user_streaks%rowtype;
  v_alpha text;
  v_paid_credits integer;
  v_count integer;
begin
  if v_user is null or p_first_date is null or p_last_date is null then return false; end if;
  select * into v_streak from public.user_streaks where user_id = v_user for update;
  if not found then return false; end if;
  perform 1 from public.profiles where id = v_user for no key update;
  if not found then return false; end if;
  v_offer := streakwar_private.streak_freeze_offer(p_today, p_include_alpha);
  if v_offer is null or (v_offer ->> 'firstDate')::date <> p_first_date
    or (v_offer ->> 'lastDate')::date <> p_last_date then return false; end if;

  v_paid_credits := (v_offer ->> 'days')::integer;
  if p_include_alpha then v_alpha := streakwar_private.alpha_tester_fingerprint(); end if;
  if v_alpha is not null then
    insert into streakwar_private.alpha_pro_freezes_used (email_sha256) values (v_alpha)
    on conflict do nothing;
    if found then v_paid_credits := v_paid_credits - 1; end if;
  end if;
  if v_paid_credits > 0 then
    update public.profiles set streak_freeze_credits = streak_freeze_credits - v_paid_credits
    where id = v_user and is_pro and (pro_expires_at is null or pro_expires_at > now())
      and streak_freeze_credits >= v_paid_credits;
    if not found then raise exception 'Streak freeze credits changed'; end if;
  end if;

  insert into public.streak_freeze_uses (user_id, freeze_date)
  select v_user, p_first_date + day_offset
  from generate_series(0, p_last_date - p_first_date) as days(day_offset);

  v_count := (v_offer ->> 'streakDays')::integer;
  if v_offer ->> 'kind' = 'recover' and v_streak.current_streak > 0
    and v_streak.last_active_date > p_last_date then
    v_count := v_count + v_streak.current_streak;
  end if;
  update public.user_streaks set current_streak = v_count,
    last_active_date = greatest(v_streak.last_active_date, p_last_date),
    longest_streak = greatest(v_streak.longest_streak, v_count), updated_at = now()
  where user_id = v_user;
  delete from streakwar_private.streak_recovery_candidates where user_id = v_user;
  return true;
end;
$$;

create function public.my_streak_freeze_offer(p_today date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select streakwar_private.streak_freeze_offer(p_today, true)
$$;

create function public.confirm_streak_freeze(p_user_id uuid, p_today date, p_first_date date, p_last_date date)
returns boolean language sql security invoker set search_path = '' as $$
  select case when (select auth.uid()) = p_user_id
    then streakwar_private.apply_streak_freeze(p_today, p_first_date, p_last_date, true) else false end
$$;

-- Earlier clients use this RPC both manually and during decay. Only allow protecting today.
create or replace function streakwar_private.consume_streak_freeze(p_user_id uuid, p_include_alpha boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'UTC')::date;
begin
  if (select auth.uid()) is distinct from p_user_id then raise exception 'unauthorized'; end if;
  return streakwar_private.apply_streak_freeze(v_today, v_today, v_today, p_include_alpha);
end;
$$;

revoke execute on function streakwar_private.remember_streak_gap() from public, anon, authenticated;
revoke execute on function streakwar_private.streak_freeze_offer(date, boolean),
  streakwar_private.apply_streak_freeze(date, date, date, boolean), public.my_streak_freeze_offer(date),
  public.confirm_streak_freeze(uuid, date, date, date) from public, anon;
grant execute on function streakwar_private.streak_freeze_offer(date, boolean),
  streakwar_private.apply_streak_freeze(date, date, date, boolean), public.my_streak_freeze_offer(date),
  public.confirm_streak_freeze(uuid, date, date, date) to authenticated;

-- Lock before computing an activity's effect so a concurrent sync cannot clobber a confirmed freeze.
create function streakwar_private.record_streak_activity(p_user_id uuid, p_date date)
returns void language plpgsql set search_path = '' as $$
declare
  v_streak public.user_streaks%rowtype;
  v_candidate streakwar_private.streak_recovery_candidates%rowtype;
  v_count integer;
begin
  if p_date is null then return; end if;
  insert into public.user_streaks (user_id) values (p_user_id) on conflict do nothing;
  select * into v_streak from public.user_streaks where user_id = p_user_id for update;
  select * into v_candidate from streakwar_private.streak_recovery_candidates where user_id = p_user_id;
  if p_date = v_candidate.last_active_date + 1
    and (v_candidate.resumed_on is null or p_date < v_candidate.resumed_on) then
    -- An imported workout can fill a missed day without spending a credit.
    if v_candidate.resumed_on > p_date + 1 then
      update streakwar_private.streak_recovery_candidates set last_active_date = p_date, streak_days = streak_days + 1
      where user_id = p_user_id;
      return;
    end if;
    v_count := v_candidate.streak_days + 1 + coalesce(v_streak.current_streak, 0);
    delete from streakwar_private.streak_recovery_candidates where user_id = p_user_id;
  elsif v_streak.current_streak > 0 and p_date = v_candidate.resumed_on - 1
    and p_date > v_candidate.last_active_date then
    -- A late workout can also extend the newer streak back toward the gap.
    update streakwar_private.streak_recovery_candidates set resumed_on = p_date where user_id = p_user_id;
    v_count := v_streak.current_streak + 1;
  else
    if v_streak.last_active_date >= p_date then return; end if;
    v_count := case when v_streak.last_active_date = p_date - 1
      then coalesce(v_streak.current_streak, 0) + 1 else 1 end;
  end if;
  update public.user_streaks set current_streak = v_count,
    longest_streak = greatest(v_streak.longest_streak, v_count),
    last_active_date = greatest(v_streak.last_active_date, p_date), updated_at = now()
  where user_id = p_user_id;
end;
$$;

create or replace function public.update_streak_on_workout()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.activity_type <> 'ganga' and coalesce(new.duration_minutes, 0) >= 20)
    or (new.activity_type in ('ganga', 'walk') and coalesce(new.steps, 0) >= 7500) then
    perform streakwar_private.record_streak_activity(new.user_id, new.workout_date::date);
  end if;
  return new;
end;
$$;

create or replace function public.update_streak_on_step_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.activity_type in ('ganga', 'walk') and coalesce(new.steps, 0) >= 7500
    and coalesce(old.steps, 0) < 7500 then
    perform streakwar_private.record_streak_activity(new.user_id, new.workout_date::date);
  end if;
  return new;
end;
$$;

revoke execute on function streakwar_private.record_streak_activity(uuid, date) from public, anon, authenticated;

create function streakwar_private.finalize_missed_streaks(p_today date)
returns void language sql set search_path = '' as $$
  update public.user_streaks set current_streak = 0, updated_at = now()
  where current_streak > 0 and last_active_date < p_today - 1;
  delete from streakwar_private.streak_recovery_candidates
  where last_active_date < p_today - 3;
$$;

revoke execute on function streakwar_private.finalize_missed_streaks(date) from public, anon, authenticated;

-- Finish the affected day in every timezone before the nightly reset. Test projects can omit Cron.
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.alter_job(jobid, command := $job$
      select streakwar_private.finalize_missed_streaks((now() at time zone 'Etc/GMT+12')::date);
    $job$) from cron.job where jobname = 'daily-streak-decay';
  end if;
end;
$$;
