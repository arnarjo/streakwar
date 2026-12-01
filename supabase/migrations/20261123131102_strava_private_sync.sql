alter table public.device_connections
  add column strava_sync_started_at timestamptz,
  add column strava_sync_claim uuid;

create unique index device_connections_active_strava_athlete
  on public.device_connections (external_user_id)
  where provider = 'strava' and is_active;

create table streakwar_private.strava_oauth_returns (
  ticket_hash bytea primary key,
  state_hash bytea not null unique,
  code bytea not null,
  expires_at timestamptz not null default now() + interval '5 minutes'
);
alter table streakwar_private.strava_oauth_returns enable row level security;
revoke all on streakwar_private.strava_oauth_returns from public, anon, authenticated;

-- The provider's code never travels on a claimable mobile URI.
create function public.save_strava_oauth_return(p_state text, p_code text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  ticket uuid := gen_random_uuid();
  encryption_key text;
begin
  select decrypted_secret into strict encryption_key from vault.decrypted_secrets where name = 'oauth_enc_key';
  delete from streakwar_private.strava_oauth_returns where expires_at <= now();
  insert into streakwar_private.strava_oauth_returns (ticket_hash, state_hash, code)
  values (extensions.digest(ticket::text, 'sha256'), extensions.digest(p_state, 'sha256'),
    extensions.pgp_sym_encrypt(p_code, encryption_key, 'cipher-algo=aes256'))
  on conflict (state_hash) do nothing;
  return case when found then ticket end;
end;
$$;

create function public.consume_strava_oauth_return(p_ticket uuid, p_state text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  encrypted_code bytea;
  encryption_key text;
begin
  delete from streakwar_private.strava_oauth_returns
  where ticket_hash = extensions.digest(p_ticket::text, 'sha256')
    and state_hash = extensions.digest(p_state, 'sha256') and expires_at > now()
  returning code into encrypted_code;
  if not found then return null; end if;
  select decrypted_secret into strict encryption_key from vault.decrypted_secrets where name = 'oauth_enc_key';
  return extensions.pgp_sym_decrypt(encrypted_code, encryption_key);
end;
$$;

-- Direct Strava links must be created and removed by the authenticated server flow.
create policy strava_link_server_insert on public.device_connections as restrictive
  for insert to authenticated with check (provider <> 'strava');
create policy strava_link_server_update on public.device_connections as restrictive
  for update to authenticated using (provider <> 'strava') with check (provider <> 'strava');
create policy strava_link_server_delete on public.device_connections as restrictive
  for delete to authenticated using (provider <> 'strava');

-- An imported row cannot be edited into a public workout or a challenge entry.
create policy strava_workout_server_insert on public.workout_posts as restrictive
  for insert to authenticated with check (source is distinct from 'strava');
create policy strava_workout_server_update on public.workout_posts as restrictive
  for update to authenticated using (source is distinct from 'strava')
  with check (source is distinct from 'strava');

-- Personal Strava imports must not create public achievements or permanently modify streak records.
drop trigger on_workout_post_streak on public.workout_posts;
create trigger on_workout_post_streak after insert on public.workout_posts
  for each row when (new.source is distinct from 'strava')
  execute function public.update_streak_on_workout();

drop trigger on_workout_edit_streak on public.workout_posts;
create trigger on_workout_edit_streak after update of duration_minutes, steps, activity_type on public.workout_posts
  for each row when (new.source is distinct from 'strava')
  execute function public.update_streak_on_workout();

-- Exclude Strava from milestones even when a later manual workout triggers the check.
create or replace function public.check_achievements_on_workout()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  workout_count integer;
  total_steps bigint;
  points integer;
  streak_days integer;
begin
  if new.source = 'strava' then return new; end if;
  select count(*), coalesce(sum(steps), 0) into workout_count, total_steps
  from public.workout_posts where user_id = new.user_id and source is distinct from 'strava';
  select total_points into points from public.profiles where id = new.user_id;
  select current_streak into streak_days from public.user_streaks where user_id = new.user_id;
  insert into public.user_achievements (user_id, achievement)
  select new.user_id, milestones.name from (values
    ('first_workout', workout_count = 1),
    ('workouts_10', workout_count >= 10), ('workouts_50', workout_count >= 50), ('workouts_100', workout_count >= 100),
    ('pts_100', points >= 100), ('pts_500', points >= 500), ('pts_1000', points >= 1000), ('pts_5000', points >= 5000),
    ('streak_3', streak_days >= 3), ('streak_7', streak_days >= 7), ('streak_14', streak_days >= 14),
    ('streak_30', streak_days >= 30), ('streak_100', streak_days >= 100), ('steps_100k', total_steps >= 100000)
  ) milestones(name, earned) where milestones.earned
  on conflict do nothing;
  return new;
end;
$$;

create function public.claim_strava_exchange(p_user_id uuid)
returns uuid language sql set search_path = '' as $$
  insert into public.device_connections (user_id, provider, is_active, strava_sync_started_at, strava_sync_claim)
  values(p_user_id, 'strava', false, now(), gen_random_uuid())
  on conflict (user_id, provider) do update
    set strava_sync_started_at = excluded.strava_sync_started_at, strava_sync_claim = excluded.strava_sync_claim
    where not device_connections.is_active
      and (device_connections.strava_sync_claim is null
        or device_connections.strava_sync_started_at < now() - interval '2 minutes')
  returning strava_sync_claim
$$;

create function public.save_strava_connection(p_user_id uuid, p_claim uuid, p_athlete_id text, p_access text,
  p_refresh text, p_expires_at timestamptz)
returns boolean language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 1783));
  perform 1 from public.device_connections
    where user_id = p_user_id and provider = 'strava' and not is_active and strava_sync_claim = p_claim for update;
  if not found then return false; end if;
  perform public.upsert_encrypted_device_tokens(p_user_id, 'strava', p_access, p_refresh,
    p_athlete_id, p_expires_at, true, 'activity:read');
  delete from public.workout_posts where user_id = p_user_id and source = 'strava';
  update public.device_connections
    set strava_sync_started_at = null, strava_sync_claim = null, last_synced_at = null
    where user_id = p_user_id and provider = 'strava';
  return true;
exception when unique_violation then
  return false;
end;
$$;

create function public.claim_strava_sync(p_user_id uuid, p_disconnect boolean default false)
returns table(claim uuid, access_token text, refresh_token text, token_expires_at timestamptz)
language plpgsql set search_path = '' as $$
declare
  connection public.device_connections%rowtype;
begin
  update public.device_connections
    set strava_sync_started_at = now(), strava_sync_claim = gen_random_uuid()
    where user_id = p_user_id and provider = 'strava' and is_active
      and (strava_sync_started_at is null or strava_sync_started_at < now() - interval '2 minutes'
        or (p_disconnect and strava_sync_claim is null))
    returning * into connection;
  if not found then return; end if;
  return query select connection.strava_sync_claim, d.access_token, d.refresh_token, d.token_expires_at
    from public.get_device_connection_decrypted('strava', connection.external_user_id) d
    where d.user_id = p_user_id;
end;
$$;

create function public.release_strava_claim(p_user_id uuid, p_claim uuid)
returns void language sql set search_path = '' as $$
  update public.device_connections set strava_sync_claim = null
  where user_id = p_user_id and provider = 'strava' and strava_sync_claim = p_claim
$$;

create function public.save_strava_refresh(p_user_id uuid, p_claim uuid, p_access text,
  p_refresh text, p_expires_at timestamptz)
returns boolean language plpgsql set search_path = '' as $$
begin
  perform 1 from public.device_connections where user_id = p_user_id and provider = 'strava'
    and is_active and strava_sync_claim = p_claim for update;
  if not found then return false; end if;
  perform public.update_encrypted_device_tokens(p_user_id, 'strava', p_access, p_refresh, p_expires_at);
  return true;
end;
$$;

create function public.finish_strava_sync(p_user_id uuid, p_claim uuid, p_from date, p_workouts jsonb)
returns boolean language plpgsql set search_path = '' as $$
begin
  perform 1 from public.device_connections where user_id = p_user_id and provider = 'strava'
    and is_active and strava_sync_claim = p_claim for update;
  if not found then return false; end if;

  insert into public.workout_posts (user_id, source, external_activity_id, activity_type,
    workout_date, duration_minutes, distance_km, points_awarded)
  select p_user_id, 'strava', w.external_activity_id, w.activity_type,
    w.workout_date, w.duration_minutes, w.distance_km, 0
  from jsonb_to_recordset(p_workouts) as w(external_activity_id text, activity_type text,
    workout_date date, duration_minutes numeric, distance_km numeric)
  on conflict (user_id, source, external_activity_id)
    where external_activity_id is not null and challenge_id is null
  do update set activity_type = excluded.activity_type, workout_date = excluded.workout_date,
    duration_minutes = excluded.duration_minutes, distance_km = excluded.distance_km
  where (workout_posts.activity_type, workout_posts.workout_date, workout_posts.duration_minutes,
    workout_posts.distance_km) is distinct from (excluded.activity_type, excluded.workout_date,
    excluded.duration_minutes, excluded.distance_km);

  -- Keep a rolling snapshot. Remove older rows and activities missing from the complete window.
  delete from public.workout_posts w where w.user_id = p_user_id and w.source = 'strava'
    and (w.workout_date < p_from or not exists (
      select 1 from jsonb_array_elements(p_workouts) imported
      where imported ->> 'external_activity_id' = w.external_activity_id
    ));
  update public.device_connections set last_synced_at = now(), strava_sync_claim = null
    where user_id = p_user_id and provider = 'strava';
  return true;
end;
$$;

create function public.clear_strava_connection(p_user_id uuid, p_claim uuid default null)
returns boolean language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 1783));
  delete from public.device_connections where user_id = p_user_id and provider = 'strava'
    and (p_claim is null or strava_sync_claim = p_claim);
  if not found and p_claim is not null then return false; end if;
  delete from public.workout_posts where user_id = p_user_id and source = 'strava';
  return true;
end;
$$;

create function streakwar_private.expire_strava_cache()
returns void language plpgsql set search_path = '' as $$
begin
  delete from streakwar_private.strava_oauth_returns where expires_at <= now();
  -- Expire imported activity even if the user closes StreakWar or revokes access while offline.
  with stale as (
    select user_id from public.device_connections where provider = 'strava'
      and strava_sync_started_at is not null and last_synced_at < now() - interval '24 hours'
    for update
  )
  delete from public.workout_posts w using stale
  where w.user_id = stale.user_id and w.source = 'strava';
end;
$$;
revoke execute on function streakwar_private.expire_strava_cache() from public, anon, authenticated;

create function streakwar_private.strava_cron_token()
returns text language sql stable set search_path = '' as $$
  select encode(extensions.hmac('streakwar-strava-sync', decrypted_secret, 'sha256'), 'hex')
  from vault.decrypted_secrets where name = 'streakwar_weekly_cron_secret'
$$;

create function public.strava_connections_due(p_token text)
returns table(user_id uuid) language sql stable security definer set search_path = '' as $$
  select link.user_id from public.device_connections link
  where length(p_token) = 64
    and extensions.digest(p_token, 'sha256') = extensions.digest(streakwar_private.strava_cron_token(), 'sha256')
    and link.provider = 'strava' and link.is_active
    and (link.strava_sync_started_at is null or link.strava_sync_started_at <= now() - interval '8 hours')
  order by link.strava_sync_started_at nulls first, link.user_id
  limit 4
$$;

create function streakwar_private.run_strava_maintenance(p_project_url text)
returns void language plpgsql set search_path = '' as $$
declare
  token text;
begin
  perform streakwar_private.expire_strava_cache();
  if p_project_url !~ '^https://[a-z]{20}\.supabase\.co$' then raise exception 'Invalid project URL'; end if;
  token := streakwar_private.strava_cron_token();
  if not exists (select 1 from public.strava_connections_due(token)) then return; end if;
  perform net.http_post(url := p_project_url || '/functions/v1/strava-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-streakwar-strava-token', token),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
end;
$$;
revoke execute on function streakwar_private.strava_cron_token(), streakwar_private.run_strava_maintenance(text)
  from public, anon, authenticated;

-- Set the deployment's project URL explicitly before running this migration in a hosted environment.
do $$
declare
  project_url text := nullif(current_setting('streakwar.strava_project_url', true), '');
begin
  if exists(select 1 from pg_extension where extname = 'pg_cron') then
    if project_url is null or project_url !~ '^https://[a-z]{20}\.supabase\.co$' then
      raise exception 'Set streakwar.strava_project_url to the target Supabase project URL';
    end if;
    perform cron.schedule('streakwar-strava-maintenance', '2,17,32,47 * * * *',
      format('select streakwar_private.run_strava_maintenance(%L)', project_url));
  end if;
end;
$$;

revoke execute on function public.save_strava_oauth_return(text, text), public.consume_strava_oauth_return(uuid, text),
  public.claim_strava_exchange(uuid), public.save_strava_connection(uuid, uuid, text, text, text, timestamptz),
  public.claim_strava_sync(uuid, boolean), public.release_strava_claim(uuid, uuid),
  public.strava_connections_due(text), public.save_strava_refresh(uuid, uuid, text, text, timestamptz),
  public.finish_strava_sync(uuid, uuid, date, jsonb), public.clear_strava_connection(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.save_strava_oauth_return(text, text), public.consume_strava_oauth_return(uuid, text),
  public.claim_strava_exchange(uuid), public.save_strava_connection(uuid, uuid, text, text, text, timestamptz),
  public.claim_strava_sync(uuid, boolean), public.release_strava_claim(uuid, uuid),
  public.strava_connections_due(text), public.save_strava_refresh(uuid, uuid, text, text, timestamptz),
  public.finish_strava_sync(uuid, uuid, date, jsonb), public.clear_strava_connection(uuid, uuid)
  to service_role;
