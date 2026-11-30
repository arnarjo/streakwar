-- Security audit fixes (30.11.2026).
-- 1. Users must not edit profiles directly (pro_expires_at gave lifetime Pro, total_points topped the board).
--    The app never updates profiles from the client; every writer is SECURITY DEFINER or service_role.
-- 2. Token RPCs from June were revoked only from PUBLIC; Supabase grants anon/authenticated EXECUTE directly.
-- 3. Two public tables had no RLS.
-- 4. Workout values had no upper bounds, and points are derived from them.

begin;

-- 1. profiles: read stays as before, no direct writes from the API roles.
revoke update on public.profiles from anon, authenticated;

-- 2. Token RPCs: edge functions call these with service_role only.
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.get_device_connection_decrypted(text, text)',
    'public.find_garmin_pending(text)',
    'public.update_encrypted_device_tokens(uuid, text, text, text, timestamptz)',
    'public.upsert_encrypted_device_tokens(uuid, text, text, text, text, timestamptz, boolean, text)',
    'public.get_device_token(uuid, uuid)'
  ] loop
    -- Skip functions already dropped in the live database instead of failing the migration.
    if to_regprocedure(fn) is not null then
      execute format('revoke execute on function %s from public, anon, authenticated', fn);
      execute format('grant execute on function %s to service_role', fn);
    end if;
  end loop;
end $$;

-- 3. Tables without RLS. Only service_role (rotate-daily-mission) reads the templates;
--    challenge_teams is unused by the app. RLS with no policies = no API access.
alter table public.daily_mission_templates enable row level security;
revoke all on public.daily_mission_templates from anon, authenticated;
alter table public.challenge_teams enable row level security;
revoke all on public.challenge_teams from anon, authenticated;

-- 4. Sane upper bounds. NOT VALID leaves existing rows alone but checks every new or edited row.
--    Run "alter table public.workout_posts validate constraint ..." later once old rows are checked.
alter table public.workout_posts
  add constraint workout_steps_sane
    check (steps is null or steps between 0 and 150000) not valid,
  add constraint workout_distance_sane
    check (distance_km is null or distance_km between 0 and 400) not valid,
  add constraint workout_duration_sane
    check (duration_minutes is null or duration_minutes between 0 and 1440) not valid;

commit;
