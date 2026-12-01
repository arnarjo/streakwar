set local lock_timeout='5s'; set local statement_timeout='55s';

-- 20261120181802_translate_curated_challenges_to_english.sql
-- Translate app-managed challenge copy. Keep scoring, dates, and participant data intact.
WITH localized (start_date, original_name, title, description) AS (
  VALUES
    (DATE '2026-06-24', 'Jónsmessuchallenge 🌕', 'Midsummer Challenge 🌕', 'Get outside and aim for 8,000 steps today.'),
    (DATE '2026-07-01', 'Sumarchallenge 🌞', 'July Summer Challenge 🌞', 'Compete throughout July. Steps, distance, and workouts all count.'),
    (DATE '2026-08-01', 'Ágústbrennan 💪', 'August Fitness Challenge 💪', 'Stay active in August and earn points with workouts and steps.'),
    (DATE '2026-08-01', 'Þjóðhátíðarchallenge 🎉', 'Summer Festival Challenge 🎉', 'Get active during this five-day challenge and earn points for moving.'),
    (DATE '2026-09-01', 'Haustræfing 🍂', 'September Fitness Challenge 🍂', 'Keep moving through September. Workouts and distance count.'),
    (DATE '2026-10-01', 'Vinterundirbúningur 🥶', 'Get Ready for Winter 🥶', 'Earn points for active days, workouts, and steps throughout October.'),
    (DATE '2026-10-31', 'Halloween 🎃', 'Halloween Workout 🎃', 'Log one workout on Halloween.'),
    (DATE '2026-11-01', 'Novemberkrafturinn 🏃', 'November Fitness Challenge 🏃', 'Keep moving throughout November, even on cold and dark days.'),
    (DATE '2026-12-01', 'Jólachallenge 🎄', 'December Holiday Challenge 🎄', 'Workouts, steps, and active days count throughout December.'),
    (DATE '2026-12-23', 'Jólahreyfing ⛄', 'Holiday Activity Challenge ⛄', 'Stay active over four days and earn points for moving.'),
    (DATE '2026-12-30', 'Áramótachallenge 🎆', 'New Year Challenge 🎆', 'Finish the year strong and keep moving into 2027.')
)
UPDATE public.fitness_challenges AS c
SET name = localized.title, description = localized.description
FROM localized
WHERE c.is_global
  AND c.renewal_type = 'none'
  AND c.start_date = localized.start_date
  AND c.name = localized.original_name;

-- Translate mission templates and any already-generated official daily challenges.
WITH localized (sort_order, original_name, title, description, goal_label) AS (
  VALUES
    (1, 'Skrefadagur 👟', 'Step Day 👟', 'Aim for 8,000 steps today.', '8,000 steps'),
    (2, 'Hlaupsdagur 🏃', 'Run or Walk Day 🏃', 'Run or walk 5 km today.', '5 km'),
    (3, 'Brennudagur 🔥', 'Workout Day 🔥', 'Complete one workout today.', '1 workout'),
    (4, 'Þolþjálfun 💪', 'Endurance Day 💪', 'Aim for a 30-minute workout today.', '30 min'),
    (5, 'Göngudagur 🚶', 'Walking Day 🚶', 'Aim for 10,000 steps today.', '10,000 steps'),
    (6, 'Kílómetrarnir 📍', 'Distance Day 📍', 'Cover 3 km in an activity you enjoy.', '3 km'),
    (7, 'Kraftdagur ⚡', 'Power Day ⚡', 'Aim for 45 minutes of activity today.', '45 min')
),
updated_templates AS (
  UPDATE public.daily_mission_templates AS t
  SET name = localized.title, description = localized.description, goal_label = localized.goal_label
  FROM localized
  WHERE t.sort_order = localized.sort_order AND t.name = localized.original_name
)
UPDATE public.fitness_challenges AS c
SET name = localized.title, description = localized.description
FROM localized
WHERE c.is_global AND c.renewal_type = 'daily' AND c.name = localized.original_name;


-- 20261120182617_cooperative_friend_challenges.sql
-- The cooperative goal is opt-in so existing challenges retain their scoring and access.
alter table public.fitness_challenges add column cooperative_goal_days smallint;
alter table public.fitness_challenges add constraint cooperative_challenges_rules check (
  cooperative_goal_days is null or
  (cooperative_goal_days = 3 and is_public is false and is_global is false and
   max_participants is not distinct from 2 and renewal_type = 'none' and end_date = start_date + 6
   and scoring_modes = array['days_active']::text[])
);

create schema if not exists streakwar_private;
revoke all on schema streakwar_private from public;
grant usage on schema streakwar_private to anon, authenticated;

create function streakwar_private.can_read_challenge(p_challenge_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.fitness_challenges c
    where c.id = p_challenge_id and (
      c.cooperative_goal_days is null or exists (
        select 1 from public.challenge_participants p
        where p.challenge_id = c.id and p.user_id = (select auth.uid())
      )
    )
  );
$$;

create function streakwar_private.can_join_directly(p_challenge_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.fitness_challenges
    where id = p_challenge_id and cooperative_goal_days is null
  );
$$;

create function streakwar_private.can_read_post(p_post_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workout_posts p
    where p.id = p_post_id
      and (p.challenge_id is null or streakwar_private.can_read_challenge(p.challenge_id))
  );
$$;

create function streakwar_private.can_read_cooperative_media(p_folder text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when p_folder ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then exists (
      select 1 from public.fitness_challenges c
      join public.challenge_participants p on p.challenge_id = c.id
      where c.id = p_folder::uuid and c.cooperative_goal_days is not null and p.user_id = (select auth.uid())
    )
    else false
  end;
$$;

revoke execute on all functions in schema streakwar_private from public;
grant execute on function streakwar_private.can_read_challenge(uuid),
  streakwar_private.can_join_directly(uuid), streakwar_private.can_read_post(uuid),
  streakwar_private.can_read_cooperative_media(text) to anon, authenticated;

create policy cooperative_challenge_read on public.fitness_challenges
  as restrictive for select using (streakwar_private.can_read_challenge(id));
create policy cooperative_challenge_create on public.fitness_challenges
  as restrictive for insert with check (cooperative_goal_days is null);
create policy cooperative_challenge_update on public.fitness_challenges
  as restrictive for update using (cooperative_goal_days is null) with check (cooperative_goal_days is null);

create policy cooperative_participant_read on public.challenge_participants
  as restrictive for select using (streakwar_private.can_read_challenge(challenge_id));
create policy cooperative_participant_join on public.challenge_participants
  as restrictive for insert with check (streakwar_private.can_join_directly(challenge_id));

create policy cooperative_workout_read on public.workout_posts
  as restrictive for select using (challenge_id is null or streakwar_private.can_read_challenge(challenge_id));
create policy cooperative_workout_update on public.workout_posts
  as restrictive for update with check (challenge_id is null or (streakwar_private.can_read_challenge(challenge_id) and
    (streakwar_private.can_join_directly(challenge_id) or media_url is null or
      (media_type = 'photo' and starts_with(media_url, 'friend-challenge-media/' || challenge_id::text || '/' || user_id::text || '/')))));
create policy cooperative_workout_insert on public.workout_posts
  as restrictive for insert with check (challenge_id is null or (streakwar_private.can_read_challenge(challenge_id) and
    (streakwar_private.can_join_directly(challenge_id) or media_url is null or
      (media_type = 'photo' and starts_with(media_url, 'friend-challenge-media/' || challenge_id::text || '/' || user_id::text || '/')))));

create policy cooperative_comment_access on public.workout_comments as restrictive for all
  using (streakwar_private.can_read_post(post_id)) with check (streakwar_private.can_read_post(post_id));
create policy cooperative_reaction_access on public.workout_reactions as restrictive for all
  using (streakwar_private.can_read_post(post_id)) with check (streakwar_private.can_read_post(post_id));

insert into storage.buckets (id, name, public)
  values ('friend-challenge-media', 'friend-challenge-media', false)
  on conflict (id) do update set public = false;

create policy cooperative_media_scope on storage.objects as restrictive for all
  using (bucket_id <> 'friend-challenge-media' or streakwar_private.can_read_cooperative_media((storage.foldername(name))[1]))
  with check (
    bucket_id <> 'friend-challenge-media' or (
      streakwar_private.can_read_cooperative_media((storage.foldername(name))[1]) and
      (storage.foldername(name))[2] = (select auth.uid())::text
    )
  );
create policy cooperative_media_owner_delete on storage.objects as restrictive for delete
  using (bucket_id <> 'friend-challenge-media' or (storage.foldername(name))[2] = (select auth.uid())::text);
create policy cooperative_media_read on storage.objects for select to authenticated
  using (bucket_id = 'friend-challenge-media');
create policy cooperative_media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'friend-challenge-media');

-- The existing capacity trigger resolves its tables in public, even inside the invite RPCs.
alter function public.check_challenge_capacity() set search_path = pg_catalog, public;

create function public.create_cooperative_challenge(p_name text, p_today date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_challenge public.fitness_challenges;
begin
  if v_user is null then raise exception 'Sign in to create a challenge.'; end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 60
    or p_today is null or abs(p_today - (now() at time zone 'UTC')::date) > 1 then
    raise exception 'Invalid challenge details.';
  end if;

  insert into public.fitness_challenges (
    name, description, created_by, start_date, end_date, status, scoring_modes,
    backlog_days_allowed, is_public, is_global, max_participants, renewal_type,
    cooperative_goal_days, invite_code
  ) values (
    btrim(p_name), 'Each friend aims for three active days in seven days.', v_user,
    p_today, p_today + 6, 'active', array['days_active'], 0, false, false, 2, 'none', 3,
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
  ) returning * into v_challenge;

  insert into public.challenge_participants (challenge_id, user_id) values (v_challenge.id, v_user);
  return to_jsonb(v_challenge);
end;
$$;

create function public.join_cooperative_challenge(p_code text, p_today date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_challenge public.fitness_challenges;
begin
  if v_user is null then raise exception 'Sign in to join a challenge.'; end if;
  if p_today is null or abs(p_today - (now() at time zone 'UTC')::date) > 1 then
    raise exception 'Invalid join date.';
  end if;

  select * into v_challenge
    from public.fitness_challenges
    where invite_code = upper(btrim(p_code)) and cooperative_goal_days is not null
    for update;
  if not found then return null; end if;
  if exists (select 1 from public.challenge_participants where challenge_id = v_challenge.id and user_id = v_user) then
    return to_jsonb(v_challenge);
  end if;
  if p_today > v_challenge.end_date or v_challenge.status = 'completed' then
    raise exception 'This challenge has ended.';
  end if;
  if (select count(*) from public.challenge_participants where challenge_id = v_challenge.id) >= 2 then
    raise exception 'This challenge is full.';
  end if;

  insert into public.challenge_participants (challenge_id, user_id) values (v_challenge.id, v_user);
  return to_jsonb(v_challenge);
end;
$$;

create function public.get_cooperative_progress(p_challenge_id uuid)
returns table (user_id uuid, name text, active_days integer)
language sql stable set search_path = '' as $$
  select cp.user_id, coalesce(nullif(btrim(p.full_name), ''), p.username), count(distinct w.workout_date)::integer
    from public.fitness_challenges c
    join public.challenge_participants cp on cp.challenge_id = c.id
    join public.profiles p on p.id = cp.user_id
    left join public.workout_posts w on w.challenge_id = c.id and w.user_id = cp.user_id
      and w.workout_date between c.start_date and c.end_date
      and left(coalesce(w.external_activity_id, ''), 6) <> 'steps_'
    where c.id = p_challenge_id and c.cooperative_goal_days is not null
    group by cp.user_id, p.full_name, p.username, cp.joined_at
    order by cp.joined_at, cp.user_id;
$$;

revoke execute on function public.create_cooperative_challenge(text, date),
  public.join_cooperative_challenge(text, date), public.get_cooperative_progress(uuid) from public, anon;
grant execute on function public.create_cooperative_challenge(text, date),
  public.join_cooperative_challenge(text, date), public.get_cooperative_progress(uuid) to authenticated;


-- 20261120184239_harden_private_challenges_and_workout_media.sql
-- Extend membership restrictions to legacy private challenges, preserving public rounds.
create or replace function streakwar_private.can_read_challenge(p_challenge_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.fitness_challenges c
    where c.id = p_challenge_id and (
      c.is_public or
      (c.cooperative_goal_days is null and c.created_by = (select auth.uid())) or
      exists (
        select 1 from public.challenge_participants p
        where p.challenge_id = c.id and p.user_id = (select auth.uid())
      )
    )
  );
$$;

-- INSERT RETURNING evaluates the proposed tuple before a lookup by ID can see it.
drop policy cooperative_challenge_read on public.fitness_challenges;
create policy scoped_challenge_read on public.fitness_challenges as restrictive for select using (
  (cooperative_goal_days is null and created_by = (select auth.uid()))
  or streakwar_private.can_read_challenge(id)
);

create or replace function streakwar_private.can_join_directly(p_challenge_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.fitness_challenges
    where id = p_challenge_id and cooperative_goal_days is null and (
      is_public or created_by = (select auth.uid())
    )
  );
$$;

-- Apply the same visibility rule as selecting a workout, including personal workouts.
create or replace function streakwar_private.can_read_post(p_post_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.workout_posts where id = p_post_id);
$$;

create function public.join_private_challenge(p_code text, p_today date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_challenge public.fitness_challenges;
begin
  if v_user is null then raise exception 'Sign in to join a challenge.'; end if;
  if p_today is null or abs(p_today - (now() at time zone 'UTC')::date) > 1 then
    raise exception 'Invalid join date.';
  end if;
  if upper(btrim(p_code)) !~ '^[A-Z0-9]{8}$' then return null; end if;

  select * into v_challenge from public.fitness_challenges
    where invite_code = upper(btrim(p_code)) and cooperative_goal_days is null
    for update;
  if not found then return null; end if;
  if exists (select 1 from public.challenge_participants where challenge_id = v_challenge.id and user_id = v_user) then
    return to_jsonb(v_challenge);
  end if;
  if p_today > v_challenge.end_date or v_challenge.status = 'completed' then
    raise exception 'This challenge has ended.';
  end if;
  if v_challenge.max_participants <= (select count(*) from public.challenge_participants where challenge_id = v_challenge.id) then
    raise exception 'This challenge is full.';
  end if;
  insert into public.challenge_participants (challenge_id, user_id) values (v_challenge.id, v_user);
  return to_jsonb(v_challenge);
end;
$$;

drop policy if exists "Authenticated users create challenges" on public.fitness_challenges;
create policy "Authenticated users create challenges" on public.fitness_challenges
  for insert to authenticated with check (created_by = (select auth.uid()));
create policy user_challenge_creation_guard on public.fitness_challenges as restrictive for insert to authenticated
  with check (created_by = (select auth.uid()) and not is_global and (
    not is_public or exists (select 1 from public.profiles where id = (select auth.uid()) and is_pro)
  ));

create function public.create_user_challenge(p_details jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_details public.fitness_challenges;
  v_challenge public.fitness_challenges;
begin
  if auth.uid() is null then raise exception 'Sign in to create a challenge.'; end if;
  v_details := jsonb_populate_record(null::public.fitness_challenges, p_details);
  insert into public.fitness_challenges (
    created_by, name, description, start_date, end_date, scoring_modes, points_per_workout,
    points_per_1000_steps, points_per_km, points_per_30min, custom_scoring, backlog_days_allowed,
    is_public, is_global, max_participants, renewal_type
  ) values (
    auth.uid(), v_details.name, v_details.description, v_details.start_date, v_details.end_date,
    v_details.scoring_modes, v_details.points_per_workout, v_details.points_per_1000_steps,
    v_details.points_per_km, v_details.points_per_30min, v_details.custom_scoring, v_details.backlog_days_allowed,
    coalesce(v_details.is_public, false), false, v_details.max_participants,
    case when v_details.is_public then coalesce(v_details.renewal_type, 'none') else 'none' end
  ) returning * into v_challenge;
  insert into public.challenge_participants (challenge_id, user_id) values (v_challenge.id, auth.uid());
  return to_jsonb(v_challenge);
end;
$$;

revoke execute on function public.join_private_challenge(text, date),
  public.create_user_challenge(jsonb) from public, anon;
grant execute on function public.join_private_challenge(text, date),
  public.create_user_challenge(jsonb) to authenticated;

-- Keep old references usable through short-lived signed URLs. The owner can also
-- remove an attachment when an upload succeeded but saving the workout failed.
update storage.buckets set public = false where id = 'workout-media';
update storage.buckets set file_size_limit = 20971520,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
where id = 'friend-challenge-media';

create policy legacy_workout_media_read_guard on storage.objects as restrictive for select using (
  bucket_id <> 'workout-media' or (
    (select auth.uid()) is not null and (
      (storage.foldername(name))[1] = (select auth.uid())::text or exists (
        select 1 from public.workout_posts p
        where p.user_id::text = (storage.foldername(objects.name))[1] and (
          p.media_url = 'workout-media/' || objects.name or
          right(p.media_url, length('/storage/v1/object/public/workout-media/' || objects.name))
            = '/storage/v1/object/public/workout-media/' || objects.name
        )
      )
    )
  )
);

create policy workout_media_owner_remove on storage.objects for delete to authenticated using (
  (bucket_id = 'workout-media' and (storage.foldername(name))[1] = (select auth.uid())::text) or
  (bucket_id = 'friend-challenge-media' and (storage.foldername(name))[2] = (select auth.uid())::text)
);

-- Co-op attachments keep their stricter path checks. Legacy attachments must
-- belong to the author regardless of whether the challenge is public or private.
create function streakwar_private.owns_workout_media(p_media_url text, p_author uuid, p_challenge uuid)
returns boolean language sql immutable set search_path = '' as $$
  select p_media_url is null or coalesce(
    starts_with(p_media_url, 'friend-challenge-media/' || p_challenge::text || '/' || p_author::text || '/'), false
  ) or starts_with(p_media_url, 'workout-media/' || p_author::text || '/')
    or strpos(p_media_url, '/storage/v1/object/public/workout-media/' || p_author::text || '/') > 0;
$$;
revoke execute on function streakwar_private.owns_workout_media(text, uuid, uuid) from public, anon;
grant execute on function streakwar_private.owns_workout_media(text, uuid, uuid) to authenticated;

create policy owned_workout_media_insert on public.workout_posts as restrictive for insert to authenticated
  with check (streakwar_private.owns_workout_media(media_url, user_id, challenge_id));
create policy owned_workout_media_update on public.workout_posts as restrictive for update to authenticated
  with check (streakwar_private.owns_workout_media(media_url, user_id, challenge_id));

drop policy cooperative_workout_insert on public.workout_posts;
drop policy cooperative_workout_update on public.workout_posts;
create policy scoped_workout_insert on public.workout_posts as restrictive for insert with check (
  challenge_id is null or (streakwar_private.can_read_challenge(challenge_id) and (
    media_url is null or not exists (
      select 1 from public.fitness_challenges c where c.id = workout_posts.challenge_id and c.cooperative_goal_days is not null
    ) or (media_type = 'photo' and starts_with(media_url, 'friend-challenge-media/' || challenge_id::text || '/' || user_id::text || '/'))
  ))
);
create policy scoped_workout_update on public.workout_posts as restrictive for update with check (
  challenge_id is null or (exists (
    select 1 from public.challenge_participants cp
    where cp.challenge_id = workout_posts.challenge_id and cp.user_id = (select auth.uid())
  ) and (
    media_url is null or not exists (
      select 1 from public.fitness_challenges c where c.id = workout_posts.challenge_id and c.cooperative_goal_days is not null
    ) or (media_type = 'photo' and starts_with(media_url, 'friend-challenge-media/' || challenge_id::text || '/' || user_id::text || '/'))
  ))
);

-- The hosted database already tracks the originating workout. Keep local
-- schemas compatible and copy only exercise metrics across challenge boundaries.
alter table public.workout_posts add column if not exists parent_workout_id uuid
  references public.workout_posts(id) on delete cascade;

create or replace function public.fan_out_workout_to_challenges()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  if new.external_activity_id is null or new.source in ('manual', 'strava') or new.parent_workout_id is not null then
    return new;
  end if;

  insert into public.workout_posts (
    user_id, challenge_id, activity_type, duration_minutes, distance_km, calories, steps,
    workout_date, source, external_activity_id, parent_workout_id
  )
  select new.user_id, cp.challenge_id, new.activity_type, new.duration_minutes, new.distance_km,
    new.calories, new.steps, new.workout_date, new.source, new.external_activity_id, new.id
  from public.challenge_participants cp
  join public.fitness_challenges fc on fc.id = cp.challenge_id
  where cp.user_id = new.user_id and cp.challenge_id is distinct from new.challenge_id
    and fc.status = 'active' and new.workout_date between fc.start_date and fc.end_date
  order by cp.challenge_id
  on conflict do nothing;

  return new;
end;
$$;

create policy own_strava_workouts on public.workout_posts as restrictive for select
  using (source <> 'strava' or user_id = (select auth.uid()));

-- Preserve the registered device if it has already replaced a legacy token.
insert into public.user_device_tokens (user_id, push_token, updated_at)
select id, push_token, now() from public.profiles where push_token is not null
on conflict (user_id) do nothing;
update public.profiles set push_token = null where push_token is not null;
alter table public.profiles add constraint legacy_push_token_disabled check (push_token is null);


-- 20261120184453_support_account_deletion.sql
-- A deleted creator must not prevent Auth from removing the profile. Keep
-- shared rounds available to their remaining members and anonymize their title.
alter table public.fitness_challenges alter column created_by drop not null;
alter table public.fitness_challenges drop constraint fitness_challenges_created_by_fkey;
alter table public.fitness_challenges add constraint fitness_challenges_created_by_fkey
  foreign key (created_by) references public.profiles(id) on delete set null;

create function streakwar_private.anonymize_creator_challenges()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.fitness_challenges
  set name = 'Fitness challenge', description = null
  where created_by = old.id and not is_global;
  return old;
end;
$$;

revoke execute on function streakwar_private.anonymize_creator_challenges() from public, anon, authenticated;
create trigger anonymize_creator_challenges before delete on public.profiles
  for each row execute function streakwar_private.anonymize_creator_challenges();

-- Return metadata only. Supabase Storage removes the objects through its API.
create function public.list_account_workout_attachments(p_user_id uuid)
returns table (bucket_id text, name text)
language sql stable security invoker set search_path = '' as $$
  select o.bucket_id, o.name from storage.objects o
  where o.bucket_id in ('workout-media', 'friend-challenge-media')
    and (o.owner_id = p_user_id::text or o.owner = p_user_id)
  order by o.bucket_id, o.name limit 100;
$$;

revoke execute on function public.list_account_workout_attachments(uuid) from public, anon, authenticated;
grant execute on function public.list_account_workout_attachments(uuid) to service_role;


-- 20261120184856_add_reporting_and_user_blocks.sql
create table public.user_blocks (
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  primary key (user_id, blocked_id),
  check (user_id <> blocked_id)
);
alter table public.user_blocks enable row level security;
revoke all on public.user_blocks from public, anon, authenticated;
grant select, insert, delete on public.user_blocks to authenticated;
create policy own_user_blocks on public.user_blocks for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create index user_blocks_blocked_id_idx on public.user_blocks (blocked_id, user_id);

create function streakwar_private.user_is_blocked(p_other uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.user_blocks b
    where (b.user_id = (select auth.uid()) and b.blocked_id = p_other)
       or (b.blocked_id = (select auth.uid()) and b.user_id = p_other)
  );
$$;
revoke execute on function streakwar_private.user_is_blocked(uuid) from public, anon;
grant execute on function streakwar_private.user_is_blocked(uuid) to authenticated;

create policy hide_blocked_workouts on public.workout_posts as restrictive for select to authenticated
  using (not streakwar_private.user_is_blocked(user_id));
create policy hide_blocked_comments on public.workout_comments as restrictive for select to authenticated
  using (not streakwar_private.user_is_blocked(user_id));
create policy hide_blocked_reactions on public.workout_reactions as restrictive for select to authenticated
  using (not streakwar_private.user_is_blocked(user_id));
create policy hide_blocked_messages on public.challenge_messages as restrictive for select to authenticated
  using (not streakwar_private.user_is_blocked(sender_id));

create policy visible_friend_workout_attachments on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'friend-challenge-media' or (
    (storage.foldername(name))[2] = (select auth.uid())::text or exists (
      select 1 from public.workout_posts p
      where p.media_url = 'friend-challenge-media/' || objects.name
    )
  ));

-- Reports can be submitted from the app. Only the operator can read and resolve them.
create table public.content_reports (
  reporter_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('workout', 'comment', 'user')),
  target_id uuid not null,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  primary key (reporter_id, kind, target_id)
);
alter table public.content_reports enable row level security;
revoke all on public.content_reports from public, anon, authenticated;
grant insert (kind, target_id) on public.content_reports to authenticated;
grant select, update, delete on public.content_reports to service_role;
create policy reports_visible_content on public.content_reports for insert to authenticated with check (
  reporter_id = (select auth.uid()) and (
    (kind = 'workout' and exists (
      select 1 from public.workout_posts p where p.id = target_id and p.user_id <> (select auth.uid())
    )) or
    (kind = 'comment' and exists (
      select 1 from public.workout_comments c where c.id = target_id and c.user_id <> (select auth.uid())
    )) or
    (kind = 'user' and target_id <> (select auth.uid()) and exists (
      select 1 from public.profiles p where p.id = target_id
    ))
  )
);

-- Keep nudge permissions on the server even when a client is still on an older build.
create function public.can_send_nudge(p_sender uuid, p_receiver uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select p_sender <> p_receiver and not exists (
    select 1 from public.user_blocks b
    where (b.user_id = p_sender and b.blocked_id = p_receiver)
       or (b.user_id = p_receiver and b.blocked_id = p_sender)
  ) and exists (
    select 1 from public.challenge_participants a
    join public.challenge_participants b on a.challenge_id = b.challenge_id
    where a.user_id = p_sender and b.user_id = p_receiver
  );
$$;
revoke execute on function public.can_send_nudge(uuid, uuid) from public, anon, authenticated;
grant execute on function public.can_send_nudge(uuid, uuid) to service_role;
grant select on public.user_blocks to service_role;

create policy prevent_blocked_nudge_insert on public.nudges as restrictive for insert to authenticated
  with check (not streakwar_private.user_is_blocked(receiver_id));
create policy hide_blocked_nudges on public.nudges as restrictive for select to authenticated
  using (not streakwar_private.user_is_blocked(
    case when sender_id = (select auth.uid()) then receiver_id else sender_id end
  ));

create or replace function public.get_cooperative_progress(p_challenge_id uuid)
returns table (user_id uuid, name text, active_days integer)
language sql stable set search_path = '' as $$
  select cp.user_id,
    case when streakwar_private.user_is_blocked(cp.user_id) then 'Blocked participant'
      else coalesce(nullif(btrim(p.full_name), ''), p.username) end,
    case when streakwar_private.user_is_blocked(cp.user_id) then null
      else count(distinct w.workout_date)::integer end
  from public.fitness_challenges c
  join public.challenge_participants cp on cp.challenge_id = c.id
  join public.profiles p on p.id = cp.user_id
  left join public.workout_posts w on w.challenge_id = c.id and w.user_id = cp.user_id
    and w.workout_date between c.start_date and c.end_date
    and w.source <> 'strava'
    and left(coalesce(w.external_activity_id, ''), 6) <> 'steps_'
  where c.id = p_challenge_id and c.cooperative_goal_days is not null
  group by cp.user_id, p.full_name, p.username, cp.joined_at
  order by cp.joined_at, cp.user_id;
$$;


-- 20261120185706_reconcile_workout_scores.sql
-- Scores derive from saved workouts. Imports copied to several challenges count
-- in each matching challenge, but contribute to the personal total only once.
alter table public.workout_posts drop constraint if exists workout_posts_parent_workout_id_fkey;
alter table public.workout_posts add constraint workout_posts_parent_workout_id_fkey
  foreign key (parent_workout_id) references public.workout_posts(id) on delete cascade;

create function streakwar_private.reconcile_challenge_score(p_challenge uuid, p_user uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  challenge public.fitness_challenges;
begin
  if p_challenge is null then return; end if;
  -- Serializes rank refreshes and same-day edits and inserts in this challenge.
  select * into challenge from public.fitness_challenges where id = p_challenge for update;
  if not found then return; end if;

  with workouts as (
    select p.*, left(coalesce(p.external_activity_id, ''), 6) = 'steps_' as daily_steps,
      row_number() over (
        partition by p.workout_date
        order by (p.source = 'strava' or left(coalesce(p.external_activity_id, ''), 6) = 'steps_'), p.posted_at, p.id
      ) as day_order
    from public.workout_posts p
    where p.challenge_id = p_challenge and p.user_id = p_user
  ), scores as (
    select w.id, case
      when w.source = 'strava' or w.workout_date not between challenge.start_date and challenge.end_date then 0
      else
        (case when 'workouts' = any(challenge.scoring_modes) and not w.daily_steps
          then coalesce(challenge.points_per_workout, 1) else 0 end)
        + (case when 'days_active' = any(challenge.scoring_modes) and not w.daily_steps and w.day_order = 1
          then 1 else 0 end)
        + (case when 'steps' = any(challenge.scoring_modes)
          then floor(coalesce(w.steps, 0) / 1000.0 * coalesce(challenge.points_per_1000_steps, 1)) else 0 end)
        + (case when 'distance_km' = any(challenge.scoring_modes)
          then floor(coalesce(w.distance_km, 0) * coalesce(challenge.points_per_km, 1)) else 0 end)
        + (case when 'duration_min' = any(challenge.scoring_modes)
          then floor(coalesce(w.duration_minutes, 0) / 30.0 * coalesce(challenge.points_per_30min, 1)) else 0 end)
      end::integer as points
    from workouts w
  )
  update public.workout_posts p set points_awarded = s.points
  from scores s where p.id = s.id and p.points_awarded is distinct from s.points;

  update public.challenge_participants cp set score = (
    select coalesce(sum(w.points_awarded), 0) from public.workout_posts w
    where w.challenge_id = p_challenge and w.user_id = p_user
  )
  where cp.challenge_id = p_challenge and cp.user_id = p_user;

  with ranks as (
    select id, rank() over (order by score desc, joined_at, id) as rank
    from public.challenge_participants where challenge_id = p_challenge
  )
  update public.challenge_participants p set rank = r.rank
  from ranks r where p.id = r.id and p.rank is distinct from r.rank;
end;
$$;

create function streakwar_private.reconcile_workout_scores()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_post public.workout_posts;
begin
  if tg_op = 'DELETE' then v_post := old; else v_post := new; end if;
  -- Same account syncs and manual edits may overlap.
  perform 1 from public.profiles where id = v_post.user_id for update;
  perform streakwar_private.reconcile_challenge_score(v_post.challenge_id, v_post.user_id);
  if tg_op = 'UPDATE' and old.challenge_id is distinct from new.challenge_id then
    perform streakwar_private.reconcile_challenge_score(old.challenge_id, old.user_id);
  end if;

  if v_post.parent_workout_id is null then
    update public.profiles p set total_points = (
      select coalesce(sum(1 + floor(coalesce(w.steps, 0) / 1000.0)
        + floor(coalesce(w.distance_km, 0)) + floor(coalesce(w.duration_minutes, 0) / 30.0)), 0)
      from public.workout_posts w
      where w.user_id = v_post.user_id and w.parent_workout_id is null and w.source <> 'strava'
    )
    where p.id = v_post.user_id;
  end if;
  return v_post;
end;
$$;

revoke execute on function streakwar_private.reconcile_challenge_score(uuid, uuid),
  streakwar_private.reconcile_workout_scores() from public, anon, authenticated;

drop trigger if exists on_workout_post_points on public.workout_posts;
drop trigger if exists on_workout_post_global_points on public.workout_posts;
drop trigger if exists on_step_update_points on public.workout_posts;
drop trigger if exists on_workout_post_delete_points on public.workout_posts;
create trigger reconcile_workout_scores
after insert or update of challenge_id, workout_date, source, external_activity_id,
  steps, distance_km, duration_minutes or delete on public.workout_posts
for each row execute function streakwar_private.reconcile_workout_scores();


-- 20261120191730_prevent_duplicate_health_connect_sessions.sql
-- Each imported session has one original per account. Challenge copies
-- use the same key and remain governed by the per-challenge index.
create unique index if not exists workout_posts_health_connect_session_root_idx
  on public.workout_posts (user_id, external_activity_id)
  where source = 'health_connect' and parent_workout_id is null
    and left(external_activity_id, 11) = 'hc_session:';

-- Weekly totals count originals in the requested week. Private Strava imports
-- do not contribute to public standings.
create or replace function public.get_weekly_leaderboard(week_start date)
returns table (id uuid, username text, full_name text, total_points integer, weekly_points bigint)
language sql stable security definer set search_path = '' as $$
  select p.id, p.username, p.full_name, p.total_points,
    sum(1 + coalesce(floor(w.steps / 1000.0), 0) + coalesce(floor(w.distance_km), 0)
      + coalesce(floor(w.duration_minutes / 30.0), 0))::bigint
  from public.profiles p
  join public.workout_posts w on w.user_id = p.id
    and w.workout_date between week_start and least(week_start + 6, current_date)
    and w.parent_workout_id is null and w.source <> 'strava'
  group by p.id, p.username, p.full_name, p.total_points
  order by 5 desc, p.id
  limit 100;
$$;

create or replace function public.get_league_group_leaderboard(p_group_id uuid, p_week_start date)
returns table (user_id uuid, username text, full_name text, tier text, weekly_points bigint)
language sql stable security definer set search_path = '' as $$
  select p.id, p.username, p.full_name, ult.tier::text,
    coalesce(sum(1 + coalesce(floor(w.steps / 1000.0), 0) + coalesce(floor(w.distance_km), 0)
      + coalesce(floor(w.duration_minutes / 30.0), 0)) filter (where w.id is not null), 0)::bigint
  from public.league_memberships lm
  join public.profiles p on p.id = lm.user_id
  left join public.user_league_tier ult on ult.user_id = p.id
  left join public.workout_posts w on w.user_id = p.id
    and w.workout_date between p_week_start and least(p_week_start + 6, current_date)
    and w.parent_workout_id is null and w.source <> 'strava'
  where lm.group_id = p_group_id and lm.week_start = p_week_start
  group by p.id, p.username, p.full_name, ult.tier
  order by 5 desc, p.id;
$$;


-- 20261121103029_reliable_weekly_jobs.sql
create extension if not exists pg_net with schema extensions;

alter table public.league_groups add column if not exists group_index integer not null default 1;

create index if not exists workout_comments_post_created_idx
  on public.workout_comments (post_id, created_at, id);
create index if not exists workout_posts_challenge_posted_idx
  on public.workout_posts (challenge_id, posted_at desc, id);
create index if not exists league_memberships_week_group_idx
  on public.league_memberships (week_start, group_id);

create table streakwar_private.weekly_job_runs (
  job text not null check (job in ('weekly-league-reset', 'weekly-recap-notification')),
  week_start date not null,
  primary key (job, week_start)
);

create table streakwar_private.weekly_pushes (
  id bigint generated always as identity primary key,
  job text not null,
  week_start date not null,
  user_id uuid not null references public.profiles on delete cascade,
  push_token text not null,
  title text not null,
  body text not null,
  state text not null default 'pending' check (state in ('pending', 'sending', 'accepted', 'failed', 'uncertain')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (job, week_start, push_token)
);
create index weekly_pushes_pending_idx on streakwar_private.weekly_pushes (job, week_start, available_at, id)
  where state in ('pending', 'sending');
create index weekly_pushes_user_idx on streakwar_private.weekly_pushes (user_id);

create function public.prepare_streakwar_weekly_job(p_job text)
returns date language plpgsql security definer set search_path = '' as $$
declare
  week date := date_trunc('week', now() at time zone 'UTC')::date;
  last_week date := week - 7;
  tiers public.league_tier[] := array['bronze','silver','gold','platinum','diamond']::public.league_tier[];
begin
  insert into streakwar_private.weekly_job_runs values (p_job, week) on conflict do nothing;
  if not found then return week; end if;

  delete from streakwar_private.weekly_pushes where week_start < week - 28;
  delete from streakwar_private.weekly_job_runs where week_start < week - 28;

  if p_job = 'weekly-recap-notification' then
    insert into streakwar_private.weekly_pushes (job, week_start, user_id, push_token, title, body)
    select p_job, week, t.user_id, t.push_token, 'Your weekly recap is ready 📊',
           'See how you did this week!'
    from public.user_device_tokens t where nullif(t.push_token, '') is not null
    order by t.updated_at desc nulls last, t.user_id
    on conflict (job, week_start, push_token) do nothing;
    return week;
  end if;

  with scores as (
    select m.id, m.user_id, g.tier, g.id as group_id,
      coalesce(sum(1 + floor(coalesce(w.steps, 0) / 1000.0) + floor(coalesce(w.distance_km, 0))
        + floor(coalesce(w.duration_minutes, 0) / 30.0)) filter (where w.id is not null), 0) as score
    from public.league_memberships m
    join public.league_groups g on g.id = m.group_id
    left join public.workout_posts w on w.user_id = m.user_id and w.workout_date between last_week and week - 1
      and w.parent_workout_id is null and w.source <> 'strava'
    where m.week_start = last_week
    group by m.id, m.user_id, g.id, g.tier
  ), ranked as (
    select *, row_number() over (partition by group_id order by score desc, user_id) as rank,
           count(*) over (partition by group_id) as group_size
    from scores
  ), promoted as (
    select *, rank <= 5 and tier <> 'diamond' as goes_up from ranked
  ), results as (
    select *, not goes_up and rank > group_size - 5 and tier <> 'bronze' as goes_down
    from promoted
  ), finalized as (
    update public.league_memberships m
    set final_rank = r.rank::integer, promoted = r.goes_up, relegated = r.goes_down
    from results r where m.id = r.id
    returning r.user_id, r.rank, r.tier, r.goes_up, r.goes_down
  ), updated_tiers as (
    insert into public.user_league_tier (user_id, tier, updated_at)
    select user_id, tiers[array_position(tiers, tier) +
      case when goes_up then 1 when goes_down then -1 else 0 end], now()
    from finalized
    on conflict (user_id) do update set tier = excluded.tier, updated_at = excluded.updated_at
    returning user_id, tier
  )
  insert into streakwar_private.weekly_pushes (job, week_start, user_id, push_token, title, body)
  select p_job, week, f.user_id, t.push_token,
    case when f.goes_up then format('Promoted to %s league! 🎉', u.tier)
         when f.goes_down then format('Relegated to %s league', u.tier)
         else 'League week complete' end,
    format('You finished #%s in %s league.', f.rank, f.tier)
  from finalized f join updated_tiers u using (user_id)
  join public.user_device_tokens t using (user_id)
  where nullif(t.push_token, '') is not null
  order by t.updated_at desc nulls last, f.user_id
  on conflict (job, week_start, push_token) do nothing;

  insert into public.user_league_tier (user_id, tier)
  select id, 'bronze' from public.profiles
  on conflict (user_id) do nothing;

  with unassigned as (
    select t.user_id, t.tier, (row_number() over (
      partition by t.tier order by md5(t.user_id::text || week::text), t.user_id
    ) - 1) / 20 as batch
    from public.user_league_tier t
    where not exists (
      select 1 from public.league_memberships m where m.user_id = t.user_id and m.week_start = week
    )
  ), existing_group_counts as (
    select tier, max(group_index) as last_index from public.league_groups where week_start = week group by tier
  ), batches as materialized (
    select u.tier, u.batch, gen_random_uuid() as group_id,
      (coalesce(c.last_index, 0) + u.batch + 1)::integer as group_index
    from unassigned u left join existing_group_counts c using (tier)
    group by u.tier, u.batch, c.last_index
  ), groups as (
    insert into public.league_groups (id, tier, week_start, group_index)
    select group_id, tier, week, group_index from batches returning id
  )
  insert into public.league_memberships (user_id, group_id, week_start)
  select u.user_id, g.id, week from unassigned u join batches b using (tier, batch)
  join groups g on g.id = b.group_id;

  return week;
end;
$$;

create function public.claim_streakwar_weekly_pushes(p_job text, p_week date)
returns table (id bigint, push_token text, title text, body text, attempts integer)
language plpgsql security definer set search_path = '' as $$
begin
  -- A worker that died after claiming might already have contacted Expo.
  update streakwar_private.weekly_pushes p set state = 'uncertain', updated_at = now()
  where p.job = p_job and p.week_start = p_week and p.state = 'sending'
    and p.updated_at < now() - interval '5 minutes';

  return query
  with candidates as (
    select p.id from streakwar_private.weekly_pushes p
    where p.job = p_job and p.week_start = p_week and p.state = 'pending' and p.available_at <= now()
    order by p.available_at, p.id limit 100 for update skip locked
  )
  update streakwar_private.weekly_pushes p
  set state = 'sending', attempts = p.attempts + 1, updated_at = now()
  from candidates c where p.id = c.id
  returning p.id, p.push_token, p.title, p.body, p.attempts;
end;
$$;

create function public.finish_streakwar_weekly_pushes(p_results jsonb)
returns void language sql security definer set search_path = '' as $$
  update streakwar_private.weekly_pushes p
  set state = case when r.state = 'pending' and p.attempts >= 3 then 'failed' else r.state end,
      available_at = now() + make_interval(secs => 30 * p.attempts),
      updated_at = now()
  from jsonb_to_recordset(p_results) as r(id bigint, state text)
  where p.id = r.id and p.state = 'sending' and r.state in ('pending','accepted','failed','uncertain');
$$;

select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'streakwar_weekly_cron_secret')
where not exists (select 1 from vault.decrypted_secrets where name = 'streakwar_weekly_cron_secret');

create function public.verify_streakwar_weekly_cron(p_token text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from vault.decrypted_secrets
    where name = 'streakwar_weekly_cron_secret'
      and extensions.digest(decrypted_secret, 'sha256') = extensions.digest(p_token, 'sha256')
  );
$$;

revoke execute on function public.prepare_streakwar_weekly_job(text),
  public.claim_streakwar_weekly_pushes(text, date), public.finish_streakwar_weekly_pushes(jsonb),
  public.verify_streakwar_weekly_cron(text) from public, anon, authenticated;
grant execute on function public.prepare_streakwar_weekly_job(text),
  public.claim_streakwar_weekly_pushes(text, date), public.finish_streakwar_weekly_pushes(jsonb),
  public.verify_streakwar_weekly_cron(text) to service_role;

create function streakwar_private.invoke_weekly_job(p_project_url text, p_job text, p_mode text default 'run')
returns bigint language plpgsql set search_path = '' as $$
declare
  project_pattern text := '^https://[a-z]{20}\.supabase\.co$';
  week date := date_trunc('week', now() at time zone 'UTC')::date;
  secret text;
begin
  if p_project_url !~ project_pattern or p_job not in ('weekly-league-reset', 'weekly-recap-notification')
    or p_mode not in ('run', 'probe', 'drain') then
    raise exception 'Invalid weekly job configuration.';
  end if;
  if p_mode = 'drain' and not exists (
    select 1 from streakwar_private.weekly_pushes
    where job = p_job and week_start = week and (state = 'pending' or
      (state = 'sending' and updated_at < now() - interval '5 minutes'))
  ) then return null; end if;
  select decrypted_secret into strict secret from vault.decrypted_secrets where name = 'streakwar_weekly_cron_secret';
  return net.http_post(
    url := p_project_url || '/functions/v1/' || p_job,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-streakwar-cron-token', secret),
    body := jsonb_build_object('probe', p_mode = 'probe'), timeout_milliseconds := 60000
  );
end;
$$;
revoke execute on function streakwar_private.invoke_weekly_job(text, text, text) from public, anon, authenticated, service_role;

do $$
declare table_name text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach table_name in array array['workout_posts', 'challenge_participants', 'profiles'] loop
    if not exists (
      select 1 from pg_publication_tables p
      where p.pubname = 'supabase_realtime' and p.schemaname = 'public' and p.tablename = table_name
    ) then
      execute format('alter publication supabase_realtime add table public.%I', table_name);
    end if;
  end loop;
end;
$$;
