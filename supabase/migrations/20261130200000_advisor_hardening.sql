-- Security Advisor hardening (30.11.2026).
-- 1. Seven functions had a role-mutable search_path. The bodies only use public tables and
--    public.workout_points. Path matches StreakWar-test (pg_catalog, public, extensions, pg_temp).
-- 2. SECURITY DEFINER trigger functions were callable as RPC by anon/authenticated.
--    Postgres does not check EXECUTE when a trigger fires.
-- 3. refresh_challenge_ranks is only called from trigger functions (owned by postgres), never from the client.
-- 4. Leaderboards: the app only calls them signed in (useLeaderboard/useLeague need a user id).
-- Kept: authenticated EXECUTE on create/join challenge RPCs (the app uses them).
-- Left as is: pg_net in public (cron -> edge function jobs depend on net.http_post),
--   RLS-with-no-policy INFO (deny-all is intended).
-- Several of these functions exist in prod but not in earlier repo migrations, so every step is guarded.

begin;

do $$
declare
  fn text;
  f regprocedure;
begin
  -- 1. Fixed search_path.
  foreach fn in array array[
    'public.award_global_points_on_workout()',
    'public.award_points_on_step_update()',
    'public.compensate_points_on_workout_delete()',
    'public.validate_workout_post()',
    'public.refresh_challenge_ranks(uuid)',
    'public.workout_points(numeric, numeric, numeric)',
    'public.is_workout_cheer(text)'
  ] loop
    if to_regprocedure(fn) is not null then
      execute format('alter function %s set search_path = pg_catalog, public, extensions, pg_temp', fn);
    end if;
  end loop;

  -- 2. Trigger functions are never RPC.
  for f in
    select p.oid::regprocedure
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prorettype = 'trigger'::regtype and p.prosecdef
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;

  -- 3. Internal only.
  if to_regprocedure('public.refresh_challenge_ranks(uuid)') is not null then
    revoke execute on function public.refresh_challenge_ranks(uuid) from public, anon, authenticated;
    grant execute on function public.refresh_challenge_ranks(uuid) to service_role;
  end if;

  -- 4. Leaderboards: signed-in only. Explicit grants so revoking PUBLIC cannot drop them.
  foreach fn in array array[
    'public.get_weekly_leaderboard(date)',
    'public.get_league_group_leaderboard(uuid, date)'
  ] loop
    if to_regprocedure(fn) is not null then
      execute format('revoke execute on function %s from public, anon', fn);
      execute format('grant execute on function %s to authenticated, service_role', fn);
    end if;
  end loop;
end $$;

commit;
